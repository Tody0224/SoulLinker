/**
 * Monitor automático de memória RAM para Nintendo DS — Pokémon 5ª Geração
 * (Black, White, Black 2, White 2) sobre o heap WebAssembly do DeSmuME.
 *
 * Recursos:
 *  - Decodificação oficial da estrutura PK5 (220 bytes na Party / 136 bytes nas Boxes do PC)
 *    com descriptografia LCG (checksum / PID), des-embaralhamento dos 4 blocos (A/B/C/D)
 *    e validação criptográfica do checksum de 16 bits.
 *  - Localização rápida e independente de idioma/região da estrutura PokeParty na RAM do DS
 *    (com orçamento de tempo por tick para nunca travar o frame).
 *  - Detecção automática de capturas (Party + PC), apelidos, desmaios (HP -> 0),
 *    derrota total (wipe), insígnias e rota atual em Unova.
 */

import { getGen5SpeciesName } from '../data/routes-gen5.js';

export const PK5_PARTY_SIZE = 220;
export const PK5_BOX_SIZE = 136;
export const GEN5_OPTIONS_OFFSET = 0x1b200;
export const GEN5_OPT_TEXT_SPEED_MASK = 0x000f;
export const GEN5_OPT_TEXT_SPEED_FAST = 0x0002;
export const GEN5_OPT_BATTLE_STYLE_SET = 0x0040;

const BLOCK_ORDERS = [
  'ABCD', 'ABDC', 'ACBD', 'ACDB', 'ADBC', 'ADCB',
  'BACD', 'BADC', 'BCAD', 'BCDA', 'BDAC', 'BDCA',
  'CABD', 'CADB', 'CBAD', 'CBDA', 'CDAB', 'CDBA',
  'DABC', 'DACB', 'DBAC', 'DBCA', 'DCAB', 'DCBA'
];

// Mapeamento oficial de Met Location ID (Gen 5) -> ID da rota em BW_ROUTES (routes-gen5.js)
export const GEN5_LOC_TO_BW_ROUTE = {
  4: 5001,   // Nuvema Town (Inicial)
  14: 5002,  // Route 1
  15: 5003,  // Route 2
  32: 5004,  // Dreamyard
  16: 5005,  // Route 3
  53: 5006,  // Wellspring Cave
  33: 5007,  // Pinwheel Forest
  17: 5009,  // Route 4
  34: 5010,  // Desert Resort
  35: 5011,  // Relic Castle
  29: 5012,  // Route 16
  61: 5013,  // Lostlorn Forest
  18: 5014,  // Route 5
  47: 5015,  // Driftveil Drawbridge
  36: 5016,  // Cold Storage
  19: 5017,  // Route 6
  37: 5018,  // Chargestone Cave
  54: 5019,  // Mistralton Cave
  20: 5020,  // Route 7
  57: 5021,  // Celestial Tower
  38: 5022,  // Twist Mountain
  9: 5023,   // Icirrus City
  39: 5024,  // Dragonspiral Tower
  58: 5025,  // Moor of Icirrus
  21: 5026,  // Route 8
  22: 5027,  // Route 9
  23: 5028,  // Route 10
  40: 5029,  // Victory Road (BW)
  30: 5030,  // Route 17
  31: 5030,  // Route 18
  24: 5031,  // Route 11
  48: 5032,  // Village Bridge
  25: 5033,  // Route 12
  11: 5034,  // Undella Town
  46: 5034,  // Undella Bay
  26: 5035,  // Route 13
  42: 5036,  // Giant Chasm
  27: 5037,  // Route 14
  62: 5038,  // Abundant Shrine
  28: 5039   // Route 15
};

// Mapeamento oficial de Met Location ID (Gen 5) -> ID da rota em B2W2_ROUTES (routes-gen5.js)
export const GEN5_LOC_TO_B2W2_ROUTE = {
  117: 5101, // Aspertia City (Inicial)
  122: 5102, // Route 19
  123: 5103, // Route 20
  128: 5104, // Floccesy Ranch
  129: 5105, // Virbank Complex
  119: 5105, // Virbank City (complexo)
  127: 5106, // Castelia Sewers
  6: 5107,   // Castelia City (Parque)
  17: 5108,  // Route 4
  34: 5109,  // Desert Resort
  35: 5110,  // Relic Castle
  134: 5111, // Relic Passage
  29: 5112,  // Route 16
  61: 5113,  // Lostlorn Forest
  18: 5114,  // Route 5
  47: 5115,  // Driftveil Drawbridge
  7: 5116,   // Driftveil City (Gift)
  19: 5117,  // Route 6
  54: 5118,  // Mistralton Cave
  37: 5119,  // Chargestone Cave
  20: 5120,  // Route 7
  57: 5121,  // Celestial Tower
  130: 5122, // Reversal Mountain
  131: 5123, // Strange House
  11: 5124,  // Undella Town
  46: 5124,  // Undella Bay
  26: 5125,  // Route 13
  27: 5126,  // Route 14
  62: 5127,  // Abundant Shrine
  25: 5128,  // Route 12
  48: 5129,  // Village Bridge
  24: 5130,  // Route 11
  22: 5131,  // Route 9
  136: 5132, // Seaside Cave
  124: 5133, // Route 21
  125: 5134, // Route 22
  42: 5135,  // Giant Chasm
  126: 5136, // Route 23
  132: 5137, // Victory Road (B2W2)
  40: 5137   // Victory Road fallback
};

// Mapeamento de Zone IDs internos de overworld (BW / B2W2) -> Route ID
const GEN5_ZONE_TO_BW_ROUTE = {
  4: 5001, 5: 5001, 6: 5001, 7: 5001, 8: 5001, // Nuvema Town / Lab
  315: 5002, // Route 1
  316: 5003, // Route 2
  142: 5004, 143: 5004, // Dreamyard
  317: 5005, // Route 3
  152: 5006, 153: 5006, // Wellspring Cave
  146: 5007, 147: 5008, // Pinwheel Forest Exterior / Interior
  318: 5009, // Route 4
  156: 5010, 157: 5010, // Desert Resort
  158: 5011, 159: 5011, // Relic Castle
  330: 5012, // Route 16
  192: 5013, // Lostlorn Forest
  319: 5014, // Route 5
  197: 5015, // Driftveil Drawbridge
  165: 5016, 166: 5016, // Cold Storage
  320: 5017, // Route 6
  168: 5018, 169: 5018, 170: 5018, // Chargestone Cave
  171: 5019, 172: 5019, // Mistralton Cave
  321: 5020, // Route 7
  174: 5021, 175: 5021, // Celestial Tower
  179: 5022, 180: 5022, // Twist Mountain
  95: 5023,  // Icirrus City
  185: 5024, 186: 5024, // Dragonspiral Tower
  195: 5025, // Moor of Icirrus
  322: 5026, // Route 8
  323: 5027, // Route 9
  324: 5028, // Route 10
  189: 5029, 190: 5029, // Victory Road
  331: 5030, 332: 5030, // Route 17/18
  325: 5031, // Route 11
  203: 5032, // Village Bridge
  326: 5033, // Route 12
  112: 5034, 196: 5034, // Undella Town / Bay
  327: 5035, // Route 13
  193: 5036, 194: 5036, // Giant Chasm
  328: 5037, // Route 14
  191: 5038, // Abundant Shrine
  329: 5039  // Route 15
};

const GEN5_ZONE_TO_B2W2_ROUTE = {
  427: 5101, 428: 5101, 429: 5101, 430: 5101, // Aspertia City
  442: 5102, // Route 19
  443: 5103, // Route 20
  446: 5104, // Floccesy Ranch
  453: 5105, // Virbank Complex
  454: 5106, // Castelia Sewers
  34: 5107, 455: 5107, // Castelia City / Park
  318: 5108, // Route 4
  156: 5109, 157: 5109, // Desert Resort
  158: 5110, 159: 5110, // Relic Castle
  456: 5111, 457: 5111, // Relic Passage
  330: 5112, // Route 16
  192: 5113, // Lostlorn Forest
  319: 5114, // Route 5
  197: 5115, // Driftveil Drawbridge
  69: 5116,  // Driftveil City
  320: 5117, // Route 6
  171: 5118, 172: 5118, // Mistralton Cave
  168: 5119, 169: 5119, // Chargestone Cave
  321: 5120, // Route 7
  174: 5121, 175: 5121, // Celestial Tower
  465: 5122, 466: 5122, // Reversal Mountain
  468: 5123, // Strange House
  112: 5124, 196: 5124, // Undella Town / Bay
  327: 5125, // Route 13
  328: 5126, // Route 14
  191: 5127, // Abundant Shrine
  326: 5128, // Route 12
  203: 5129, // Village Bridge
  325: 5130, // Route 11
  323: 5131, // Route 9
  475: 5132, // Seaside Cave
  444: 5133, // Route 21
  445: 5134, // Route 22
  193: 5135, 194: 5135, // Giant Chasm
  447: 5136, // Route 23
  480: 5137, 481: 5137 // Victory Road
};

export function mapGen5LocationToRouteId(gameVersion, metLocation) {
  const loc = Number(metLocation) || 0;
  const isB2W2 = String(gameVersion || '').toLowerCase() === 'b2w2';
  const primary = isB2W2 ? GEN5_LOC_TO_B2W2_ROUTE : GEN5_LOC_TO_BW_ROUTE;
  const fallback = isB2W2 ? GEN5_LOC_TO_BW_ROUTE : GEN5_LOC_TO_B2W2_ROUTE;
  if (primary[loc] !== undefined) return primary[loc];
  if (fallback[loc] !== undefined) return fallback[loc];
  return isB2W2 ? 5101 : 5001;
}

export function mapGen5ZoneToRouteId(gameVersion, zoneId) {
  const z = Number(zoneId);
  if (!Number.isInteger(z) || z <= 0) return null;
  const isB2W2 = String(gameVersion || '').toLowerCase() === 'b2w2';
  const map = isB2W2 ? GEN5_ZONE_TO_B2W2_ROUTE : GEN5_ZONE_TO_BW_ROUTE;
  return map[z] ?? null;
}

function readU16(bytes, off) {
  return bytes[off] | (bytes[off + 1] << 8);
}

function readU32(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}

function lcgNext(seed) {
  return (Math.imul(seed, 0x41c64e6d) + 0x6073) >>> 0;
}

/**
 * Decodifica uma string UTF-16LE terminada por 0xFFFF da 5ª Geração.
 */
export function decodeGen5String(bytes, offset, maxChars = 11) {
  let out = '';
  for (let i = 0; i < maxChars; i++) {
    const pos = offset + i * 2;
    if (pos + 1 >= bytes.length) break;
    const code = readU16(bytes, pos);
    if (code === 0xffff || code === 0x0000) break;
    if (code >= 0x20 && code <= 0xfff0) {
      out += String.fromCharCode(code);
    }
  }
  return out.trim();
}

/**
 * Valida e decodifica um Pokémon Gen 5 (PK5: 220 bytes na Party ou 136 bytes no PC).
 * Retorna `null` se o checksum ou os campos estruturais não forem válidos.
 */
export function parsePk5Struct(bytes, offset = 0, byteLen = PK5_PARTY_SIZE, gameVersion = 'bw') {
  if (!bytes || offset < 0 || byteLen < PK5_BOX_SIZE || offset + byteLen > bytes.length) {
    return null;
  }

  const pid = readU32(bytes, offset);
  const sanity = readU16(bytes, offset + 4);
  const storedChecksum = readU16(bytes, offset + 6);

  if (sanity !== 0) return null;
  if (pid === 0 && storedChecksum === 0) return null;

  // Descriptografa os 128 bytes (4 blocos de 32 bytes) com LCG semeado pelo checksum
  const dec = new Uint8Array(128);
  let seed = storedChecksum >>> 0;
  let computedChecksum = 0;

  for (let i = 0; i < 128; i += 2) {
    seed = lcgNext(seed);
    const encWord = readU16(bytes, offset + 8 + i);
    const decWord = (encWord ^ (seed >>> 16)) & 0xffff;
    dec[i] = decWord & 0xff;
    dec[i + 1] = (decWord >>> 8) & 0xff;
    computedChecksum = (computedChecksum + decWord) & 0xffff;
  }

  if (computedChecksum !== storedChecksum) return null;

  const orderIdx = ((pid >>> 13) & 0x1f) % 24;
  const order = BLOCK_ORDERS[orderIdx];
  const offA = order.indexOf('A') * 32;
  const offB = order.indexOf('B') * 32;
  const offC = order.indexOf('C') * 32;
  const offD = order.indexOf('D') * 32;

  const speciesId = readU16(dec, offA + 0x00);
  if (speciesId < 1 || speciesId > 649) return null;

  const heldItem = readU16(dec, offA + 0x02);
  const otId = readU32(dec, offA + 0x04);
  const iv32 = readU32(dec, offB + 0x10);
  const isEgg = ((iv32 >>> 30) & 1) === 1;
  if (isEgg) return null;

  const nickname = decodeGen5String(dec, offC + 0x00, 11);
  const metLocation = readU16(dec, offD + 0x18);
  const speciesName = getGen5SpeciesName(speciesId);

  let level = 1;
  let hp = 1;
  let maxHp = 1;
  let statusCondition = 0;

  if (byteLen >= PK5_PARTY_SIZE) {
    // Descriptografa os primeiros 10 bytes das Battle Stats (0x88..0x91) com LCG semeado pelo PID
    let bSeed = pid >>> 0;
    const stats = new Uint16Array(5);
    for (let w = 0; w < 5; w++) {
      bSeed = lcgNext(bSeed);
      stats[w] = (readU16(bytes, offset + 0x88 + w * 2) ^ (bSeed >>> 16)) & 0xffff;
    }
    statusCondition = (stats[0] | (stats[1] << 16)) >>> 0;
    level = stats[2] & 0xff;
    hp = stats[3];
    maxHp = stats[4];

    if (level < 1 || level > 100) return null;
    if (maxHp < 1 || maxHp > 999 || hp > maxHp) return null;
  }

  return {
    pid,
    otId,
    slotAddress: offset,
    speciesId,
    speciesName,
    nickname: nickname || speciesName,
    heldItem,
    metLocation,
    routeId: mapGen5LocationToRouteId(gameVersion, metLocation),
    level,
    hp,
    maxHp,
    statusCondition
  };
}

/**
 * Criptografa uma estrutura PK5 válida (helper útil para testes unitários e validação).
 */
export function buildEncryptedPk5Bytes({
  pid = 0x12345678,
  speciesId = 495,
  heldItem = 0,
  otId = 0x00010001,
  nickname = 'Snivy',
  metLocation = 4,
  level = 5,
  hp = 20,
  maxHp = 20,
  isEgg = false,
  partySize = PK5_PARTY_SIZE
} = {}) {
  const out = new Uint8Array(partySize);
  const view = new DataView(out.buffer);
  view.setUint32(0, pid >>> 0, true);
  view.setUint16(4, 0, true);

  const blockA = new Uint8Array(32);
  const viewA = new DataView(blockA.buffer);
  viewA.setUint16(0x00, speciesId, true);
  viewA.setUint16(0x02, heldItem, true);
  viewA.setUint32(0x04, otId >>> 0, true);

  const blockB = new Uint8Array(32);
  const viewB = new DataView(blockB.buffer);
  viewB.setUint32(0x10, isEgg ? (1 << 30) : 0, true);

  const blockC = new Uint8Array(32);
  const viewC = new DataView(blockC.buffer);
  const cleanNick = String(nickname || '').slice(0, 10);
  for (let i = 0; i < cleanNick.length; i++) {
    viewC.setUint16(i * 2, cleanNick.charCodeAt(i), true);
  }
  viewC.setUint16(cleanNick.length * 2, 0xffff, true);

  const blockD = new Uint8Array(32);
  const viewD = new DataView(blockD.buffer);
  viewD.setUint16(0x18, metLocation, true);

  const order = BLOCK_ORDERS[((pid >>> 13) & 0x1f) % 24];
  const map = { A: blockA, B: blockB, C: blockC, D: blockD };
  const plain = new Uint8Array(128);
  for (let i = 0; i < 4; i++) {
    plain.set(map[order[i]], i * 32);
  }

  let checksum = 0;
  for (let i = 0; i < 128; i += 2) {
    checksum = (checksum + (plain[i] | (plain[i + 1] << 8))) & 0xffff;
  }
  view.setUint16(6, checksum, true);

  let seed = checksum >>> 0;
  for (let i = 0; i < 128; i += 2) {
    seed = lcgNext(seed);
    const decWord = plain[i] | (plain[i + 1] << 8);
    const encWord = (decWord ^ (seed >>> 16)) & 0xffff;
    view.setUint16(8 + i, encWord, true);
  }

  if (partySize >= PK5_PARTY_SIZE) {
    const stats = [0, 0, level & 0xff, hp & 0xffff, maxHp & 0xffff];
    let bSeed = pid >>> 0;
    for (let w = 0; w < 5; w++) {
      bSeed = lcgNext(bSeed);
      view.setUint16(0x88 + w * 2, (stats[w] ^ (bSeed >>> 16)) & 0xffff, true);
    }
  }

  return out;
}

/**
 * Varre uma fatia do heap WASM do DeSmuME (pulando o buffer da ROM) em busca da
 * estrutura PokeParty ativa: { u32 maxCapacity(=6), u32 count(1..6), PK5[6] }.
 */
export function scanGen5PartyInHeap(
  heap,
  {
    gameVersion = 'bw',
    skipStart = -1,
    skipEnd = -1,
    startCursor = 8,
    budgetMs = 3.5
  } = {}
) {
  if (!heap || heap.length < 8 + PK5_PARTY_SIZE * 6) {
    return { found: null, nextCursor: 8 };
  }

  const maxAddr = heap.length - PK5_PARTY_SIZE * 6;
  let addr = Math.max(8, startCursor & ~3);
  if (addr > maxAddr) addr = 8;

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let steps = 0;

  while (addr <= maxAddr) {
    if (skipStart >= 0 && skipEnd > skipStart && addr >= skipStart && addr < skipEnd) {
      addr = (skipEnd + 3) & ~3;
      continue;
    }

    // Assinatura ultrarrápida O(1): maxCapacity === 6, count in 1..6, sanity === 0, pid !== 0
    if (
      heap[addr - 8] === 6 &&
      heap[addr - 7] === 0 &&
      heap[addr - 6] === 0 &&
      heap[addr - 5] === 0
    ) {
      const count = readU32(heap, addr - 4);
      if (count >= 1 && count <= 6 && heap[addr + 4] === 0 && heap[addr + 5] === 0) {
        const pid = readU32(heap, addr);
        if (pid !== 0) {
          const slot0 = parsePk5Struct(heap, addr, PK5_PARTY_SIZE, gameVersion);
          if (slot0) {
            let valid = true;
            if (count >= 2) {
              const slot1 = parsePk5Struct(heap, addr + PK5_PARTY_SIZE, PK5_PARTY_SIZE, gameVersion);
              if (!slot1) valid = false;
            }
            if (valid && count < 6) {
              const emptyOff = addr + count * PK5_PARTY_SIZE;
              if (readU32(heap, emptyOff) !== 0 || readU16(heap, emptyOff + 6) !== 0) {
                valid = false;
              }
            }
            if (valid) {
              return { found: { partyAddr: addr, count }, nextCursor: 8 };
            }
          }
        }
      }
    }

    addr += 4;
    steps++;
    if ((steps & 8191) === 0 && budgetMs > 0) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - t0 >= budgetMs) {
        return { found: null, nextCursor: addr };
      }
    }
  }

  return { found: null, nextCursor: 8 };
}

export class Gen5MemoryMonitor {
  constructor(bridge, gameVersion = 'bw') {
    this.bridge = bridge;
    this.gameVersion = gameVersion;
    this.cachedPartyAddr = null;
    this._scanCursor = 8;
    this.knownPids = new Map();
    this.hadLivingParty = false;
    this.battleDefeatTriggered = false;
    this.lastDetectedRouteId = null;
  }

  setGameVersion(version) {
    this.gameVersion = String(version || 'bw').toLowerCase() === 'b2w2' ? 'b2w2' : 'bw';
  }

  resetTracking() {
    this.cachedPartyAddr = null;
    this._scanCursor = 8;
    this.knownPids.clear();
    this.hadLivingParty = false;
    this.battleDefeatTriggered = false;
    this.lastDetectedRouteId = null;
  }

  _getHeapInfo() {
    if (!this.bridge || typeof this.bridge.getRamHeapInfo !== 'function') return null;
    return this.bridge.getRamHeapInfo();
  }

  _isCachedPartyValid(heap) {
    const addr = this.cachedPartyAddr;
    if (addr === null || addr < 8 || addr + PK5_PARTY_SIZE * 6 > heap.length) return false;
    if (readU32(heap, addr - 8) !== 6) return false;
    const count = readU32(heap, addr - 4);
    if (count < 1 || count > 6) return false;
    return Boolean(parsePk5Struct(heap, addr, PK5_PARTY_SIZE, this.gameVersion));
  }

  readParty() {
    const info = this._getHeapInfo();
    if (!info || !info.heap) return [];
    const { heap, romStart, romEnd } = info;

    if (!this._isCachedPartyValid(heap)) {
      this.cachedPartyAddr = null;
      const res = scanGen5PartyInHeap(heap, {
        gameVersion: this.gameVersion,
        skipStart: romStart,
        skipEnd: romEnd,
        startCursor: this._scanCursor,
        budgetMs: 3.5
      });
      this._scanCursor = res.nextCursor;
      if (res.found) {
        this.cachedPartyAddr = res.found.partyAddr;
      } else {
        return [];
      }
    }

    const addr = this.cachedPartyAddr;
    const count = readU32(heap, addr - 4);
    if (count < 1 || count > 6) return [];

    const party = [];
    for (let i = 0; i < count; i++) {
      const mon = parsePk5Struct(heap, addr + i * PK5_PARTY_SIZE, PK5_PARTY_SIZE, this.gameVersion);
      if (mon) party.push(mon);
    }
    return party;
  }

  /**
   * Valida se `saveBase` aponta para o SaveData real da Gen 5 na RAM e aplica opções padrão:
   * Text Speed = FAST (2) e Battle Style = SET (1), mantendo Battle Scene ON, Stereo e Save Before IR.
   */
  enforceDefaultOptions({ forceSetMode = true, fastText = true } = {}) {
    const info = this._getHeapInfo();
    if (!info?.heap || this.cachedPartyAddr === null) return false;
    const { heap } = info;
    const saveBase = this.cachedPartyAddr - 8 - 0x18e00;
    if (saveBase < 0 || saveBase + GEN5_OPTIONS_OFFSET + 4 > heap.length) return false;

    // Pré-validação estrita do SaveData para nunca alterar RAM não relacionada
    if (heap[saveBase] > 23) return false; // currentBox em 0..23
    const lang = heap[saveBase + 0x19418];
    const gender = heap[saveBase + 0x19421];
    if (lang < 1 || lang > 8 || gender > 1) return false;

    const optAddr = saveBase + GEN5_OPTIONS_OFFSET;
    const current = readU16(heap, optAddr);
    const speed = current & GEN5_OPT_TEXT_SPEED_MASK;
    const sound = (current >>> 4) & 0x03;
    if (speed > 2 || sound > 1 || (current & 0xf000) !== 0) return false;

    let patched = current;
    if (fastText && speed !== GEN5_OPT_TEXT_SPEED_FAST) {
      patched = (patched & ~GEN5_OPT_TEXT_SPEED_MASK) | GEN5_OPT_TEXT_SPEED_FAST;
    }
    if (forceSetMode && (patched & GEN5_OPT_BATTLE_STYLE_SET) === 0) {
      patched |= GEN5_OPT_BATTLE_STYLE_SET;
    }

    if (patched !== current) {
      heap[optAddr] = patched & 0xff;
      heap[optAddr + 1] = (patched >>> 8) & 0xff;
      return true;
    }
    return false;
  }

  /**
   * Tenta ler a contagem de insígnias (0..8) e a zona/rota atual a partir do SaveData adjacente na RAM.
   */
  readZoneRouteAndBadges() {
    const info = this._getHeapInfo();
    if (!info?.heap || this.cachedPartyAddr === null) {
      return { currentRouteId: this.lastDetectedRouteId, badges: null };
    }
    const { heap } = info;
    const saveBase = this.cachedPartyAddr - 8 - 0x18e00;
    let badges = null;
    let currentRouteId = this.lastDetectedRouteId;

    if (saveBase >= 0 && saveBase + 0x22000 < heap.length && heap[saveBase] <= 23) {
      // Insígnias ficam no bloco Misc (+0x21100 em B2W2, +0x21200 em BW): +0x00 Money (u32), +0x04 Badges (u8)
      const miscOff = this.gameVersion === 'b2w2' ? 0x21100 : 0x21200;
      const money = readU32(heap, saveBase + miscOff);
      if (money <= 9999999) {
        const badgeByte = heap[saveBase + miscOff + 4];
        let bitCount = 0;
        for (let b = 0; b < 8; b++) {
          if ((badgeByte & (1 << b)) !== 0) bitCount++;
        }
        badges = bitCount;
      }

      // Zone ID no bloco PlayerPosition (+0x1F600 em BW e +0x1F600 / +0x1F900 em B2W2)
      const zoneOffsets = this.gameVersion === 'b2w2' ? [0x1f600, 0x1f900] : [0x1f600];
      for (const zOff of zoneOffsets) {
        const zoneId = readU16(heap, saveBase + zOff);
        const mapped = mapGen5ZoneToRouteId(this.gameVersion, zoneId);
        if (mapped !== null) {
          currentRouteId = mapped;
          this.lastDetectedRouteId = mapped;
          break;
        }
      }
    }

    return { currentRouteId, badges };
  }

  /**
   * Lê os Pokémon armazenados nas 24 Boxes do PC quando o SaveData adjacente está alinhado.
   */
  readPcBoxes() {
    const info = this._getHeapInfo();
    if (!info?.heap || this.cachedPartyAddr === null) return [];
    const { heap } = info;
    const saveBase = this.cachedPartyAddr - 8 - 0x18e00;
    if (saveBase < 0 || saveBase + 0x18400 > heap.length) return [];

    // Pré-validação: currentBox (offset 0x00000) deve estar em 0..23
    const currentBox = heap[saveBase];
    if (currentBox > 23) return [];

    const boxed = [];
    const boxStart = saveBase + 0x00400;
    const totalBoxes = 24;
    for (let b = 0; b < totalBoxes; b++) {
      const boxBase = boxStart + b * 0x1000;
      if (boxBase + 30 * PK5_BOX_SIZE > heap.length) break;
      for (let s = 0; s < 30; s++) {
        const off = boxBase + s * PK5_BOX_SIZE;
        if (heap[off + 4] !== 0 || heap[off + 5] !== 0) continue;
        if (readU32(heap, off) === 0 && readU16(heap, off + 6) === 0) continue;
        const mon = parsePk5Struct(heap, off, PK5_BOX_SIZE, this.gameVersion);
        if (mon) boxed.push(mon);
      }
    }
    return boxed;
  }

  tick(callbacks = {}, rules = {}) {
    if (!this.bridge || !this.bridge.isReady()) return null;

    const party = this.readParty();
    if (party.length === 0) {
      return { party: [], currentRouteId: this.lastDetectedRouteId, badges: null };
    }

    this.enforceDefaultOptions({
      forceSetMode: rules?.forceSetMode !== false,
      fastText: true
    });

    const { currentRouteId: zoneRouteId, badges } = this.readZoneRouteAndBadges();
    let currentRouteId = zoneRouteId;

    const hasLivingMon = party.some((m) => m.hp > 0);
    if (hasLivingMon) {
      this.hadLivingParty = true;
      this.battleDefeatTriggered = false;
    } else if (this.hadLivingParty && !this.battleDefeatTriggered) {
      this.battleDefeatTriggered = true;
      this.hadLivingParty = false;
      callbacks.onBattleDefeat?.({ party, currentRouteId });
    }

    for (const mon of party) {
      const prev = this.knownPids.get(mon.pid);
      if (!prev) {
        this.knownPids.set(mon.pid, {
          routeId: mon.routeId,
          hp: mon.hp,
          speciesId: mon.speciesId,
          speciesName: mon.speciesName,
          nickname: mon.nickname
        });
        if (mon.routeId) {
          this.lastDetectedRouteId = mon.routeId;
          if (currentRouteId === null) currentRouteId = mon.routeId;
        }
        callbacks.onNewCapture?.(mon);
      } else {
        if (mon.nickname !== prev.nickname) {
          callbacks.onNicknameChanged?.(mon);
        }
        if (prev.hp > 0 && mon.hp === 0) {
          callbacks.onPokemonFainted?.(mon);
        }
        prev.hp = mon.hp;
        prev.nickname = mon.nickname;
      }
    }

    // Se a party estiver cheia (6 Pokémon), verifica PC Boxes para novas capturas enviadas à Box
    if (party.length >= 6) {
      const boxed = this.readPcBoxes();
      for (const mon of boxed) {
        if (!this.knownPids.has(mon.pid)) {
          this.knownPids.set(mon.pid, {
            routeId: mon.routeId,
            hp: mon.maxHp,
            speciesId: mon.speciesId,
            speciesName: mon.speciesName,
            nickname: mon.nickname
          });
          if (mon.routeId) {
            this.lastDetectedRouteId = mon.routeId;
            if (currentRouteId === null) currentRouteId = mon.routeId;
          }
          callbacks.onNewCapture?.(mon);
        }
      }
    }

    return {
      party,
      currentRouteId,
      badges
    };
  }
}
