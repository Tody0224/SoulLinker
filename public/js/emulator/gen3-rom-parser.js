/**
 * Extrator 100% nativo para ROMs de Pokémon 3ª Geração (.gba).
 * Lê diretamente do binário da ROM:
 *  - Cabeçalho GBA (Game Code, título, revisão)
 *  - Tabelas de encontros selvagens (gWildMonHeaders): Grama, Água/Surf, Pesca (Old/Good/Super) e Rock Smash
 *  - Nomes das espécies codificados em GBA (gSpeciesNames)
 *  - Sprites frontais 64x64 4bpp comprimidos em LZ77 (0x10) + paletas BGR555 (gMonFrontPicTable / gMonPaletteTable)
 *  - Descoberta heurística para Randomizers e ROM hacks que reponteiam tabelas
 */

import {
  decodeGbaString,
  GEN3_INTERNAL_TO_NATIONAL,
  getRoutesForGame,
  getSpeciesName,
  internalToNationalSpeciesId,
  mapCoordsToRouteId,
  SPECIES_NAMES
} from '../data/routes-gen3.js';

export const LAND_PROBS = [20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1];
export const WATER_PROBS = [60, 30, 5, 4, 1];
export const ROCK_SMASH_PROBS = [60, 30, 5, 4, 1];
export const FISHING_RODS = [
  { key: 'old', label: 'Old Rod', start: 0, probs: [70, 30] },
  { key: 'good', label: 'Good Rod', start: 2, probs: [60, 20, 20] },
  { key: 'super', label: 'Super Rod', start: 5, probs: [40, 40, 15, 4, 1] }
];

const ROM_PROFILES = {
  BPEE_0: {
    gameVersion: 'emerald',
    gameName: 'Pokémon Emerald (US/EU)',
    wildHeadersPtrSlots: [0x000b4c5c, 0x000b4d10],
    wildHeadersOffset: 0x00552d48,
    speciesNamesOffset: 0x003185c8,
    frontPicTableOffset: 0x0030a18c,
    paletteTableOffset: 0x00303678,
    iconTableOffset: 0x0057bca8,
    iconPalIndexOffset: 0x0057c318,
    iconPalettesOffset: 0x0057c4b8
  },
  BPRE_0: {
    gameVersion: 'firered',
    gameName: 'Pokémon FireRed v1.0',
    wildHeadersPtrSlots: [0x00082800],
    wildHeadersOffset: 0x003c9cb8,
    speciesNamesOffset: 0x00245ee0,
    frontPicTableOffset: 0x002350ac,
    paletteTableOffset: 0x0023730c,
    iconTableOffset: 0x003d37a0,
    iconPalIndexOffset: 0x003d3e80,
    iconPalettesOffset: 0x003d3740
  },
  BPRE_1: {
    gameVersion: 'firered',
    gameName: 'Pokémon FireRed v1.1',
    wildHeadersPtrSlots: [0x00082870],
    wildHeadersOffset: 0x003c9d28,
    speciesNamesOffset: 0x00245f50,
    frontPicTableOffset: 0x0023511c,
    paletteTableOffset: 0x0023737c,
    iconTableOffset: 0x003d3810,
    iconPalIndexOffset: 0x003d3ef0,
    iconPalettesOffset: 0x003d37b0
  },
  BPGE_0: {
    gameVersion: 'firered',
    gameName: 'Pokémon LeafGreen v1.0',
    wildHeadersPtrSlots: [0x000827dc],
    wildHeadersOffset: 0x003c9af4,
    speciesNamesOffset: 0x00245ebc,
    frontPicTableOffset: 0x00235088,
    paletteTableOffset: 0x002372e8,
    iconTableOffset: 0x003d35dc,
    iconPalIndexOffset: 0x003d3cbc,
    iconPalettesOffset: 0x003d357c
  },
  BPGE_1: {
    gameVersion: 'firered',
    gameName: 'Pokémon LeafGreen v1.1',
    wildHeadersPtrSlots: [0x0008284c],
    wildHeadersOffset: 0x003c9b64,
    speciesNamesOffset: 0x00245f2c,
    frontPicTableOffset: 0x002350f8,
    paletteTableOffset: 0x00237358,
    iconTableOffset: 0x003d364c,
    iconPalIndexOffset: 0x003d3d2c,
    iconPalettesOffset: 0x003d35ec
  }
};

// Mapeamento inverso National Dex (1..386) -> Gen 3 Internal ID (1..411)
const NATIONAL_TO_INTERNAL = {};
for (const [intIdStr, natId] of Object.entries(GEN3_INTERNAL_TO_NATIONAL)) {
  if (natId && !NATIONAL_TO_INTERNAL[natId]) {
    NATIONAL_TO_INTERNAL[natId] = Number(intIdStr);
  }
}

export function nationalToInternalSpeciesId(nationalId) {
  return NATIONAL_TO_INTERNAL[nationalId] || 0;
}

function readU16(rom, off) {
  return rom[off] | (rom[off + 1] << 8);
}

function readU32(rom, off) {
  return (rom[off] | (rom[off + 1] << 8) | (rom[off + 2] << 16) | (rom[off + 3] << 24)) >>> 0;
}

export function romPtrToOffset(ptr, romLength) {
  if (ptr < 0x08000000 || ptr >= 0x0a000000) return -1;
  const off = ptr - 0x08000000;
  return off >= 0 && off < romLength ? off : -1;
}

/**
 * Descompressor oficial GBA BIOS LZ77 (header 0x10).
 */
export function decompressGbaLz77(rom, offset, maxOut = 16384) {
  if (offset < 0 || offset + 4 > rom.length) return null;
  if (rom[offset] !== 0x10) return null;

  const outLen = rom[offset + 1] | (rom[offset + 2] << 8) | (rom[offset + 3] << 16);
  if (outLen === 0 || outLen > maxOut) return null;

  const out = new Uint8Array(outLen);
  let src = offset + 4;
  let dst = 0;

  while (dst < outLen && src < rom.length) {
    const flags = rom[src++];
    for (let bit = 7; bit >= 0 && dst < outLen; bit--) {
      if ((flags & (1 << bit)) === 0) {
        if (src >= rom.length) return null;
        out[dst++] = rom[src++];
      } else {
        if (src + 1 >= rom.length) return null;
        const b1 = rom[src++];
        const b2 = rom[src++];
        const length = ((b1 >>> 4) & 0x0f) + 3;
        const disp = (((b1 & 0x0f) << 8) | b2) + 1;
        if (disp > dst) return null;
        for (let k = 0; k < length && dst < outLen; k++) {
          out[dst] = out[dst - disp];
          dst++;
        }
      }
    }
  }

  return dst === outLen ? out : null;
}

/**
 * Converte paleta GBA 15-bit BGR555 (32 bytes = 16 cores) para array RGBA.
 * Índice 0 é sempre transparente no hardware do GBA.
 */
export function decodeGbaPaletteBgr555(palBytes) {
  const rgba = new Array(16);
  for (let i = 0; i < 16; i++) {
    const off = i * 2;
    const raw = off + 1 < palBytes.length ? palBytes[off] | (palBytes[off + 1] << 8) : 0;
    const r = Math.round(((raw & 0x1f) * 255) / 31);
    const g = Math.round((((raw >>> 5) & 0x1f) * 255) / 31);
    const b = Math.round((((raw >>> 10) & 0x1f) * 255) / 31);
    rgba[i] = [r, g, b, i === 0 ? 0 : 255];
  }
  return rgba;
}

/**
 * Decodifica tiles GBA 4bpp (8x8 pixels por tile, 32 bytes/tile) em buffer RGBA.
 */
export function decodeGba4bppTiles(tileBytes, paletteRgba, widthTiles = 8, heightTiles = 8) {
  const width = widthTiles * 8;
  const height = heightTiles * 8;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const totalTiles = widthTiles * heightTiles;

  for (let t = 0; t < totalTiles; t++) {
    const tx = (t % widthTiles) * 8;
    const ty = Math.floor(t / widthTiles) * 8;
    const tileBase = t * 32;
    if (tileBase + 32 > tileBytes.length) break;

    for (let py = 0; py < 8; py++) {
      for (let px = 0; px < 8; px += 2) {
        const byte = tileBytes[tileBase + py * 4 + (px >> 1)];
        const idxLo = byte & 0x0f;
        const idxHi = (byte >>> 4) & 0x0f;

        const cLo = paletteRgba[idxLo] || [0, 0, 0, 0];
        const outLo = ((ty + py) * width + (tx + px)) * 4;
        pixels[outLo] = cLo[0];
        pixels[outLo + 1] = cLo[1];
        pixels[outLo + 2] = cLo[2];
        pixels[outLo + 3] = cLo[3];

        const cHi = paletteRgba[idxHi] || [0, 0, 0, 0];
        const outHi = ((ty + py) * width + (tx + px + 1)) * 4;
        pixels[outHi] = cHi[0];
        pixels[outHi + 1] = cHi[1];
        pixels[outHi + 2] = cHi[2];
        pixels[outHi + 3] = cHi[3];
      }
    }
  }

  return { width, height, pixels };
}

export function parseGbaRomHeader(rom) {
  if (!rom || rom.length < 0xc0) {
    return { title: 'ROM Desconhecida', gameCode: 'UNKN', revision: 0, gameVersion: 'emerald', gameName: 'ROM GBA' };
  }

  let title = '';
  for (let i = 0xa0; i < 0xac; i++) {
    const c = rom[i];
    if (c >= 0x20 && c <= 0x7e) title += String.fromCharCode(c);
  }
  let gameCode = '';
  for (let i = 0xac; i < 0xb0; i++) {
    const c = rom[i];
    if (c >= 0x20 && c <= 0x7e) gameCode += String.fromCharCode(c);
  }
  const revision = rom[0xbc];
  const profileKey = `${gameCode}_${revision}`;
  const profile = ROM_PROFILES[profileKey] || ROM_PROFILES[`${gameCode}_0`] || null;

  let gameVersion = profile?.gameVersion || 'emerald';
  if (!profile && (gameCode.startsWith('BPR') || gameCode.startsWith('BPG'))) {
    gameVersion = 'firered';
  }

  return {
    title: title.trim() || 'Pokémon GBA',
    gameCode: gameCode || 'UNKN',
    revision,
    gameVersion,
    gameName: profile?.gameName || `${title.trim() || 'Pokémon'} (${gameCode || 'GBA'})`,
    profile
  };
}

function formatSpeciesCase(raw) {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/(^|[\s\-.'])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

/**
 * Localiza gSpeciesNames buscando o perfil conhecido ou a assinatura binária GBA de "BULBASAUR" + "IVYSAUR".
 */
export function findSpeciesNamesOffset(rom, profile) {
  // "BULBASAUR\xFF" em GBA charmap
  const bulbaSig = [0xbc, 0xcf, 0xc6, 0xbc, 0xbb, 0xcd, 0xbb, 0xcf, 0xcc, 0xff];
  const ivySig = [0xc3, 0xd0, 0xd3, 0xcd, 0xbb, 0xcf, 0xcc, 0xff];

  const matchesAt = (off) => {
    if (off < 0 || off + 22 > rom.length) return false;
    for (let i = 0; i < bulbaSig.length; i++) {
      if (rom[off + i] !== bulbaSig[i]) return false;
    }
    for (let i = 0; i < ivySig.length; i++) {
      if (rom[off + 11 + i] !== ivySig[i]) return false;
    }
    return true;
  };

  if (profile?.speciesNamesOffset !== undefined) {
    // Index 0 é "??????????", Index 1 é BULBASAUR (+11)
    if (matchesAt(profile.speciesNamesOffset + 11)) {
      return profile.speciesNamesOffset;
    }
  }

  // Varredura rápida na ROM inteira por BULBASAUR + IVYSAUR (suporta ROM hacks/traduções com nomes padrão)
  const limit = rom.length - 25;
  for (let i = 0x100; i < limit; i++) {
    if (rom[i] === 0xbc && rom[i + 1] === 0xcf && rom[i + 2] === 0xc6 && matchesAt(i)) {
      return i - 11;
    }
  }

  return -1;
}

export function parseSpeciesNamesFromRom(rom, offset) {
  const byInternal = {};
  const byNational = { ...SPECIES_NAMES };

  if (offset < 0 || offset + 412 * 11 > rom.length) {
    for (const [intIdStr, natId] of Object.entries(GEN3_INTERNAL_TO_NATIONAL)) {
      byInternal[Number(intIdStr)] = SPECIES_NAMES[natId] || `Pokémon #${natId}`;
    }
    return { byInternal, byNational, extractedFromRom: false };
  }

  for (let internalId = 1; internalId <= 411; internalId++) {
    const start = offset + internalId * 11;
    const raw = decodeGbaString(rom.subarray(start, start + 11));
    const formatted = formatSpeciesCase(raw);
    const natId = internalToNationalSpeciesId(internalId);
    if (formatted && natId) {
      byInternal[internalId] = formatted;
      byNational[natId] = formatted;
    }
  }

  return { byInternal, byNational, extractedFromRom: true };
}

function validateWildInfoPtr(rom, ptr, slotCount) {
  if (ptr === 0) return true;
  const infoOff = romPtrToOffset(ptr, rom.length);
  if (infoOff < 0 || infoOff + 8 > rom.length) return false;

  const rate = rom[infoOff];
  if (rate === 0 || rate > 250) return false;

  const tablePtr = readU32(rom, infoOff + 4);
  const tableOff = romPtrToOffset(tablePtr, rom.length);
  if (tableOff < 0 || tableOff + slotCount * 4 > rom.length) return false;

  for (let i = 0; i < slotCount; i++) {
    const eOff = tableOff + i * 4;
    const minLv = rom[eOff];
    const maxLv = rom[eOff + 1];
    const species = readU16(rom, eOff + 2);
    if (minLv < 1 || minLv > 100 || maxLv < minLv || maxLv > 100) return false;
    if (species < 1 || species > 411) return false;
  }
  return true;
}

export function validateWildMonHeadersAt(rom, offset, minValidEntries = 2) {
  if (offset < 0 || offset + 20 > rom.length) return 0;

  let validCount = 0;
  let cursor = offset;

  while (cursor + 20 <= rom.length && validCount < 250) {
    const mapGroup = rom[cursor];
    const mapNum = rom[cursor + 1];
    if (mapGroup === 0xff && mapNum === 0xff) {
      return validCount >= minValidEntries ? validCount : 0;
    }
    if (mapGroup > 45 || mapNum > 140) return 0;

    const landPtr = readU32(rom, cursor + 4);
    const waterPtr = readU32(rom, cursor + 8);
    const rockPtr = readU32(rom, cursor + 12);
    const fishPtr = readU32(rom, cursor + 16);

    if (landPtr === 0 && waterPtr === 0 && rockPtr === 0 && fishPtr === 0) return 0;
    if (!validateWildInfoPtr(rom, landPtr, 12)) return 0;
    if (!validateWildInfoPtr(rom, waterPtr, 5)) return 0;
    if (!validateWildInfoPtr(rom, rockPtr, 5)) return 0;
    if (!validateWildInfoPtr(rom, fishPtr, 10)) return 0;

    validCount++;
    cursor += 20;
  }

  return validCount >= minValidEntries ? validCount : 0;
}

/**
 * Localiza gWildMonHeaders na ROM:
 * 1) Ponteiro indireto nos literal pools (captura Randomizers que reponteiam a tabela!)
 * 2) Offset oficial da versão
 * 3) Varredura estrutural heurística para ROM hacks profundamente modificadas
 */
export function findWildMonHeadersOffset(rom, profile) {
  // 1) Ponteiros indiretos em código (prioridade para Randomizers!)
  if (profile?.wildHeadersPtrSlots) {
    for (const slot of profile.wildHeadersPtrSlots) {
      if (slot + 4 <= rom.length) {
        const ptr = readU32(rom, slot);
        const off = romPtrToOffset(ptr, rom.length);
        if (off >= 0 && validateWildMonHeadersAt(rom, off, 2) > 0) {
          return off;
        }
      }
    }
  }

  // 2) Offset vanilla conhecido
  if (profile?.wildHeadersOffset !== undefined) {
    if (validateWildMonHeadersAt(rom, profile.wildHeadersOffset, 2) > 0) {
      return profile.wildHeadersOffset;
    }
  }

  // 3) Varredura heurística por terminador FF FF 00 00 00 00 00 00 precedido de registros válidos de 20 bytes
  for (let pos = 0x1000; pos + 20 <= rom.length; pos += 4) {
    if (
      rom[pos] === 0xff &&
      rom[pos + 1] === 0xff &&
      readU32(rom, pos + 4) === 0 &&
      readU32(rom, pos + 8) === 0 &&
      readU32(rom, pos + 12) === 0 &&
      readU32(rom, pos + 16) === 0
    ) {
      // Volta de 20 em 20 bytes enquanto forem registros válidos
      let start = pos;
      let count = 0;
      while (start >= 20 && count < 220) {
        const prev = start - 20;
        const mg = rom[prev];
        const mn = rom[prev + 1];
        if (mg > 45 || mn > 140) break;
        const p1 = readU32(rom, prev + 4);
        const p2 = readU32(rom, prev + 8);
        const p3 = readU32(rom, prev + 12);
        const p4 = readU32(rom, prev + 16);
        if (p1 === 0 && p2 === 0 && p3 === 0 && p4 === 0) break;
        if (
          !validateWildInfoPtr(rom, p1, 12) ||
          !validateWildInfoPtr(rom, p2, 5) ||
          !validateWildInfoPtr(rom, p3, 5) ||
          !validateWildInfoPtr(rom, p4, 10)
        ) {
          break;
        }
        start = prev;
        count++;
      }
      if (count >= 2) {
        return start;
      }
    }
  }

  return -1;
}

function consolidateSlots(rom, tableOff, probs, namesByNational, startIndex = 0) {
  const bySpecies = new Map();
  for (let i = 0; i < probs.length; i++) {
    const eOff = tableOff + (startIndex + i) * 4;
    const minLv = rom[eOff];
    const maxLv = rom[eOff + 1];
    const internalId = readU16(rom, eOff + 2);
    const speciesId = internalToNationalSpeciesId(internalId);
    if (!speciesId) continue;

    const existing = bySpecies.get(speciesId);
    if (existing) {
      existing.chance += probs[i];
      existing.minLevel = Math.min(existing.minLevel, minLv);
      existing.maxLevel = Math.max(existing.maxLevel, maxLv);
    } else {
      bySpecies.set(speciesId, {
        speciesId,
        internalSpeciesId: internalId,
        name: namesByNational[speciesId] || getSpeciesName(speciesId),
        minLevel: minLv,
        maxLevel: maxLv,
        chance: probs[i]
      });
    }
  }

  return Array.from(bySpecies.values()).sort((a, b) => b.chance - a.chance || a.speciesId - b.speciesId);
}

function mergeMethodEntries(existingList, incomingList) {
  if (!existingList || existingList.length === 0) return incomingList;
  if (!incomingList || incomingList.length === 0) return existingList;

  const merged = new Map();
  for (const item of existingList) {
    merged.set(item.speciesId, { ...item });
  }
  for (const item of incomingList) {
    const prev = merged.get(item.speciesId);
    if (prev) {
      prev.minLevel = Math.min(prev.minLevel, item.minLevel);
      prev.maxLevel = Math.max(prev.maxLevel, item.maxLevel);
      prev.chance = Math.max(prev.chance, item.chance);
    } else {
      merged.set(item.speciesId, { ...item });
    }
  }
  return Array.from(merged.values()).sort((a, b) => b.chance - a.chance || a.speciesId - b.speciesId);
}

/**
 * Extrai todos os encontros selvagens da ROM agrupados por routeId e método
 * (Grama, Água/Surf, Pesca [Old/Good/Super Rod] e Rock Smash).
 */
export function parseWildEncountersFromRom(rom, headersOffset, gameVersion, namesByNational) {
  const routesById = {};
  let parsedHeaderCount = 0;

  if (headersOffset < 0) {
    return { routesById, parsedHeaderCount };
  }

  let cursor = headersOffset;
  while (cursor + 20 <= rom.length && parsedHeaderCount < 250) {
    const mapGroup = rom[cursor];
    const mapNum = rom[cursor + 1];
    if (mapGroup === 0xff && mapNum === 0xff) break;

    const landPtr = readU32(rom, cursor + 4);
    const waterPtr = readU32(rom, cursor + 8);
    const rockPtr = readU32(rom, cursor + 12);
    const fishPtr = readU32(rom, cursor + 16);
    cursor += 20;
    parsedHeaderCount++;

    const routeId = mapCoordsToRouteId(gameVersion, mapGroup, mapNum);
    if (routeId === null || routeId === undefined) continue;

    if (!routesById[routeId]) {
      routesById[routeId] = {
        routeId,
        mapGroup,
        mapNum,
        methods: {
          land: [],
          water: [],
          rockSmash: [],
          fishingOld: [],
          fishingGood: [],
          fishingSuper: []
        }
      };
    }

    const bucket = routesById[routeId].methods;

    if (landPtr) {
      const infoOff = romPtrToOffset(landPtr, rom.length);
      const tableOff = infoOff >= 0 ? romPtrToOffset(readU32(rom, infoOff + 4), rom.length) : -1;
      if (tableOff >= 0) {
        bucket.land = mergeMethodEntries(
          bucket.land,
          consolidateSlots(rom, tableOff, LAND_PROBS, namesByNational)
        );
      }
    }

    if (waterPtr) {
      const infoOff = romPtrToOffset(waterPtr, rom.length);
      const tableOff = infoOff >= 0 ? romPtrToOffset(readU32(rom, infoOff + 4), rom.length) : -1;
      if (tableOff >= 0) {
        bucket.water = mergeMethodEntries(
          bucket.water,
          consolidateSlots(rom, tableOff, WATER_PROBS, namesByNational)
        );
      }
    }

    if (rockPtr) {
      const infoOff = romPtrToOffset(rockPtr, rom.length);
      const tableOff = infoOff >= 0 ? romPtrToOffset(readU32(rom, infoOff + 4), rom.length) : -1;
      if (tableOff >= 0) {
        bucket.rockSmash = mergeMethodEntries(
          bucket.rockSmash,
          consolidateSlots(rom, tableOff, ROCK_SMASH_PROBS, namesByNational)
        );
      }
    }

    if (fishPtr) {
      const infoOff = romPtrToOffset(fishPtr, rom.length);
      const tableOff = infoOff >= 0 ? romPtrToOffset(readU32(rom, infoOff + 4), rom.length) : -1;
      if (tableOff >= 0) {
        bucket.fishingOld = mergeMethodEntries(
          bucket.fishingOld,
          consolidateSlots(rom, tableOff, FISHING_RODS[0].probs, namesByNational, FISHING_RODS[0].start)
        );
        bucket.fishingGood = mergeMethodEntries(
          bucket.fishingGood,
          consolidateSlots(rom, tableOff, FISHING_RODS[1].probs, namesByNational, FISHING_RODS[1].start)
        );
        bucket.fishingSuper = mergeMethodEntries(
          bucket.fishingSuper,
          consolidateSlots(rom, tableOff, FISHING_RODS[2].probs, namesByNational, FISHING_RODS[2].start)
        );
      }
    }
  }

  return { routesById, parsedHeaderCount };
}

/**
 * Gera um ícone SVG limpo offline (zero requisições externas) como fallback
 * quando nenhuma ROM está carregada ou se a ROM hack usar formato gráfico não-padrão.
 */
export function buildFallbackSpriteSvg(speciesId, label = '') {
  const hue = ((Number(speciesId) || 1) * 47) % 360;
  const initials = String(label || `#${speciesId || '?'}`).slice(0, 2).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40" rx="8" fill="hsl(${hue} 38% 18%)" stroke="hsl(${hue} 55% 48%)" stroke-width="1.5"/><path d="M8 20h24" stroke="hsl(${hue} 45% 36%)" stroke-width="1.5"/><circle cx="20" cy="20" r="6" fill="hsl(${hue} 38% 14%)" stroke="hsl(${hue} 65% 62%)" stroke-width="1.5"/><text x="20" y="23" text-anchor="middle" fill="#f4f4ff" font-family="monospace" font-size="8" font-weight="700">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Decodifica o sprite frontal 64x64 LZ77 + paleta BGR555 de uma espécie direto da ROM.
 * Retorna { width, height, pixels } ou null se indisponível.
 */
export function extractSpeciesFrontSpritePixels(rom, profile, nationalId) {
  if (!rom || !profile || !nationalId) return null;
  const internalId = nationalToInternalSpeciesId(nationalId);
  if (!internalId) return null;

  const picEntryOff = profile.frontPicTableOffset + internalId * 8;
  const palEntryOff = profile.paletteTableOffset + internalId * 8;
  if (picEntryOff + 8 > rom.length || palEntryOff + 8 > rom.length) return null;

  const picOff = romPtrToOffset(readU32(rom, picEntryOff), rom.length);
  const palOff = romPtrToOffset(readU32(rom, palEntryOff), rom.length);
  if (picOff < 0 || palOff < 0) return null;

  const tileBytes = decompressGbaLz77(rom, picOff, 4096);
  const palBytes = decompressGbaLz77(rom, palOff, 64);
  if (!tileBytes || tileBytes.length < 2048 || !palBytes || palBytes.length < 32) {
    return null;
  }

  const palette = decodeGbaPaletteBgr555(palBytes);
  return decodeGba4bppTiles(tileBytes, palette, 8, 8);
}

/**
 * Catálogo vivo extraído diretamente da ROM carregada pelo jogador.
 */
export class Gen3RomCatalog {
  constructor(romBytes) {
    this.rom = romBytes instanceof Uint8Array ? romBytes : new Uint8Array(romBytes || 0);
    this.header = parseGbaRomHeader(this.rom);
    this.profile = this.header.profile;

    const namesOffset = findSpeciesNamesOffset(this.rom, this.profile);
    const parsedNames = parseSpeciesNamesFromRom(this.rom, namesOffset);
    this.speciesNamesByInternal = parsedNames.byInternal;
    this.speciesNamesByNational = parsedNames.byNational;
    this.namesFromRom = parsedNames.extractedFromRom;

    const wildOffset = findWildMonHeadersOffset(this.rom, this.profile);
    const parsedWild = parseWildEncountersFromRom(
      this.rom,
      wildOffset,
      this.header.gameVersion,
      this.speciesNamesByNational
    );
    this.wildHeadersOffset = wildOffset;
    this.routesById = parsedWild.routesById;
    this.parsedHeaderCount = parsedWild.parsedHeaderCount;
    this.encountersFromRom = Object.keys(this.routesById).length > 0;

    this._spriteCache = new Map();
  }

  getSpeciesName(nationalId) {
    return this.speciesNamesByNational[nationalId] || getSpeciesName(nationalId);
  }

  getRouteEncounters(routeId) {
    const fromRom = this.routesById[routeId];
    if (fromRom) {
      return {
        source: 'ROM',
        methods: fromRom.methods
      };
    }

    // Fallback para cidades/iniciais que não possuem grama selvagem na tabela gWildMonHeaders
    const staticRoute = getRoutesForGame(this.header.gameVersion).find((r) => r.id === routeId);
    if (staticRoute && staticRoute.encounters && staticRoute.encounters.length > 0) {
      const equalPct = Math.round(100 / staticRoute.encounters.length);
      return {
        source: staticRoute.category === 'Inicial' ? 'STARTER' : 'FALLBACK',
        methods: {
          land: staticRoute.encounters.map((id) => ({
            speciesId: id,
            name: this.getSpeciesName(id),
            minLevel: staticRoute.category === 'Inicial' ? 5 : null,
            maxLevel: staticRoute.category === 'Inicial' ? 5 : null,
            chance: staticRoute.category === 'Inicial' ? null : equalPct
          })),
          water: [],
          rockSmash: [],
          fishingOld: [],
          fishingGood: [],
          fishingSuper: []
        }
      };
    }

    return {
      source: 'NONE',
      methods: {
        land: [],
        water: [],
        rockSmash: [],
        fishingOld: [],
        fishingGood: [],
        fishingSuper: []
      }
    };
  }

  /**
   * Decodifica e armazena em cache o sprite frontal 64x64 extraído direto da ROM como Data URL PNG.
   * Zero chamadas de rede externas!
   */
  getSpriteDataUrl(nationalId) {
    if (!nationalId) return '';
    if (this._spriteCache.has(nationalId)) {
      return this._spriteCache.get(nationalId);
    }

    let dataUrl = '';
    try {
      const decoded = extractSpeciesFrontSpritePixels(this.rom, this.profile, nationalId);
      if (decoded && typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = decoded.width;
        canvas.height = decoded.height;
        const ctx = canvas.getContext('2d');
        const imgData = new ImageData(decoded.pixels, decoded.width, decoded.height);
        ctx.putImageData(imgData, 0, 0);
        dataUrl = canvas.toDataURL('image/png');
      }
    } catch {
      // fallback abaixo
    }

    if (!dataUrl) {
      dataUrl = buildFallbackSpriteSvg(nationalId, this.getSpeciesName(nationalId));
    }

    this._spriteCache.set(nationalId, dataUrl);
    return dataUrl;
  }

  getSummary() {
    return {
      gameCode: this.header.gameCode,
      gameName: this.header.gameName,
      gameVersion: this.header.gameVersion,
      routesDiscovered: Object.keys(this.routesById).length,
      namesFromRom: this.namesFromRom,
      encountersFromRom: this.encountersFromRom
    };
  }
}
