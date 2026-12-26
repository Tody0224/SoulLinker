import {
  decodeGbaString,
  encodeGbaString,
  getSpeciesName,
  internalToNationalSpeciesId,
  mapCoordsToRouteId
} from '../data/routes-gen3.js';

import {
  GEN3_MAX_PARTY,
  GEN3_PARTY_SLOT_SIZE,
  base64ToBytes,
  bytesToBase64,
  detectDoubleBattleControllerTurn
} from './gen3-coop-battle.js';

export const GEN3_OFFSETS = {
  emerald: {
    partyCount: 0x020244E9,
    partyBase: 0x020244EC,        // 6 slots x 100 bytes
    battleTypeFlags: 0x02022FEC,  // retém flags da última batalha após terminar
    battleOutcome: 0x0202433A,    // 0 = em andamento; != 0 = batalha encerrada (vitória/derrota/fuga/captura)
    mainInBattle: 0x030026F9,     // gMain.inBattle (bit 0x02)
    objectEventsBase: 0x02037360, // gObjectEvents[0] (player sprite/facing/coords)
    saveBlock1Ptr: 0x03005D8C,
    saveBlock2Ptr: 0x03005D90,
    pokemonStoragePtr: 0x03005D94,
    optionsTextSpeedOffset: 0x14, // Bits 0..2 (0x07): 0 = SLOW, 1 = MID, 2 = FAST
    optionsTextSpeedMask: 0x07,
    optionsTextSpeedFast: 0x02,
    optionsBattleOffset: 0x15,    // Bit 1 (0x02): 0 = SHIFT, 1 = SET
    optionsBattleSetMask: 0x02,
    flagsOffset: 0x1270,          // SaveBlock1.flags
    trainerFlagsOffset: 0x1310,   // SaveBlock1.flags + (0x500 >> 3): 864 treinadores (108 bytes)
    trainerFlagsLength: 108,
    badgeFlagStart: 0x867         // FLAG_BADGE01_GET..08
  },
  firered: {
    partyCount: 0x02024029,
    partyBase: 0x02024284,        // 6 slots x 100 bytes
    battleTypeFlags: 0x02022B4C,  // retém flags da última batalha após terminar
    battleOutcome: 0x02023E8A,    // 0 = em andamento; != 0 = batalha encerrada
    mainInBattle: 0x03003529,     // gMain.inBattle (bit 0x02)
    objectEventsBase: 0x02036E38, // gObjectEvents[0]
    saveBlock1Ptr: 0x03005008,
    saveBlock2Ptr: 0x0300500C,
    pokemonStoragePtr: 0x03005010,
    optionsTextSpeedOffset: 0x14, // Bits 0..2 (0x07): 0 = SLOW, 1 = MID, 2 = FAST
    optionsTextSpeedMask: 0x07,
    optionsTextSpeedFast: 0x02,
    optionsBattleOffset: 0x15,    // Bit 1 (0x02): 0 = SHIFT, 1 = SET
    optionsBattleSetMask: 0x02,
    flagsOffset: 0x0EE0,          // SaveBlock1.flags
    trainerFlagsOffset: 0x0F80,   // SaveBlock1.flags + (0x500 >> 3): 768 treinadores (96 bytes)
    trainerFlagsLength: 96,
    badgeFlagStart: 0x820         // FLAG_BADGE01_GET..08
  }
};

const SUBSTRUCTURE_ORDERS = [
  'GAEM', 'GAME', 'GEAM', 'GEMA', 'GMAE', 'GMEA',
  'AGEM', 'AGME', 'AEGM', 'AEMG', 'AMGE', 'AMEG',
  'EGAM', 'EGMA', 'EAGM', 'EAMG', 'EMGA', 'EMAG',
  'MGAE', 'MGEA', 'MAGE', 'MAEG', 'MEGA', 'MEAG'
];

export const HEALING_HELD_ITEM_IDS = new Set([
  200, // Leftovers (0x00C8)
  219  // Shell Bell (0x00DB)
]);

export function isAllowedHeldItemHeal(prev, mon) {
  const prevItem = prev?.heldItem || 0;
  const curItem = mon?.heldItem || 0;
  // Held item consumido durante a batalha (ex.: Sitrus Berry, Oran Berry, Berry Juice, Figy Berry...)
  if (prevItem > 0 && curItem === 0) return true;
  // Itens de cura passiva mantidos (Leftovers, Shell Bell)
  if (HEALING_HELD_ITEM_IDS.has(curItem) || HEALING_HELD_ITEM_IDS.has(prevItem)) return true;
  return false;
}

export function isPartyWiped(party) {
  return Array.isArray(party) && party.length > 0 && party.every((m) => Number(m?.hp) === 0);
}

export class Gen3MemoryMonitor {
  constructor(bridge, gameVersion = 'emerald') {
    this.bridge = bridge;
    this.gameVersion = gameVersion;
    this.offsets = GEN3_OFFSETS[gameVersion] || GEN3_OFFSETS.emerald;

    this.knownPids = new Map();
    this.lastBattleState = false;
    this.hadLivingPartyInBattle = false;
    this.battleDefeatTriggered = false;
    this.lastPartyHpSnapshot = [];
    this.pendingReleasePids = new Set();
    this.pcScanCounter = 0;
    this.romCatalog = null;
    this._lastPoseCoords = null;
    this._lastAuditRouteId = null;
    this.injectedPartnerPids = new Set();
    this.appliedInitialSetDefault = false;
    this.isRomHack = false;
    this._decBuf = new Uint8Array(48);
    this._decView = new DataView(this._decBuf.buffer);
  }

  setGameVersion(version) {
    this.gameVersion = version;
    this.offsets = GEN3_OFFSETS[version] || GEN3_OFFSETS.emerald;
  }

  setRomCatalog(catalog) {
    this.romCatalog = catalog || null;
    this.isRomHack = Boolean(catalog?.header?.isRomHack || catalog?.header?.isQuetzal);
  }

  setInjectedPartnerPids(pids = []) {
    this.injectedPartnerPids = new Set(Array.from(pids || []).map((p) => (Number(p) || 0) >>> 0).filter(Boolean));
  }

  resetTracking() {
    this.knownPids.clear();
    this.lastBattleState = false;
    this.hadLivingPartyInBattle = false;
    this.battleDefeatTriggered = false;
    this.lastPartyHpSnapshot = [];
    this.pendingReleasePids.clear();
    this.injectedPartnerPids.clear();
    this._lastPoseCoords = null;
    this._lastAuditRouteId = null;
    this.appliedInitialSetDefault = false;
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
    const nicknameBytes = bytes.subarray(0x08, 0x12);
    const nickname = decodeGbaString(nicknameBytes);

    const key = (pid ^ otId) >>> 0;
    const decrypted = this._decBuf;
    const decView = this._decView;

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
    const heldItem = decView.getUint16(growthIndex + 0x02, true);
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
      heldItem,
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

    let x = ((header[0x00] | (header[0x01] << 8)) << 16) >> 16;
    let y = ((header[0x02] | (header[0x03] << 8)) << 16) >> 16;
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
          const curX = (((obj[0x10] | (obj[0x11] << 8)) << 16) >> 16) - 7;
          const curY = (((obj[0x12] | (obj[0x13] << 8)) << 16) >> 16) - 7;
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

    const inBattle = this.isInActiveBattle();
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

  readPlayerTrainerId() {
    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    if (sb2Addr < 0x02000000 || sb2Addr > 0x0203F800) return 0;
    return this.readU32(sb2Addr + 0x0A);
  }

  /**
   * Lê os slots brutos de 100 bytes da Party atual (para formar Batalhas em Dupla Co-op).
   */
  readRawParty() {
    if (!this.bridge.isReady()) return { count: 0, trainerId: 0, slots: [] };
    const rawCount = this.readU8(this.offsets.partyCount);
    if (rawCount === 0 || rawCount > GEN3_MAX_PARTY) {
      return { count: 0, trainerId: this.readPlayerTrainerId(), slots: [] };
    }

    const slots = [];
    for (let i = 0; i < rawCount; i++) {
      const addr = this.offsets.partyBase + i * GEN3_PARTY_SLOT_SIZE;
      const raw = this.bridge.readBytes(addr, GEN3_PARTY_SLOT_SIZE);
      if (!raw || raw.length < GEN3_PARTY_SLOT_SIZE) continue;
      const copy = new Uint8Array(raw);
      const parsed = this.parsePokemonStruct(copy, addr);
      if (!parsed) continue;
      slots.push({
        originalIndex: i,
        pid: parsed.pid,
        otId: parsed.otId,
        speciesId: parsed.speciesId,
        speciesName: parsed.speciesName,
        nickname: parsed.nickname,
        level: parsed.level,
        hp: parsed.hp,
        maxHp: parsed.maxHp,
        rawBytes: copy,
        rawBase64: bytesToBase64(copy)
      });
    }

    return {
      count: slots.length,
      trainerId: this.readPlayerTrainerId(),
      slots
    };
  }

  /**
   * Escreve uma Party completa (até 6 slots x 100 bytes) e atualiza gPlayerPartyCount na EWRAM.
   */
  writeRawParty(partyBytes600, count) {
    if (!this.bridge.isReady()) return false;
    const safeCount = Math.max(1, Math.min(GEN3_MAX_PARTY, Number(count) || 0));
    if (!partyBytes600 || partyBytes600.length < safeCount * GEN3_PARTY_SLOT_SIZE) return false;

    const fullBuf = new Uint8Array(GEN3_MAX_PARTY * GEN3_PARTY_SLOT_SIZE);
    fullBuf.set(partyBytes600.subarray(0, Math.min(fullBuf.length, partyBytes600.length)), 0);
    this.bridge.writeBytes(this.offsets.partyBase, fullBuf);
    this.bridge.writeBytes(this.offsets.partyCount, new Uint8Array([safeCount]));
    return true;
  }

  /**
   * Aplica no emulador do Parceiro os Pokémon atualizados pós-batalha (EXP, HP, nível, golpes, status).
   */
  applyPartnerBattleUpdates(partnerUpdates = []) {
    if (!this.bridge.isReady() || !Array.isArray(partnerUpdates) || partnerUpdates.length === 0) {
      return 0;
    }
    const rawCount = this.readU8(this.offsets.partyCount);
    if (rawCount === 0 || rawCount > GEN3_MAX_PARTY) return 0;

    const currentParty = this.readRawParty();
    let applied = 0;

    for (const upd of partnerUpdates) {
      const bytes = upd?.rawBytes instanceof Uint8Array
        ? upd.rawBytes
        : base64ToBytes(upd?.rawBase64 || '');
      if (!bytes || bytes.length < GEN3_PARTY_SLOT_SIZE) continue;
      // Garante integridade matemática do checksum Gen 3 antes de gravar na RAM
      const validated = this.parsePokemonStruct(bytes, 0);
      if (!validated) continue;

      let targetSlot = currentParty.slots.find((s) => s.pid === validated.pid);
      if (!targetSlot && Number.isInteger(upd.originalIndex) && upd.originalIndex >= 0 && upd.originalIndex < rawCount) {
        targetSlot = currentParty.slots.find((s) => s.originalIndex === upd.originalIndex);
      }
      if (!targetSlot) continue;

      const destAddr = this.offsets.partyBase + targetSlot.originalIndex * GEN3_PARTY_SLOT_SIZE;
      this.bridge.writeBytes(destAddr, bytes.subarray(0, GEN3_PARTY_SLOT_SIZE));
      applied++;
    }
    return applied;
  }

  /**
   * Lê as flags de treinadores derrotados e a máscara de 8 insígnias da SaveBlock1.
   */
  readStoryProgressFlags() {
    if (!this.bridge.isReady()) return null;
    const sb1Addr = this.readU32(this.offsets.saveBlock1Ptr);
    if (sb1Addr < 0x02000000 || sb1Addr > 0x0203F800) return null;

    const tRaw = this.bridge.readBytes(sb1Addr + this.offsets.trainerFlagsOffset, this.offsets.trainerFlagsLength);
    if (!tRaw || tRaw.length < this.offsets.trainerFlagsLength) return null;

    const startFlag = this.offsets.badgeFlagStart;
    const baseByte = this.offsets.flagsOffset + (startFlag >> 3);
    const bRaw = this.bridge.readBytes(sb1Addr + baseByte, 2);
    if (!bRaw || bRaw.length < 2) return null;

    const bits = bRaw[0] | (bRaw[1] << 8);
    const shift = startFlag & 7;
    const badgeMask = (bits >>> shift) & 0xff;

    // Ignora SaveBlock1 não inicializada / preenchida com 0xFF na tela título
    let allFF = true;
    for (let i = 0; i < tRaw.length; i++) {
      if (tRaw[i] !== 0xff) {
        allFF = false;
        break;
      }
    }
    if (allFF || (badgeMask === 0xff && tRaw.every((b) => b === 0xff))) {
      return null;
    }

    return {
      trainerFlags: new Uint8Array(tRaw),
      badgeMask
    };
  }

  /**
   * Grava flags mescladas (bitwise OR) de treinadores derrotados e insígnias na SaveBlock1.
   * Só grava fora de batalha para nunca interferir em scripts de batalha ativos.
   */
  writeStoryProgressFlags(trainerFlags, badgeMask) {
    if (!this.bridge.isReady()) return false;
    if (this.readU32(this.offsets.battleTypeFlags) !== 0) return false;
    const sb1Addr = this.readU32(this.offsets.saveBlock1Ptr);
    if (sb1Addr < 0x02000000 || sb1Addr > 0x0203F800) return false;

    const expectedLen = this.offsets.trainerFlagsLength;
    if (trainerFlags && trainerFlags.length >= expectedLen) {
      const cur = this.bridge.readBytes(sb1Addr + this.offsets.trainerFlagsOffset, expectedLen);
      if (cur && cur.length === expectedLen) {
        const merged = new Uint8Array(expectedLen);
        let dirty = false;
        for (let i = 0; i < expectedLen; i++) {
          merged[i] = (cur[i] | trainerFlags[i]) & 0xff;
          if (merged[i] !== cur[i]) dirty = true;
        }
        if (dirty) {
          this.bridge.writeBytes(sb1Addr + this.offsets.trainerFlagsOffset, merged);
        }
      }
    }

    const mask = (Number(badgeMask) || 0) & 0xff;
    if (mask > 0) {
      const startFlag = this.offsets.badgeFlagStart;
      const baseByte = this.offsets.flagsOffset + (startFlag >> 3);
      const bRaw = this.bridge.readBytes(sb1Addr + baseByte, 2);
      if (bRaw && bRaw.length >= 2) {
        const shift = startFlag & 7;
        const curBits = bRaw[0] | (bRaw[1] << 8);
        const nextBits = (curBits | (mask << shift)) & 0xffff;
        if (nextBits !== curBits) {
          this.bridge.writeBytes(sb1Addr + baseByte, new Uint8Array([nextBits & 0xff, (nextBits >>> 8) & 0xff]));
        }
      }
    }

    return true;
  }

  detectDoubleBattleTurn(trackerState) {
    if (!this.bridge.isReady()) return { detected: false, slot: -1 };
    const battleFlags = this.readU32(this.offsets.battleTypeFlags);
    if ((battleFlags & 0x0001) === 0) return { detected: false, slot: -1 };
    return detectDoubleBattleControllerTurn((addr) => this.readU32(addr), this.gameVersion, trackerState);
  }

  enforceFastText() {
    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    if (sb2Addr < 0x02000000 || sb2Addr > 0x0203F800 || (sb2Addr & 3) !== 0) return false;

    const battleOpt = this.readU8(sb2Addr + this.offsets.optionsBattleOffset);
    if ((battleOpt & 0xF0) !== 0) return false;

    const textOptAddr = sb2Addr + this.offsets.optionsTextSpeedOffset;
    const currentOpt = this.readU8(textOptAddr);
    const mask = this.offsets.optionsTextSpeedMask;
    const fast = this.offsets.optionsTextSpeedFast;
    const speed = currentOpt & mask;

    if (speed <= fast && speed !== fast) {
      const patched = (currentOpt & ~mask) | fast;
      this.bridge.writeBytes(textOptAddr, new Uint8Array([patched]));
      return true;
    }
    return false;
  }

  enforceSetMode(onViolation, { enforceContinuous = true } = {}) {
    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    if (sb2Addr < 0x02000000 || sb2Addr > 0x0203F800 || (sb2Addr & 3) !== 0) return false;

    const textOpt = this.readU8(sb2Addr + this.offsets.optionsTextSpeedOffset);
    const optionsAddr = sb2Addr + this.offsets.optionsBattleOffset;
    const currentOpt = this.readU8(optionsAddr);
    if ((textOpt & this.offsets.optionsTextSpeedMask) > this.offsets.optionsTextSpeedFast || (currentOpt & 0xF0) !== 0) {
      return false;
    }

    const mask = this.offsets.optionsBattleSetMask;
    const rawPartyCount = this.readU8(this.offsets.partyCount);
    const isPreStarterBoot = rawPartyCount === 0 || rawPartyCount > 6;

    if ((currentOpt & mask) === 0) {
      if (isPreStarterBoot) {
        const patched = currentOpt | mask;
        this.bridge.writeBytes(optionsAddr, new Uint8Array([patched]));
        this.appliedInitialSetDefault = true;
        return true;
      }
      if (enforceContinuous) {
        const patched = currentOpt | mask;
        this.bridge.writeBytes(optionsAddr, new Uint8Array([patched]));
        this.appliedInitialSetDefault = true;
        if (onViolation) {
          onViolation('Tentou ativar modo SHIFT — revertido automaticamente para SET na RAM.');
        }
        return true;
      }
      if (!this.appliedInitialSetDefault) {
        const patched = currentOpt | mask;
        this.bridge.writeBytes(optionsAddr, new Uint8Array([patched]));
        this.appliedInitialSetDefault = true;
        return true;
      }
      return false;
    }

    this.appliedInitialSetDefault = true;
    return false;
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

  /**
   * Libera automaticamente um Pokémon da Party (com compactação segura) ou da Box do PC.
   * Recusa zerar o último Pokémon da equipe para evitar travamento no emulador.
   */
  releasePokemon(routeId, pid = null) {
    if (!this.bridge.isReady()) {
      return { released: false, reason: 'NOT_READY' };
    }

    const rawCount = this.readU8(this.offsets.partyCount);
    const party = this.readParty();
    const partyIdx = party.findIndex((p) => (pid && p.pid === pid) || p.routeId === routeId);

    if (partyIdx >= 0) {
      const target = party[partyIdx];
      if (rawCount <= 1 || party.length <= 1) {
        return { released: false, reason: 'LAST_PARTY_MON', pokemon: target };
      }

      const slotIndex = Math.round((target.slotAddress - this.offsets.partyBase) / 100);
      if (slotIndex < 0 || slotIndex >= rawCount) {
        return { released: false, reason: 'INVALID_SLOT', pokemon: target };
      }

      for (let i = slotIndex; i < rawCount - 1; i++) {
        const nextBytes = this.bridge.readBytes(this.offsets.partyBase + (i + 1) * 100, 100);
        if (nextBytes && nextBytes.length === 100) {
          this.bridge.writeBytes(this.offsets.partyBase + i * 100, nextBytes);
        }
      }
      this.bridge.writeBytes(this.offsets.partyBase + (rawCount - 1) * 100, new Uint8Array(100));
      this.bridge.writeBytes(this.offsets.partyCount, new Uint8Array([rawCount - 1]));

      this.pendingReleasePids.delete(target.pid);
      this.knownPids.delete(target.pid);
      this.lastPartyHpSnapshot = this.lastPartyHpSnapshot.filter((p) => p.pid !== target.pid);
      return { released: true, location: 'PARTY', pokemon: target };
    }

    const boxed = this.readPcBoxes();
    const boxTarget = boxed.find((p) => (pid && p.pid === pid) || p.routeId === routeId);
    if (boxTarget && boxTarget.slotAddress) {
      this.bridge.writeBytes(boxTarget.slotAddress, new Uint8Array(80));
      this.pendingReleasePids.delete(boxTarget.pid);
      this.knownPids.delete(boxTarget.pid);
      return { released: true, location: 'PC', pokemon: boxTarget };
    }

    return { released: false, reason: 'NOT_FOUND' };
  }

  /**
   * Determina se há uma batalha ATIVA neste exato instante.
   * gBattleTypeFlags NÃO é zerado pelo jogo após o fim do combate — por isso também
   * validamos gBattleOutcome === 0 e gMain.inBattle (quando a IWRAM real está localizada).
   */
  isInActiveBattle(rawBattleFlags = null) {
    const battleFlags = rawBattleFlags !== null ? rawBattleFlags : this.readU32(this.offsets.battleTypeFlags);
    if (battleFlags === 0) return false;

    if (this.offsets.battleOutcome) {
      const outcome = this.readU8(this.offsets.battleOutcome);
      if (outcome !== 0) return false;
    }

    if (this.offsets.mainInBattle && !this.isRomHack && this.bridge?.cachedIwramBase !== null && this.bridge?.cachedIwramBase !== undefined) {
      const mainFlags = this.readU8(this.offsets.mainInBattle);
      if ((mainFlags & 0x02) === 0) return false;
    }

    return true;
  }

  auditBattleItems(party, inBattle, onViolation, { currentRouteId = null } = {}) {
    // Nunca audita curas fora de batalha (Centro Pokémon, eventos de história, Poções no mapa)
    if (!inBattle) {
      this.lastBattleState = false;
      this._lastAuditRouteId = currentRouteId;
      this.lastPartyHpSnapshot = party.map((m) => ({
        pid: m.pid,
        hp: m.hp,
        maxHp: m.maxHp || 0,
        heldItem: m.heldItem || 0
      }));
      return;
    }

    // Troca de mapa (ex.: entrar no Centro Pokémon / teleporte) reinicia a referência de HP
    const routeChanged =
      currentRouteId !== null &&
      this._lastAuditRouteId !== null &&
      currentRouteId !== this._lastAuditRouteId;

    if (this.lastBattleState && !routeChanged && this.lastPartyHpSnapshot.length > 0) {
      let revivedCount = 0;
      let fullHealedCount = 0;
      for (const mon of party) {
        const prev = this.lastPartyHpSnapshot.find((p) => p.pid === mon.pid);
        if (!prev) continue;
        if (prev.hp === 0 && mon.hp > 0) revivedCount++;
        if (mon.maxHp > 0 && prev.hp < mon.maxHp && mon.hp === mon.maxHp && (mon.hp - prev.hp) >= 1) {
          fullHealedCount++;
        }
      }

      // Centro Pokémon / cura de história cura múltiplos Pokémon para HP cheio ou revive equipe inteira
      const isCenterOrScriptedHeal = revivedCount >= 1 && fullHealedCount >= 1 || fullHealedCount >= 2;
      if (!isCenterOrScriptedHeal) {
        for (const mon of party) {
          const prev = this.lastPartyHpSnapshot.find((p) => p.pid === mon.pid);
          if (prev && prev.hp > 0 && mon.hp > prev.hp && (mon.hp - prev.hp) >= 15) {
            if (isAllowedHeldItemHeal(prev, mon)) {
              continue;
            }
            if (onViolation) {
              onViolation(
                `Possível uso de item da mochila em batalha em ${mon.nickname || mon.speciesName} (HP ${prev.hp} → ${mon.hp}). Held items são permitidos.`
              );
            }
          }
        }
      }
    }

    this.lastBattleState = true;
    this._lastAuditRouteId = currentRouteId;
    this.lastPartyHpSnapshot = party.map((m) => ({
      pid: m.pid,
      hp: m.hp,
      maxHp: m.maxHp || 0,
      heldItem: m.heldItem || 0
    }));
  }

  tick(activeRules = {}, callbacks = {}) {
    if (!this.bridge.isReady()) return null;

    this.enforceFastText();
    this.enforceSetMode(callbacks?.onViolation, {
      enforceContinuous: activeRules?.forceSetMode !== false
    });

    const battleFlags = this.readU32(this.offsets.battleTypeFlags);
    const inBattle = this.isInActiveBattle(battleFlags);
    const isDoubleBattle = inBattle && (battleFlags & 0x0001) !== 0;
    const party = this.readParty();
    const currentRouteId = this.readCurrentRouteId();

    // Se a party está vazia (tela título / transição), apenas aguarda e limpa snapshots de batalha
    if (party.length === 0) {
      this.lastBattleState = false;
      this.lastPartyHpSnapshot = [];
      return { inBattle: false, isDoubleBattle: false, party: [], currentRouteId };
    }

    if (activeRules.noItemsInBattle) {
      this.auditBattleItems(party, inBattle, callbacks.onViolation, { currentRouteId });
    } else {
      this.lastBattleState = inBattle;
      this._lastAuditRouteId = currentRouteId;
      this.lastPartyHpSnapshot = party.map((m) => ({
        pid: m.pid,
        hp: m.hp,
        maxHp: m.maxHp || 0,
        heldItem: m.heldItem || 0
      }));
    }

    const hasLivingMon = party.some((m) => Number(m?.hp) > 0);
    if (hasLivingMon) {
      this.battleDefeatTriggered = false;
      if (inBattle) {
        this.hadLivingPartyInBattle = true;
      } else {
        this.hadLivingPartyInBattle = false;
      }
    } else if (this.hadLivingPartyInBattle && !this.battleDefeatTriggered && isPartyWiped(party)) {
      this.battleDefeatTriggered = true;
      this.hadLivingPartyInBattle = false;
      if (callbacks.onBattleDefeat) {
        callbacks.onBattleDefeat({ party, currentRouteId, inBattle });
      }
    }

    // Varre o PC a cada 5 ticks (~3.75s) para capturar envios à Box e Releases sem pesar no frame
    this.pcScanCounter = (this.pcScanCounter + 1) % 5;
    const shouldScanPc = this.pcScanCounter === 0 && (party.length >= 6 || this.pendingReleasePids.size > 0);
    const boxedMons = shouldScanPc ? this.readPcBoxes() : [];

    const activePids = new Set();

    for (const mon of party) {
      // Ignora Pokémon temporários do parceiro injetados para Batalha em Dupla Co-op
      if (this.injectedPartnerPids.has(mon.pid)) {
        continue;
      }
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
      isDoubleBattle,
      party,
      currentRouteId
    };
  }
}
