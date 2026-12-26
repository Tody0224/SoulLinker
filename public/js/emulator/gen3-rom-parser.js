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
    frontPicTableOffset: 0x00301418,
    altFrontPicTableOffsets: [0x003028b8, 0x0030a18c],
    paletteTableOffset: 0x00303678,
    iconTableOffset: 0x0057bca8,
    iconPalIndexOffset: 0x0057c318,
    iconPalettesOffset: 0x0057c4b8,
    trainersOffset: 0x00310030,
    trainersCount: 855,
    starterMonOffset: 0x005b1df8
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
    iconPalettesOffset: 0x003d3740,
    trainersOffset: 0x0023eac8,
    trainersCount: 743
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
    iconPalettesOffset: 0x003d37b0,
    trainersOffset: 0x0023eb38,
    trainersCount: 743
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
    iconPalettesOffset: 0x003d357c,
    trainersOffset: 0x0023eaa4,
    trainersCount: 743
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
    iconPalettesOffset: 0x003d35ec,
    trainersOffset: 0x0023eb14,
    trainersCount: 743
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

function findAsciiToken(bytes, token, maxScanBytes = bytes?.length || 0) {
  if (!bytes || !token) return false;
  const tLen = token.length;
  const limit = Math.min(bytes.length, maxScanBytes) - tLen;
  if (limit < 0) return false;
  const upper = token.toUpperCase();
  const codes = new Uint8Array(tLen);
  for (let i = 0; i < tLen; i++) codes[i] = upper.charCodeAt(i);
  const first = codes[0];
  for (let i = 0; i <= limit; i++) {
    const b = bytes[i];
    if (b !== first && b !== first + 32) continue;
    let ok = true;
    for (let j = 1; j < tLen; j++) {
      const c = bytes[i + j];
      const u = codes[j];
      if (c !== u && c !== u + 32) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * Detecta ROMs do Pokémon Quetzal (hack baseada em Emerald com Multiplayer nativo por Cabo Link).
 * Evita aplicar patches de Emerald vanilla que corrompem tabelas expandidas.
 */
export function isQuetzalRom(rom, fileName = '') {
  if (/quetzal/i.test(String(fileName || ''))) return true;
  if (!rom || rom.length < 0x100) return false;

  // Título interno (0xA0..0xAB)
  let headerTitle = '';
  for (let i = 0xa0; i < 0xac; i++) {
    const c = rom[i];
    if (c >= 0x20 && c <= 0x7e) headerTitle += String.fromCharCode(c);
  }
  if (/quetzal/i.test(headerTitle)) return true;

  // ROMs do Quetzal são expandidas (32 MB) com identificador no início ou na região de strings do jogo
  if (rom.length >= 24 * 1024 * 1024) {
    if (findAsciiToken(rom, 'QUETZAL', 0x400000)) return true;
    if (findAsciiToken(rom, 'PKMN QUETZAL', rom.length)) return true;
    if (findAsciiToken(rom, 'TENMA', 0x400000) && findAsciiToken(rom, 'MPLAYER', 0x800000)) return true;
  }
  return false;
}

export function parseGbaRomHeader(rom, fileName = '') {
  if (!rom || rom.length < 0xc0) {
    return {
      title: 'ROM Desconhecida',
      gameCode: 'UNKN',
      revision: 0,
      gameVersion: 'emerald',
      gameName: 'ROM GBA',
      isQuetzal: isQuetzalRom(rom, fileName),
      isRomHack: false
    };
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
  const quetzal = isQuetzalRom(rom, fileName);

  let gameVersion = profile?.gameVersion || 'emerald';
  if (!profile && (gameCode.startsWith('BPR') || gameCode.startsWith('BPG'))) {
    gameVersion = 'firered';
  }

  const gameName = quetzal
    ? 'Pokémon Quetzal'
    : (profile?.gameName || `${title.trim() || 'Pokémon'} (${gameCode || 'GBA'})`);

  return {
    title: title.trim() || 'Pokémon GBA',
    gameCode: gameCode || 'UNKN',
    revision,
    gameVersion,
    gameName,
    profile: quetzal ? null : profile,
    isQuetzal: quetzal,
    isRomHack: quetzal || rom.length > 16 * 1024 * 1024
  };
}

function formatSpeciesCase(raw) {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/(^|[\s\-.'])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

/**
 * Lê a estrutura oficial GFRomHeader localizada em 0x00000100 em toda ROM Pokémon Gen 3
 * (Emerald, FireRed, LeafGreen, Ruby, Sapphire — todas as regiões, traduções e Randomizers).
 */
export function parseGfRomHeader(rom) {
  if (!rom || rom.length < 0x160) return null;

  const tryAt = (base) => {
    if (base < 0 || base + 0x48 > rom.length) return null;
    let name = '';
    for (let i = 0; i < 32; i++) {
      const c = rom[base + 0x08 + i];
      if (c === 0) break;
      if (c >= 0x20 && c <= 0x7e) name += String.fromCharCode(c);
    }
    const frontPics = romPtrToOffset(readU32(rom, base + 0x28), rom.length);
    const backPics = romPtrToOffset(readU32(rom, base + 0x2c), rom.length);
    const normalPals = romPtrToOffset(readU32(rom, base + 0x30), rom.length);
    const icons = romPtrToOffset(readU32(rom, base + 0x38), rom.length);
    const iconPalIds = romPtrToOffset(readU32(rom, base + 0x3c), rom.length);
    const iconPals = romPtrToOffset(readU32(rom, base + 0x40), rom.length);
    const speciesNames = romPtrToOffset(readU32(rom, base + 0x44), rom.length);

    const hasPokemonName = name.toLowerCase().includes('pokemon');
    const validPtrCount = [frontPics, backPics, normalPals, icons, speciesNames].filter((x) => x >= 0).length;
    if (!hasPokemonName && validPtrCount < 3) return null;

    return {
      offset: base,
      gameName: name.trim(),
      frontPicTableOffset: frontPics,
      backPicTableOffset: backPics,
      paletteTableOffset: normalPals,
      iconTableOffset: icons,
      iconPalIndexOffset: iconPalIds,
      iconPalettesOffset: iconPals,
      speciesNamesOffset: speciesNames
    };
  };

  const atStd = tryAt(0x100);
  if (atStd) return atStd;

  for (let off = 0xc0; off <= 0x300 && off + 0x48 <= rom.length; off += 4) {
    const found = tryAt(off);
    if (found) return found;
  }
  return null;
}

/**
 * Localiza gSpeciesNames buscando GFRomHeader, o perfil conhecido ou a assinatura binária GBA de "BULBASAUR" + "IVYSAUR".
 */
export function findSpeciesNamesOffset(rom, profile, gfHeader = null) {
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

  if (gfHeader && gfHeader.speciesNamesOffset >= 0 && gfHeader.speciesNamesOffset + 412 * 11 <= rom.length) {
    // Valida que index 1 tem texto GBA legível (suporta traduções onde Bulbasaur foi mantido ou traduzido)
    const sampleName = decodeGbaString(rom.subarray(gfHeader.speciesNamesOffset + 11, gfHeader.speciesNamesOffset + 22));
    if (sampleName.length >= 3) {
      return gfHeader.speciesNamesOffset;
    }
  }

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

function validateWildInfoPtr(rom, ptr, slotCount, { allowExpanded = false } = {}) {
  if (ptr === 0) return true;
  const infoOff = romPtrToOffset(ptr, rom.length);
  if (infoOff < 0 || infoOff + 8 > rom.length) return false;

  const rate = rom[infoOff];
  if (rate > 255) return false;

  const tablePtr = readU32(rom, infoOff + 4);
  const tableOff = romPtrToOffset(tablePtr, rom.length);
  if (tableOff < 0 || tableOff + slotCount * 4 > rom.length) return false;

  const maxSpeciesId = allowExpanded ? 1200 : 411;
  let validNonZero = 0;

  for (let i = 0; i < slotCount; i++) {
    const eOff = tableOff + i * 4;
    const minLv = rom[eOff];
    const maxLv = rom[eOff + 1];
    const species = readU16(rom, eOff + 2);
    if (species === 0) continue; // Slot vazio (SPECIES_NONE)
    if (minLv < 1 || minLv > 100 || maxLv < minLv || maxLv > 100) return false;
    if (species < 1 || species > maxSpeciesId) return false;
    validNonZero++;
  }
  return validNonZero > 0;
}

const KNOWN_VANILLA_WILD_OFFSETS = [
  0x00552d48, // Pokémon Emerald (BPEE v1.0)
  0x003c9cb8, // Pokémon FireRed (BPRE v1.0)
  0x003c9d28, // Pokémon FireRed (BPRE v1.1)
  0x003c9af4, // Pokémon LeafGreen (BPGE v1.0)
  0x003c9b64  // Pokémon LeafGreen (BPGE v1.1)
];

function isValidWildHeaderEntry(rom, entryOff, { allowExpanded = false } = {}) {
  const mapGroup = rom[entryOff];
  const mapNum = rom[entryOff + 1];
  const maxGroup = allowExpanded ? 80 : 64;
  const maxNum = allowExpanded ? 240 : 200;
  if (mapGroup > maxGroup || mapNum > maxNum) return false;

  const landPtr = readU32(rom, entryOff + 4);
  const waterPtr = readU32(rom, entryOff + 8);
  const rockPtr = readU32(rom, entryOff + 12);
  const fishPtr = readU32(rom, entryOff + 16);

  if (landPtr === 0 && waterPtr === 0 && rockPtr === 0 && fishPtr === 0) return false;
  if (!validateWildInfoPtr(rom, landPtr, 12, { allowExpanded })) return false;
  if (!validateWildInfoPtr(rom, waterPtr, 5, { allowExpanded })) return false;
  if (!validateWildInfoPtr(rom, rockPtr, 5, { allowExpanded })) return false;
  if (!validateWildInfoPtr(rom, fishPtr, 10, { allowExpanded })) return false;
  return true;
}

export function validateWildMonHeadersAt(rom, offset, minValidEntries = 2, { allowExpanded = false } = {}) {
  if (offset < 0 || offset + 20 > rom.length) return 0;

  let validCount = 0;
  let skippedCount = 0;
  let totalChecked = 0;
  let cursor = offset;

  while (cursor + 20 <= rom.length && totalChecked < 512) {
    const mapGroup = rom[cursor];
    if (mapGroup === 0xff) {
      break;
    }

    totalChecked++;
    if (isValidWildHeaderEntry(rom, cursor, { allowExpanded })) {
      validCount++;
    } else {
      skippedCount++;
      // Evita aceitar lixo aleatório, mas tolera linhas vazias ou mapas isolados customizados
      if (validCount === 0 && skippedCount >= 2) return 0;
      if (skippedCount > Math.max(4, Math.floor(validCount * 0.25))) return 0;
    }

    cursor += 20;
  }

  return validCount >= minValidEntries && validCount >= skippedCount ? validCount : 0;
}

/**
 * Localiza gWildMonHeaders na ROM:
 * 1) Ponteiro indireto nos literal pools (captura Randomizers que reponteiam a tabela!)
 * 2) Offset oficial da versão
 * 3) Offsets vanilla conhecidos (cobre traduções PT-BR/EU com gameCode alterado)
 * 4) Varredura estrutural heurística para ROM hacks profundamente modificadas
 */
export function findWildMonHeadersOffset(rom, profile) {
  // 1) Ponteiros indiretos em código (prioridade para Randomizers!)
  if (profile?.wildHeadersPtrSlots) {
    for (const slot of profile.wildHeadersPtrSlots) {
      if (slot + 4 <= rom.length) {
        const ptr = readU32(rom, slot);
        const off = romPtrToOffset(ptr, rom.length);
        if (off >= 0 && validateWildMonHeadersAt(rom, off, 2, { allowExpanded: true }) > 0) {
          return off;
        }
      }
    }
  }

  // 2) Offset vanilla conhecido do perfil
  if (profile?.wildHeadersOffset !== undefined) {
    if (validateWildMonHeadersAt(rom, profile.wildHeadersOffset, 2, { allowExpanded: true }) > 0) {
      return profile.wildHeadersOffset;
    }
  }

  // 3) Offsets vanilla conhecidos (para traduções PT-BR/ES/EU cujo cabeçalho mudou o gameCode)
  for (const cand of KNOWN_VANILLA_WILD_OFFSETS) {
    if (cand === profile?.wildHeadersOffset) continue;
    if (cand + 20 <= rom.length && validateWildMonHeadersAt(rom, cand, 10, { allowExpanded: true }) >= 10) {
      return cand;
    }
  }

  // 4) Varredura heurística por terminador FF (mapGroup === 0xFF) precedido de registros válidos de 20 bytes
  for (let pos = 0x1000; pos + 20 <= rom.length; pos += 4) {
    if (rom[pos] !== 0xff) continue;
    const pTerm1 = readU32(rom, pos + 4);
    const pTerm2 = readU32(rom, pos + 8);
    const pTerm3 = readU32(rom, pos + 12);
    const pTerm4 = readU32(rom, pos + 16);
    const fullZeroTerm = pTerm1 === 0 && pTerm2 === 0 && pTerm3 === 0 && pTerm4 === 0;
    const partialZeroTerm = rom[pos + 1] === 0xff && pTerm1 === 0 && pTerm2 === 0;
    if (!fullZeroTerm && !partialZeroTerm) continue;

    // Volta de 20 em 20 bytes enquanto forem registros válidos
    let start = pos;
    let count = 0;
    while (start >= 20 && count < 512) {
      const prev = start - 20;
      if (!isValidWildHeaderEntry(rom, prev, { allowExpanded: false })) {
        break;
      }
      start = prev;
      count++;
    }

    const minRequired = fullZeroTerm && rom[pos + 1] === 0xff ? 2 : 8;
    if (count >= minRequired) {
      return start;
    }
  }

  return -1;
}

const KNOWN_VANILLA_TRAINER_OFFSETS = [
  0x00310030, // Pokémon Emerald (BPEE v1.0)
  0x0023eac8, // Pokémon FireRed (BPRE v1.0)
  0x0023eb38, // Pokémon FireRed (BPRE v1.1)
  0x0023eaa4, // Pokémon LeafGreen (BPGE v1.0)
  0x0023eb14  // Pokémon LeafGreen (BPGE v1.1)
];

/**
 * Valida uma entrada individual de `struct Trainer` (40 bytes = 0x28) da Gen 3.
 */
function isValidGen3TrainerEntry(rom, entryOff, { allowExpanded = false } = {}) {
  if (entryOff < 0 || entryOff + 40 > rom.length) return false;
  const partyFlags = rom[entryOff];
  if (partyFlags > 3) return false;
  const partySize = rom[entryOff + 0x20];
  if (partySize === 0 || partySize > 6) return false;

  const partyPtr = readU32(rom, entryOff + 0x24);
  const partyOff = romPtrToOffset(partyPtr, rom.length);
  const stride = (partyFlags & 1) ? 16 : 8;
  if (partyOff < 0 || partyOff + partySize * stride > rom.length) return false;

  const maxSpeciesId = allowExpanded ? 1200 : 411;
  for (let i = 0; i < partySize; i++) {
    const mOff = partyOff + i * stride;
    const lvl = rom[mOff + 2];
    const species = readU16(rom, mOff + 4);
    if (lvl < 1 || lvl > 100) return false;
    if (species < 1 || species > maxSpeciesId) return false;
  }
  return true;
}

/**
 * Valida se `offset` aponta para o início de `gTrainers` (array de structs de 40 bytes).
 */
export function validateTrainerTableAt(rom, offset, minValidTrainers = 15, { allowExpanded = true } = {}) {
  if (!rom || offset < 0 || offset + 40 * 2 > rom.length) return 0;

  let validCount = 0;
  let invalidStreak = 0;
  for (let i = 0; i < 1000; i++) {
    const entryOff = offset + i * 40;
    if (entryOff + 40 > rom.length) break;

    const partyFlags = rom[entryOff];
    const partySize = rom[entryOff + 0x20];
    if (i === 0 && partyFlags === 0 && partySize === 0) continue;

    if (isValidGen3TrainerEntry(rom, entryOff, { allowExpanded })) {
      validCount++;
      invalidStreak = 0;
    } else if (partySize === 0 && partyFlags <= 3) {
      invalidStreak = 0;
    } else {
      invalidStreak++;
      if (validCount === 0 && invalidStreak >= 4) return 0;
      if (invalidStreak >= 6) break;
    }
  }

  return validCount >= minValidTrainers ? validCount : 0;
}

/**
 * Localiza `gTrainers` na ROM Gen 3:
 * 1) Offset oficial do perfil
 * 2) Offsets vanilla conhecidos (cobre traduções PT-BR/EU com gameCode alterado)
 */
export function findTrainersOffset(rom, profile) {
  if (!rom || rom.length < 0x100) return -1;

  if (profile?.trainersOffset !== undefined) {
    if (validateTrainerTableAt(rom, profile.trainersOffset, 15, { allowExpanded: true }) > 0) {
      return profile.trainersOffset;
    }
  }

  for (const cand of KNOWN_VANILLA_TRAINER_OFFSETS) {
    if (cand === profile?.trainersOffset) continue;
    if (cand + 80 <= rom.length && validateTrainerTableAt(rom, cand, 20, { allowExpanded: true }) >= 20) {
      return cand;
    }
  }

  // Fallback estrutural seguro para ROM hacks / traduções com gTrainers reponteado:
  // exige entrada 0 vazia (TRAINER_NONE) seguida de pelo menos 25 treinadores válidos.
  const limit = rom.length - 40 * 26;
  for (let off = 0x100000; off <= limit; off += 4) {
    if (rom[off] !== 0 || rom[off + 0x20] !== 0) continue;
    if (readU32(rom, off + 0x24) !== 0) continue;
    if (rom[off + 40] > 3) continue;
    const nextSize = rom[off + 40 + 0x20];
    if (nextSize === 0 || nextSize > 6) continue;
    const nextPtr = readU32(rom, off + 40 + 0x24);
    if (nextPtr < 0x08000000 || nextPtr >= 0x0a000000) continue;
    if (validateTrainerTableAt(rom, off, 25, { allowExpanded: true }) >= 25) {
      return off;
    }
  }

  return -1;
}

/**
 * Verifica se o ROM contém um ponteiro GBA (0x08000000 + targetOff) alinhado em 4 bytes,
 * típico do literal pool de `GetStarterPokemon` referenciando `sStarterMon`.
 */
function hasRomPointerTo(rom, targetOff) {
  const ptr = (0x08000000 + targetOff) >>> 0;
  const b0 = ptr & 0xff;
  const b1 = (ptr >>> 8) & 0xff;
  const b2 = (ptr >>> 16) & 0xff;
  const b3 = (ptr >>> 24) & 0xff;
  const limit = rom.length - 4;
  for (let i = 0; i <= limit; i += 4) {
    if (rom[i] === b0 && rom[i + 1] === b1 && rom[i + 2] === b2 && rom[i + 3] === b3) {
      return true;
    }
  }
  return false;
}

/**
 * Localiza `sStarterMon` (Treecko=277, Torchic=280, Mudkip=283) em Pokémon Emerald, Ruby e Sapphire
 * (incluindo traduções/hacks), usando validação por ponteiro de ROM para evitar falsos positivos.
 */
export function findEmeraldStarterMonOffset(rom, profile) {
  if (!rom || rom.length < 0x100) return -1;
  const sig = [0x15, 0x01, 0x18, 0x01, 0x1b, 0x01]; // u16 LE: 277, 280, 283
  const matchesAt = (off) => {
    if (off < 0 || off + 6 > rom.length) return false;
    for (let i = 0; i < 6; i++) {
      if (rom[off + i] !== sig[i]) return false;
    }
    return true;
  };

  if (profile?.starterMonOffset !== undefined && matchesAt(profile.starterMonOffset)) {
    return profile.starterMonOffset;
  }

  // Offsets oficiais conhecidos: Emerald US (BPEE), Ruby US (AXVE), Sapphire US (AXPE)
  const knownOffsets = [0x005b1df8, 0x003f76c4, 0x003f771c];
  for (const off of knownOffsets) {
    if (matchesAt(off)) {
      return off;
    }
  }

  const limit = rom.length - 6;
  const candidates = [];
  for (let i = 0x1000; i <= limit; i += 2) {
    if (rom[i] === 0x15 && rom[i + 1] === 0x01 && matchesAt(i)) {
      candidates.push(i);
    }
  }

  if (candidates.length === 0) return -1;
  if (candidates.length === 1) return candidates[0];

  // Prefere o candidato efetivamente referenciado por ponteiro 32-bit na ROM (.text literal pool)
  const pointerReferenced = candidates.filter((off) => hasRomPointerTo(rom, off));
  if (pointerReferenced.length > 0) {
    const rodataPtrRef = pointerReferenced.find((off) => off >= 0x200000);
    return rodataPtrRef !== undefined ? rodataPtrRef : pointerReferenced[0];
  }

  // Sem referência direta encontrada, prefere a faixa típica de .rodata (>= 2 MB)
  const rodataCandidate = candidates.find((off) => off >= 0x200000);
  return rodataCandidate !== undefined ? rodataCandidate : candidates[0];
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
  while (cursor + 20 <= rom.length && parsedHeaderCount < 512) {
    const mapGroup = rom[cursor];
    const mapNum = rom[cursor + 1];
    if (mapGroup === 0xff) break;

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
 * Valida se `tableOff` é uma tabela Gen 3 válida de CompressedSpriteSheet (gMonFrontPicTable / gMonStillFrontPicTable).
 */
export function validateFrontPicTableAt(rom, tableOff, sampleIds = [1, 2, 3]) {
  if (!rom || tableOff < 0 || tableOff + 32 > rom.length) return false;
  let ok = 0;
  for (const id of sampleIds) {
    const entryOff = tableOff + id * 8;
    if (entryOff + 8 > rom.length) return false;
    const picOff = romPtrToOffset(readU32(rom, entryOff), rom.length);
    if (picOff < 0 || rom[picOff] !== 0x10) return false;
    const tiles = decompressGbaLz77(rom, picOff, 16384);
    if (!tiles || tiles.length < 2048) return false;
    ok++;
  }
  return ok === sampleIds.length;
}

/**
 * Valida se `tableOff` é uma tabela Gen 3 válida de CompressedSpritePalette (gMonPaletteTable).
 */
export function validatePaletteTableAt(rom, tableOff, sampleIds = [1, 2, 3]) {
  if (!rom || tableOff < 0 || tableOff + 32 > rom.length) return false;
  let ok = 0;
  for (const id of sampleIds) {
    const entryOff = tableOff + id * 8;
    if (entryOff + 8 > rom.length) return false;
    const palOff = romPtrToOffset(readU32(rom, entryOff), rom.length);
    if (palOff < 0) return false;
    if (rom[palOff] === 0x10) {
      const pal = decompressGbaLz77(rom, palOff, 512);
      if (!pal || pal.length < 32) return false;
    } else {
      const tag = readU16(rom, entryOff + 4);
      if (tag !== id || palOff + 32 > rom.length) return false;
    }
    ok++;
  }
  return ok === sampleIds.length;
}

/**
 * Descobre automaticamente gMonFrontPicTable:
 * 1) GFRomHeader (0x100 + 0x28) — funciona em Emerald, FireRed, LeafGreen, Ruby, Sapphire e todas as traduções
 * 2) Offsets conhecidos do perfil
 * 3) Varredura estrutural por 6 entradas consecutivas [ptr->LZ77, size=0x800|0x1000, tag=1..6]
 */
export function findFrontPicTableOffset(rom, gfHeader, profile) {
  const candidates = [];
  if (gfHeader && gfHeader.frontPicTableOffset >= 0) candidates.push(gfHeader.frontPicTableOffset);
  if (profile?.frontPicTableOffset >= 0) candidates.push(profile.frontPicTableOffset);
  if (Array.isArray(profile?.altFrontPicTableOffsets)) {
    for (const alt of profile.altFrontPicTableOffsets) candidates.push(alt);
  }

  for (const cand of candidates) {
    if (validateFrontPicTableAt(rom, cand, [1, 2, 3])) {
      return cand;
    }
  }

  // Varredura estrutural para ROMs traduzidas/repointadas sem GFRomHeader
  const limit = rom.length - 64;
  for (let pos = 0x1000; pos < limit; pos += 4) {
    // Entrada 1 em pos + 8: [ptr, size(0x0800|0x1000), tag=1]
    const size1 = readU16(rom, pos + 8 + 4);
    if (size1 !== 0x0800 && size1 !== 0x1000) continue;
    if (readU16(rom, pos + 8 + 6) !== 1) continue;

    let seqOk = true;
    for (let id = 1; id <= 6; id++) {
      const eOff = pos + id * 8;
      const sz = readU16(rom, eOff + 4);
      const tag = readU16(rom, eOff + 6);
      if ((sz !== 0x0800 && sz !== 0x1000 && sz !== 0x2000) || tag !== id) {
        seqOk = false;
        break;
      }
      const pOff = romPtrToOffset(readU32(rom, eOff), rom.length);
      if (pOff < 0 || rom[pOff] !== 0x10) {
        seqOk = false;
        break;
      }
    }
    if (seqOk && validateFrontPicTableAt(rom, pos, [1, 2, 3])) {
      return pos;
    }
  }

  // Fallback para ROMs sintéticas parciais que só populam uma espécie específica
  for (const cand of candidates) {
    if (cand >= 0 && cand + 284 * 8 <= rom.length) {
      const mudkipOff = romPtrToOffset(readU32(rom, cand + 283 * 8), rom.length);
      if (mudkipOff >= 0 && rom[mudkipOff] === 0x10) return cand;
    }
  }

  return -1;
}

/**
 * Descobre automaticamente gMonPaletteTable:
 * 1) GFRomHeader (0x100 + 0x30)
 * 2) Offset conhecido do perfil
 * 3) Varredura estrutural por 6 entradas consecutivas [ptr->LZ77, tag=1..6, pad=0]
 */
export function findPaletteTableOffset(rom, gfHeader, profile) {
  const candidates = [];
  if (gfHeader && gfHeader.paletteTableOffset >= 0) candidates.push(gfHeader.paletteTableOffset);
  if (profile?.paletteTableOffset >= 0) candidates.push(profile.paletteTableOffset);

  for (const cand of candidates) {
    if (validatePaletteTableAt(rom, cand, [1, 2, 3])) {
      return cand;
    }
  }

  const limit = rom.length - 64;
  for (let pos = 0x1000; pos < limit; pos += 4) {
    if (readU16(rom, pos + 8 + 4) !== 1 || readU16(rom, pos + 8 + 6) !== 0) continue;

    let seqOk = true;
    for (let id = 1; id <= 6; id++) {
      const eOff = pos + id * 8;
      if (readU16(rom, eOff + 4) !== id || readU16(rom, eOff + 6) !== 0) {
        seqOk = false;
        break;
      }
      const pOff = romPtrToOffset(readU32(rom, eOff), rom.length);
      if (pOff < 0 || rom[pOff] !== 0x10) {
        seqOk = false;
        break;
      }
    }
    if (seqOk && validatePaletteTableAt(rom, pos, [1, 2, 3])) {
      return pos;
    }
  }

  for (const cand of candidates) {
    if (cand >= 0 && cand + 284 * 8 <= rom.length) {
      const mudkipOff = romPtrToOffset(readU32(rom, cand + 283 * 8), rom.length);
      if (mudkipOff >= 0 && rom[mudkipOff] === 0x10) return cand;
    }
  }

  return -1;
}

/**
 * Decodifica o sprite frontal 64x64 LZ77 + paleta BGR555 de uma espécie direto da ROM.
 * Suporta sprites estáticos (2048B) e animados do Emerald (4096B / 8192B), pegando o frame 0 limpo.
 * Retorna { width, height, pixels } ou null se indisponível.
 */
export function extractSpeciesFrontSpritePixels(rom, tablesOrProfile, nationalId) {
  if (!rom || !tablesOrProfile || !nationalId) return null;
  const internalId = nationalToInternalSpeciesId(nationalId);
  if (!internalId) return null;

  const frontTableOff = tablesOrProfile.frontPicTableOffset;
  const palTableOff = tablesOrProfile.paletteTableOffset;
  if (frontTableOff === undefined || frontTableOff < 0 || palTableOff === undefined || palTableOff < 0) {
    return null;
  }

  const picEntryOff = frontTableOff + internalId * 8;
  const palEntryOff = palTableOff + internalId * 8;
  if (picEntryOff + 8 > rom.length || palEntryOff + 8 > rom.length) return null;

  const picOff = romPtrToOffset(readU32(rom, picEntryOff), rom.length);
  const palOff = romPtrToOffset(readU32(rom, palEntryOff), rom.length);
  if (picOff < 0 || palOff < 0) return null;

  const tileBytes = decompressGbaLz77(rom, picOff, 16384);
  if (!tileBytes || tileBytes.length < 2048) {
    return null;
  }

  let palBytes = null;
  if (rom[palOff] === 0x10) {
    palBytes = decompressGbaLz77(rom, palOff, 512);
  } else if (palOff + 32 <= rom.length) {
    palBytes = rom.subarray(palOff, palOff + 32);
  }
  if (!palBytes || palBytes.length < 32) {
    return null;
  }

  const palette = decodeGbaPaletteBgr555(palBytes);
  return decodeGba4bppTiles(tileBytes, palette, 8, 8);
}

/**
 * Fallback nativo: extrai o ícone de menu 32x32 4bpp não-comprimido direto da ROM (gMonIconTable).
 */
export function extractSpeciesIconPixels(rom, tables, nationalId) {
  if (!rom || !tables || !nationalId) return null;
  const { iconTableOffset, iconPalIndexOffset, iconPalettesOffset } = tables;
  if (
    iconTableOffset === undefined ||
    iconTableOffset < 0 ||
    iconPalIndexOffset === undefined ||
    iconPalIndexOffset < 0 ||
    iconPalettesOffset === undefined ||
    iconPalettesOffset < 0
  ) {
    return null;
  }

  const internalId = nationalToInternalSpeciesId(nationalId);
  if (!internalId) return null;

  const iconPtrOff = iconTableOffset + internalId * 4;
  const palIdxOff = iconPalIndexOffset + internalId;
  if (iconPtrOff + 4 > rom.length || palIdxOff >= rom.length) return null;

  const iconOff = romPtrToOffset(readU32(rom, iconPtrOff), rom.length);
  if (iconOff < 0 || iconOff + 512 > rom.length) return null;

  const palIdx = rom[palIdxOff];
  if (palIdx > 5) return null;

  const palStructOff = iconPalettesOffset + palIdx * 8;
  if (palStructOff + 4 > rom.length) return null;
  const palOff = romPtrToOffset(readU32(rom, palStructOff), rom.length);
  if (palOff < 0 || palOff + 32 > rom.length) return null;

  const palette = decodeGbaPaletteBgr555(rom.subarray(palOff, palOff + 32));
  return decodeGba4bppTiles(rom.subarray(iconOff, iconOff + 512), palette, 4, 4);
}

/**
 * Recorta margens transparentes excedentes mantendo proporção quadrada e 1px de respiro,
 * para que sprites pequenos (Treecko, Torchic, Mudkip, Zigzagoon) apareçam nítidos na UI.
 */
export function trimRgbaSpriteToSquare(decoded) {
  if (!decoded || !decoded.pixels) return null;
  const { width, height, pixels } = decoded;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const box = Math.min(Math.max(width, height), Math.max(cw, ch) + 2);
  const out = new Uint8ClampedArray(box * box * 4);
  const padX = Math.floor((box - cw) / 2);
  const padY = Math.floor((box - ch) / 2);

  const rowBytes = cw * 4;
  for (let y = 0; y < ch; y++) {
    const srcStart = ((minY + y) * width + minX) * 4;
    const dstStart = ((padY + y) * box + padX) * 4;
    out.set(pixels.subarray(srcStart, srcStart + rowBytes), dstStart);
  }

  return { width: box, height: box, pixels: out };
}

/**
 * Catálogo vivo extraído diretamente da ROM carregada pelo jogador.
 */
export class Gen3RomCatalog {
  constructor(romBytes) {
    this.rom = romBytes instanceof Uint8Array ? romBytes : new Uint8Array(romBytes || 0);
    this.header = parseGbaRomHeader(this.rom);
    this.profile = this.header.profile;
    this.gfHeader = parseGfRomHeader(this.rom);

    const namesOffset = findSpeciesNamesOffset(this.rom, this.profile, this.gfHeader);
    const parsedNames = parseSpeciesNamesFromRom(this.rom, namesOffset);
    this.speciesNamesByInternal = parsedNames.byInternal;
    this.speciesNamesByNational = parsedNames.byNational;
    this.namesFromRom = parsedNames.extractedFromRom;

    const frontPicTableOffset = findFrontPicTableOffset(this.rom, this.gfHeader, this.profile);
    const paletteTableOffset = findPaletteTableOffset(this.rom, this.gfHeader, this.profile);
    this.spriteTables = {
      frontPicTableOffset,
      paletteTableOffset,
      iconTableOffset: this.gfHeader?.iconTableOffset ?? this.profile?.iconTableOffset ?? -1,
      iconPalIndexOffset: this.gfHeader?.iconPalIndexOffset ?? this.profile?.iconPalIndexOffset ?? -1,
      iconPalettesOffset: this.gfHeader?.iconPalettesOffset ?? this.profile?.iconPalettesOffset ?? -1
    };
    this.spritesFromRom = frontPicTableOffset >= 0 && paletteTableOffset >= 0;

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
    this._maxSpriteCache = 160;
    this._scratchCanvas = null;
    this._scratchCtx = null;
    this._starterOverrides = null;
  }

  setStarterOverrides(starterIds) {
    this._starterOverrides =
      Array.isArray(starterIds) && starterIds.length > 0
        ? starterIds.map((id) => Number(id)).filter((id) => id > 0)
        : null;
  }

  getSpeciesName(nationalId) {
    return this.speciesNamesByNational[nationalId] || getSpeciesName(nationalId);
  }

  getRouteEncounters(routeId) {
    const staticRoute = getRoutesForGame(this.header.gameVersion).find((r) => r.id === routeId);
    const hasStaticStarters =
      staticRoute && Array.isArray(staticRoute.starters) && staticRoute.starters.length > 0;
    const starterList =
      hasStaticStarters && this._starterOverrides && this._starterOverrides.length > 0
        ? this._starterOverrides
        : hasStaticStarters
          ? staticRoute.starters
          : [];
    const starters = starterList.map((id) => ({
      speciesId: id,
      name: this.getSpeciesName(id),
      minLevel: 5,
      maxLevel: 5,
      chance: null
    }));

    const fromRom = this.routesById[routeId];
    if (fromRom) {
      return {
        source: 'ROM',
        methods: fromRom.methods,
        starters
      };
    }

    // Fallback para cidades/iniciais que não possuem grama selvagem na tabela gWildMonHeaders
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
        },
        starters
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
      },
      starters
    };
  }

  /**
   * Decodifica e armazena em cache o sprite frontal extraído direto da ROM como Data URL PNG.
   * Zero chamadas de rede externas!
   */
  getSpriteDataUrl(nationalId) {
    if (!nationalId) return '';
    if (this._spriteCache.has(nationalId)) {
      const cached = this._spriteCache.get(nationalId);
      // Promove item acessado recentemente no LRU
      this._spriteCache.delete(nationalId);
      this._spriteCache.set(nationalId, cached);
      return cached;
    }

    let dataUrl = '';
    try {
      const rawDecoded = this.rom
        ? extractSpeciesFrontSpritePixels(this.rom, this.spriteTables, nationalId) ||
          extractSpeciesIconPixels(this.rom, this.spriteTables, nationalId)
        : null;
      const decoded = trimRgbaSpriteToSquare(rawDecoded) || rawDecoded;
      if (decoded && typeof document !== 'undefined') {
        if (!this._scratchCanvas) {
          this._scratchCanvas = document.createElement('canvas');
          this._scratchCtx = this._scratchCanvas.getContext('2d');
        }
        const canvas = this._scratchCanvas;
        if (canvas.width !== decoded.width || canvas.height !== decoded.height) {
          canvas.width = decoded.width;
          canvas.height = decoded.height;
        }
        const imgData = new ImageData(decoded.pixels, decoded.width, decoded.height);
        this._scratchCtx.putImageData(imgData, 0, 0);
        dataUrl = canvas.toDataURL('image/png');
      }
    } catch {
      // fallback abaixo
    }

    if (!dataUrl) {
      dataUrl = buildFallbackSpriteSvg(nationalId, this.getSpeciesName(nationalId));
    }

    if (this._spriteCache.size >= this._maxSpriteCache) {
      const oldestKey = this._spriteCache.keys().next().value;
      if (oldestKey !== undefined) this._spriteCache.delete(oldestKey);
    }
    this._spriteCache.set(nationalId, dataUrl);
    return dataUrl;
  }

  dispose() {
    this._spriteCache.clear();
    if (this._scratchCanvas) {
      this._scratchCanvas.width = 0;
      this._scratchCanvas.height = 0;
      this._scratchCanvas = null;
      this._scratchCtx = null;
    }
    this.rom = null;
  }

  getSummary() {
    return {
      gameCode: this.header.gameCode,
      gameName: this.header.gameName,
      gameVersion: this.header.gameVersion,
      routesDiscovered: Object.keys(this.routesById).length,
      namesFromRom: this.namesFromRom,
      spritesFromRom: this.spritesFromRom,
      encountersFromRom: this.encountersFromRom
    };
  }
}
