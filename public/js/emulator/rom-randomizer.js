/**
 * Randomizer determinístico e offline para Pokémon GBA (Gen 3) e Nintendo DS (Gen 5).
 * Compartilha exatamente a mesma semente (seed) da sala entre todos os jogadores
 * sem depender de APIs externas nem corromper cabeçalhos ou tamanhos de arquivo.
 */

import { internalToNationalSpeciesId } from '../data/routes-gen3.js';
import { GEN5_SPECIES_NAMES } from '../data/routes-gen5.js';
import {
  findWildMonHeadersOffset,
  nationalToInternalSpeciesId,
  parseGbaRomHeader,
  romPtrToOffset
} from './gen3-rom-parser.js';
import { parseNdsRomHeader } from './nds-bridge.js';

export const DEFAULT_RANDOMIZER_CONFIG = {
  enabled: false,
  seed: '',
  wildEncounters: true,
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

function pickReplacement(rng, originalNatId, pool, strongPool, weakPool, powerScaled, levelHint = 10) {
  if (!pool.length) return null;
  if (!powerScaled) {
    return pool[Math.floor(rng() * pool.length)];
  }
  const treatAsStrong = levelHint >= 32 || GEN5_STRONG_IDS.has(originalNatId);
  if (treatAsStrong && strongPool.length > 0 && rng() < 0.72) {
    return strongPool[Math.floor(rng() * strongPool.length)];
  }
  if (!treatAsStrong && weakPool.length > 0 && rng() < 0.88) {
    return weakPool[Math.floor(rng() * weakPool.length)];
  }
  return pool[Math.floor(rng() * pool.length)];
}

/**
 * Randomiza os encontros selvagens diretamente no binário da ROM GBA (.gba).
 * Preserva níveis, probabilidades e estrutura de ponteiros intactos.
 */
export function randomizeGbaRom(romBytes, rawConfig = {}) {
  const config = normalizeRandomizerConfig(rawConfig);
  if (!config.enabled || !config.wildEncounters || !romBytes || romBytes.length < 0x100) {
    return {
      romBytes,
      applied: false,
      console: 'gba',
      seed: config.seed || '',
      routesPatched: 0,
      slotsPatched: 0,
      gameName: ''
    };
  }

  const seed = config.seed || generateRandomizerSeed('GBA');
  const patched = new Uint8Array(romBytes);
  const header = parseGbaRomHeader(patched);
  const headersOffset = findWildMonHeadersOffset(patched, header.profile);

  if (headersOffset < 0) {
    return {
      romBytes: patched,
      applied: false,
      console: 'gba',
      seed,
      routesPatched: 0,
      slotsPatched: 0,
      gameName: header.gameName,
      reason: 'Tabela de encontros não localizada nesta ROM.'
    };
  }

  const pool = buildGen3Pool(config.banLegendaries);
  const strongPool = pool.filter((p) => p.strong);
  const weakPool = pool.filter((p) => !p.strong);
  const rng = createSeededRng(`GBA:${header.gameCode}:${seed}`);

  let cursor = headersOffset;
  let routesPatched = 0;
  let slotsPatched = 0;

  const patchTable = (infoPtr, slotCount) => {
    if (!infoPtr) return 0;
    const infoOff = romPtrToOffset(infoPtr, patched.length);
    if (infoOff < 0 || infoOff + 8 > patched.length) return 0;
    const tableOff = romPtrToOffset(readU32(patched, infoOff + 4), patched.length);
    if (tableOff < 0 || tableOff + slotCount * 4 > patched.length) return 0;

    // Mantém consistência por espécie dentro da mesma tabela (evita 12 espécies aleatórias diferentes na mesma grama)
    const tableMap = new Map();
    let changed = 0;

    for (let i = 0; i < slotCount; i++) {
      const eOff = tableOff + i * 4;
      const minLv = patched[eOff];
      const maxLv = patched[eOff + 1];
      const origInternalId = readU16(patched, eOff + 2);
      if (origInternalId === 0) continue;

      let replacement = tableMap.get(origInternalId);
      if (!replacement) {
        const origNatId = internalToNationalSpeciesId(origInternalId) || 0;
        const lvHint = Math.max(minLv, maxLv);
        replacement = pickReplacement(rng, origNatId, pool, strongPool, weakPool, config.powerScaled, lvHint);
        if (replacement) tableMap.set(origInternalId, replacement);
      }

      if (replacement) {
        writeU16(patched, eOff + 2, replacement.internalId);
        changed++;
      }
    }
    return changed;
  };

  let headerCount = 0;
  while (cursor + 20 <= patched.length && headerCount < 250) {
    const mapGroup = patched[cursor];
    const mapNum = patched[cursor + 1];
    if (mapGroup === 0xff && mapNum === 0xff) break;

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

  return {
    romBytes: patched,
    applied: slotsPatched > 0,
    console: 'gba',
    seed,
    routesPatched,
    slotsPatched,
    gameName: header.gameName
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

/**
 * Randomiza encontros selvagens no binário da ROM Nintendo DS (.nds) via varredura segura
 * dos arquivos NitroFS/NARC de Black, White, Black 2 e White 2.
 */
export function randomizeNdsRom(romBytes, rawConfig = {}, { inPlace = false } = {}) {
  const config = normalizeRandomizerConfig(rawConfig);
  if (!config.enabled || !config.wildEncounters || !romBytes || romBytes.length < 0x200) {
    return {
      romBytes,
      applied: false,
      console: 'nds',
      seed: config.seed || '',
      routesPatched: 0,
      slotsPatched: 0,
      gameName: ''
    };
  }

  const seed = config.seed || generateRandomizerSeed('NDS');
  const patched = inPlace ? romBytes : new Uint8Array(romBytes);
  const header = parseNdsRomHeader(patched);

  const pool = buildGen5Pool(config.banLegendaries, false);
  const strongPool = pool.filter((p) => p.strong);
  const weakPool = pool.filter((p) => !p.strong);
  const rng = createSeededRng(`NDS:${header.gameCode || header.gameVersion}:${seed}`);

  // Localiza FAT (File Allocation Table) no cabeçalho NitroFS (0x48 offset, 0x4C tamanho)
  const fatOffset = readU32(patched, 0x48);
  const fatSize = readU32(patched, 0x4c);

  let routesPatched = 0;
  let slotsPatched = 0;

  if (fatOffset >= 0x200 && fatSize >= 80 && fatOffset + fatSize <= patched.length) {
    const numFiles = Math.floor(fatSize / 8);
    if (numFiles >= 10 && numFiles <= 30000) {
      for (let i = 0; i < numFiles; i++) {
        const start = readU32(patched, fatOffset + i * 8);
        const end = readU32(patched, fatOffset + i * 8 + 4);
        const size = end - start;
        if (size < 256 || size > 262144 || end > patched.length) continue;
        if (readAscii4(patched, start) !== 'NARC') continue;

        const res = tryPatchGen5EncounterNarc(
          patched,
          start,
          size,
          rng,
          pool,
          strongPool,
          weakPool,
          config.powerScaled
        );
        if (res && res.slotsPatched > 0) {
          routesPatched += res.filesPatched;
          slotsPatched += res.slotsPatched;
          break; // Em BW/B2W2 existe exatamente um NARC principal de encontros selvagens
        }
      }
    }
  }

  return {
    romBytes: patched,
    applied: slotsPatched > 0,
    console: 'nds',
    seed,
    routesPatched,
    slotsPatched,
    gameName: header.gameName,
    fallbackCatalogOnly: slotsPatched === 0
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
