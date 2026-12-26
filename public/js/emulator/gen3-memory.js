import {
  decodeGbaString,
  encodeGbaString,
  getSpeciesName,
  internalToNationalSpeciesId,
  mapCoordsToRouteId
} from '../data/routes-gen3.js';

export const GEN3_OFFSETS = {
  emerald: {
    partyCount: 0x020244E9,
    partyBase: 0x020244EC,        // 6 slots x 100 bytes
    battleTypeFlags: 0x02022FEC,  // != 0 indica batalha ativa
    objectEventsBase: 0x02037360, // gObjectEvents[0] (player sprite/facing/coords)
    saveBlock1Ptr: 0x03005D8C,
    saveBlock2Ptr: 0x03005D90,
    pokemonStoragePtr: 0x03005D94,
    optionsBattleOffset: 0x15,    // Bit 1 (0x02): 0 = SHIFT, 1 = SET
    optionsBattleSetMask: 0x02,
    flagsOffset: 0x1270,          // SaveBlock1.flags
    badgeFlagStart: 0x867         // FLAG_BADGE01_GET..08
  },
  firered: {
    partyCount: 0x02024029,
    partyBase: 0x02024284,        // 6 slots x 100 bytes
    battleTypeFlags: 0x02022B4C,  // != 0 indica batalha ativa
    objectEventsBase: 0x02036E38, // gObjectEvents[0]
    saveBlock1Ptr: 0x03005008,
    saveBlock2Ptr: 0x0300500C,
    pokemonStoragePtr: 0x03005010,
    optionsBattleOffset: 0x15,    // Bit 1 (0x02): 0 = SHIFT, 1 = SET
    optionsBattleSetMask: 0x02,
    flagsOffset: 0x0EE0,          // SaveBlock1.flags
    badgeFlagStart: 0x820         // FLAG_BADGE01_GET..08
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

    this.knownPids = new Map();
    this.lastBattleState = false;
    this.lastPartyHpSnapshot = [];
    this.pendingReleasePids = new Set();
    this.pcScanCounter = 0;
    this.romCatalog = null;
    this._lastPoseCoords = null;
  }

  setGameVersion(version) {
    this.gameVersion = version;
    this.offsets = GEN3_OFFSETS[version] || GEN3_OFFSETS.emerald;
  }

  setRomCatalog(catalog) {
    this.romCatalog = catalog || null;
  }

  resetTracking() {
    this.knownPids.clear();
    this.lastBattleState = false;
    this.lastPartyHpSnapshot = [];
    this.pendingReleasePids.clear();
    this._lastPoseCoords = null;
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

    const internalSpeciesId = decView.getUint16(growthIndex + 0x00, true);
    const speciesId = internalToNationalSpeciesId(internalSpeciesId);
    if (!speciesId) return null;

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

    const speciesName = this.romCatalog
      ? this.romCatalog.getSpeciesName(speciesId)
      : getSpeciesName(speciesId);

    return {
      pid,
      otId,
      slotAddress,
      internalSpeciesId,
      speciesId,
      speciesName,
      nickname,
      routeId: metLocation,
      level,
      hp,
      maxHp,
      statusCondition
    };
  }

  readParty() {
    const rawCount = this.readU8(this.offsets.partyCount);
    if (rawCount === 0 || rawCount > 6) return [];

    const party = [];
    for (let i = 0; i < rawCount; i++) {
      const addr = this.offsets.partyBase + i * 100;
      const raw = this.bridge.readBytes(addr, 100);
      const mon = this.parsePokemonStruct(raw, addr);
      if (mon) {
        party.push(mon);
      }
    }
    return party;
  }

  /**
   * Lê os Pokémon armazenados no PC (PokemonStorage: 14 Boxes x 30 slots x 80 bytes).
   * Necessário para detectar capturas quando a equipe já está cheia (6 Pokémon).
   */
  readPcBoxes() {
    const storagePtr = this.readU32(this.offsets.pokemonStoragePtr);
    if (storagePtr < 0x02000000 || storagePtr > 0x0203F000) return [];

    // Em Gen 3 (Emerald / FireRed), offset 0x00 é currentBox (4 bytes) e 0x04 inicia Box 1
    const totalSlots = 14 * 30;
    const totalBytes = totalSlots * 80;
    const rawStorage = this.bridge.readBytes(storagePtr + 4, totalBytes);
    if (!rawStorage || rawStorage.length < totalBytes) return [];

    const boxed = [];
    for (let i = 0; i < totalSlots; i++) {
      const off = i * 80;
      // Pré-filtro rápido O(1): ignora slots vazios sem alocar DataView/subarray
      if ((rawStorage[off + 0x13] & 0x03) !== 0x02) continue;
      const slice = rawStorage.subarray(off, off + 80);
      const mon = this.parsePokemonStruct(slice, storagePtr + 4 + off);
      if (mon) {
        boxed.push(mon);
      }
    }
    return boxed;
  }

  readCurrentRouteId() {
    const sb1Addr = this.readU32(this.offsets.saveBlock1Ptr);
    if (sb1Addr < 0x02000000 || sb1Addr > 0x0203F800) return null;

    const loc = this.bridge.readBytes(sb1Addr + 0x04, 2);
    if (!loc || loc.length < 2) return null;

    return mapCoordsToRouteId(this.gameVersion, loc[0], loc[1]);
  }

  /**
   * Lê a pose em tempo real do jogador no mapa (coordenadas X/Y, mapa, direção, gênero e batalha)
   * para sincronização do avatar Co-op em dupla a ~20Hz.
   */
  readPlayerPose() {
    if (!this.bridge.isReady()) return null;

    const sb1Addr = this.readU32(this.offsets.saveBlock1Ptr);
    if (sb1Addr < 0x02000000 || sb1Addr > 0x0203F800) return null;

    const header = this.bridge.readBytes(sb1Addr, 6);
    if (!header || header.length < 6) return null;

    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    let x = view.getInt16(0x00, true);
    let y = view.getInt16(0x02, true);
    const mapGroup = header[0x04];
    const mapNum = header[0x05];

    if (mapGroup > 45 || mapNum > 140 || x < -10 || y < -10 || x > 512 || y > 512) {
      return null;
    }

    let facing = 'down';
    let moving = false;

    if (this.offsets.objectEventsBase) {
      const obj = this.bridge.readBytes(this.offsets.objectEventsBase, 0x20);
      if (obj && obj.length >= 0x19) {
        const active = (obj[0] & 0x01) !== 0;
        if (active) {
          const objView = new DataView(obj.buffer, obj.byteOffset, obj.byteLength);
          const curX = objView.getInt16(0x10, true) - 7;
          const curY = objView.getInt16(0x12, true) - 7;
          if (curX >= 0 && curY >= 0 && curX <= 512 && curY <= 512) {
            x = curX;
            y = curY;
          }
          const dirCode = obj[0x18] & 0x0f;
          if (dirCode === 1) facing = 'down';
          else if (dirCode === 2) facing = 'up';
          else if (dirCode === 3) facing = 'left';
          else if (dirCode === 4) facing = 'right';
          moving = (obj[0] & 0x02) !== 0;
        }
      }
    }

    if (this._lastPoseCoords) {
      const dx = x - this._lastPoseCoords.x;
      const dy = y - this._lastPoseCoords.y;
      if (dx !== 0 || dy !== 0) {
        moving = true;
        if (Math.abs(dx) >= Math.abs(dy)) {
          facing = dx > 0 ? 'right' : 'left';
        } else {
          facing = dy > 0 ? 'down' : 'up';
        }
      }
    }
    this._lastPoseCoords = { x, y, mapGroup, mapNum };

    let gender = 0;
    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    if (sb2Addr >= 0x02000000 && sb2Addr <= 0x0203F800) {
      const g = this.readU8(sb2Addr + 0x08);
      if (g <= 1) gender = g;
    }

    const inBattle = this.readU32(this.offsets.battleTypeFlags) !== 0;
    const routeId = mapCoordsToRouteId(this.gameVersion, mapGroup, mapNum);

    return {
      mapGroup,
      mapNum,
      routeId,
      x,
      y,
      facing,
      moving,
      gender,
      inBattle
    };
  }

  /**
   * Lê a contagem de insígnias de ginásio (0..8) a partir das Event Flags da SaveBlock1.
   */
  readBadgeCount() {
    const sb1Addr = this.readU32(this.offsets.saveBlock1Ptr);
    if (sb1Addr < 0x02000000 || sb1Addr > 0x0203F800) return 0;

    const startFlag = this.offsets.badgeFlagStart;
    const baseByte = this.offsets.flagsOffset + (startFlag >> 3);
    const raw = this.bridge.readBytes(sb1Addr + baseByte, 2);
    if (!raw || raw.length < 2) return 0;

    const bits = raw[0] | (raw[1] << 8);
    const shift = startFlag & 7;
    const mask = (bits >>> shift) & 0xff;
    let count = 0;
    for (let i = 0; i < 8; i++) {
      if ((mask & (1 << i)) !== 0) count++;
    }
    return count;
  }

  enforceSetMode(onViolation) {
    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    if (sb2Addr < 0x02000000 || sb2Addr > 0x0203F800) return;

    const optionsAddr = sb2Addr + this.offsets.optionsBattleOffset;
    const currentOpt = this.readU8(optionsAddr);
    const mask = this.offsets.optionsBattleSetMask;

    if ((currentOpt & mask) === 0) {
      const patched = currentOpt | mask;
      this.bridge.writeBytes(optionsAddr, new Uint8Array([patched]));
      if (onViolation) {
        onViolation('Tentou ativar modo SHIFT — revertido automaticamente para SET na RAM.');
      }
    }
  }

  injectSyncedNickname(routeId, pid, nickname) {
    const party = this.readParty();
    let target = party.find((p) => (pid && p.pid === pid) || p.routeId === routeId);
    if (!target) {
      const boxed = this.readPcBoxes();
      target = boxed.find((p) => (pid && p.pid === pid) || p.routeId === routeId);
    }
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
    const currentRouteId = this.readCurrentRouteId();

    // Se a party está vazia (tela título / transição), apenas aguarda
    if (party.length === 0) {
      return { inBattle, party: [], currentRouteId };
    }

    if (activeRules.noItemsInBattle) {
      this.auditBattleItems(party, inBattle, callbacks.onViolation);
    }

    // Varre o PC a cada 5 ticks (~3.75s) para capturar envios à Box e Releases sem pesar no frame
    this.pcScanCounter = (this.pcScanCounter + 1) % 5;
    const shouldScanPc = this.pcScanCounter === 0 && (party.length >= 6 || this.pendingReleasePids.size > 0);
    const boxedMons = shouldScanPc ? this.readPcBoxes() : [];

    const activePids = new Set();

    for (const mon of party) {
      activePids.add(mon.pid);
      const prev = this.knownPids.get(mon.pid);

      if (!prev) {
        this.knownPids.set(mon.pid, {
          routeId: mon.routeId,
          hp: mon.hp,
          speciesId: mon.speciesId,
          speciesName: mon.speciesName,
          nickname: mon.nickname,
          location: 'PARTY'
        });

        if (callbacks.onNewCapture) {
          callbacks.onNewCapture(mon);
        }
      } else {
        prev.location = 'PARTY';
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

    for (const mon of boxedMons) {
      activePids.add(mon.pid);
      const prev = this.knownPids.get(mon.pid);
      if (!prev) {
        this.knownPids.set(mon.pid, {
          routeId: mon.routeId,
          hp: mon.maxHp,
          speciesId: mon.speciesId,
          speciesName: mon.speciesName,
          nickname: mon.nickname,
          location: 'PC'
        });

        if (callbacks.onNewCapture) {
          callbacks.onNewCapture(mon);
        }
      } else {
        prev.location = 'PC';
      }
    }

    // Verifica Release apenas quando temos a leitura tanto da Party quanto do PC
    if (shouldScanPc) {
      for (const deadPid of Array.from(this.pendingReleasePids)) {
        if (!activePids.has(deadPid)) {
          const meta = this.knownPids.get(deadPid);
          this.pendingReleasePids.delete(deadPid);
          if (callbacks.onPokemonReleased && meta) {
            callbacks.onPokemonReleased(meta);
          }
        }
      }
    }

    return {
      inBattle,
      party,
      currentRouteId
    };
  }
}
