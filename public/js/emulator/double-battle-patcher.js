/**
 * Patcher nativo de Batalhas em Dupla (Double Battles) para o modo História Co-op em Dupla.
 * Converte batalhas de treinadores com 2 ou mais Pokémon em Batalhas em Dupla reais:
 *  - GBA (Gen 3: Emerald, FireRed, LeafGreen): seta `struct Trainer.doubleBattle = 1` (offset +0x18)
 *  - Nintendo DS (Gen 5: Black, White, Black 2, White 2): seta `trdata.battleType = 1` (offset +0x02)
 *
 * Treinadores com apenas 1 Pokémon (ex.: primeira batalha contra o rival no laboratório)
 * permanecem 1v1 para evitar travamentos no motor original do jogo.
 */

import { findTrainersOffset, parseGbaRomHeader, romPtrToOffset } from './gen3-rom-parser.js';
import { parseNdsRomHeader } from './nds-bridge.js';

function readU16(bytes, off) {
  return bytes[off] | (bytes[off + 1] << 8);
}

function readU32(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}

function readAscii4(bytes, off) {
  if (off < 0 || off + 4 > bytes.length) return '';
  return String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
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
  if (format === 3) return 18;
  if (format === 1) return 16;
  if (format === 2) return 10;
  return 8;
}

function writeU32(bytes, off, val) {
  bytes[off] = val & 0xff;
  bytes[off + 1] = (val >>> 8) & 0xff;
  bytes[off + 2] = (val >>> 16) & 0xff;
  bytes[off + 3] = (val >>> 24) & 0xff;
}

/**
 * Localiza um bloco contíguo de espaço livre preenchido com 0xFF na ROM GBA
 * (com margem de segurança antes e depois) para alocar novas equipes 2v2 sem sobrescrever nada.
 */
export function findGbaFreeSpace(bytes, neededBytes, { minOffset = 0x700000, safetyMargin = 16 } = {}) {
  if (!bytes || neededBytes <= 0) return -1;
  const totalNeeded = neededBytes + safetyMargin * 2;
  const startMin = Math.max(0x1000, Math.min(minOffset, bytes.length - totalNeeded));
  if (startMin < 0 || startMin + totalNeeded > bytes.length) return -1;

  // Procura de trás para frente primeiro (ROMs 16MB de Emerald/FireRed têm >1MB livre no final)
  let runEnd = bytes.length;
  for (let i = bytes.length - 1; i >= startMin; i--) {
    if (bytes[i] !== 0xff) {
      runEnd = i;
      continue;
    }
    if (runEnd - i >= totalNeeded) {
      const aligned = ((i + safetyMargin + 3) & ~3);
      if (aligned + neededBytes + safetyMargin <= runEnd) {
        return aligned;
      }
    }
  }
  return -1;
}

/**
 * Converte treinadores de GBA (Gen 3) para Batalha em Dupla.
 * - Treinadores com >= 2 Pokémon recebem `doubleBattle = 1`.
 * - Quando `expandSingleTrainers = true` e há espaço livre 0xFF na ROM, treinadores de 1 Pokémon
 *   com nível >= `minExpandLevel` (padrão 6, preservando o tutorial inicial Lv.5) ganham um 2º Pokémon
 *   alocado em espaço livre para virar 2v2 real no modo História Co-op.
 */
export function patchGbaDoubleBattles(
  romBytes,
  { inPlace = false, expandSingleTrainers = false, minExpandLevel = 6 } = {}
) {
  if (!romBytes || romBytes.length < 0x100) {
    return {
      romBytes,
      applied: false,
      console: 'gba',
      trainersConverted: 0,
      singleExpanded: 0,
      alreadyDouble: 0,
      singleSkipped: 0,
      totalValid: 0,
      totalDoubleReady: 0,
      gameName: ''
    };
  }

  const patched = inPlace ? romBytes : new Uint8Array(romBytes);
  const header = parseGbaRomHeader(patched);
  const trainersOffset = findTrainersOffset(patched, header.profile);

  if (trainersOffset < 0) {
    return {
      romBytes: patched,
      applied: false,
      console: 'gba',
      trainersConverted: 0,
      singleExpanded: 0,
      alreadyDouble: 0,
      singleSkipped: 0,
      totalValid: 0,
      totalDoubleReady: 0,
      gameName: header.gameName || ''
    };
  }

  const maxTrainers = header.profile?.trainersCount ? Math.max(header.profile.trainersCount, 900) : 1000;
  let invalidStreak = 0;
  let trainersConverted = 0;
  let singleExpanded = 0;
  let alreadyDouble = 0;
  let singleSkipped = 0;
  let totalValid = 0;
  const singleExpandCandidates = [];

  for (let i = 0; i < maxTrainers; i++) {
    const entryOff = trainersOffset + i * 40;
    if (entryOff + 40 > patched.length) break;

    const partyFlags = patched[entryOff];
    const doubleFlag = patched[entryOff + 0x18];
    const partySize = patched[entryOff + 0x20];

    if (partySize === 0 && partyFlags <= 3) {
      invalidStreak = 0;
      continue;
    }

    if (partyFlags > 3 || partySize > 6 || doubleFlag > 1) {
      invalidStreak++;
      if (totalValid === 0 && invalidStreak >= 4) break;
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

    let validParty = true;
    let maxLvl = 0;
    for (let m = 0; m < partySize; m++) {
      const mOff = partyOff + m * stride;
      const lvl = patched[mOff + 2];
      const sp = readU16(patched, mOff + 4);
      if (lvl < 1 || lvl > 100 || sp < 1 || sp > 411) {
        validParty = false;
        break;
      }
      if (lvl > maxLvl) maxLvl = lvl;
    }

    if (!validParty) {
      invalidStreak++;
      if (invalidStreak >= 6) break;
      continue;
    }

    invalidStreak = 0;
    totalValid++;

    if (partySize < 2) {
      if (expandSingleTrainers && maxLvl >= minExpandLevel) {
        singleExpandCandidates.push({ entryOff, partyOff, stride, origLvl: maxLvl });
      } else {
        singleSkipped++;
      }
      continue;
    }

    if (doubleFlag === 1) {
      alreadyDouble++;
    } else {
      patched[entryOff + 0x18] = 1;
      trainersConverted++;
    }
  }

  // Expande treinadores de 1 Pokémon elegíveis alocando party de 2 Pokémon em espaço livre 0xFF da ROM
  if (expandSingleTrainers && singleExpandCandidates.length > 0) {
    const neededBytes = singleExpandCandidates.reduce((sum, c) => sum + c.stride * 2, 0);
    const minFreeOff = patched.length >= 0x800000
      ? 0x700000
      : Math.min(patched.length - neededBytes - 32, trainersOffset + 40 * maxTrainers + 0x1000);
    let cursor = findGbaFreeSpace(patched, neededBytes, { minOffset: Math.max(0x1000, minFreeOff) });

    if (cursor >= 0) {
      for (const cand of singleExpandCandidates) {
        const dest = cursor;
        const mon0 = patched.subarray(cand.partyOff, cand.partyOff + cand.stride);
        patched.set(mon0, dest);
        patched.set(mon0, dest + cand.stride);
        // Equilibra o 2º Pokémon da dupla (-1 nível, mínimo 2) para manter o ritmo justo na história
        patched[dest + cand.stride + 2] = Math.max(2, cand.origLvl - 1);

        patched[cand.entryOff + 0x18] = 1; // doubleBattle = 1
        patched[cand.entryOff + 0x20] = 2; // partySize = 2
        writeU32(patched, cand.entryOff + 0x24, (0x08000000 + dest) >>> 0);

        cursor += cand.stride * 2;
        singleExpanded++;
      }
    } else {
      singleSkipped += singleExpandCandidates.length;
    }
  }

  const totalDoubleReady = trainersConverted + alreadyDouble + singleExpanded;

  return {
    romBytes: patched,
    applied: totalDoubleReady > 0,
    console: 'gba',
    trainersConverted,
    singleExpanded,
    alreadyDouble,
    singleSkipped,
    totalValid,
    totalDoubleReady,
    gameName: header.gameName || ''
  };
}

function tryPatchGen5DoubleTrainerNarcs(bytes, dataStart, dataSize, pokeStart, pokeSize) {
  const trData = parseNarcBounds(bytes, dataStart, dataSize);
  const trPoke = parseNarcBounds(bytes, pokeStart, pokeSize);
  if (!trData || !trPoke) return null;
  if (trData.fileCount < 100 || trData.fileCount !== trPoke.fileCount) return null;

  const count = trData.fileCount;
  let nonEmpty = 0;
  let matching = 0;
  const targets = [];

  for (let i = 0; i < count; i++) {
    const dStart = readU32(bytes, trData.btafOff + 12 + i * 8);
    const dEnd = readU32(bytes, trData.btafOff + 12 + i * 8 + 4);
    if (dEnd - dStart !== 20 || trData.dataBase + dEnd > trData.narcEnd) return null;

    const dOff = trData.dataBase + dStart;
    const format = bytes[dOff];
    const battleType = bytes[dOff + 2];
    const numPokes = bytes[dOff + 3];
    if (format > 3 || battleType > 3 || numPokes > 6) return null;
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
      targets.push({ dOff, battleType, numPokes });
    }
  }

  if (nonEmpty < 50 || matching < Math.floor(nonEmpty * 0.85)) return null;

  let trainersConverted = 0;
  let alreadyDouble = 0;
  let singleSkipped = 0;

  for (const tr of targets) {
    if (tr.numPokes < 2) {
      singleSkipped++;
      continue;
    }
    if (tr.battleType === 0) {
      bytes[tr.dOff + 2] = 1; // Double Battle
      trainersConverted++;
    } else if (tr.battleType === 1) {
      alreadyDouble++;
    }
  }

  return {
    trainersConverted,
    alreadyDouble,
    singleSkipped,
    totalValid: targets.length
  };
}

/**
 * Converte treinadores de Nintendo DS (Gen 5 BW/B2W2) com >= 2 Pokémon para Batalha em Dupla.
 */
export function patchNdsDoubleBattles(romBytes, { inPlace = false } = {}) {
  if (!romBytes || romBytes.length < 0x200) {
    return {
      romBytes,
      applied: false,
      console: 'nds',
      trainersConverted: 0,
      alreadyDouble: 0,
      singleSkipped: 0,
      totalValid: 0,
      gameName: ''
    };
  }

  const patched = inPlace ? romBytes : new Uint8Array(romBytes);
  const header = parseNdsRomHeader(patched);

  const fatOffset = readU32(patched, 0x48);
  const fatSize = readU32(patched, 0x4c);

  if (fatOffset >= 0x200 && fatSize >= 80 && fatOffset + fatSize <= patched.length) {
    const numFiles = Math.floor(fatSize / 8);
    if (numFiles >= 10 && numFiles <= 30000) {
      for (let i = 0; i + 1 < numFiles; i++) {
        const startA = readU32(patched, fatOffset + i * 8);
        const endA = readU32(patched, fatOffset + i * 8 + 4);
        const sizeA = endA - startA;
        if (sizeA < 64 || endA > patched.length) continue;
        if (readAscii4(patched, startA) !== 'NARC') continue;

        const startB = readU32(patched, fatOffset + (i + 1) * 8);
        const endB = readU32(patched, fatOffset + (i + 1) * 8 + 4);
        const sizeB = endB - startB;
        if (sizeB < 64 || endB > patched.length) continue;

        const res = tryPatchGen5DoubleTrainerNarcs(patched, startA, sizeA, startB, sizeB);
        if (res) {
          return {
            romBytes: patched,
            applied: res.trainersConverted > 0 || res.alreadyDouble > 0,
            console: 'nds',
            ...res,
            gameName: header.gameName || ''
          };
        }
      }
    }
  }

  return {
    romBytes: patched,
    applied: false,
    console: 'nds',
    trainersConverted: 0,
    alreadyDouble: 0,
    singleSkipped: 0,
    totalValid: 0,
    gameName: header.gameName || ''
  };
}
