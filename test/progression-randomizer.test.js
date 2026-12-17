import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getLevelCapInfo,
  getSpeciesGrowthRate,
  expForLevel,
  levelFromExp,
  diffBagInventories
} from '../public/js/data/gen3-progression.js';
import { clampPokemonStructXp } from '../public/js/emulator/gen3-memory.js';
import { isValidGen3PokemonAt } from '../public/js/emulator/mgba-bridge.js';
import { applyRomRandomizer } from '../public/js/emulator/rom-randomizer.js';

const SUBSTRUCTURE_ORDERS = [
  'GAEM', 'GAME', 'GEAM', 'GEMA', 'GMAE', 'GMEA',
  'AGEM', 'AGME', 'AEGM', 'AEMG', 'AMGE', 'AMEG',
  'EGAM', 'EGMA', 'EAGM', 'EAMG', 'EMGA', 'EMAG',
  'MGAE', 'MGEA', 'MAGE', 'MAEG', 'MEGA', 'MEAG'
];

function buildValidGen3PokemonSlot({ pid = 0x12345678, otId = 0x00011223, species = 277, level = 15, exp = 1800, hp = 40, maxHp = 40 }) {
  const bytes = new Uint8Array(100);
  const view = new DataView(bytes.buffer);
  view.setUint32(0x00, pid >>> 0, true);
  view.setUint32(0x04, otId >>> 0, true);

  const decrypted = new Uint8Array(48);
  const decView = new DataView(decrypted.buffer);
  const order = SUBSTRUCTURE_ORDERS[pid % 24];
  const growthIndex = order.indexOf('G') * 12;
  const miscIndex = order.indexOf('M') * 12;

  decView.setUint16(growthIndex + 0x00, species, true);
  decView.setUint32(growthIndex + 0x04, exp >>> 0, true);
  decrypted[miscIndex + 0x01] = 16; // Route 101

  let checksum = 0;
  for (let i = 0; i < 48; i += 2) {
    checksum = (checksum + decView.getUint16(i, true)) & 0xffff;
  }
  view.setUint16(0x1c, checksum, true);

  const key = (pid ^ otId) >>> 0;
  for (let i = 0; i < 48; i += 4) {
    view.setUint32(0x20 + i, (decView.getUint32(i, true) ^ key) >>> 0, true);
  }

  bytes[0x54] = level;
  view.setUint16(0x56, hp, true);
  view.setUint16(0x58, maxHp, true);
  return bytes;
}

function buildSyntheticEmeraldRom() {
  const bytes = new Uint8Array(0x40000);
  const setAscii = (off, str) => {
    for (let i = 0; i < str.length; i++) bytes[off + i] = str.charCodeAt(i);
  };
  const writeU16 = (off, v) => {
    bytes[off] = v & 0xff;
    bytes[off + 1] = (v >>> 8) & 0xff;
  };
  const writeU32 = (off, v) => {
    bytes[off] = v & 0xff;
    bytes[off + 1] = (v >>> 8) & 0xff;
    bytes[off + 2] = (v >>> 16) & 0xff;
    bytes[off + 3] = (v >>> 24) & 0xff;
  };

  setAscii(0xa0, 'POKEMON EMER');
  setAscii(0xac, 'BPEE');

  // 1. Evolution Table at 0x2000
  const evoBase = 0x2000;
  // Species 1 (Bulbasaur): Lv16 -> 2
  writeU16(evoBase + 1 * 40, 4);
  writeU16(evoBase + 1 * 40 + 2, 16);
  writeU16(evoBase + 1 * 40 + 4, 2);
  // Species 2 (Ivysaur): Lv32 -> 3
  writeU16(evoBase + 2 * 40, 4);
  writeU16(evoBase + 2 * 40 + 2, 32);
  writeU16(evoBase + 2 * 40 + 4, 3);
  // Species 4 (Charmander): Lv16 -> 5
  writeU16(evoBase + 4 * 40, 4);
  writeU16(evoBase + 4 * 40 + 2, 16);
  writeU16(evoBase + 4 * 40 + 4, 5);
  // Species 64 (Kadabra): EVO_TRADE (5) -> 65 (Alakazam)
  writeU16(evoBase + 64 * 40, 5);
  writeU16(evoBase + 64 * 40 + 2, 0);
  writeU16(evoBase + 64 * 40 + 4, 65);
  // Species 95 (Onix): EVO_TRADE_ITEM (6) -> 208 (Steelix)
  writeU16(evoBase + 95 * 40, 6);
  writeU16(evoBase + 95 * 40 + 2, 199);
  writeU16(evoBase + 95 * 40 + 4, 208);

  // 2. Starters at 0x7000
  writeU16(0x7000, 277);
  writeU16(0x7002, 280);
  writeU16(0x7004, 283);

  // 3. Wild Encounters Headers at 0x8000 (12 headers + terminator)
  let wildInfoCursor = 0x9000;
  let wildMonCursor = 0xa000;
  for (let h = 0; h < 12; h++) {
    const hdrOff = 0x8000 + h * 20;
    bytes[hdrOff] = 0;
    bytes[hdrOff + 1] = h;
    writeU32(hdrOff + 4, 0x08000000 + wildInfoCursor);
    bytes[wildInfoCursor] = 20;
    writeU32(wildInfoCursor + 4, 0x08000000 + wildMonCursor);
    for (let s = 0; s < 12; s++) {
      bytes[wildMonCursor + s * 4] = 2;
      bytes[wildMonCursor + s * 4 + 1] = 4;
      writeU16(wildMonCursor + s * 4 + 2, 286); // Poochyena
    }
    wildInfoCursor += 8;
    wildMonCursor += 48;
  }
  bytes[0x8000 + 12 * 20] = 0xff;
  bytes[0x8000 + 12 * 20 + 1] = 0xff;

  // 4. Trainers at 0x10000 (20 entries of 40 bytes)
  let trainerMonCursor = 0x12000;
  for (let t = 1; t <= 18; t++) {
    const tOff = 0x10000 + t * 40;
    bytes[tOff] = 0; // no custom moves
    bytes[tOff + 32] = 2; // party size
    writeU32(tOff + 36, 0x08000000 + trainerMonCursor);
    for (let m = 0; m < 2; m++) {
      writeU16(trainerMonCursor, 50); // IV
      writeU16(trainerMonCursor + 2, 10 + m); // level
      writeU16(trainerMonCursor + 4, 261);
      trainerMonCursor += 8;
    }
  }

  // 5. Overworld Field Item Scripts at 0x15000 (1 regular item + 1 Key Item)
  const itemScriptOff = 0x15000;
  // Potion (item 13, qty 1) -> SHOULD randomize
  bytes.set([0x1a, 0x00, 0x80, 13, 0, 0x1a, 0x01, 0x80, 1, 0, 0x09, 0x01], itemScriptOff);
  // Old Rod (item 262, qty 1) -> Key Item, MUST NOT randomize!
  bytes.set([0x1a, 0x00, 0x80, 262 & 0xff, 262 >> 8, 0x1a, 0x01, 0x80, 1, 0, 0x09, 0x00], itemScriptOff + 16);

  // 6. gBaseStats (412 * 28 bytes) at 0x16000
  const baseStatsOff = 0x16000;
  const writeBaseStats = (sp, { hp, atk, def, spd, spa, spd2, t1, t2, ab1, ab2 }) => {
    const o = baseStatsOff + sp * 28;
    bytes[o] = hp;
    bytes[o + 1] = atk;
    bytes[o + 2] = def;
    bytes[o + 3] = spd;
    bytes[o + 4] = spa;
    bytes[o + 5] = spd2;
    bytes[o + 6] = t1;
    bytes[o + 7] = t2;
    bytes[o + 0x16] = ab1;
    bytes[o + 0x17] = ab2;
  };
  writeBaseStats(1, { hp: 45, atk: 49, def: 49, spd: 45, spa: 65, spd2: 65, t1: 12, t2: 3, ab1: 65, ab2: 0 });
  writeBaseStats(2, { hp: 60, atk: 62, def: 63, spd: 60, spa: 80, spd2: 80, t1: 12, t2: 3, ab1: 65, ab2: 0 });
  writeBaseStats(4, { hp: 39, atk: 52, def: 43, spd: 65, spa: 60, spd2: 50, t1: 10, t2: 10, ab1: 66, ab2: 0 });
  writeBaseStats(7, { hp: 44, atk: 48, def: 65, spd: 43, spa: 50, spd2: 64, t1: 11, t2: 11, ab1: 67, ab2: 0 });
  // Dual-ability Pokémon (e.g. Zigzagoon 288)
  writeBaseStats(288, { hp: 38, atk: 30, def: 41, spd: 60, spa: 30, spd2: 41, t1: 0, t2: 0, ab1: 53, ab2: 54 });

  // 7. gLevelUpLearnsets (412 * 4 byte ROM pointers) at 0x1A000, pointing into 0x1B000
  const learnsetTableOff = 0x1a000;
  let learnsetDataCursor = 0x1b000;
  const writeLearnset = (sp, entries) => {
    writeU32(learnsetTableOff + sp * 4, 0x08000000 + learnsetDataCursor);
    for (const [lvl, mv] of entries) {
      writeU16(learnsetDataCursor, ((lvl & 0x7f) << 9) | (mv & 0x1ff));
      learnsetDataCursor += 2;
    }
    writeU16(learnsetDataCursor, 0xffff);
    learnsetDataCursor += 2;
  };
  writeLearnset(1, [[1, 33], [4, 45], [7, 73], [10, 22]]);
  writeLearnset(4, [[1, 10], [1, 45], [7, 52]]);
  writeLearnset(7, [[1, 33], [4, 39], [7, 145]]);
  writeLearnset(277, [[1, 1], [1, 43], [6, 71]]);

  return bytes;
}

test('getLevelCapInfo returns accurate caps for Emerald and FireRed gyms', () => {
  assert.equal(getLevelCapInfo('emerald', 0).cap, 15);
  assert.equal(getLevelCapInfo('emerald', 3).cap, 29);
  assert.equal(getLevelCapInfo('emerald', 8).cap, 58);

  assert.equal(getLevelCapInfo('firered', 0).cap, 14);
  assert.equal(getLevelCapInfo('firered', 4).cap, 43);
  assert.equal(getLevelCapInfo('firered', 8).cap, 63);
});

test('expForLevel and levelFromExp follow Gen 3 growth curves consistently', () => {
  // Treecko (#252) -> Medium Slow
  const treeckoRate = getSpeciesGrowthRate(252);
  const lv15Exp = expForLevel(treeckoRate, 15);
  const lv16Exp = expForLevel(treeckoRate, 16);
  assert.equal(levelFromExp(treeckoRate, lv15Exp), 15);
  assert.equal(levelFromExp(treeckoRate, lv16Exp - 1), 15);
  assert.equal(levelFromExp(treeckoRate, lv16Exp), 16);
});

test('clampPokemonStructXp locks XP in RAM at Level Cap and preserves valid Gen 3 checksum', () => {
  const rate = getSpeciesGrowthRate(252); // Treecko = National 252
  const capExp15 = expForLevel(rate, 15);
  const overExp16 = expForLevel(rate, 16) + 250;

  const overSlot = buildValidGen3PokemonSlot({
    species: 277, // Treecko internal ID
    level: 16,
    exp: overExp16
  });
  assert.equal(isValidGen3PokemonAt(overSlot, 0), true);

  const lockRes = clampPokemonStructXp(overSlot, 15);
  assert.equal(lockRes.clamped, true);
  assert.equal(lockRes.newLevel, 15);
  assert.equal(lockRes.newExp, capExp15);
  assert.equal(isValidGen3PokemonAt(lockRes.bytes, 0), true);

  // Already below cap: untouched
  const legalSlot = buildValidGen3PokemonSlot({
    species: 277,
    level: 14,
    exp: expForLevel(rate, 14)
  });
  const legalRes = clampPokemonStructXp(legalSlot, 15);
  assert.equal(legalRes.clamped, false);
});

test('diffBagInventories filters rare items by default and includes common items when notifyAllItems is true', () => {
  const prev = new Map([[4, 5], [13, 2]]);
  const next = new Map([[4, 10], [13, 3], [68, 1], [314, 1]]); // +5 Poke Ball, +1 Potion, +1 Rare Candy, +1 TM26

  const rareOnly = diffBagInventories(prev, next, false);
  assert.deepEqual(
    rareOnly.map((e) => e.itemName),
    ['Rare Candy', 'TM26 Earthquake']
  );

  const allItems = diffBagInventories(prev, next, true);
  assert.equal(allItems.length, 4);
});

test('applyRomRandomizer produces deterministic patches for identical seeds and protects Key Items', () => {
  const romA = buildSyntheticEmeraldRom();
  const romB = buildSyntheticEmeraldRom();
  const cfg = {
    enabled: true,
    seed: 'HOENN-2026',
    wild: true,
    starters: true,
    trainers: true,
    items: true,
    fixImpossibleEvos: true
  };

  const resA = applyRomRandomizer(romA, cfg);
  const resB = applyRomRandomizer(romB, cfg);

  assert.equal(resA.applied, true);
  assert.equal(resB.applied, true);
  assert.deepEqual(resA.bytes, resB.bytes);

  // Starters changed deterministically from [277, 280, 283]
  const startersAfter = [
    resA.bytes[0x7000] | (resA.bytes[0x7001] << 8),
    resA.bytes[0x7002] | (resA.bytes[0x7003] << 8),
    resA.bytes[0x7004] | (resA.bytes[0x7005] << 8)
  ];
  assert.notDeepEqual(startersAfter, [277, 280, 283]);

  // Trade evos converted to Level 36 / 37
  assert.equal(resA.bytes[0x2000 + 64 * 40], 4);
  assert.equal(resA.bytes[0x2000 + 64 * 40 + 2], 36);
  assert.equal(resA.bytes[0x2000 + 95 * 40], 4);
  assert.equal(resA.bytes[0x2000 + 95 * 40 + 2], 37);

  // Key Item (Old Rod = 262) at 0x15010 + 3 MUST stay untouched
  const oldRodAfter = resA.bytes[0x15010 + 3] | (resA.bytes[0x15010 + 4] << 8);
  assert.equal(oldRodAfter, 262);

  // Different seed produces different ROM
  const resC = applyRomRandomizer(buildSyntheticEmeraldRom(), { ...cfg, seed: 'KANTO-999' });
  assert.notDeepEqual(resA.bytes, resC.bytes);

  // Unrecognized ROM fails safely
  const unknown = new Uint8Array(0x2000);
  const resUnknown = applyRomRandomizer(unknown, cfg);
  assert.equal(resUnknown.applied, false);
  assert.ok(resUnknown.warnings.length > 0);
});

test('applyRomRandomizer patches FireRed setvar + showmonpic starter scripts deterministically', () => {
  const frRom = new Uint8Array(0x8000);
  const setAscii = (off, str) => {
    for (let i = 0; i < str.length; i++) frRom[off + i] = str.charCodeAt(i);
  };
  const writeU16 = (off, v) => {
    frRom[off] = v & 0xff;
    frRom[off + 1] = (v >>> 8) & 0xff;
  };
  setAscii(0xa0, 'POKEMON FIRE');
  setAscii(0xac, 'BPRE');

  // Unrelated setvar VAR_TEMP_1, 1 earlier in the ROM (should NOT be touched if outside tight triplet)
  frRom.set([0x16, 0x01, 0x40, 0x01, 0x00], 0x2000);

  // Oak's Lab starter triplet using VAR_TEMP_1 (0x4001) + showmonpic VAR_TEMP_1, 10, 3
  frRom.set([0x16, 0x01, 0x40, 0x01, 0x00], 0x3000); // Bulbasaur (1)
  frRom.set([0x16, 0x01, 0x40, 0x04, 0x00], 0x3020); // Charmander (4)
  frRom.set([0x16, 0x01, 0x40, 0x07, 0x00], 0x3040); // Squirtle (7)
  frRom.set([0x75, 0x01, 0x40, 0x0a, 0x03], 0x3080); // showmonpic VAR_TEMP_1, 10, 3

  const res = applyRomRandomizer(frRom, {
    enabled: true,
    seed: 'KANTO-SEED-1',
    wild: false,
    starters: true,
    trainers: false,
    items: false,
    fixImpossibleEvos: false
  });

  assert.equal(res.applied, true);
  assert.ok(res.summary.includes('Iniciais randomizados'));

  const s1 = res.bytes[0x3003] | (res.bytes[0x3004] << 8);
  const s2 = res.bytes[0x3023] | (res.bytes[0x3024] << 8);
  const s3 = res.bytes[0x3043] | (res.bytes[0x3044] << 8);
  assert.notDeepEqual([s1, s2, s3], [1, 4, 7]);
  assert.equal(new Set([s1, s2, s3]).size, 3);

  // Unrelated setvar at 0x2000 remains untouched
  writeU16(0x2003, res.bytes[0x2003] | (res.bytes[0x2004] << 8));
  assert.equal(res.bytes[0x2003] | (res.bytes[0x2004] << 8), 1);
});

test('applyRomRandomizer randomizes Pokémon abilities and level-up moves deterministically and safely', () => {
  const romA = buildSyntheticEmeraldRom();
  const romB = buildSyntheticEmeraldRom();

  const cfg = {
    enabled: true,
    seed: 'ABILITY-MOVE-77',
    wild: false,
    starters: false,
    trainers: false,
    items: false,
    abilities: true,
    moves: true,
    fixImpossibleEvos: false
  };

  const resA = applyRomRandomizer(romA, cfg);
  const resB = applyRomRandomizer(romB, cfg);

  assert.equal(resA.applied, true);
  assert.deepEqual(resA.bytes, resB.bytes);
  assert.ok(resA.summary.some((s) => s.startsWith('Habilidades (')));
  assert.ok(resA.summary.some((s) => s.startsWith('Golpes (')));

  // Single-ability Bulbasaur keeps ability2 = 0 and never receives Wonder Guard (25)
  const bulbaStatsOff = 0x16000 + 1 * 28;
  const bulbaAb1 = resA.bytes[bulbaStatsOff + 0x16];
  const bulbaAb2 = resA.bytes[bulbaStatsOff + 0x17];
  assert.ok(bulbaAb1 >= 1 && bulbaAb1 <= 76 && bulbaAb1 !== 25);
  assert.equal(bulbaAb2, 0);

  // Dual-ability Zigzagoon (288) gets two distinct valid non-Wonder-Guard abilities
  const zigStatsOff = 0x16000 + 288 * 28;
  const zigAb1 = resA.bytes[zigStatsOff + 0x16];
  const zigAb2 = resA.bytes[zigStatsOff + 0x17];
  assert.ok(zigAb1 >= 1 && zigAb1 <= 76 && zigAb1 !== 25);
  assert.ok(zigAb2 >= 1 && zigAb2 <= 76 && zigAb2 !== 25);
  assert.notEqual(zigAb1, zigAb2);

  // Level-up learnset entries preserve level bits and terminator 0xFFFF, and Lv1 avoids Splash/Explosion/Struggle/Sketch
  const readU32 = (arr, off) => (arr[off] | (arr[off + 1] << 8) | (arr[off + 2] << 16) | (arr[off + 3] << 24)) >>> 0;
  const readU16 = (arr, off) => arr[off] | (arr[off + 1] << 8);
  const bulbaLearnOff = readU32(resA.bytes, 0x1a000 + 1 * 4) - 0x08000000;
  const expectedLevels = [1, 4, 7, 10];
  const seenMoves = new Set();
  for (let idx = 0; idx < expectedLevels.length; idx++) {
    const raw = readU16(resA.bytes, bulbaLearnOff + idx * 2);
    const lvl = (raw >>> 9) & 0x7f;
    const mv = raw & 0x1ff;
    assert.equal(lvl, expectedLevels[idx]);
    assert.ok(mv >= 1 && mv <= 354 && mv !== 165 && mv !== 166);
    if (lvl <= 1) {
      assert.ok(![120, 150, 153, 262].includes(mv));
    }
    seenMoves.add(mv);
  }
  assert.equal(seenMoves.size, expectedLevels.length);
  assert.equal(readU16(resA.bytes, bulbaLearnOff + expectedLevels.length * 2), 0xffff);
});
