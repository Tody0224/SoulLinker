import { decodeGbaString, encodeGbaString, getSpeciesName, getNationalDexId } from '../data/routes-gen3.js';
import {
  getLevelCapInfo,
  getSpeciesGrowthRate,
  expForLevel,
  diffBagInventories
} from '../data/gen3-progression.js';

export const GEN3_OFFSETS = {
  emerald: {
    partyCount: 0x020244E9,
    partyBase: 0x020244EC,        // 6 slots x 100 bytes
    battleTypeFlags: 0x02022FEC,  // != 0 indica batalha configurada
    battleOutcome: 0x0202433A,    // 0 enquanto em batalha; != 0 após encerrar
    saveBlock1Ptr: 0x03005D8C,
    saveBlock2Ptr: 0x03005D90,
    pokemonStoragePtr: 0x03005D94,
    optionsOffset: 0x15,          // SaveBlock2 + 0x15, Bit 1 (0x02): 0 = SHIFT, 1 = SET
    optionsBattleStyleMask: 0x02,
    encryptionKeyOffset: 0xAC,    // SaveBlock2 + 0xAC (u32)
    itemsPocketOffset: 0x0560,    // SaveBlock1 + 0x0560 (30 slots x 4 bytes)
    itemsPocketSlots: 30,
    keyItemsPocketOffset: 0x05D8, // SaveBlock1 + 0x05D8 (30 slots x 4 bytes)
    keyItemsPocketSlots: 30,
    pokeBallPocketOffset: 0x0650, // SaveBlock1 + 0x0650 (16 slots x 4 bytes)
    pokeBallPocketSlots: 16,
    tmCasePocketOffset: 0x0690,   // SaveBlock1 + 0x0690 (64 slots x 4 bytes)
    tmCasePocketSlots: 64,
    berriesPocketOffset: 0x0790,  // SaveBlock1 + 0x0790 (46 slots x 4 bytes)
    berriesPocketSlots: 46,
    flagsBaseOffset: 0x1270,      // SaveBlock1 + 0x1270
    badgeFlagStart: 0x0867,       // 8 insígnias: 0x0867..0x086E
    pokedexFlagOffset: 0x137C,    // SaveBlock1 + 0x1270 + (0x861 >> 3)
    pokedexFlagMask: 0x02
  },
  firered: {
    partyCount: 0x02024029,
    partyBase: 0x02024284,        // 6 slots x 100 bytes
    battleTypeFlags: 0x02022B4C,  // != 0 indica batalha configurada
    battleOutcome: 0x02023E8A,    // 0 enquanto em batalha; != 0 após encerrar
    saveBlock1Ptr: 0x03005008,
    saveBlock2Ptr: 0x0300500C,
    pokemonStoragePtr: 0x03005010,
    optionsOffset: 0x15,          // SaveBlock2 + 0x15, Bit 1 (0x02): 0 = SHIFT, 1 = SET
    optionsBattleStyleMask: 0x02,
    encryptionKeyOffset: 0x0F20,  // SaveBlock2 + 0x0F20 (u32)
    itemsPocketOffset: 0x0310,    // SaveBlock1 + 0x0310 (42 slots x 4 bytes)
    itemsPocketSlots: 42,
    keyItemsPocketOffset: 0x03B8, // SaveBlock1 + 0x03B8 (30 slots x 4 bytes)
    keyItemsPocketSlots: 30,
    pokeBallPocketOffset: 0x0430, // SaveBlock1 + 0x0430 (13 slots x 4 bytes)
    pokeBallPocketSlots: 13,
    tmCasePocketOffset: 0x0464,   // SaveBlock1 + 0x0464 (58 slots x 4 bytes)
    tmCasePocketSlots: 58,
    berriesPocketOffset: 0x054C,  // SaveBlock1 + 0x054C (43 slots x 4 bytes)
    berriesPocketSlots: 43,
    flagsBaseOffset: 0x0EE0,      // SaveBlock1 + 0x0EE0
    badgeFlagStart: 0x0820,       // 8 insígnias: 0x0820..0x0827
    pokedexFlagOffset: 0x0FE5,    // SaveBlock1 + 0x0EE0 + (0x829 >> 3)
    pokedexFlagMask: 0x02
  }
};

const SUBSTRUCTURE_ORDERS = [
  'GAEM', 'GAME', 'GEAM', 'GEMA', 'GMAE', 'GMEA',
  'AGEM', 'AGME', 'AEGM', 'AEMG', 'AMGE', 'AMEG',
  'EGAM', 'EGMA', 'EAGM', 'EAMG', 'EMGA', 'EMAG',
  'MGAE', 'MGEA', 'MAGE', 'MAEG', 'MEGA', 'MEAG'
];

/**
 * Trava o XP de um slot de 100 bytes da 3ª Geração diretamente no teto `capLevel`,
 * recalculando o checksum de 16 bits e re-criptografando a subestrutura Growth com segurança.
 */
export function clampPokemonStructXp(rawSlotBytes, capLevel) {
  if (!rawSlotBytes || rawSlotBytes.length < 100) return { clamped: false };
  const cap = Math.max(1, Math.min(100, Math.floor(Number(capLevel) || 100)));

  const copy = new Uint8Array(rawSlotBytes.slice(0, 100));
  const view = new DataView(copy.buffer);

  const pid = view.getUint32(0x00, true);
  const otId = view.getUint32(0x04, true);
  if (pid === 0 && otId === 0) return { clamped: false };

  const miscFlags = copy[0x13];
  if ((miscFlags & 0x01) !== 0) return { clamped: false }; // Bad Egg

  const storedChecksum = view.getUint16(0x1C, true);
  const key = (pid ^ otId) >>> 0;
  const decrypted = new Uint8Array(48);
  const decView = new DataView(decrypted.buffer);

  let computedChecksum = 0;
  for (let i = 0; i < 48; i += 4) {
    const encWord = view.getUint32(0x20 + i, true);
    const decWord = (encWord ^ key) >>> 0;
    decView.setUint32(i, decWord, true);
    computedChecksum = (computedChecksum + (decWord & 0xFFFF) + ((decWord >>> 16) & 0xFFFF)) & 0xFFFF;
  }

  if (computedChecksum !== storedChecksum) return { clamped: false };

  const order = SUBSTRUCTURE_ORDERS[pid % 24];
  const growthIndex = order.indexOf('G') * 12;
  const miscIndex = order.indexOf('M') * 12;

  const rawSpeciesId = decView.getUint16(growthIndex + 0x00, true);
  const speciesId = getNationalDexId(rawSpeciesId);
  if (!speciesId) return { clamped: false };

  const ivEggAbility = decView.getUint32(miscIndex + 0x04, true);
  if (((ivEggAbility >>> 30) & 0x01) === 1) return { clamped: false };

  const level = copy[0x54];
  const currentExp = decView.getUint32(growthIndex + 0x04, true);
  const growthRate = getSpeciesGrowthRate(speciesId);
  const capExp = expForLevel(growthRate, cap);

  if ((level >= cap && currentExp > capExp) || level > cap) {
    decView.setUint32(growthIndex + 0x04, capExp, true);

    let newChecksum = 0;
    for (let i = 0; i < 48; i += 2) {
      newChecksum = (newChecksum + decView.getUint16(i, true)) & 0xFFFF;
    }

    view.setUint16(0x1C, newChecksum, true);
    for (let i = 0; i < 48; i += 4) {
      const decWord = decView.getUint32(i, true);
      view.setUint32(0x20 + i, (decWord ^ key) >>> 0, true);
    }

    const newLevel = Math.min(level, cap);
    copy[0x54] = newLevel;

    return {
      clamped: true,
      bytes: copy,
      checksum: newChecksum,
      previousLevel: level,
      previousExp: currentExp,
      newLevel,
      newExp: capExp
    };
  }

  return { clamped: false };
}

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
    this.hasEnforcedSetOnce = false;
    this.hasUnlockedPokeballs = false;
    this.hasFishingRod = false;

    this.lastBadgesCount = null;
    this.bagBaselineCaptured = false;
    this.lastBagCounts = new Map();
    this.reportedCapKeys = new Set();
    this.reportedShinyPids = new Set();
  }

  setGameVersion(version) {
    this.gameVersion = version;
    this.offsets = GEN3_OFFSETS[version] || GEN3_OFFSETS.emerald;
  }

  getEffectiveOffsets() {
    const base = this.offsets;
    const layout = this.bridge?.detectedLayout;
    if (layout && layout.countOff !== undefined && layout.partyOff !== undefined) {
      return {
        ...base,
        partyCount: 0x02000000 + layout.countOff,
        partyBase: 0x02000000 + layout.partyOff
      };
    }
    return base;
  }

  resetTracking() {
    this.knownPids.clear();
    this.lastBattleState = false;
    this.lastPartyHpSnapshot = [];
    this.pendingReleasePids.clear();
    this.hasEnforcedSetOnce = false;
    this.hasUnlockedPokeballs = false;
    this.hasFishingRod = false;
    this.lastBadgesCount = null;
    this.bagBaselineCaptured = false;
    this.lastBagCounts = new Map();
    this.reportedCapKeys.clear();
    this.reportedShinyPids.clear();
  }

  readU32(addr) {
    const b = this.bridge.readBytes(addr, 4);
    if (!b || b.length < 4) return null;
    return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  }

  readU8(addr) {
    const b = this.bridge.readBytes(addr, 1);
    return b && b.length >= 1 ? b[0] : null;
  }

  readFlag(sb1Addr, flagId) {
    if (!sb1Addr || this.offsets.flagsBaseOffset === undefined) return false;
    const byteAddr = sb1Addr + this.offsets.flagsBaseOffset + (flagId >> 3);
    const val = this.readU8(byteAddr);
    if (val === null) return false;
    return (val & (1 << (flagId & 7))) !== 0;
  }

  readBadgesCount() {
    const sb1Addr = this.readU32(this.offsets.saveBlock1Ptr);
    if (!sb1Addr || sb1Addr < 0x02000000 || sb1Addr > 0x0203F000) return null;

    const startFlag = this.offsets.badgeFlagStart;
    if (!startFlag) return 0;

    let count = 0;
    for (let i = 0; i < 8; i++) {
      if (this.readFlag(sb1Addr, startFlag + i)) {
        count++;
      }
    }
    return count;
  }

  parsePokemonStruct(bytes, slotAddress = 0) {
    if (!bytes || bytes.length < 80) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    const pid = view.getUint32(0x00, true);
    const otId = view.getUint32(0x04, true);
    if (pid === 0 && otId === 0) return null;

    const miscFlags = bytes[0x13];
    const isBadEgg = (miscFlags & 0x01) !== 0;
    if (isBadEgg) return null;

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

    const rawSpeciesId = decView.getUint16(growthIndex + 0x00, true);
    if (rawSpeciesId === 0 || (rawSpeciesId >= 252 && rawSpeciesId <= 276) || rawSpeciesId > 411) return null;
    const speciesId = getNationalDexId(rawSpeciesId);
    if (!speciesId) return null;

    const exp = decView.getUint32(growthIndex + 0x04, true);

    // Ignora ovos ainda não chocados
    const ivEggAbility = decView.getUint32(miscIndex + 0x04, true);
    const isEgg = ((ivEggAbility >>> 30) & 0x01) === 1;
    if (isEgg) return null;

    const metLocation = decrypted[miscIndex + 0x01];

    const shinyVal = ((pid >>> 16) ^ (pid & 0xFFFF) ^ (otId >>> 16) ^ (otId & 0xFFFF)) >>> 0;
    const isShiny = shinyVal < 8;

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
      rawSpeciesId,
      speciesName: getSpeciesName(speciesId),
      nickname,
      routeId: metLocation,
      exp,
      isShiny,
      level,
      hp,
      maxHp,
      statusCondition
    };
  }

  readParty() {
    const offsets = this.getEffectiveOffsets();
    const rawCount = this.readU8(offsets.partyCount);
    if (rawCount === null || rawCount === 0 || rawCount > 6) return [];

    const party = [];
    for (let i = 0; i < rawCount; i++) {
      const addr = offsets.partyBase + i * 100;
      const raw = this.bridge.readBytes(addr, 100);
      const mon = this.parsePokemonStruct(raw, addr);
      if (mon) {
        party.push(mon);
      }
    }
    return party;
  }

  readPcBoxes() {
    const storagePtr = this.readU32(this.offsets.pokemonStoragePtr);
    if (!storagePtr || storagePtr < 0x02000000 || storagePtr > 0x0203F000) return [];

    const totalSlots = 14 * 30;
    const totalBytes = totalSlots * 80;
    const rawStorage = this.bridge.readBytes(storagePtr + 4, totalBytes);
    if (!rawStorage || rawStorage.length < totalBytes) return [];

    const boxed = [];
    for (let i = 0; i < totalSlots; i++) {
      const off = i * 80;
      if (
        (rawStorage[off] | rawStorage[off + 1] | rawStorage[off + 2] | rawStorage[off + 3] |
         rawStorage[off + 4] | rawStorage[off + 5] | rawStorage[off + 6] | rawStorage[off + 7]) === 0
      ) {
        continue;
      }
      const slice = rawStorage.subarray(off, off + 80);
      const mon = this.parsePokemonStruct(slice, storagePtr + 4 + off);
      if (mon) {
        boxed.push(mon);
      }
    }
    return boxed;
  }

  enforceSetMode(onViolation) {
    if (this.bridge.mode === 'WASM' && (this.bridge.cachedEwramBase === null || this.bridge.cachedIwramBase === null)) {
      return;
    }

    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    if (!sb2Addr || sb2Addr < 0x02000000 || sb2Addr > 0x0203F000) return;

    const optionsAddr = sb2Addr + this.offsets.optionsOffset;
    const currentOpt = this.readU8(optionsAddr);
    if (currentOpt === null) return;

    const mask = this.offsets.optionsBattleStyleMask || 0x02;
    if ((currentOpt & mask) === 0) {
      const patched = currentOpt | mask;
      const wrote = this.bridge.writeBytes(optionsAddr, new Uint8Array([patched]));
      if (wrote) {
        if (this.hasEnforcedSetOnce && onViolation) {
          onViolation('Tentou ativar modo SHIFT — revertido automaticamente para SET na RAM.');
        }
        this.hasEnforcedSetOnce = true;
      }
    } else {
      this.hasEnforcedSetOnce = true;
    }
  }

  enforceLevelCap(party, capInfo, lockXpInRam, callbacks = {}) {
    if (!capInfo || !Array.isArray(party) || party.length === 0) return false;
    let lockedAny = false;

    for (const mon of party) {
      if (!mon.slotAddress) continue;

      if (lockXpInRam) {
        const raw = this.bridge.readBytes(mon.slotAddress, 100);
        const res = clampPokemonStructXp(raw, capInfo.cap);
        if (res.clamped) {
          // Atualiza checksum (0x1C..0x1D), subestruturas criptografadas (0x20..0x4F) e nível (0x54)
          const wroteHeader = this.bridge.writeBytes(mon.slotAddress + 0x1C, res.bytes.slice(0x1C, 0x50));
          const wroteLevel = this.bridge.writeBytes(mon.slotAddress + 0x54, new Uint8Array([res.newLevel]));
          if (wroteHeader && wroteLevel) {
            mon.level = res.newLevel;
            mon.exp = res.newExp;
            lockedAny = true;

            const notifyKey = `lock:${mon.pid}:${capInfo.cap}`;
            if (!this.reportedCapKeys.has(notifyKey) && callbacks.onLevelCapLocked) {
              this.reportedCapKeys.add(notifyKey);
              callbacks.onLevelCapLocked(mon, capInfo, res);
            }
          }
        }
      } else if (mon.level > capInfo.cap) {
        const warnKey = `warn:${mon.pid}:${mon.level}:${capInfo.cap}`;
        if (!this.reportedCapKeys.has(warnKey) && callbacks.onLevelCapExceeded) {
          this.reportedCapKeys.add(warnKey);
          callbacks.onLevelCapExceeded(mon, capInfo);
        }
      }
    }
    return lockedAny;
  }

  scanBagItems(notifyAllItems, onItemGained) {
    const sb1Addr = this.readU32(this.offsets.saveBlock1Ptr);
    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    if (!sb1Addr || sb1Addr < 0x02000000 || sb1Addr > 0x0203F000) return;
    if (!sb2Addr || sb2Addr < 0x02000000 || sb2Addr > 0x0203F000) return;

    const encKey = this.readU32(sb2Addr + this.offsets.encryptionKeyOffset) ?? 0;
    const encKey16 = encKey & 0xFFFF;

    const pockets = [
      { offset: this.offsets.itemsPocketOffset, slots: this.offsets.itemsPocketSlots },
      { offset: this.offsets.keyItemsPocketOffset, slots: this.offsets.keyItemsPocketSlots },
      { offset: this.offsets.pokeBallPocketOffset, slots: this.offsets.pokeBallPocketSlots },
      { offset: this.offsets.tmCasePocketOffset, slots: this.offsets.tmCasePocketSlots },
      { offset: this.offsets.berriesPocketOffset, slots: this.offsets.berriesPocketSlots }
    ].filter((p) => p.offset && p.slots);

    const counts = new Map();
    for (const p of pockets) {
      const bytes = this.bridge.readBytes(sb1Addr + p.offset, p.slots * 4);
      if (!bytes || bytes.length < p.slots * 4) continue;
      for (let i = 0; i < p.slots * 4; i += 4) {
        const itemId = bytes[i] | (bytes[i + 1] << 8);
        if (itemId <= 0 || itemId > 400) continue;
        const rawQty = bytes[i + 2] | (bytes[i + 3] << 8);
        const qty = (rawQty ^ encKey16) & 0xFFFF;
        if (qty >= 1 && qty <= 999) {
          counts.set(itemId, (counts.get(itemId) || 0) + qty);
        }
      }
    }

    if (!this.bagBaselineCaptured) {
      this.bagBaselineCaptured = true;
      this.lastBagCounts = counts;
      return;
    }

    if (counts.size === 0 && this.lastBagCounts.size > 0) {
      // Transição transitória de memória: evita falsos positivos
      return;
    }

    const gained = diffBagInventories(this.lastBagCounts, counts, notifyAllItems);
    this.lastBagCounts = counts;

    if (onItemGained) {
      for (const evt of gained) {
        onItemGained(evt);
      }
    }
  }

  injectSyncedNickname(routeId, pid, nickname) {
    const matchTarget = (list) =>
      list.find((p) => {
        if (pid && p.pid === pid) return true;
        if (p.routeId === routeId) return true;
        if (this.gameVersion === 'emerald' && routeId === 16 && p.routeId === 0 && p.speciesId >= 252 && p.speciesId <= 260) {
          return true;
        }
        return false;
      });

    let target = matchTarget(this.readParty());
    if (!target) {
      target = matchTarget(this.readPcBoxes());
    }
    if (!target || !target.slotAddress) return false;

    const encoded = encodeGbaString(nickname, 10);
    const wrote = this.bridge.writeBytes(target.slotAddress + 0x08, encoded);
    if (wrote) {
      const normalized = decodeGbaString(encoded);
      const prev = this.knownPids.get(target.pid);
      if (prev) {
        prev.nickname = normalized;
      }
    }
    return wrote;
  }

  auditBattleItems(party, inBattle, onViolation) {
    if (inBattle && this.lastBattleState) {
      let healedAnyCount = 0;
      const singleHealCandidates = [];

      for (const mon of party) {
        const prev = this.lastPartyHpSnapshot.find((p) => p.pid === mon.pid);
        if (!prev) continue;
        if (mon.hp > prev.hp) {
          healedAnyCount++;
          if (prev.hp > 0 && (mon.hp - prev.hp) >= 15) {
            singleHealCandidates.push({ mon, prev });
          }
        }
      }

      if (healedAnyCount === 1 && singleHealCandidates.length === 1) {
        const { mon, prev } = singleHealCandidates[0];
        if (onViolation) {
          onViolation(
            `Possível uso de item de cura em batalha em ${mon.nickname || mon.speciesName} (HP ${prev.hp} → ${mon.hp}).`
          );
        }
      }
    }
    this.lastBattleState = inBattle;
    this.lastPartyHpSnapshot = party.map((m) => ({ pid: m.pid, hp: m.hp }));
  }

  checkPokeballAccess(party, boxedMons = []) {
    if (this.hasUnlockedPokeballs) return true;
    if (this.bridge.mode === 'SANDBOX') {
      this.hasUnlockedPokeballs = true;
      return true;
    }

    if (party.length >= 2 || boxedMons.length >= 1) {
      this.hasUnlockedPokeballs = true;
      return true;
    }

    const sb1Addr = this.readU32(this.offsets.saveBlock1Ptr);
    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    const validSb1 = sb1Addr && sb1Addr >= 0x02000000 && sb1Addr <= 0x0203F000;
    const validSb2 = sb2Addr && sb2Addr >= 0x02000000 && sb2Addr <= 0x0203F000;

    if (!validSb1 || !validSb2) {
      if (this.bridge.detectedLayout?.dynamic && party.length >= 1) {
        this.hasUnlockedPokeballs = true;
        return true;
      }
      return false;
    }

    const encKey = this.readU32(sb2Addr + this.offsets.encryptionKeyOffset) ?? 0;
    const encKey16 = encKey & 0xFFFF;
    const slots = this.offsets.pokeBallPocketSlots || 16;
    const pocketBytes = this.bridge.readBytes(sb1Addr + this.offsets.pokeBallPocketOffset, slots * 4);
    if (pocketBytes && pocketBytes.length >= slots * 4) {
      for (let i = 0; i < slots * 4; i += 4) {
        const itemId = pocketBytes[i] | (pocketBytes[i + 1] << 8);
        const rawQty = pocketBytes[i + 2] | (pocketBytes[i + 3] << 8);
        const qty = (rawQty ^ encKey16) & 0xFFFF;
        if (itemId >= 1 && itemId <= 12 && ((qty >= 1 && qty <= 999) || (rawQty >= 1 && rawQty <= 999))) {
          this.hasUnlockedPokeballs = true;
          return true;
        }
      }
    }

    const dexFlagByte = this.readU8(sb1Addr + this.offsets.pokedexFlagOffset);
    if (dexFlagByte !== null && (dexFlagByte & this.offsets.pokedexFlagMask) !== 0) {
      this.hasUnlockedPokeballs = true;
      return true;
    }

    return false;
  }

  checkFishingRodAccess(party = [], boxedMons = []) {
    if (this.hasFishingRod) return true;

    const sb1Addr = this.readU32(this.offsets.saveBlock1Ptr);
    const sb2Addr = this.readU32(this.offsets.saveBlock2Ptr);
    const validSb1 = sb1Addr && sb1Addr >= 0x02000000 && sb1Addr <= 0x0203F000;
    const validSb2 = sb2Addr && sb2Addr >= 0x02000000 && sb2Addr <= 0x0203F000;

    if (validSb1 && validSb2 && this.offsets.keyItemsPocketOffset) {
      const encKey = this.readU32(sb2Addr + this.offsets.encryptionKeyOffset) ?? 0;
      const encKey16 = encKey & 0xFFFF;
      const slots = this.offsets.keyItemsPocketSlots || 30;
      const pocketBytes = this.bridge.readBytes(sb1Addr + this.offsets.keyItemsPocketOffset, slots * 4);
      if (pocketBytes && pocketBytes.length >= slots * 4) {
        for (let i = 0; i < slots * 4; i += 4) {
          const itemId = pocketBytes[i] | (pocketBytes[i + 1] << 8);
          const rawQty = pocketBytes[i + 2] | (pocketBytes[i + 3] << 8);
          const qty = (rawQty ^ encKey16) & 0xFFFF;
          // Gen 3 Key Items: 262 = Old Rod, 263 = Good Rod, 264 = Super Rod
          if (itemId >= 262 && itemId <= 264 && ((qty >= 1 && qty <= 999) || (rawQty >= 1 && rawQty <= 999))) {
            this.hasFishingRod = true;
            return true;
          }
        }
      }
    }

    const rodSpecies = new Set([72, 118, 129, 318, 320, 339, 341, 349, 370]);
    if ([...party, ...boxedMons].some((m) => rodSpecies.has(m.speciesId))) {
      this.hasFishingRod = true;
      return true;
    }

    return false;
  }

  tick(activeRules, callbacks = {}) {
    if (!this.bridge.isReady()) return null;

    const battleFlags = this.readU32(this.offsets.battleTypeFlags);
    const battleOutcome = this.offsets.battleOutcome ? this.readU8(this.offsets.battleOutcome) : null;
    const inBattle =
      battleFlags !== null &&
      battleFlags !== 0 &&
      (battleOutcome === null || battleOutcome === 0);
    const party = this.readParty();

    if (party.length === 0) {
      const fallbackCap = getLevelCapInfo(this.gameVersion, 0);
      return {
        inBattle: false,
        party: [],
        badgesCount: this.lastBadgesCount ?? 0,
        levelCapInfo: fallbackCap,
        pokeballsUnlocked: this.hasUnlockedPokeballs,
        hasFishingRod: this.hasFishingRod
      };
    }

    if (activeRules.forceSetMode) {
      this.enforceSetMode(callbacks.onViolation);
    }

    // Monitoramento de Insígnias & Level Cap dinâmico
    const badgesRead = this.readBadgesCount();
    const effectiveBadges = badgesRead !== null ? badgesRead : (this.lastBadgesCount ?? 0);
    const levelCapInfo = getLevelCapInfo(this.gameVersion, effectiveBadges);

    if (badgesRead !== null) {
      if (this.lastBadgesCount !== null && badgesRead > this.lastBadgesCount && callbacks.onBadgeEarned) {
        callbacks.onBadgeEarned(badgesRead, levelCapInfo);
      }
      this.lastBadgesCount = badgesRead;
    }

    // Bloqueio / auditoria do Level Cap na RAM
    this.enforceLevelCap(party, levelCapInfo, Boolean(activeRules.enforceLevelCap), callbacks);

    // Monitoramento da Mochila em tempo real (itens novos)
    this.scanBagItems(Boolean(activeRules.notifyAllItems), callbacks.onItemGained);

    // Varre o PC a cada 3 ticks (1.5s) para capturar envios diretos para a Box
    this.pcScanCounter = (this.pcScanCounter + 1) % 3;
    const boxedMons = this.pcScanCounter === 0 ? this.readPcBoxes() : [];
    const hasFishingRod = this.checkFishingRodAccess(party, boxedMons);

    const pokeballsUnlocked = this.checkPokeballAccess(party, boxedMons);
    if (!pokeballsUnlocked) {
      return {
        inBattle,
        party,
        badgesCount: effectiveBadges,
        levelCapInfo,
        pokeballsUnlocked: false,
        hasFishingRod
      };
    }

    if (activeRules.noItemsInBattle) {
      this.auditBattleItems(party, inBattle, callbacks.onViolation);
    }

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

        if (mon.isShiny && !this.reportedShinyPids.has(mon.pid)) {
          this.reportedShinyPids.add(mon.pid);
          if (callbacks.onShinyFound) {
            callbacks.onShinyFound(mon);
          }
        }

        if (callbacks.onNewCapture) {
          callbacks.onNewCapture(mon);
        }
      } else {
        prev.location = 'PARTY';
        if (mon.speciesId !== prev.speciesId && callbacks.onPokemonEvolved) {
          callbacks.onPokemonEvolved({
            fromSpeciesId: prev.speciesId,
            fromSpeciesName: prev.speciesName,
            mon
          });
        }
        if (mon.nickname !== prev.nickname && callbacks.onNicknameChanged) {
          callbacks.onNicknameChanged(mon);
        }

        if (prev.hp > 0 && mon.hp === 0 && callbacks.onPokemonFainted) {
          this.pendingReleasePids.add(mon.pid);
          callbacks.onPokemonFainted(mon);
        }

        prev.speciesId = mon.speciesId;
        prev.speciesName = mon.speciesName;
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

        if (mon.isShiny && !this.reportedShinyPids.has(mon.pid)) {
          this.reportedShinyPids.add(mon.pid);
          if (callbacks.onShinyFound) {
            callbacks.onShinyFound(mon);
          }
        }

        if (callbacks.onNewCapture) {
          callbacks.onNewCapture(mon);
        }
      } else {
        prev.location = 'PC';
      }
    }

    if (this.pcScanCounter === 0) {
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
      badgesCount: effectiveBadges,
      levelCapInfo,
      pokeballsUnlocked: true,
      hasFishingRod
    };
  }
}
