// Randomizer determinístico 100% no navegador para ROMs GBA de 3ª Geração (Emerald / FireRed / LeafGreen)
// Não envia ROMs ao servidor: aplica o patch em memória com base na Seed compartilhada da sala.

export const DEFAULT_RANDOMIZER_CONFIG = {
  enabled: false,
  seed: '',
  wild: true,
  starters: true,
  trainers: true,
  items: false,
  abilities: false,
  moves: false,
  fixImpossibleEvos: true
};

// Todas as 386 espécies válidas em índices internos da 3ª Geração (1..251 e 277..411)
export const VALID_GEN3_SPECIES = (() => {
  const list = [];
  for (let i = 1; i <= 251; i++) list.push(i);
  for (let i = 277; i <= 411; i++) list.push(i);
  return list;
})();

const VALID_SPECIES_SET = new Set(VALID_GEN3_SPECIES);

// Pool seguro de itens randomizáveis para itens no chão (exclui Key Items, HMs e itens vazios)
const RANDOMIZABLE_FIELD_ITEMS = (() => {
  const pool = [
    1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, // Poké Balls (incl. Master Ball rara)
    13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, // Cura / Revive
    34, 35, 36, 37, // Ether / Elixir
    63, 64, 65, 66, 67, 68, 69, 70, 71, // Vitaminas / Rare Candy / PP Up
    80, 81, 83, 84, // Repels / Escape Rope
    93, 94, 95, 96, 97, 98, // Pedras de Evolução
    111, 112, 113, // Star Piece, Nugget, Heart Scale
    179, 180, 181, 182, 183, 184, 186, 187, 189, 197, 198, 199, 200, 201, 218, 219 // Held items úteis
  ];
  for (let tm = 289; tm <= 338; tm++) {
    pool.push(tm); // TM01..TM50
  }
  return pool;
})();

const RANDOMIZABLE_ITEM_SET = new Set(RANDOMIZABLE_FIELD_ITEMS);

// Habilidades válidas da 3ª Geração (1..76), excluindo Wonder Guard (25) para evitar softlocks/imunidades quebradas
export const RANDOMIZABLE_ABILITIES = (() => {
  const list = [];
  for (let id = 1; id <= 76; id++) {
    if (id !== 25) list.push(id);
  }
  return list;
})();

// Golpes válidos da 3ª Geração (1..354), excluindo Struggle (165) e Sketch (166)
export const RANDOMIZABLE_MOVES = (() => {
  const list = [];
  for (let id = 1; id <= 354; id++) {
    if (id !== 165 && id !== 166) list.push(id);
  }
  return list;
})();

const LV1_UNSAFE_MOVES = new Set([120, 150, 153, 262]); // Selfdestruct, Splash, Explosion, Memento
const RANDOMIZABLE_LV1_MOVES = RANDOMIZABLE_MOVES.filter((id) => !LV1_UNSAFE_MOVES.has(id));

export function fnv1a32(str) {
  let h = 0x811c9dc5;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seedInt) {
  let a = seedInt >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function readU16(bytes, off) {
  if (off < 0 || off + 2 > bytes.length) return 0;
  return bytes[off] | (bytes[off + 1] << 8);
}

function writeU16(bytes, off, val) {
  if (off < 0 || off + 2 > bytes.length) return;
  bytes[off] = val & 0xff;
  bytes[off + 1] = (val >>> 8) & 0xff;
}

function readU32(bytes, off) {
  if (off < 0 || off + 4 > bytes.length) return 0;
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}

function romPtrToOffset(ptr, romLength) {
  if (ptr < 0x08000000 || ptr >= 0x08000000 + romLength) return -1;
  return ptr - 0x08000000;
}

export function detectGen3Rom(bytes) {
  if (!bytes || bytes.length < 0x100) {
    return { supported: false, gameCode: '', title: '', family: 'unknown' };
  }
  const title = String.fromCharCode(...bytes.slice(0xa0, 0xac)).replace(/\0+$/, '').trim();
  const gameCode = String.fromCharCode(...bytes.slice(0xac, 0xb0)).replace(/\0+$/, '').trim();
  const revision = bytes[0xbc] || 0;

  let family = 'unknown';
  if (gameCode.startsWith('BPE')) family = 'emerald';
  else if (gameCode.startsWith('BPR') || gameCode.startsWith('BPG')) family = 'firered';

  return {
    supported: family === 'emerald' || family === 'firered',
    gameCode,
    title,
    revision,
    family
  };
}

function pickRandomSpecies(rng, excludeSet = null) {
  for (let tries = 0; tries < 20; tries++) {
    const candidate = VALID_GEN3_SPECIES[Math.floor(rng() * VALID_GEN3_SPECIES.length)];
    if (!excludeSet || !excludeSet.has(candidate)) return candidate;
  }
  return VALID_GEN3_SPECIES[Math.floor(rng() * VALID_GEN3_SPECIES.length)];
}

/**
 * Localiza gEvolutionTable validando a assinatura oficial das evoluções de Bulbasaur (1) e Charmander (4).
 */
export function findEvolutionTableOffset(bytes) {
  // Cada espécie tem 5 slots de 8 bytes = 40 bytes.
  // Espécie 1 (Bulbasaur) em base + 40: [method=4 (EVO_LEVEL), param=16, target=2, pad=0]
  // Espécie 2 (Ivysaur)   em base + 80: [method=4 (EVO_LEVEL), param=32, target=3, pad=0]
  // Espécie 4 (Charmander) em base + 160: [method=4 (EVO_LEVEL), param=16, target=5, pad=0]
  const minOffset = 0x1000;
  const maxOffset = bytes.length - 412 * 40;
  for (let i = minOffset; i <= maxOffset; i += 4) {
    // Checagem rápida no slot de Bulbasaur (base + 40)
    if (
      bytes[i + 40] === 4 && bytes[i + 41] === 0 &&
      bytes[i + 42] === 16 && bytes[i + 43] === 0 &&
      bytes[i + 44] === 2 && bytes[i + 45] === 0 &&
      bytes[i + 80] === 4 && bytes[i + 81] === 0 &&
      bytes[i + 82] === 32 && bytes[i + 83] === 0 &&
      bytes[i + 84] === 3 && bytes[i + 85] === 0 &&
      bytes[i + 160] === 4 && bytes[i + 161] === 0 &&
      bytes[i + 162] === 16 && bytes[i + 163] === 0 &&
      bytes[i + 164] === 5 && bytes[i + 165] === 0
    ) {
      return i;
    }
  }
  return -1;
}

export function patchImpossibleEvolutions(bytes) {
  const tableOff = findEvolutionTableOffset(bytes);
  if (tableOff < 0) return { ok: false, patchedCount: 0 };

  let patchedCount = 0;
  for (let species = 1; species <= 411; species++) {
    if (!VALID_SPECIES_SET.has(species)) continue;
    const speciesBase = tableOff + species * 40;
    let tradeItemSlotIndex = 0;

    for (let slot = 0; slot < 5; slot++) {
      const slotOff = speciesBase + slot * 8;
      const method = readU16(bytes, slotOff);
      const target = readU16(bytes, slotOff + 4);
      if (method === 0 || !VALID_SPECIES_SET.has(target)) continue;

      if (method === 5) {
        // EVO_TRADE -> EVO_LEVEL 36
        writeU16(bytes, slotOff, 4);
        writeU16(bytes, slotOff + 2, 36);
        patchedCount++;
      } else if (method === 6) {
        // EVO_TRADE_ITEM -> EVO_ITEM (Pedra) para múltiplos caminhos (ex: Clamperl) ou EVO_LEVEL 37
        if (species === 373) {
          // Clamperl -> Huntail (Water Stone 97) / Gorebyss (Sun Stone 93)
          writeU16(bytes, slotOff, 7); // EVO_ITEM
          writeU16(bytes, slotOff + 2, tradeItemSlotIndex === 0 ? 97 : 93);
        } else {
          writeU16(bytes, slotOff, 4); // EVO_LEVEL
          writeU16(bytes, slotOff + 2, 37);
        }
        tradeItemSlotIndex++;
        patchedCount++;
      }
    }
  }

  return { ok: patchedCount > 0, patchedCount };
}

function isValidWildSubTable(bytes, infoPtr, slotCount) {
  const infoOff = romPtrToOffset(infoPtr, bytes.length);
  if (infoOff < 0 || infoOff + 8 > bytes.length) return null;
  const monArrPtr = readU32(bytes, infoOff + 4);
  const monArrOff = romPtrToOffset(monArrPtr, bytes.length);
  if (monArrOff < 0 || monArrOff + slotCount * 4 > bytes.length) return null;
  if (monArrOff < 0x300000) return null;

  let nonZeroCount = 0;
  for (let s = 0; s < slotCount; s++) {
    const entryOff = monArrOff + s * 4;
    const minLvl = bytes[entryOff];
    const maxLvl = bytes[entryOff + 1];
    const sp = readU16(bytes, entryOff + 2);
    if (sp === 0 && minLvl === 0 && maxLvl === 0) continue;
    if (minLvl < 1 || minLvl > 100 || maxLvl < minLvl || maxLvl > 100) return null;
    if (!VALID_SPECIES_SET.has(sp)) return null;
    nonZeroCount++;
  }
  return nonZeroCount > 0 ? monArrOff : null;
}

export function findWildEncounterTables(bytes) {
  const limit = bytes.length - 20 * 15;
  let bestCollected = [];

  for (let i = 0x300000; i <= limit; i += 4) {
    if (bytes[i + 2] !== 0 || bytes[i + 3] !== 0) continue;
    const landPtr = readU32(bytes, i + 4);
    const waterPtr = readU32(bytes, i + 8);
    const rockPtr = readU32(bytes, i + 12);
    const fishPtr = readU32(bytes, i + 16);
    if (!landPtr && !waterPtr && !rockPtr && !fishPtr) continue;

    const checkHeader = (off) => {
      if (bytes[off] === 0xff && bytes[off + 1] === 0xff) return 'END';
      if (bytes[off + 2] !== 0 || bytes[off + 3] !== 0) return null;
      const lp = readU32(bytes, off + 4);
      const wp = readU32(bytes, off + 8);
      const rp = readU32(bytes, off + 12);
      const fp = readU32(bytes, off + 16);
      if (!lp && !wp && !rp && !fp) return null;

      const tables = [];
      if (lp) {
        const mo = isValidWildSubTable(bytes, lp, 12);
        if (mo === null) return null;
        tables.push({ off: mo, count: 12 });
      }
      if (wp) {
        const mo = isValidWildSubTable(bytes, wp, 5);
        if (mo === null) return null;
        tables.push({ off: mo, count: 5 });
      }
      if (rp) {
        const mo = isValidWildSubTable(bytes, rp, 5);
        if (mo === null) return null;
        tables.push({ off: mo, count: 5 });
      }
      if (fp) {
        const mo = isValidWildSubTable(bytes, fp, 10);
        if (mo === null) return null;
        tables.push({ off: mo, count: 10 });
      }
      return tables;
    };

    const collected = [];
    let cursor = i;
    let validHeaders = 0;

    while (cursor + 20 <= bytes.length && validHeaders < 350) {
      const res = checkHeader(cursor);
      if (res === 'END' || !res) break;
      collected.push(...res);
      validHeaders++;
      cursor += 20;
    }

    if (validHeaders >= 10 && collected.length > bestCollected.length) {
      bestCollected = collected;
      if (validHeaders >= 35) return bestCollected;
    }
    if (validHeaders > 1) {
      i += (validHeaders - 1) * 20;
    }
  }
  return bestCollected;
}

export function randomizeWildEncounters(bytes, rng) {
  const subTables = findWildEncounterTables(bytes);
  if (subTables.length === 0) return { ok: false, slotsPatched: 0 };

  let slotsPatched = 0;
  for (const tbl of subTables) {
    for (let s = 0; s < tbl.count; s++) {
      const spOff = tbl.off + s * 4 + 2;
      const curSp = readU16(bytes, spOff);
      if (!VALID_SPECIES_SET.has(curSp)) continue;
      const newSpecies = pickRandomSpecies(rng);
      writeU16(bytes, spOff, newSpecies);
      slotsPatched++;
    }
  }
  return { ok: slotsPatched > 0, slotsPatched };
}

export function randomizeStarters(bytes, family, rng) {
  const chosen = [];
  const used = new Set();
  for (let i = 0; i < 3; i++) {
    const sp = pickRandomSpecies(rng, used);
    used.add(sp);
    chosen.push(sp);
  }

  // Emerald: sStarterMon é u16[3] = [277 (Treecko), 280 (Torchic), 283 (Mudkip)]
  if (family === 'emerald') {
    for (let i = 0x1000; i <= bytes.length - 6; i += 2) {
      if (
        readU16(bytes, i) === 277 &&
        readU16(bytes, i + 2) === 280 &&
        readU16(bytes, i + 4) === 283
      ) {
        writeU16(bytes, i, chosen[0]);
        writeU16(bytes, i + 2, chosen[1]);
        writeU16(bytes, i + 4, chosen[2]);
        return { ok: true, starters: chosen };
      }
    }
  }

  // FireRed / LeafGreen: scripts do Laboratório do Prof. Oak usam setvar VAR_TEMP_1 (0x4001) / VAR_0x8003
  // antes de showmonpic/givemon, ou givemon direto (0x79 + u16 species + u8 level=5 + u16 item=0)
  if (family === 'firered') {
    let foundMask = 0;
    const starterMap = new Map([
      [1, { idx: 0, bit: 1 }],
      [4, { idx: 1, bit: 2 }],
      [7, { idx: 2, bit: 4 }]
    ]);

    // Tentativa 1: padrão oficial de FireRed/LeafGreen (setvar <varId>, 1/4/7 perto de showmonpic <varId>, 10, 3 ou givemon <varId>, 5, 0)
    for (let i = 0x1000; i <= bytes.length - 10; i++) {
      const isShowMonPicVar = bytes[i] === 0x75 && bytes[i + 3] === 0x0a && bytes[i + 4] === 0x03;
      const isGiveMonVar = bytes[i] === 0x79 && bytes[i + 3] === 0x05 && bytes[i + 4] === 0x00 && bytes[i + 5] === 0x00;
      if (!isShowMonPicVar && !isGiveMonVar) continue;
      const varId = readU16(bytes, i + 1);
      if (varId < 0x4000) continue;

      const winStart = Math.max(0x1000, i - 1536);
      const winEnd = Math.min(bytes.length - 5, i + 1536);
      const byIdx = [[], [], []];
      for (let k = winStart; k <= winEnd; k++) {
        if (bytes[k] === 0x16 && readU16(bytes, k + 1) === varId) {
          const sp = readU16(bytes, k + 3);
          const target = starterMap.get(sp);
          if (target) {
            byIdx[target.idx].push(k + 3);
          }
        }
      }
      if (byIdx[0].length > 0 && byIdx[1].length > 0 && byIdx[2].length > 0) {
        let bestTriplet = null;
        let bestSpan = Infinity;
        for (const a of byIdx[0]) {
          for (const b of byIdx[1]) {
            for (const c of byIdx[2]) {
              const span = Math.max(a, b, c) - Math.min(a, b, c);
              if (span <= 800 && span < bestSpan) {
                bestSpan = span;
                bestTriplet = [a, b, c];
              }
            }
          }
        }
        if (bestTriplet) {
          writeU16(bytes, bestTriplet[0], chosen[0]);
          writeU16(bytes, bestTriplet[1], chosen[1]);
          writeU16(bytes, bestTriplet[2], chosen[2]);
          return { ok: true, starters: chosen };
        }
      }
    }

    // Tentativa 2: fallback para givemon direto com espécies 1, 4, 7
    for (let i = 0x1000; i <= bytes.length - 15; i++) {
      if (bytes[i] === 0x79 && bytes[i + 3] === 0x05 && bytes[i + 4] === 0x00 && bytes[i + 5] === 0x00) {
        const sp = readU16(bytes, i + 1);
        const target = starterMap.get(sp);
        if (target) {
          writeU16(bytes, i + 1, chosen[target.idx]);
          foundMask |= target.bit;
        }
      }
    }
    if (foundMask === 7) {
      return { ok: true, starters: chosen };
    }
  }

  return { ok: false, starters: [] };
}

function validateTrainerEntry(bytes, off) {
  if (off + 40 > bytes.length) return null;
  const partyFlags = bytes[off];
  if (partyFlags > 3) return null;

  const partySize = bytes[off + 32];
  if (partySize < 1 || partySize > 6) return null;
  if (bytes[off + 33] !== 0 || bytes[off + 34] !== 0 || bytes[off + 35] !== 0) return null;

  const partyPtr = readU32(bytes, off + 36);
  const partyOff = romPtrToOffset(partyPtr, bytes.length);
  if (partyOff < 0) return null;

  const stride = (partyFlags & 1) ? 16 : 8;
  if (partyOff + partySize * stride > bytes.length) return null;

  for (let m = 0; m < partySize; m++) {
    const mOff = partyOff + m * stride;
    const iv = readU16(bytes, mOff);
    const lvl = bytes[mOff + 2];
    const sp = readU16(bytes, mOff + 4);
    if (iv > 255 || lvl < 1 || lvl > 100 || !VALID_SPECIES_SET.has(sp)) {
      return null;
    }
  }

  return { partyOff, partySize, stride, partyFlags };
}

export function findTrainerParties(bytes) {
  const limit = bytes.length - 40 * 30;
  let bestParties = [];

  for (let i = 0x1000; i <= limit; i += 4) {
    if (!validateTrainerEntry(bytes, i + 40)) continue;

    let validCount = 0;
    let emptyRun = 0;
    const parties = [];
    for (let t = 1; t <= 900 && i + (t + 1) * 40 <= bytes.length; t++) {
      const entryOff = i + t * 40;
      const partySize = bytes[entryOff + 32];
      if (partySize === 0) {
        emptyRun++;
        if (emptyRun > 45) break;
        continue;
      }
      emptyRun = 0;
      const parsed = validateTrainerEntry(bytes, entryOff);
      if (!parsed) break;
      validCount++;
      parties.push(parsed);
    }

    if (validCount >= 15 && parties.length > bestParties.length) {
      bestParties = parties;
      if (bestParties.length >= 120) return bestParties;
    }
  }
  return bestParties;
}

export function randomizeTrainers(bytes, rng) {
  const parties = findTrainerParties(bytes);
  if (parties.length === 0) return { ok: false, monsPatched: 0, trainersPatched: 0 };

  let monsPatched = 0;
  for (const p of parties) {
    for (let m = 0; m < p.partySize; m++) {
      const spOff = p.partyOff + m * p.stride + 4;
      writeU16(bytes, spOff, pickRandomSpecies(rng));
      monsPatched++;
    }
  }
  return { ok: monsPatched > 0, monsPatched, trainersPatched: parties.length };
}

export function randomizeFieldItems(bytes, rng) {
  // Script oficial Gen 3 de item no chão:
  // copyvarifnotzero 0x8000, itemId (1A 00 80 lo hi)
  // copyvarifnotzero 0x8001, qty    (1A 01 80 lo hi)
  // callstd STD_OBTAIN_ITEM (09 00) ou STD_FIND_ITEM (09 01)
  let patchedCount = 0;
  for (let i = 0x1000; i <= bytes.length - 12; i++) {
    if (
      bytes[i] === 0x1a && bytes[i + 1] === 0x00 && bytes[i + 2] === 0x80 &&
      bytes[i + 5] === 0x1a && bytes[i + 6] === 0x01 && bytes[i + 7] === 0x80 &&
      bytes[i + 10] === 0x09 && (bytes[i + 11] === 0x00 || bytes[i + 11] === 0x01)
    ) {
      const currentItem = readU16(bytes, i + 3);
      const qty = readU16(bytes, i + 8);
      if (qty >= 1 && qty <= 99 && RANDOMIZABLE_ITEM_SET.has(currentItem)) {
        const nextItem = RANDOMIZABLE_FIELD_ITEMS[Math.floor(rng() * RANDOMIZABLE_FIELD_ITEMS.length)];
        writeU16(bytes, i + 3, nextItem);
        patchedCount++;
        i += 11;
      }
    }
  }
  return { ok: patchedCount > 0, patchedCount };
}

/**
 * Localiza gBaseStats (28 bytes/espécie) validando Bulbasaur (1), Ivysaur (2), Charmander (4) e Squirtle (7).
 */
export function findBaseStatsTableOffset(bytes) {
  const ENTRY_SIZE = 28;
  const minOffset = 0x1000;
  const maxOffset = bytes.length - 412 * ENTRY_SIZE;
  for (let i = minOffset; i <= maxOffset; i += 4) {
    const b1 = i + 1 * ENTRY_SIZE;
    if (
      bytes[b1] !== 45 || bytes[b1 + 1] !== 49 || bytes[b1 + 2] !== 49 ||
      bytes[b1 + 3] !== 45 || bytes[b1 + 4] !== 65 || bytes[b1 + 5] !== 65 ||
      bytes[b1 + 6] !== 12 || bytes[b1 + 7] !== 3 ||
      bytes[b1 + 0x16] !== 65 || bytes[b1 + 0x17] !== 0
    ) {
      continue;
    }

    const b2 = i + 2 * ENTRY_SIZE;
    if (
      bytes[b2] !== 60 || bytes[b2 + 1] !== 62 || bytes[b2 + 2] !== 63 ||
      bytes[b2 + 6] !== 12 || bytes[b2 + 7] !== 3 ||
      bytes[b2 + 0x16] !== 65 || bytes[b2 + 0x17] !== 0
    ) {
      continue;
    }

    const b4 = i + 4 * ENTRY_SIZE;
    if (
      bytes[b4] !== 39 || bytes[b4 + 1] !== 52 || bytes[b4 + 2] !== 43 ||
      bytes[b4 + 6] !== 10 || bytes[b4 + 7] !== 10 ||
      bytes[b4 + 0x16] !== 66 || bytes[b4 + 0x17] !== 0
    ) {
      continue;
    }

    const b7 = i + 7 * ENTRY_SIZE;
    if (
      bytes[b7] !== 44 || bytes[b7 + 1] !== 48 || bytes[b7 + 2] !== 65 ||
      bytes[b7 + 6] !== 11 || bytes[b7 + 7] !== 11 ||
      bytes[b7 + 0x16] !== 67 || bytes[b7 + 0x17] !== 0
    ) {
      continue;
    }

    return i;
  }
  return -1;
}

export function randomizeAbilities(bytes, rng) {
  const tableOff = findBaseStatsTableOffset(bytes);
  if (tableOff < 0) return { ok: false, speciesPatched: 0 };

  let speciesPatched = 0;
  for (const species of VALID_GEN3_SPECIES) {
    const off = tableOff + species * 28;
    if (off + 28 > bytes.length) continue;

    const origA2 = bytes[off + 0x17];
    const newA1 = RANDOMIZABLE_ABILITIES[Math.floor(rng() * RANDOMIZABLE_ABILITIES.length)];
    bytes[off + 0x16] = newA1;

    if (origA2 !== 0) {
      let newA2 = newA1;
      for (let tries = 0; tries < 10 && newA2 === newA1; tries++) {
        newA2 = RANDOMIZABLE_ABILITIES[Math.floor(rng() * RANDOMIZABLE_ABILITIES.length)];
      }
      bytes[off + 0x17] = newA2;
    }
    speciesPatched++;
  }

  return { ok: speciesPatched > 0, speciesPatched };
}

function matchLearnsetSignature(bytes, off, expectedMoves) {
  if (off < 0 || off + (expectedMoves.length + 1) * 2 > bytes.length) return false;
  for (let m = 0; m < expectedMoves.length; m++) {
    const raw = readU16(bytes, off + m * 2);
    if (raw === 0xffff) return false;
    if ((raw & 0x1ff) !== expectedMoves[m]) return false;
  }
  for (let m = 0; m < 32; m++) {
    const pos = off + m * 2;
    if (pos + 2 > bytes.length) return false;
    if (readU16(bytes, pos) === 0xffff) return true;
  }
  return false;
}

/**
 * Localiza gLevelUpLearnsets (tabela de ponteiros u32[412]) validando os learnsets iniciais
 * de Bulbasaur, Charmander e Squirtle.
 */
export function findLevelUpLearnsetsOffset(bytes) {
  const minOffset = 0x1000;
  const maxOffset = bytes.length - 412 * 4;
  for (let i = minOffset; i <= maxOffset; i += 4) {
    const bulbaOff = romPtrToOffset(readU32(bytes, i + 1 * 4), bytes.length);
    if (!matchLearnsetSignature(bytes, bulbaOff, [33, 45, 73, 22])) continue;

    const charOff = romPtrToOffset(readU32(bytes, i + 4 * 4), bytes.length);
    if (!matchLearnsetSignature(bytes, charOff, [10, 45, 52])) continue;

    const squirtOff = romPtrToOffset(readU32(bytes, i + 7 * 4), bytes.length);
    if (!matchLearnsetSignature(bytes, squirtOff, [33, 39, 145])) continue;

    return i;
  }
  return -1;
}

function pickRandomMove(rng, usedSet, lv1Safe = false) {
  const pool = lv1Safe ? RANDOMIZABLE_LV1_MOVES : RANDOMIZABLE_MOVES;
  for (let tries = 0; tries < 24; tries++) {
    const mv = pool[Math.floor(rng() * pool.length)];
    if (!usedSet || !usedSet.has(mv)) return mv;
  }
  return pool[Math.floor(rng() * pool.length)];
}

export function randomizePokemonMoves(bytes, rng) {
  const learnsetsOff = findLevelUpLearnsetsOffset(bytes);
  let speciesPatched = 0;
  let movesPatched = 0;
  let trainerMovesPatched = 0;

  if (learnsetsOff >= 0) {
    const visitedOffsets = new Set();
    for (const species of VALID_GEN3_SPECIES) {
      const ptrOff = learnsetsOff + species * 4;
      const monLearnOff = romPtrToOffset(readU32(bytes, ptrOff), bytes.length);
      if (monLearnOff < 0 || visitedOffsets.has(monLearnOff)) continue;
      visitedOffsets.add(monLearnOff);

      const usedMoves = new Set();
      let patchedThisMon = 0;
      for (let m = 0; m < 32; m++) {
        const entryOff = monLearnOff + m * 2;
        if (entryOff + 2 > bytes.length) break;
        const raw = readU16(bytes, entryOff);
        if (raw === 0xffff) break;

        const level = (raw >>> 9) & 0x7f;
        const newMove = pickRandomMove(rng, usedMoves, level <= 1);
        usedMoves.add(newMove);
        writeU16(bytes, entryOff, ((level & 0x7f) << 9) | (newMove & 0x1ff));
        patchedThisMon++;
        movesPatched++;
      }
      if (patchedThisMon > 0) speciesPatched++;
    }
  }

  // Também randomiza golpes customizados definidos diretamente em equipes de treinadores (partyFlags & 1)
  const parties = findTrainerParties(bytes);
  for (const p of parties) {
    if ((p.partyFlags & 1) === 0) continue;
    for (let m = 0; m < p.partySize; m++) {
      const mOff = p.partyOff + m * p.stride;
      const usedSet = new Set();
      for (let s = 0; s < 4; s++) {
        const mvOff = mOff + 8 + s * 2;
        const curMove = readU16(bytes, mvOff);
        if (curMove >= 1 && curMove <= 354) {
          const nextMove = pickRandomMove(rng, usedSet, false);
          usedSet.add(nextMove);
          writeU16(bytes, mvOff, nextMove);
          trainerMovesPatched++;
        }
      }
    }
  }

  const ok = movesPatched > 0 || trainerMovesPatched > 0;
  return { ok, speciesPatched, movesPatched, trainerMovesPatched };
}

export function applyRomRandomizer(inputBytes, config = {}) {
  const bytes = new Uint8Array(inputBytes);
  const meta = detectGen3Rom(bytes);

  const normalizedConfig = {
    ...DEFAULT_RANDOMIZER_CONFIG,
    ...config,
    seed: String(config.seed || '').trim().slice(0, 24)
  };

  if (!normalizedConfig.enabled || !normalizedConfig.seed) {
    return {
      bytes,
      applied: false,
      meta,
      summary: [],
      warnings: []
    };
  }

  if (!meta.supported) {
    return {
      bytes,
      applied: false,
      meta,
      summary: [],
      warnings: ['ROM não reconhecida como Emerald/FireRed padrão — Randomizer ignorado por segurança.']
    };
  }

  const baseSeed = fnv1a32(`${normalizedConfig.seed}:${meta.gameCode || meta.family}`);
  const summary = [];
  const warnings = [];

  if (normalizedConfig.fixImpossibleEvos) {
    const evoRes = patchImpossibleEvolutions(bytes);
    if (evoRes.ok) {
      summary.push(`Evoluções por troca ajustadas (${evoRes.patchedCount})`);
    } else {
      warnings.push('Tabela de evoluções não encontrada nesta revisão da ROM.');
    }
  }

  if (normalizedConfig.starters) {
    const starterRes = randomizeStarters(bytes, meta.family, mulberry32(baseSeed ^ 0x11111111));
    if (starterRes.ok) {
      summary.push('Iniciais randomizados');
    } else {
      warnings.push('Tabela de iniciais não encontrada nesta revisão da ROM.');
    }
  }

  if (normalizedConfig.wild) {
    const wildRes = randomizeWildEncounters(bytes, mulberry32(baseSeed ^ 0x22222222));
    if (wildRes.ok) {
      summary.push(`Encontros selvagens (${wildRes.slotsPatched} slots)`);
    } else {
      warnings.push('Tabela de encontros selvagens não localizada nesta ROM.');
    }
  }

  if (normalizedConfig.trainers) {
    const trainerRes = randomizeTrainers(bytes, mulberry32(baseSeed ^ 0x33333333));
    if (trainerRes.ok) {
      summary.push(`Treinadores (${trainerRes.trainersPatched} equipes)`);
    } else {
      warnings.push('Tabela de treinadores não localizada nesta ROM.');
    }
  }

  if (normalizedConfig.items) {
    const itemRes = randomizeFieldItems(bytes, mulberry32(baseSeed ^ 0x44444444));
    if (itemRes.ok) {
      summary.push(`Itens no chão (${itemRes.patchedCount})`);
    } else {
      warnings.push('Nenhum item randomizável detectado no padrão desta ROM.');
    }
  }

  if (normalizedConfig.abilities) {
    const abRes = randomizeAbilities(bytes, mulberry32(baseSeed ^ 0x55555555));
    if (abRes.ok) {
      summary.push(`Habilidades (${abRes.speciesPatched} espécies)`);
    } else {
      warnings.push('Tabela de habilidades não localizada nesta revisão da ROM.');
    }
  }

  if (normalizedConfig.moves) {
    const mvRes = randomizePokemonMoves(bytes, mulberry32(baseSeed ^ 0x66666666));
    if (mvRes.ok) {
      summary.push(`Golpes (${mvRes.movesPatched} aprendíveis)`);
    } else {
      warnings.push('Tabela de golpes não localizada nesta revisão da ROM.');
    }
  }

  return {
    bytes,
    applied: summary.length > 0,
    seed: normalizedConfig.seed,
    meta,
    summary,
    warnings
  };
}
