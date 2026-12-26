/**
 * Randomizer determinístico e offline para Pokémon GBA (Gen 3) e Nintendo DS (Gen 5).
 * Compartilha exatamente a mesma semente (seed) da sala entre todos os jogadores
 * sem depender de APIs externas nem corromper cabeçalhos ou tamanhos de arquivo.
 */

import { internalToNationalSpeciesId } from '../data/routes-gen3.js';
import { GEN5_SPECIES_NAMES } from '../data/routes-gen5.js';
import {
  findEmeraldStarterMonOffset,
  findTrainersOffset,
  findWildMonHeadersOffset,
  isQuetzalRom,
  nationalToInternalSpeciesId,
  parseGbaRomHeader,
  romPtrToOffset
} from './gen3-rom-parser.js';
import { parseNdsRomHeader } from './nds-bridge.js';

export const DEFAULT_RANDOMIZER_CONFIG = {
  enabled: false,
  seed: '',
  wildEncounters: true,
  trainers: true,
  starters: true,
  powerScaled: true,
  banLegendaries: true
};

// Lendários / Míticos Gen 1–3 (National Dex)
export const GEN3_LEGENDARY_IDS = new Set([
  144, 145, 146, 150, 151,
  243, 244, 245, 249, 250, 251,
  377, 378, 379, 380, 381, 382, 383, 384, 385, 386
]);

// Lendários / Míticos Gen 1–5 (National Dex)
export const GEN5_LEGENDARY_IDS = new Set([
  ...GEN3_LEGENDARY_IDS,
  480, 481, 482, 483, 484, 485, 486, 487, 488, 489, 490, 491, 492, 493, 494,
  638, 639, 640, 641, 642, 643, 644, 645, 646, 647, 648, 649
]);

// Tiers aproximados para evitar encontros desbalanceados quando `powerScaled` estiver ativo
const GEN3_STRONG_IDS = new Set([
  3, 6, 9, 59, 65, 68, 76, 94, 103, 121, 130, 131, 134, 135, 136, 142, 143, 149,
  154, 157, 160, 169, 181, 196, 197, 208, 212, 214, 229, 230, 232, 233, 241, 242, 248,
  254, 257, 260, 282, 289, 306, 330, 334, 350, 359, 362, 365, 373, 376
]);

const GEN5_STRONG_IDS = new Set([
  ...GEN3_STRONG_IDS,
  497, 500, 503, 508, 526, 530, 534, 537, 545, 553, 555, 563, 565, 567, 571, 576, 579,
  584, 589, 593, 596, 598, 601, 604, 609, 612, 614, 617, 620, 623, 625, 628, 630, 635, 637
]);

const SEED_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Gera uma semente legível e determinística (8 caracteres) para salas com Randomizer.
 */
export function generateRandomizerSeed(prefix = 'SL') {
  const cleanPrefix = String(prefix || 'SL').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 4) || 'SL';
  let body = '';
  for (let i = 0; i < 6; i++) {
    body += SEED_ALPHABET[Math.floor(Math.random() * SEED_ALPHABET.length)];
  }
  return `${cleanPrefix}-${body}`;
}

export function normalizeRandomizerConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: Boolean(src.enabled),
    seed: String(src.seed || '').trim().toUpperCase().slice(0, 24),
    wildEncounters: src.wildEncounters !== false,
    trainers: src.trainers !== false,
    starters: src.starters !== false,
    powerScaled: src.powerScaled !== false,
    banLegendaries: src.banLegendaries !== false
  };
}

/**
 * Hash FNV-1a 32-bit para converter qualquer string de seed em inteiro não-nulo.
 */
export function hashSeedToUint32(seed) {
  const str = String(seed || 'SOULINKER-DEFAULT');
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) || 0x9e3779b9;
}

/**
 * PRNG determinístico Mulberry32.
 */
export function createSeededRng(seed) {
  let state = hashSeedToUint32(seed);
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function readU16(bytes, off) {
  return bytes[off] | (bytes[off + 1] << 8);
}

function readU32(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}

function writeU16(bytes, off, value) {
  bytes[off] = value & 0xff;
  bytes[off + 1] = (value >>> 8) & 0xff;
}

function buildGen3Pool(banLegendaries) {
  const pool = [];
  for (let natId = 1; natId <= 386; natId++) {
    if (banLegendaries && GEN3_LEGENDARY_IDS.has(natId)) continue;
    const internalId = nationalToInternalSpeciesId(natId);
    if (internalId > 0) {
      pool.push({ natId, internalId, strong: GEN3_STRONG_IDS.has(natId) });
    }
  }
  return pool;
}

function buildGen5Pool(banLegendaries, onlyCataloged = false) {
  const pool = [];
  const sourceIds = onlyCataloged
    ? Object.keys(GEN5_SPECIES_NAMES).map(Number).sort((a, b) => a - b)
    : Array.from({ length: 649 }, (_, i) => i + 1);

  for (const natId of sourceIds) {
    if (natId < 1 || natId > 649) continue;
    if (banLegendaries && GEN5_LEGENDARY_IDS.has(natId)) continue;
    pool.push({ natId, strong: GEN5_STRONG_IDS.has(natId) });
  }
  return pool;
}

function pickReplacement(rng, originalNatId, pool, strongPool, weakPool, powerScaled, levelHint = 10, strongSet = GEN5_STRONG_IDS) {
  if (!pool.length) return null;
  if (!powerScaled) {
    return pool[Math.floor(rng() * pool.length)];
  }
  const treatAsStrong = levelHint >= 32 || strongSet.has(originalNatId);
  if (treatAsStrong && strongPool.length > 0 && rng() < 0.72) {
    return strongPool[Math.floor(rng() * strongPool.length)];
  }
  if (!treatAsStrong && weakPool.length > 0 && rng() < 0.88) {
    return weakPool[Math.floor(rng() * weakPool.length)];
  }
  return pool[Math.floor(rng() * pool.length)];
}

function pickDistinctStarters(rng, pool, weakPool, powerScaled) {
  const source = powerScaled && weakPool.length >= 3 ? weakPool : pool;
  if (source.length < 3) return [];
  const chosen = [];
  const used = new Set();
  for (let attempt = 0; attempt < 60 && chosen.length < 3; attempt++) {
    const pick = source[Math.floor(rng() * source.length)];
    if (pick && !used.has(pick.natId)) {
      used.add(pick.natId);
      chosen.push(pick);
    }
  }
  while (chosen.length < 3 && chosen.length < pool.length) {
    const pick = pool[Math.floor(rng() * pool.length)];
    if (pick && !used.has(pick.natId)) {
      used.add(pick.natId);
      chosen.push(pick);
    }
  }
  return chosen;
}

/**
 * Localiza e substitui os 3 iniciais (Bulbasaur=1, Charmander=4, Squirtle=7) nos scripts
 * do Laboratório do Prof. Carvalho em FireRed/LeafGreen (v1.0, v1.1, LeafGreen e traduções).
 *
 * Em FRLG oficial (`PalletTown_ProfessorOaksLab/scripts.inc`), as 3 Pokébolas gravam:
 *   setvar PLAYER_STARTER_NUM, 0|1|2
 *   setvar PLAYER_STARTER_SPECIES (VAR_TEMP_2), 1|7|4
 *   setvar RIVAL_STARTER_SPECIES  (VAR_TEMP_3), 4|1|7
 * Como VAR_TEMP_2 e VAR_TEMP_3 são reutilizadas em outros mapas, precisamos casar o
 * triângulo exato dos 3 blocos próximos entre si (zero falsos positivos).
 */
function findFrlgSetvarTriadTargets(patched, start, end) {
  const EXPECTED_TRIADS = new Map([
    ['0:1:4', { plr: 1, riv: 4 }],
    ['1:7:1', { plr: 7, riv: 1 }],
    ['2:4:7', { plr: 4, riv: 7 }]
  ]);
  const EXPECTED_PAIRS = new Map([
    ['1:4', { plr: 1, riv: 4 }],
    ['7:1', { plr: 7, riv: 1 }],
    ['4:7', { plr: 4, riv: 7 }]
  ]);

  // 1) Procura a sequência de 15 bytes: setvar vNum,n; setvar vPlr,p; setvar vRiv,r
  const triadHits = [];
  for (let i = start; i + 15 <= end; i++) {
    if (patched[i] !== 0x16 || patched[i + 2] !== 0x40) continue;
    if (patched[i + 5] !== 0x16 || patched[i + 7] !== 0x40) continue;
    if (patched[i + 10] !== 0x16 || patched[i + 12] !== 0x40) continue;

    const vNum = patched[i + 1];
    const vPlr = patched[i + 6];
    const vRiv = patched[i + 11];
    if (vPlr === vRiv || vNum === vPlr || vNum === vRiv) continue;

    const nVal = readU16(patched, i + 3);
    const pVal = readU16(patched, i + 8);
    const rVal = readU16(patched, i + 13);
    const key = `${nVal}:${pVal}:${rVal}`;
    const expected = EXPECTED_TRIADS.get(key);
    if (!expected) continue;

    triadHits.push({
      off: i,
      groupKey: `${vNum}:${vPlr}:${vRiv}`,
      key,
      plrOff: i + 8,
      plrSp: expected.plr,
      rivOff: i + 13,
      rivSp: expected.riv
    });
  }

  for (let a = 0; a < triadHits.length; a++) {
    const first = triadHits[a];
    const cluster = new Map([[first.key, first]]);
    for (let b = a + 1; b < triadHits.length; b++) {
      const next = triadHits[b];
      if (next.off - first.off > 0x2000) break;
      if (next.groupKey !== first.groupKey) continue;
      if (!cluster.has(next.key)) cluster.set(next.key, next);
    }
    if (cluster.size === 3) {
      const targets = [];
      for (const hit of cluster.values()) {
        targets.push({ off: hit.plrOff, sp: hit.plrSp });
        targets.push({ off: hit.rivOff, sp: hit.rivSp });
      }
      return targets;
    }
  }

  // 2) Fallback de 10 bytes: setvar vPlr,p; setvar vRiv,r (caso vNum esteja separado ou alterado)
  const pairHits = [];
  for (let i = start; i + 10 <= end; i++) {
    if (patched[i] !== 0x16 || patched[i + 2] !== 0x40) continue;
    if (patched[i + 5] !== 0x16 || patched[i + 7] !== 0x40) continue;

    const vPlr = patched[i + 1];
    const vRiv = patched[i + 6];
    if (vPlr === vRiv) continue;

    const pVal = readU16(patched, i + 3);
    const rVal = readU16(patched, i + 8);
    const key = `${pVal}:${rVal}`;
    const expected = EXPECTED_PAIRS.get(key);
    if (!expected) continue;

    pairHits.push({
      off: i,
      groupKey: `${vPlr}:${vRiv}`,
      key,
      plrOff: i + 3,
      plrSp: expected.plr,
      rivOff: i + 8,
      rivSp: expected.riv
    });
  }

  for (let a = 0; a < pairHits.length; a++) {
    const first = pairHits[a];
    const cluster = new Map([[first.key, first]]);
    for (let b = a + 1; b < pairHits.length; b++) {
      const next = pairHits[b];
      if (next.off - first.off > 0x2000) break;
      if (next.groupKey !== first.groupKey) continue;
      if (!cluster.has(next.key)) cluster.set(next.key, next);
    }
    if (cluster.size === 3) {
      const targets = [];
      for (const hit of cluster.values()) {
        targets.push({ off: hit.plrOff, sp: hit.plrSp });
        targets.push({ off: hit.rivOff, sp: hit.rivSp });
      }
      return targets;
    }
  }

  return null;
}

function patchFrlgStarters(patched, starters, scanStart = 0x168000, scanEnd = 0x16d000) {
  if (starters.length < 3) return 0;
  const starterMap = new Map([
    [1, starters[0].internalId], // Bulbasaur
    [4, starters[1].internalId], // Charmander
    [7, starters[2].internalId]  // Squirtle
  ]);

  const start = Math.max(0x100, scanStart);
  const end = Math.min(patched.length - 6, scanEnd);

  const patchTargets = [];
  const foundDirect = new Set();

  // Estratégia principal (FRLG real): triângulo exato dos setvar das 3 Pokébolas
  const triadTargets = findFrlgSetvarTriadTargets(patched, start, end);
  if (triadTargets && triadTargets.length >= 6) {
    for (const t of triadTargets) {
      patchTargets.push(t);
      foundDirect.add(t.sp);
    }
  } else {
    // Fallback para scripts customizados / reescritos com opcodes literais
    const varValues = new Map();
    const varOffsets = new Map();

    for (let i = start; i <= end; i++) {
      const op = patched[i];
      // showpokepic <species>, 10, 3  => 0x75 <spLo> <spHi> 0x0A 0x03
      if (op === 0x75 && patched[i + 3] === 0x0a && patched[i + 4] === 0x03) {
        const sp = readU16(patched, i + 1);
        if (starterMap.has(sp)) {
          patchTargets.push({ off: i + 1, sp });
          foundDirect.add(sp);
        }
      }
      // givepokemon <species>, 5, 0, ... => 0x79 <spLo> <spHi> 0x05 0x00 0x00
      if (op === 0x79 && patched[i + 3] === 0x05 && patched[i + 4] === 0x00 && patched[i + 5] === 0x00) {
        const sp = readU16(patched, i + 1);
        if (starterMap.has(sp)) {
          patchTargets.push({ off: i + 1, sp });
          foundDirect.add(sp);
        }
      }
      // setvar 0x40xx, <value> => 0x16 <varLo> 0x40 <valLo> <valHi>
      if (op === 0x16 && patched[i + 2] === 0x40) {
        const varLo = patched[i + 1];
        const val = readU16(patched, i + 3);
        if (!varValues.has(varLo)) varValues.set(varLo, new Set());
        varValues.get(varLo).add(val);
        if (starterMap.has(val)) {
          if (!varOffsets.has(varLo)) varOffsets.set(varLo, []);
          varOffsets.get(varLo).push({ off: i + 3, sp: val });
        }
      }
    }

    for (const [varLo, vals] of varValues.entries()) {
      if (vals.has(1) && vals.has(4) && vals.has(7) && !vals.has(0) && !vals.has(2)) {
        for (const item of varOffsets.get(varLo) || []) {
          patchTargets.push(item);
          foundDirect.add(item.sp);
        }
      }
    }
  }

  if (foundDirect.size < 3) return 0;

  let minOff = Infinity;
  let maxOff = 0;
  for (const t of patchTargets) {
    if (t.off < minOff) minOff = t.off;
    if (t.off > maxOff) maxOff = t.off;
  }

  // Atualiza também bufferspeciesname 0, <species> (0x85 0x00 <spLo> <spHi>) na mesma janela do laboratório
  const bufStart = Math.max(start, minOff - 0x400);
  const bufEnd = Math.min(end, maxOff + 0x400);
  for (let i = bufStart; i <= bufEnd; i++) {
    if (patched[i] === 0x85 && patched[i + 1] === 0x00) {
      const sp = readU16(patched, i + 2);
      if (starterMap.has(sp)) {
        patchTargets.push({ off: i + 2, sp });
      }
    }
  }

  const seenOffs = new Set();
  for (const t of patchTargets) {
    if (seenOffs.has(t.off)) continue;
    seenOffs.add(t.off);
    writeU16(patched, t.off, starterMap.get(t.sp));
  }

  return seenOffs.size > 0 ? 3 : 0;
}

/**
 * Randomiza encontros selvagens, Pokémon de treinadores (NPCs) e iniciais diretamente
 * no binário da ROM GBA (.gba). Preserva níveis, probabilidades, IVs, itens e movimentos.
 */
export function randomizeGbaRom(romBytes, rawConfig = {}) {
  const config = normalizeRandomizerConfig(rawConfig);
  const wantsAny = config.wildEncounters || config.trainers || config.starters;
  if (!config.enabled || !wantsAny || !romBytes || romBytes.length < 0x100) {
    return {
      romBytes,
      applied: false,
      console: 'gba',
      seed: config.seed || '',
      routesPatched: 0,
      slotsPatched: 0,
      trainersPatched: 0,
      trainerMonsPatched: 0,
      startersPatched: 0,
      starterIds: [],
      gameName: ''
    };
  }

  if (isQuetzalRom(romBytes)) {
    return {
      romBytes,
      applied: false,
      console: 'gba',
      seed: config.seed || '',
      routesPatched: 0,
      slotsPatched: 0,
      trainersPatched: 0,
      trainerMonsPatched: 0,
      startersPatched: 0,
      starterIds: [],
      gameName: 'Pokémon Quetzal',
      isQuetzal: true,
      reason: 'Pokémon Quetzal já possui Randomizer interno próprio.'
    };
  }

  const seed = config.seed || generateRandomizerSeed('GBA');
  const patched = new Uint8Array(romBytes);
  const header = parseGbaRomHeader(patched);

  const pool = buildGen3Pool(config.banLegendaries);
  const strongPool = pool.filter((p) => p.strong);
  const weakPool = pool.filter((p) => !p.strong);

  let headersOffset = -1;
  let routesPatched = 0;
  let slotsPatched = 0;

  // 1) Encontros selvagens (gWildMonHeaders)
  if (config.wildEncounters) {
    headersOffset = findWildMonHeadersOffset(patched, header.profile);
    if (headersOffset >= 0) {
      const rng = createSeededRng(`GBA:${header.gameCode}:${seed}`);
      const patchedTableCounts = new Map();

      const patchTable = (infoPtr, slotCount) => {
        if (!infoPtr) return 0;
        const infoOff = romPtrToOffset(infoPtr, patched.length);
        if (infoOff < 0 || infoOff + 8 > patched.length) return 0;
        const tableOff = romPtrToOffset(readU32(patched, infoOff + 4), patched.length);
        if (tableOff < 0 || tableOff + slotCount * 4 > patched.length) return 0;

        // Evita re-randomizar a mesma tabela quando dois mapas compartilham o mesmo ponteiro
        if (patchedTableCounts.has(tableOff)) {
          return patchedTableCounts.get(tableOff);
        }

        // Mantém consistência por espécie dentro da mesma tabela
        const tableMap = new Map();
        let changed = 0;

        for (let i = 0; i < slotCount; i++) {
          const eOff = tableOff + i * 4;
          const minLv = patched[eOff];
          const maxLv = patched[eOff + 1];
          const origInternalId = readU16(patched, eOff + 2);
          if (origInternalId === 0 || origInternalId > 411) continue;
          if (minLv < 1 || minLv > 100 || maxLv < minLv || maxLv > 100) continue;

          let replacement = tableMap.get(origInternalId);
          if (!replacement) {
            const origNatId = internalToNationalSpeciesId(origInternalId) || 0;
            const lvHint = Math.max(minLv, maxLv);
            replacement = pickReplacement(rng, origNatId, pool, strongPool, weakPool, config.powerScaled, lvHint, GEN3_STRONG_IDS);
            if (replacement) tableMap.set(origInternalId, replacement);
          }

          if (replacement) {
            writeU16(patched, eOff + 2, replacement.internalId);
            changed++;
          }
        }

        patchedTableCounts.set(tableOff, changed);
        return changed;
      };

      let cursor = headersOffset;
      let headerCount = 0;
      while (cursor + 20 <= patched.length && headerCount < 512) {
        const mapGroup = patched[cursor];
        if (mapGroup === 0xff) break;

        const landPtr = readU32(patched, cursor + 4);
        const waterPtr = readU32(patched, cursor + 8);
        const rockPtr = readU32(patched, cursor + 12);
        const fishPtr = readU32(patched, cursor + 16);
        cursor += 20;
        headerCount++;

        const count =
          patchTable(landPtr, 12) +
          patchTable(waterPtr, 5) +
          patchTable(rockPtr, 5) +
          patchTable(fishPtr, 10);

        if (count > 0) {
          routesPatched++;
          slotsPatched += count;
        }
      }
    }
  }

  // 2) Pokémon de Treinadores / NPCs (gTrainers)
  let trainersOffset = -1;
  let trainersPatched = 0;
  let trainerMonsPatched = 0;

  if (config.trainers) {
    trainersOffset = findTrainersOffset(patched, header.profile);
    if (trainersOffset >= 0) {
      const trRng = createSeededRng(`GBA-TR:${header.gameCode}:${seed}`);
      const patchedPartyCounts = new Map();
      const maxTrainers = header.profile?.trainersCount ? Math.max(header.profile.trainersCount, 900) : 1000;
      let invalidStreak = 0;

      for (let i = 0; i < maxTrainers; i++) {
        const entryOff = trainersOffset + i * 40;
        if (entryOff + 40 > patched.length) break;

        const partyFlags = patched[entryOff];
        const partySize = patched[entryOff + 0x20];
        if (partySize === 0 && partyFlags <= 3) {
          invalidStreak = 0;
          continue;
        }
        if (partyFlags > 3 || partySize > 6) {
          invalidStreak++;
          if (trainersPatched === 0 && invalidStreak >= 4) break;
          if (invalidStreak >= 6) break;
          continue;
        }

        const partyPtr = readU32(patched, entryOff + 0x24);
        const partyOff = romPtrToOffset(partyPtr, patched.length);
        const stride = (partyFlags & 1) ? 16 : 8;
        if (partyOff < 0 || partyOff + partySize * stride > patched.length) {
          invalidStreak++;
          if (invalidStreak >= 6) break;
          continue;
        }

        if (patchedPartyCounts.has(partyOff)) {
          const prevCount = patchedPartyCounts.get(partyOff);
          if (prevCount > 0) {
            trainersPatched++;
            trainerMonsPatched += prevCount;
          }
          invalidStreak = 0;
          continue;
        }

        let changed = 0;
        let validTrainer = true;
        for (let m = 0; m < partySize; m++) {
          const mOff = partyOff + m * stride;
          const lvl = patched[mOff + 2];
          const origInternalId = readU16(patched, mOff + 4);
          if (lvl < 1 || lvl > 100 || origInternalId < 1 || origInternalId > 411) {
            validTrainer = false;
            break;
          }
        }
        if (!validTrainer) {
          invalidStreak++;
          if (invalidStreak >= 6) break;
          continue;
        }

        invalidStreak = 0;
        for (let m = 0; m < partySize; m++) {
          const mOff = partyOff + m * stride;
          const lvl = patched[mOff + 2];
          const origInternalId = readU16(patched, mOff + 4);
          const origNatId = internalToNationalSpeciesId(origInternalId) || 0;
          const replacement = pickReplacement(trRng, origNatId, pool, strongPool, weakPool, config.powerScaled, lvl, GEN3_STRONG_IDS);
          if (replacement) {
            writeU16(patched, mOff + 4, replacement.internalId);
            changed++;
          }
        }

        patchedPartyCounts.set(partyOff, changed);
        if (changed > 0) {
          trainersPatched++;
          trainerMonsPatched += changed;
        }
      }
    }
  }

  // 3) Pokémon Iniciais (Emerald sStarterMon ou FireRed/LeafGreen Oak's Lab scripts)
  let startersPatched = 0;
  let starterIds = [];

  if (config.starters) {
    const stRng = createSeededRng(`GBA-ST:${header.gameCode}:${seed}`);
    const picked = pickDistinctStarters(stRng, pool, weakPool, config.powerScaled);
    if (picked.length === 3) {
      if (header.gameVersion === 'emerald') {
        const stOff = findEmeraldStarterMonOffset(patched, header.profile);
        if (stOff >= 0) {
          writeU16(patched, stOff, picked[0].internalId);
          writeU16(patched, stOff + 2, picked[1].internalId);
          writeU16(patched, stOff + 4, picked[2].internalId);
          startersPatched = 3;
          starterIds = picked.map((p) => p.natId);
        }
      } else {
        const count =
          patchFrlgStarters(patched, picked, 0x168000, 0x16d000) ||
          patchFrlgStarters(patched, picked, 0x100000, Math.min(patched.length - 6, 0x800000)) ||
          patchFrlgStarters(patched, picked, 0x100, patched.length - 6);
        if (count > 0) {
          startersPatched = count;
          starterIds = picked.map((p) => p.natId);
        }
      }
    }
  }

  const applied = slotsPatched > 0 || trainerMonsPatched > 0 || startersPatched > 0;

  return {
    romBytes: patched,
    applied,
    console: 'gba',
    seed,
    headersOffset,
    trainersOffset,
    routesPatched,
    slotsPatched,
    trainersPatched,
    trainerMonsPatched,
    startersPatched,
    starterIds,
    gameName: header.gameName,
    ...(!applied ? { reason: 'versão da ROM incompatível' } : {})
  };
}

/**
 * Valida se uma fatia de 232 bytes corresponde a uma tabela de encontros selvagens de Pokémon BW/B2W2.
 * Estrutura oficial Gen 5 (232 bytes = 0xE8):
 *  - 8 bytes de taxas (grass, double, shaking, surf, ripple, fish, fishRipple, unused)
 *  - 56 slots de 4 bytes [speciesU16LE (com form bits 11..15), minLv, maxLv]
 */
function isValidGen5EncounterTable(bytes, start, length) {
  if (length !== 232 || start < 0 || start + 232 > bytes.length) return false;
  let validNonZero = 0;
  for (let off = start + 8; off + 4 <= start + 232; off += 4) {
    const rawSpecies = readU16(bytes, off);
    const speciesId = rawSpecies & 0x07ff;
    const minLv = bytes[off + 2];
    const maxLv = bytes[off + 3];
    if (speciesId === 0) continue;
    if (speciesId > 649) return false;
    if (minLv < 1 || minLv > 100 || maxLv < minLv || maxLv > 100) return false;
    validNonZero++;
  }
  return validNonZero >= 4;
}

function readAscii4(bytes, off) {
  if (off < 0 || off + 4 > bytes.length) return '';
  return String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
}

/**
 * Verifica um bloco NARC dentro do arquivo NitroFS da ROM Nintendo DS (.nds) e,
 * se for o arquivo de encontros selvagens BW/B2W2 (232 bytes por rota), randomiza in-place
 * mantendo tamanho, offsets e checksums estruturais intactos.
 */
function tryPatchGen5EncounterNarc(bytes, narcStart, narcSize, rng, pool, strongPool, weakPool, powerScaled) {
  if (narcStart < 0 || narcSize < 64 || narcStart + narcSize > bytes.length) return null;
  if (readAscii4(bytes, narcStart) !== 'NARC') return null;

  const btafOff = narcStart + 16;
  if (btafOff + 12 > narcStart + narcSize || readAscii4(bytes, btafOff) !== 'BTAF') return null;

  const btafSize = readU32(bytes, btafOff + 4);
  const fileCount = readU32(bytes, btafOff + 8);
  if (fileCount < 25 || fileCount > 400) return null;
  if (btafOff + 12 + fileCount * 8 > narcStart + narcSize) return null;

  const btnfOff = btafOff + btafSize;
  if (btnfOff + 8 > narcStart + narcSize || readAscii4(bytes, btnfOff) !== 'BTNF') return null;
  const btnfSize = readU32(bytes, btnfOff + 4);

  const gmifOff = btnfOff + btnfSize;
  if (gmifOff + 8 > narcStart + narcSize || readAscii4(bytes, gmifOff) !== 'GMIF') return null;
  const dataBase = gmifOff + 8;

  // Pré-validação rigorosa: só modifica se >= 25 sub-arquivos tiverem exatamente 232 bytes e slots Gen 5 válidos
  const validEntries = [];
  for (let i = 0; i < fileCount; i++) {
    const entryStart = readU32(bytes, btafOff + 12 + i * 8);
    const entryEnd = readU32(bytes, btafOff + 12 + i * 8 + 4);
    const subLen = entryEnd - entryStart;
    if (subLen === 232 && isValidGen5EncounterTable(bytes, dataBase + entryStart, subLen)) {
      validEntries.push(dataBase + entryStart);
    }
  }

  if (validEntries.length < 25) return null;

  let slotsPatched = 0;
  for (const subStart of validEntries) {
    const routeMap = new Map();
    for (let off = subStart + 8; off + 4 <= subStart + 232; off += 4) {
      const rawSpecies = readU16(bytes, off);
      const speciesId = rawSpecies & 0x07ff;
      if (speciesId === 0 || speciesId > 649) continue;

      const formBits = rawSpecies & 0xf800;
      const minLv = bytes[off + 2];
      const maxLv = bytes[off + 3];

      let replacement = routeMap.get(speciesId);
      if (!replacement) {
        replacement = pickReplacement(rng, speciesId, pool, strongPool, weakPool, powerScaled, Math.max(minLv, maxLv));
        if (replacement) routeMap.set(speciesId, replacement);
      }

      if (replacement) {
        // Mantém formBits=0 para evitar formas inválidas (ex.: formas alternativas inexistentes em outra espécie)
        writeU16(bytes, off, replacement.natId & 0x07ff);
        void formBits;
        slotsPatched++;
      }
    }
  }

  return { filesPatched: validEntries.length, slotsPatched };
}

function parseNarcBounds(bytes, narcStart, narcSize) {
  if (narcStart < 0 || narcSize < 64 || narcStart + narcSize > bytes.length) return null;
  if (readAscii4(bytes, narcStart) !== 'NARC') return null;

  const btafOff = narcStart + 16;
  if (btafOff + 12 > narcStart + narcSize || readAscii4(bytes, btafOff) !== 'BTAF') return null;

  const btafSize = readU32(bytes, btafOff + 4);
  const fileCount = readU32(bytes, btafOff + 8);
  if (fileCount < 1 || fileCount > 4000) return null;
  if (btafOff + 12 + fileCount * 8 > narcStart + narcSize) return null;

  const btnfOff = btafOff + btafSize;
  if (btnfOff + 8 > narcStart + narcSize || readAscii4(bytes, btnfOff) !== 'BTNF') return null;
  const btnfSize = readU32(bytes, btnfOff + 4);

  const gmifOff = btnfOff + btnfSize;
  if (gmifOff + 8 > narcStart + narcSize || readAscii4(bytes, gmifOff) !== 'GMIF') return null;
  const dataBase = gmifOff + 8;

  return { btafOff, fileCount, dataBase, narcEnd: narcStart + narcSize };
}

function getGen5TrPokeEntrySize(format) {
  if (format === 3) return 18; // item + moves
  if (format === 1) return 16; // moves
  if (format === 2) return 10; // item
  return 8; // default
}

/**
 * Verifica um par consecutivo (trdata, trpoke) dentro do NitroFS de BW/B2W2 e,
 * quando validado rigorosamente, randomiza todos os Pokémon dos treinadores (NPCs) in-place.
 */
function tryPatchGen5TrainerNarcs(bytes, dataStart, dataSize, pokeStart, pokeSize, rng, pool, strongPool, weakPool, powerScaled) {
  const trData = parseNarcBounds(bytes, dataStart, dataSize);
  const trPoke = parseNarcBounds(bytes, pokeStart, pokeSize);
  if (!trData || !trPoke) return null;
  if (trData.fileCount < 100 || trData.fileCount !== trPoke.fileCount) return null;

  const count = trData.fileCount;
  // Pré-validação: todos os sub-arquivos de trdata têm exatamente 20 bytes
  let nonEmpty = 0;
  let matching = 0;
  const validTrainers = [];

  for (let i = 0; i < count; i++) {
    const dStart = readU32(bytes, trData.btafOff + 12 + i * 8);
    const dEnd = readU32(bytes, trData.btafOff + 12 + i * 8 + 4);
    if (dEnd - dStart !== 20 || trData.dataBase + dEnd > trData.narcEnd) return null;

    const dOff = trData.dataBase + dStart;
    const format = bytes[dOff];
    const numPokes = bytes[dOff + 3];
    if (format > 3 || numPokes > 6) return null;
    if (numPokes === 0) continue;

    nonEmpty++;
    const pStart = readU32(bytes, trPoke.btafOff + 12 + i * 8);
    const pEnd = readU32(bytes, trPoke.btafOff + 12 + i * 8 + 4);
    const entrySize = getGen5TrPokeEntrySize(format);
    if (pEnd - pStart !== numPokes * entrySize || trPoke.dataBase + pEnd > trPoke.narcEnd) continue;

    const pBase = trPoke.dataBase + pStart;
    let pokesOk = true;
    for (let m = 0; m < numPokes; m++) {
      const mOff = pBase + m * entrySize;
      const lvl = readU16(bytes, mOff + 2);
      const sp = readU16(bytes, mOff + 4);
      if (lvl < 1 || lvl > 100 || sp < 1 || sp > 649) {
        pokesOk = false;
        break;
      }
    }
    if (pokesOk) {
      matching++;
      validTrainers.push({ pBase, numPokes, entrySize });
    }
  }

  if (nonEmpty < 50 || matching < Math.floor(nonEmpty * 0.85)) return null;

  let trainersPatched = 0;
  let trainerMonsPatched = 0;
  for (const tr of validTrainers) {
    let changed = 0;
    for (let m = 0; m < tr.numPokes; m++) {
      const mOff = tr.pBase + m * tr.entrySize;
      const lvl = readU16(bytes, mOff + 2);
      const sp = readU16(bytes, mOff + 4);
      const replacement = pickReplacement(rng, sp, pool, strongPool, weakPool, powerScaled, lvl, GEN5_STRONG_IDS);
      if (replacement) {
        writeU16(bytes, mOff + 4, replacement.natId);
        // Reseta form=0 para evitar formas alternativas inexistentes na nova espécie
        writeU16(bytes, mOff + 6, 0);
        changed++;
      }
    }
    if (changed > 0) {
      trainersPatched++;
      trainerMonsPatched += changed;
    }
  }

  return { trainersPatched, trainerMonsPatched };
}

/**
 * Randomiza encontros selvagens e treinadores (NPCs) no binário da ROM Nintendo DS (.nds)
 * via varredura segura dos arquivos NitroFS/NARC de Black, White, Black 2 e White 2.
 */
export function randomizeNdsRom(romBytes, rawConfig = {}, { inPlace = false } = {}) {
  const config = normalizeRandomizerConfig(rawConfig);
  const wantsAny = config.wildEncounters || config.trainers;
  if (!config.enabled || !wantsAny || !romBytes || romBytes.length < 0x200) {
    return {
      romBytes,
      applied: false,
      console: 'nds',
      seed: config.seed || '',
      routesPatched: 0,
      slotsPatched: 0,
      trainersPatched: 0,
      trainerMonsPatched: 0,
      gameName: ''
    };
  }

  const seed = config.seed || generateRandomizerSeed('NDS');
  const patched = inPlace ? romBytes : new Uint8Array(romBytes);
  const header = parseNdsRomHeader(patched);

  const pool = buildGen5Pool(config.banLegendaries, false);
  const strongPool = pool.filter((p) => p.strong);
  const weakPool = pool.filter((p) => !p.strong);
  const wildRng = createSeededRng(`NDS:${header.gameCode || header.gameVersion}:${seed}`);
  const trRng = createSeededRng(`NDS-TR:${header.gameCode || header.gameVersion}:${seed}`);

  // Localiza FAT (File Allocation Table) no cabeçalho NitroFS (0x48 offset, 0x4C tamanho)
  const fatOffset = readU32(patched, 0x48);
  const fatSize = readU32(patched, 0x4c);

  let routesPatched = 0;
  let slotsPatched = 0;
  let trainersPatched = 0;
  let trainerMonsPatched = 0;

  if (fatOffset >= 0x200 && fatSize >= 80 && fatOffset + fatSize <= patched.length) {
    const numFiles = Math.floor(fatSize / 8);
    if (numFiles >= 10 && numFiles <= 30000) {
      let wildDone = !config.wildEncounters;
      let trainersDone = !config.trainers;

      for (let i = 0; i < numFiles && (!wildDone || !trainersDone); i++) {
        const start = readU32(patched, fatOffset + i * 8);
        const end = readU32(patched, fatOffset + i * 8 + 4);
        const size = end - start;
        if (size < 256 || size > 262144 || end > patched.length) continue;
        if (readAscii4(patched, start) !== 'NARC') continue;

        if (!wildDone) {
          const res = tryPatchGen5EncounterNarc(
            patched,
            start,
            size,
            wildRng,
            pool,
            strongPool,
            weakPool,
            config.powerScaled
          );
          if (res && res.slotsPatched > 0) {
            routesPatched += res.filesPatched;
            slotsPatched += res.slotsPatched;
            wildDone = true;
            continue;
          }
        }

        if (!trainersDone && i + 1 < numFiles) {
          const pStart = readU32(patched, fatOffset + (i + 1) * 8);
          const pEnd = readU32(patched, fatOffset + (i + 1) * 8 + 4);
          const pSize = pEnd - pStart;
          if (pSize >= 512 && pSize <= 524288 && pEnd <= patched.length && readAscii4(patched, pStart) === 'NARC') {
            const trRes = tryPatchGen5TrainerNarcs(
              patched,
              start,
              size,
              pStart,
              pSize,
              trRng,
              pool,
              strongPool,
              weakPool,
              config.powerScaled
            );
            if (trRes && trRes.trainerMonsPatched > 0) {
              trainersPatched += trRes.trainersPatched;
              trainerMonsPatched += trRes.trainerMonsPatched;
              trainersDone = true;
              i++; // pula o trpoke já processado
            }
          }
        }
      }
    }
  }

  const applied = slotsPatched > 0 || trainerMonsPatched > 0;

  return {
    romBytes: patched,
    applied,
    console: 'nds',
    seed,
    routesPatched,
    slotsPatched,
    trainersPatched,
    trainerMonsPatched,
    gameName: header.gameName,
    fallbackCatalogOnly: !applied
  };
}

/**
 * Gera uma visão determinística das rotas de Unova (Gen 5) com espécies randomizadas
 * para o painel lateral do Nintendo DS, 100% sincronizada pela seed da sala.
 */
export function buildRandomizedGen5Routes(baseRoutes, rawConfig = {}) {
  const config = normalizeRandomizerConfig(rawConfig);
  if (!config.enabled || !config.wildEncounters || !Array.isArray(baseRoutes)) {
    return baseRoutes;
  }

  const seed = config.seed || 'UNOVA-SEED';
  const pool = buildGen5Pool(config.banLegendaries, true);
  const strongPool = pool.filter((p) => p.strong);
  const weakPool = pool.filter((p) => !p.strong);
  const rng = createSeededRng(`GEN5-ROUTES:${seed}`);

  return baseRoutes.map((route, idx) => {
    const encounters = Array.isArray(route.encounters) ? route.encounters : [];
    const used = new Set();
    const lvHint = route.category === 'Inicial' ? 5 : Math.min(55, 4 + idx * 1.4);

    const nextEncounters = encounters.map((origId) => {
      for (let attempt = 0; attempt < 12; attempt++) {
        const pick = pickReplacement(rng, origId, pool, strongPool, weakPool, config.powerScaled, lvHint);
        if (pick && !used.has(pick.natId)) {
          used.add(pick.natId);
          return pick.natId;
        }
      }
      const fallback = pool[Math.floor(rng() * pool.length)];
      return fallback ? fallback.natId : origId;
    });

    return {
      ...route,
      encounters: nextEncounters
    };
  });
}
