import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  GEN3_LEGENDARY_IDS,
  GEN5_LEGENDARY_IDS,
  buildRandomizedGen5Routes,
  createSeededRng,
  normalizeRandomizerConfig,
  randomizeGbaRom,
  randomizeNdsRom
} from '../public/js/emulator/rom-randomizer.js';
import {
  SHADER_PRESETS,
  getShaderPreset,
  normalizeShaderId
} from '../public/js/emulator/display-shader.js';
import { getGen5Routes } from '../public/js/data/routes-gen5.js';
import { HOENN_ROUTES, KANTO_ROUTES, internalToNationalSpeciesId } from '../public/js/data/routes-gen3.js';
import { Gen3RomCatalog, nationalToInternalSpeciesId } from '../public/js/emulator/gen3-rom-parser.js';

const require = createRequire(import.meta.url);
const {
  generateFixedRoomCode,
  getOrCreateRoom,
  serializeRoom,
  rooms
} = require('../server.js');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function writeU16(buf, off, val) {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
}

function writeU32(buf, off, val) {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
  buf[off + 2] = (val >>> 16) & 0xff;
  buf[off + 3] = (val >>> 24) & 0xff;
}

function writeAscii(buf, off, text) {
  for (let i = 0; i < text.length; i++) {
    buf[off + i] = text.charCodeAt(i);
  }
}

function buildMinimalGbaRomWithEncounters() {
  const rom = new Uint8Array(0x4000);
  writeAscii(rom, 0xa0, 'POKEMON EMER');
  writeAscii(rom, 0xac, 'BPEE');
  rom[0xbc] = 0;

  // Header table at 0x2000 (2 valid entries + terminator)
  const headersOff = 0x2000;
  const info0Off = 0x2200;
  const land0Off = 0x2300;
  const info1Off = 0x2400;
  const land1Off = 0x2500;

  // Entry 0: Route 101 (mapGroup 0, mapNum 16)
  rom[headersOff] = 0;
  rom[headersOff + 1] = 16;
  writeU32(rom, headersOff + 4, 0x08000000 + info0Off);
  writeU32(rom, info0Off, 20);
  writeU32(rom, info0Off + 4, 0x08000000 + land0Off);
  const zig = nationalToInternalSpeciesId(263); // Zigzagoon
  const poo = nationalToInternalSpeciesId(261); // Poochyena
  for (let i = 0; i < 12; i++) {
    writeU16(rom, land0Off + i * 4, (3 << 8) | 2); // minLv=2, maxLv=3
    writeU16(rom, land0Off + i * 4 + 2, i % 2 === 0 ? zig : poo);
  }

  // Entry 1: Route 102 (mapGroup 0, mapNum 17)
  rom[headersOff + 20] = 0;
  rom[headersOff + 21] = 17;
  writeU32(rom, headersOff + 24, 0x08000000 + info1Off);
  writeU32(rom, info1Off, 20);
  writeU32(rom, info1Off + 4, 0x08000000 + land1Off);
  const wur = nationalToInternalSpeciesId(265); // Wurmple
  for (let i = 0; i < 12; i++) {
    writeU16(rom, land1Off + i * 4, (5 << 8) | 3); // minLv=3, maxLv=5
    writeU16(rom, land1Off + i * 4 + 2, wur);
  }

  // Terminator FF FF 00 00 ...
  rom[headersOff + 40] = 0xff;
  rom[headersOff + 41] = 0xff;
  return rom;
}

function buildMinimalNdsRomWithEncounterNarc(fileCount = 26) {
  const subSize = 232;
  const btafSize = 12 + fileCount * 8;
  const btnfSize = 16;
  const gmifSize = 8 + fileCount * subSize;
  const narcSize = 16 + btafSize + btnfSize + gmifSize;

  const narcOff = 0x1000;
  const fatOff = 0x400;
  const romSize = narcOff + narcSize + 0x200;
  const rom = new Uint8Array(romSize);

  writeAscii(rom, 0x00, 'POKEMON B');
  writeAscii(rom, 0x0c, 'IRBO'); // Pokémon Black
  writeU32(rom, 0x48, fatOff);
  writeU32(rom, 0x4c, 80); // 10 FAT entries

  // FAT entry 0 -> our NARC
  writeU32(rom, fatOff, narcOff);
  writeU32(rom, fatOff + 4, narcOff + narcSize);
  // FAT entries 1..9 -> dummy empty entries
  for (let i = 1; i < 10; i++) {
    writeU32(rom, fatOff + i * 8, narcOff + narcSize);
    writeU32(rom, fatOff + i * 8 + 4, narcOff + narcSize + 16);
  }

  // NARC header
  writeAscii(rom, narcOff, 'NARC');
  writeU16(rom, narcOff + 4, 0xfffe);
  writeU16(rom, narcOff + 6, 0x0100);
  writeU32(rom, narcOff + 8, narcSize);
  writeU16(rom, narcOff + 12, 16);
  writeU16(rom, narcOff + 14, 3);

  // BTAF
  const btafOff = narcOff + 16;
  writeAscii(rom, btafOff, 'BTAF');
  writeU32(rom, btafOff + 4, btafSize);
  writeU32(rom, btafOff + 8, fileCount);
  for (let i = 0; i < fileCount; i++) {
    writeU32(rom, btafOff + 12 + i * 8, i * subSize);
    writeU32(rom, btafOff + 12 + i * 8 + 4, (i + 1) * subSize);
  }

  // BTNF
  const btnfOff = btafOff + btafSize;
  writeAscii(rom, btnfOff, 'BTNF');
  writeU32(rom, btnfOff + 4, btnfSize);

  // GMIF
  const gmifOff = btnfOff + btnfSize;
  writeAscii(rom, gmifOff, 'GMIF');
  writeU32(rom, gmifOff + 4, gmifSize);
  const dataBase = gmifOff + 8;

  for (let i = 0; i < fileCount; i++) {
    const start = dataBase + i * subSize;
    rom[start] = 30; // grass rate
    // Fill 12 grass slots with Patrat (504) / Lillipup (506) Lv 2..4
    for (let s = 0; s < 12; s++) {
      const slotOff = start + 8 + s * 4;
      writeU16(rom, slotOff, s % 2 === 0 ? 504 : 506);
      rom[slotOff + 2] = 2;
      rom[slotOff + 3] = 4;
    }
  }

  return { rom, dataBase, subSize, fileCount };
}

test('Fixed room codes replace generate button and never expose 16-char sha256 hashes', () => {
  const emrCode = generateFixedRoomCode('gba', 'emerald');
  const unvCode = generateFixedRoomCode('nds', 'bw');
  assert.match(emrCode, /^EMR-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.match(unvCode, /^UNV-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  const created = getOrCreateRoom('', {
    console: 'nds',
    gameVersion: 'b2w2',
    randomizer: { enabled: true, banLegendaries: true }
  });
  try {
    const serialized = serializeRoom(created);
    assert.match(serialized.roomCode, /^B2W-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal(serialized.displayName, serialized.roomCode);
    assert.equal(/^[0-9a-f]{16}$/i.test(serialized.roomCode), false);
    assert.equal(serialized.randomizer.enabled, true);
    assert.match(serialized.randomizer.seed, /^B2W-[A-Z2-9]{6}$/);

    // Hash-like room input is never exposed as roomCode/displayName
    const hashed = getOrCreateRoom('d73d760504a12480', { console: 'gba', gameVersion: 'emerald' });
    const serializedHashed = serializeRoom(hashed);
    assert.match(serializedHashed.roomCode, /^EMR-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.notEqual(serializedHashed.roomCode, 'd73d760504a12480');
    rooms.delete(hashed.id);
  } finally {
    rooms.delete(created.id);
  }
});

test('GBA binary randomizer is deterministic, preserves levels, excludes legendaries, and leaves original buffer untouched', () => {
  const origRom = buildMinimalGbaRomWithEncounters();
  const snapshot = new Uint8Array(origRom);

  const r1 = randomizeGbaRom(origRom, {
    enabled: true,
    seed: 'HNN-TEST42',
    wildEncounters: true,
    powerScaled: true,
    banLegendaries: true
  });
  const r2 = randomizeGbaRom(origRom, {
    enabled: true,
    seed: 'HNN-TEST42',
    wildEncounters: true,
    powerScaled: true,
    banLegendaries: true
  });
  const rDiff = randomizeGbaRom(origRom, {
    enabled: true,
    seed: 'HNN-OTHER9',
    wildEncounters: true,
    powerScaled: true,
    banLegendaries: true
  });

  assert.equal(r1.applied, true);
  assert.equal(r1.routesPatched, 2);
  assert.equal(r1.slotsPatched, 24);
  assert.deepEqual(origRom, snapshot, 'ROM original não deve ser mutada');
  assert.deepEqual(r1.romBytes, r2.romBytes, 'Mesma seed deve produzir bytes idênticos');
  assert.notDeepEqual(r1.romBytes, rDiff.romBytes, 'Seeds diferentes devem gerar encontros diferentes');

  // Preserve levels & exclude legendaries
  for (let i = 0; i < 12; i++) {
    const eOff = 0x2300 + i * 4;
    assert.equal(r1.romBytes[eOff], 2);
    assert.equal(r1.romBytes[eOff + 1], 3);
    const intId = r1.romBytes[eOff + 2] | (r1.romBytes[eOff + 3] << 8);
    const natId = internalToNationalSpeciesId(intId);
    assert.ok(natId >= 1 && natId <= 386);
    assert.equal(GEN3_LEGENDARY_IDS.has(natId), false);
  }
});

test('Nintendo DS NitroFS/NARC binary randomizer patches BW/B2W2 encounter files safely in-place', () => {
  const { rom, dataBase, subSize, fileCount } = buildMinimalNdsRomWithEncounterNarc(26);
  const snapshot = new Uint8Array(rom);

  const r1 = randomizeNdsRom(rom, {
    enabled: true,
    seed: 'UNV-SEED01',
    wildEncounters: true,
    powerScaled: true,
    banLegendaries: true
  });
  const r2 = randomizeNdsRom(rom, {
    enabled: true,
    seed: 'UNV-SEED01',
    wildEncounters: true,
    powerScaled: true,
    banLegendaries: true
  });

  assert.equal(r1.applied, true);
  assert.equal(r1.routesPatched, fileCount);
  assert.equal(r1.slotsPatched, fileCount * 12);
  assert.equal(r1.romBytes.length, rom.length);
  assert.deepEqual(rom, snapshot, 'ROM NDS original não deve ser mutada');
  assert.deepEqual(r1.romBytes, r2.romBytes, 'Mesma seed deve gerar ROM NDS idêntica');

  for (let i = 0; i < fileCount; i++) {
    for (let s = 0; s < 12; s++) {
      const slotOff = dataBase + i * subSize + 8 + s * 4;
      const sp = r1.romBytes[slotOff] | (r1.romBytes[slotOff + 1] << 8);
      assert.ok(sp >= 1 && sp <= 649);
      assert.equal(GEN5_LEGENDARY_IDS.has(sp), false);
      assert.equal(r1.romBytes[slotOff + 2], 2);
      assert.equal(r1.romBytes[slotOff + 3], 4);
    }
  }
});

test('Gen 5 Unova routes catalog randomizer is deterministic and seeded PRNG is repeatable', () => {
  const base = getGen5Routes('bw');
  const a = buildRandomizedGen5Routes(base, { enabled: true, seed: 'UNV-9999', wildEncounters: true, banLegendaries: true });
  const b = buildRandomizedGen5Routes(base, { enabled: true, seed: 'UNV-9999', wildEncounters: true, banLegendaries: true });
  const c = buildRandomizedGen5Routes(base, { enabled: true, seed: 'UNV-1111', wildEncounters: true, banLegendaries: true });

  assert.deepEqual(a, b);
  assert.notDeepEqual(a[0].encounters, c[0].encounters);
  for (const r of a) {
    for (const sp of r.encounters) {
      assert.equal(GEN5_LEGENDARY_IDS.has(sp), false);
    }
  }

  const rng1 = createSeededRng('DEMO');
  const rng2 = createSeededRng('DEMO');
  assert.equal(rng1(), rng2());
  assert.equal(normalizeRandomizerConfig({ enabled: true, seed: 'abc!' }).seed, 'ABC!');
});

test('Sharp shaders (1x/2x/3x/4x/LCD) and lobby HTML contracts match UI cleanly', () => {
  assert.deepEqual(
    SHADER_PRESETS.map((p) => p.id),
    ['raw', 'sharp2x', 'sharp3x', 'sharp4x', 'lcd']
  );
  assert.equal(normalizeShaderId('sharp4x'), 'sharp4x');
  assert.equal(normalizeShaderId('unknown-shader'), 'sharp2x');
  assert.equal(getShaderPreset('sharp3x').scale, 3);
  assert.equal(getShaderPreset('lcd').grid, true);

  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  assert.equal(html.includes('id="generate-code-btn"'), false, 'Botão Gerar não deve mais existir');
  assert.ok(html.includes('id="shader-select"'));
  assert.ok(html.includes('id="sl-shader-sharp2x"'));
  assert.ok(html.includes('id="sl-shader-sharp3x"'));
  assert.ok(html.includes('id="sl-shader-sharp4x"'));
  assert.ok(html.includes('id="rand-cfg-enabled"'));
  assert.ok(html.includes('id="rand-cfg-seed"'));
  assert.ok(html.includes('id="gba-randomizer-note"'));
  assert.ok(html.includes('id="nds-randomizer-note"'));
  assert.ok(html.includes('id="lobby-mode-tabs"'));
  assert.ok(html.includes('id="create-room-form"'));
  assert.ok(html.includes('id="join-room-form"'));
  assert.ok(html.includes('id="edit-room-form"'));
  assert.ok(html.includes('id="edit-room-code"'));
  assert.ok(html.includes('id="edit-room-console"'));
  assert.ok(html.includes('id="edit-room-randomizer"'));
  assert.equal(html.includes('id="edit-rand-cfg-enabled"'), false, 'Randomizer não deve ser editável após a criação da sala');
  assert.ok(html.includes('id="lobby-error-banner"'));
});

test('Hoenn starters belong to Route 101 (id 16) and not Littleroot Town (id 0)', () => {
  const littleroot = HOENN_ROUTES.find((r) => r.id === 0);
  const route101 = HOENN_ROUTES.find((r) => r.id === 16);
  assert.ok(littleroot, 'Littleroot Town deve existir');
  assert.ok(route101, 'Route 101 deve existir');

  assert.equal(littleroot.name, 'Littleroot Town');
  assert.equal(littleroot.category, 'Cidade');
  assert.deepEqual(littleroot.encounters, []);
  assert.equal(littleroot.starters, undefined);

  assert.equal(route101.name, 'Route 101');
  assert.equal(route101.category, 'Rota / Inicial');
  assert.deepEqual(route101.encounters, [261, 263, 265]);
  assert.deepEqual(route101.starters, [252, 255, 258]);

  const pallet = KANTO_ROUTES.find((r) => r.id === 88);
  assert.ok(pallet && pallet.name === 'Pallet Town');
  assert.deepEqual(pallet.encounters, [1, 4, 7]);

  const catalog = new Gen3RomCatalog(buildMinimalGbaRomWithEncounters(), { gameVersion: 'emerald', title: 'POKEMON EMER', code: 'BPEE' });
  const r101Enc = catalog.getRouteEncounters(16);
  assert.deepEqual(
    r101Enc.starters.map((s) => ({ id: s.speciesId, min: s.minLevel, max: s.maxLevel, chance: s.chance })),
    [
      { id: 252, min: 5, max: 5, chance: null },
      { id: 255, min: 5, max: 5, chance: null },
      { id: 258, min: 5, max: 5, chance: null }
    ]
  );

  const lrEnc = catalog.getRouteEncounters(0);
  assert.equal(lrEnc.source, 'NONE');
  assert.deepEqual(lrEnc.methods.land, []);
  assert.deepEqual(lrEnc.starters, []);
});

