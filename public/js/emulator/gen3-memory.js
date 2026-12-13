import { decodeGbaString, encodeGbaString, getSpeciesName } from '../data/routes-gen3.js';

export const GEN3_OFFSETS = {
  emerald: {
    partyCount: 0x020244E9,
    partyBase: 0x020244EC,        // 6 slots x 100 bytes
    battleTypeFlags: 0x02022FEC,  // != 0 indica batalha ativa
    saveBlock1Ptr: 0x03005D8C,
    saveBlock2Ptr: 0x03005D90,
    pokemonStoragePtr: 0x03005D94,
    optionsOffset: 0x13           // Bit 0: 0 = SHIFT, 1 = SET
  },
  firered: {
    partyCount: 0x02024029,
    partyBase: 0x02024284,        // 6 slots x 100 bytes
    battleTypeFlags: 0x02022B4C,  // != 0 indica batalha ativa
    saveBlock1Ptr: 0x03005008,
    saveBlock2Ptr: 0x0300500C,
    pokemonStoragePtr: 0x03005010,
    optionsOffset: 0x13           // Bit 0: 0 = SHIFT, 1 = SET
  }
};

const SUBSTRUCTURE_ORDERS = [
  'GAEM', 'GAME', 'GEAM', 'GEMA', 'GMAE', 'GMEA',
  'AGEM', 'AGME', 'AEGM', 'AEMG', 'AMGE', 'AMEG',
  'EGAM', 'EGMA', 'EAGM', 'EAMG', 'EMGA', 'EMAG',
  'MGAE', 'MGEA', 'MAGE', 'MAEG', 'MEGA', 'MEAG'
];

export class Gen3MemoryMonitor {
  constructor(bridge, gameVersion = 'emerald') {
    this.bridge = bridge;
    this.gameVersion = gameVersion;
    this.offsets = GEN3_OFFSETS[gameVersion] || GEN3_OFFSETS.emerald;

    this.knownPartyPids = new Map();
    this.lastBattleState = false;
    this.lastPartyHpSnapshot = [];
    this.pendingReleasePids = new Set();
  }

  setGameVersion(version) {
    this.gameVersion = version;
    this.offsets = GEN3_OFFSETS[version] || GEN3_OFFSETS.emerald;
  }

  readU32(addr) {
    const b = this.bridge.readBytes(addr, 4);
    if (!b || b.length < 4) return 0;
    return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  }

  readU8(addr) {
    const b = this.bridge.readBytes(addr, 1);
    return b ? b[0] : 0;
  }

  parsePokemonStruct(bytes, slotAddress = 0) {
    if (!bytes || bytes.length < 80) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    const pid = view.getUint32(0x00, true);
    const otId = view.getUint32(0x04, true);
    if (pid === 0 && otId === 0) return null;

    const miscFlags = bytes[0x13];
    const isBadEgg = (miscFlags & 0x01) !== 0;
    const hasSpecies = (miscFlags & 0x02) !== 0;
    if (isBadEgg || !hasSpecies) return null;

    const storedChecksum = view.getUint16(0x1C, true);
    const nicknameBytes = bytes.slice(0x08, 0x12);
    const nickname = decodeGbaString(nicknameBytes);

    const key = (pid ^ otId) >>> 0;
    const decrypted = new Uint8Array(48);
    const decView = new DataView(decrypted.buffer);

    for (let i = 0; i < 48; i += 4) {
      const encWord = view.getUint32(0x20 + i, true);
      decView.setUint32(i, (encWord ^ key) >>> 0, true);
    }

    // Validação matemática do checksum oficial da estrutura de 48 bytes da Gen 3
    let computedChecksum = 0;
    for (let i = 0; i < 48; i += 2) {
      computedChecksum = (computedChecksum + decView.getUint16(i, true)) & 0xFFFF;
    }
    if (computedChecksum !== storedChecksum) return null;

    const order = SUBSTRUCTURE_ORDERS[pid % 24];
    const growthIndex = order.indexOf('G') * 12;
    const miscIndex = order.indexOf('M') * 12;

    const speciesId = decView.getUint16(growthIndex + 0x00, true);
    if (speciesId === 0 || speciesId > 411) return null;

    // Ignora ovos ainda não chocados
    const ivEggAbility = decView.getUint32(miscIndex + 0x04, true);
    const isEgg = ((ivEggAbility >>> 30) & 0x01) === 1;
    if (isEgg) return null;

    const metLocation = decrypted[miscIndex + 0x01];

    let level = 1;
    let hp = 1;
    let maxHp = 1;
    let statusCondition = 0;

    if (bytes.length >= 100) {
      statusCondition = view.getUint32(0x50, true);
      level = bytes[0x54];
      hp = view.getUint16(0x56, true);
      maxHp = view.getUint16(0x58, true);
    }

    return {
      pid,
      otId,
      slotAddress,
      speciesId,
      speciesName: getSpeciesName(speciesId),
      nickname,
      routeId: metLocation,
      level,
      hp,
      maxHp,
      statusCondition
    };
  }

  readParty() {
    const count = Math.min(6, this.readU8(this.offsets.partyCount));
    const party = [];

    for (let i = 0; i < count; i++) {
      const addr = this.offsets.partyBase + i * 100;
      const raw = this.bridge.readBytes(addr, 100);
      const mon = this.parsePokemonStruct(raw, addr);
      if (mon) {
        party.push(mon);
      }
    }
    return party;
  }

  enforceSetMode(onViolation) {
    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    if (sb2Addr < 0x02000000 || sb2Addr > 0x02040000) return;

    const optionsAddr = sb2Addr + this.offsets.optionsOffset;
    const currentOpt = this.readU8(optionsAddr);

    if ((currentOpt & 0x01) === 0) {
      const patched = currentOpt | 0x01;
      this.bridge.writeBytes(optionsAddr, new Uint8Array([patched]));
      if (onViolation) {
        onViolation('Tentou ativar modo SHIFT — revertido automaticamente para SET na RAM.');
      }
    }
  }

  injectSyncedNickname(routeId, pid, nickname) {
    const party = this.readParty();
    const target = party.find((p) => (pid && p.pid === pid) || p.routeId === routeId);
    if (!target || !target.slotAddress) return false;

    const encoded = encodeGbaString(nickname, 10);
    this.bridge.writeBytes(target.slotAddress + 0x08, encoded);
    return true;
  }

  auditBattleItems(party, inBattle, onViolation) {
    if (inBattle && this.lastBattleState) {
      for (const mon of party) {
        const prev = this.lastPartyHpSnapshot.find((p) => p.pid === mon.pid);
        if (prev && prev.hp > 0 && mon.hp > prev.hp && (mon.hp - prev.hp) >= 15) {
          if (onViolation) {
            onViolation(
              `Possível uso de item de cura em batalha em ${mon.nickname || mon.speciesName} (HP ${prev.hp} → ${mon.hp}).`
            );
          }
        }
      }
    }
    this.lastBattleState = inBattle;
    this.lastPartyHpSnapshot = party.map((m) => ({ pid: m.pid, hp: m.hp }));
  }

  tick(activeRules, callbacks) {
    if (!this.bridge.isReady()) return null;

    if (activeRules.forceSetMode) {
      this.enforceSetMode(callbacks.onViolation);
    }

    const inBattle = this.readU32(this.offsets.battleTypeFlags) !== 0;
    const party = this.readParty();

    if (activeRules.noItemsInBattle) {
      this.auditBattleItems(party, inBattle, callbacks.onViolation);
    }

    const currentPids = new Set();

    for (const mon of party) {
      currentPids.add(mon.pid);
      const prev = this.knownPartyPids.get(mon.pid);

      if (!prev) {
        this.knownPartyPids.set(mon.pid, {
          routeId: mon.routeId,
          hp: mon.hp,
          speciesId: mon.speciesId,
          speciesName: mon.speciesName,
          nickname: mon.nickname
        });

        if (callbacks.onNewCapture) {
          callbacks.onNewCapture(mon);
        }
      } else {
        if (mon.nickname !== prev.nickname && callbacks.onNicknameChanged) {
          callbacks.onNicknameChanged(mon);
        }

        if (prev.hp > 0 && mon.hp === 0 && callbacks.onPokemonFainted) {
          this.pendingReleasePids.add(mon.pid);
          callbacks.onPokemonFainted(mon);
        }

        prev.hp = mon.hp;
        prev.nickname = mon.nickname;
      }
    }

    for (const deadPid of Array.from(this.pendingReleasePids)) {
      if (!currentPids.has(deadPid)) {
        const meta = this.knownPartyPids.get(deadPid);
        this.pendingReleasePids.delete(deadPid);
        if (callbacks.onPokemonReleased && meta) {
          callbacks.onPokemonReleased(meta);
        }
      }
    }

    return {
      inBattle,
      party
    };
  }
}
