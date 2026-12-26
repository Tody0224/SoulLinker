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
  FRAGMENT_SHADER_SRC,
  SHADER_PRESETS,
  applyGbaColorCorrectionCpu,
  getShaderPreset,
  normalizeShaderId
} from '../public/js/emulator/display-shader.js';
import { getGen5Routes } from '../public/js/data/routes-gen5.js';
import { HOENN_ROUTES, KANTO_ROUTES, internalToNationalSpeciesId } from '../public/js/data/routes-gen3.js';
import { Gen3RomCatalog, nationalToInternalSpeciesId } from '../public/js/emulator/gen3-rom-parser.js';
import {
  GEN3_OFFSETS,
  Gen3MemoryMonitor,
  HEALING_HELD_ITEM_IDS,
  isAllowedHeldItemHeal
} from '../public/js/emulator/gen3-memory.js';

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

  // Modo inPlace evita duplicar ROM de 512MB na memória do navegador
  const mutable = new Uint8Array(rom);
  const inPlaceRes = randomizeNdsRom(mutable, { enabled: true, seed: 'UNV-TEST1', wildEncounters: true, banLegendaries: true }, { inPlace: true });
  assert.equal(inPlaceRes.romBytes, mutable);
  assert.equal(inPlaceRes.applied, true);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.start, /--max-old-space-size=320/);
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
  assert.ok(html.includes('id="rule-cfg-autoRelease"'));
  assert.ok(html.includes('id="edit-rule-cfg-autoRelease"'));
  assert.ok(html.includes('held items OK'));

  assert.ok(html.includes('id="color-correction-btn"'));

  // Garante zero blur nos fallbacks SVG (shaders reais rodam em WebGL GPU)
  const filterMatches = [...html.matchAll(/<filter id="sl-shader-[^"]+"[\s\S]*?<\/filter>/g)];
  assert.equal(filterMatches.length, 3);
  for (const [block] of filterMatches) {
    assert.equal(block.includes('<feComponentTransfer'), false, 'Não deve aumentar brilho/contraste no SVG');
    assert.equal(block.includes('<feConvolveMatrix'), false, 'Não deve usar blur/convolução SVG nublada');
    assert.equal(block.includes('<feGaussianBlur'), false, 'Não deve usar gaussian blur');
  }

  // Garante shaders WebGL reais (Bilinear Afiada, xBR, HQx, LCD Grid) e correção de cor GBA
  assert.equal(getShaderPreset('sharp2x').label, 'Bilinear Afiada');
  assert.equal(getShaderPreset('sharp3x').label, 'xBR');
  assert.equal(getShaderPreset('sharp4x').label, 'HQx');
  assert.ok(FRAGMENT_SHADER_SRC.includes('sampleSharpBilinear'));
  assert.ok(FRAGMENT_SHADER_SRC.includes('sampleXbr'));
  assert.ok(FRAGMENT_SHADER_SRC.includes('sampleHqx'));
  assert.ok(FRAGMENT_SHADER_SRC.includes('applyColorCorrection'));

  // Correção de cor preserva branco puro e aprofunda o verde-menta lavado do GBA
  const [wr, wg, wb] = applyGbaColorCorrectionCpu(1, 1, 1, 1.0);
  assert.ok(Math.abs(wr - 1) < 1e-4 && Math.abs(wg - 1) < 1e-4 && Math.abs(wb - 1) < 1e-4);
  const [gr, gg, gb] = applyGbaColorCorrectionCpu(0.58, 0.88, 0.67, 1.0);
  assert.ok(gg < 0.88 && gr < 0.58, 'Grama lavada do GBA deve ficar mais rica/menos lavada');
  assert.ok(gg > gr && gg > gb, 'Verde continua dominante');

  // Garante que mudar o shader não altera a resolução/tamanho da tela
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'styles.css'), 'utf8');
  assert.equal(/\[data-shader=[^\]]+\]\s*\{[^}]*--(?:gba|nds)-cap/.test(css), false, 'Shader não deve mudar --gba-cap/--nds-cap');
  assert.equal(/\[data-shader=[^\]]+\][^{]*\{[^}]*--nds-sbs-cap/.test(css), false, 'Shader não deve mudar --nds-sbs-cap');
  assert.ok(css.includes('.shader-overlay-canvas'));
  assert.ok(css.includes('image-rendering: auto;'));
  assert.equal(getShaderPreset('raw').smooth, false);
  assert.equal(getShaderPreset('sharp2x').smooth, true);
  assert.equal(getShaderPreset('sharp3x').smooth, true);
  assert.equal(getShaderPreset('sharp4x').smooth, true);
  assert.equal(getShaderPreset('lcd').smooth, true);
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

function buildGen3PartyMonBytes({ pid, otId = 1, speciesNational, heldItem = 0, metLocation = 16, level = 5, hp = 20, maxHp = 20 }) {
  const bytes = new Uint8Array(100);
  const view = new DataView(bytes.buffer);
  view.setUint32(0x00, pid, true);
  view.setUint32(0x04, otId, true);
  bytes[0x13] = 0x02; // hasSpecies

  const orders = [
    'GAEM', 'GAME', 'GEAM', 'GEMA', 'GMAE', 'GMEA',
    'AGEM', 'AGME', 'AEGM', 'AEMG', 'AMGE', 'AMEG',
    'EGAM', 'EGMA', 'EAGM', 'EAMG', 'EMGA', 'EMAG',
    'MGAE', 'MGEA', 'MAGE', 'MAEG', 'MEGA', 'MEAG'
  ];
  const order = orders[pid % 24];
  const growthOff = order.indexOf('G') * 12;
  const miscOff = order.indexOf('M') * 12;

  const dec = new Uint8Array(48);
  const decView = new DataView(dec.buffer);
  decView.setUint16(growthOff + 0x00, nationalToInternalSpeciesId(speciesNational), true);
  decView.setUint16(growthOff + 0x02, heldItem, true);
  dec[miscOff + 0x01] = metLocation;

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

test('Held items (Leftovers, Shell Bell, consumed berries) are allowed in battle item audit', () => {
  assert.ok(HEALING_HELD_ITEM_IDS.has(200));
  assert.ok(HEALING_HELD_ITEM_IDS.has(219));
  assert.equal(isAllowedHeldItemHeal({ heldItem: 142 }, { heldItem: 0 }), true);
  assert.equal(isAllowedHeldItemHeal({ heldItem: 43 }, { heldItem: 0 }), true);
  assert.equal(isAllowedHeldItemHeal({ heldItem: 200 }, { heldItem: 200 }), true);
  assert.equal(isAllowedHeldItemHeal({ heldItem: 219 }, { heldItem: 219 }), true);
  assert.equal(isAllowedHeldItemHeal({ heldItem: 0 }, { heldItem: 0 }), false);

  const violations = [];
  const monitor = new Gen3MemoryMonitor({ isReady: () => true }, 'emerald');

  // Tick 1: Leftovers (200), Sitrus Berry (142), and no item (0)
  monitor.auditBattleItems(
    [
      { pid: 1, speciesName: 'Snorlax', nickname: 'Snorlax', hp: 100, heldItem: 200 },
      { pid: 2, speciesName: 'Mudkip', nickname: 'Mudkip', hp: 10, heldItem: 142 },
      { pid: 3, speciesName: 'Zigzagoon', nickname: 'Ziggy', hp: 10, heldItem: 0 }
    ],
    true,
    (msg) => violations.push(msg)
  );

  // Tick 2: All three heal >= 15 HP — only Zigzagoon (no held item) should violate
  monitor.auditBattleItems(
    [
      { pid: 1, speciesName: 'Snorlax', nickname: 'Snorlax', hp: 120, heldItem: 200 },
      { pid: 2, speciesName: 'Mudkip', nickname: 'Mudkip', hp: 40, heldItem: 0 },
      { pid: 3, speciesName: 'Zigzagoon', nickname: 'Ziggy', hp: 30, heldItem: 0 }
    ],
    true,
    (msg) => violations.push(msg)
  );

  assert.equal(violations.length, 1);
  assert.match(violations[0], /Ziggy/);
  assert.match(violations[0], /Held items são permitidos/i);
});

test('Gen3MemoryMonitor.releasePokemon compacts party safely, protects last mon, and clears PC slot', () => {
  const mem = new Map();
  const writeBytes = (addr, arr) => {
    for (let i = 0; i < arr.length; i++) mem.set(addr + i, arr[i]);
  };
  const readBytes = (addr, len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = mem.get(addr + i) || 0;
    return out;
  };
  const bridge = { isReady: () => true, readBytes, writeBytes };
  const offsets = GEN3_OFFSETS.emerald;
  const monitor = new Gen3MemoryMonitor(bridge, 'emerald');

  // Party with 2 Pokémon: Treecko (route 16) at slot 0, Poochyena (route 17) at slot 1
  writeBytes(offsets.partyCount, new Uint8Array([2]));
  writeBytes(offsets.partyBase, buildGen3PartyMonBytes({ pid: 100, speciesNational: 252, metLocation: 16, hp: 0, maxHp: 20 }));
  writeBytes(offsets.partyBase + 100, buildGen3PartyMonBytes({ pid: 200, speciesNational: 261, metLocation: 17, hp: 18, maxHp: 18 }));

  const res1 = monitor.releasePokemon(16, 100);
  assert.equal(res1.released, true);
  assert.equal(res1.location, 'PARTY');
  assert.equal(readBytes(offsets.partyCount, 1)[0], 1);
  const remaining = monitor.readParty();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].pid, 200);

  // Refuses to wipe the last remaining party Pokémon
  const resLast = monitor.releasePokemon(17, 200);
  assert.equal(resLast.released, false);
  assert.equal(resLast.reason, 'LAST_PARTY_MON');
  assert.equal(readBytes(offsets.partyCount, 1)[0], 1);

  // PC Box slot release zeroes the 80-byte slot cleanly
  const storageAddr = 0x02029000;
  const ptrBuf = new Uint8Array(4);
  new DataView(ptrBuf.buffer).setUint32(0, storageAddr, true);
  writeBytes(offsets.pokemonStoragePtr, ptrBuf);
  const boxMon = buildGen3PartyMonBytes({ pid: 300, speciesNational: 263, metLocation: 18 }).subarray(0, 80);
  writeBytes(storageAddr + 4, boxMon);

  const resPc = monitor.releasePokemon(18, null);
  assert.equal(resPc.released, true);
  assert.equal(resPc.location, 'PC');
  assert.equal(monitor.readPcBoxes().length, 0);
});

test('DeSmuME WASM core supports dynamic heap growth up to 1020 MiB and allocates full 512 MiB ROM', async () => {
  const wasmBytes = fs.readFileSync(path.join(ROOT, 'public', 'vendor', 'nds', 'desmond.wasm'));
  const jsSrc = fs.readFileSync(path.join(ROOT, 'public', 'vendor', 'nds', 'desmume-core.js'), 'utf8');

  // Seção de memória: min=9600 (600 MiB), max=16320 (1020 MiB)
  const memSig = Buffer.from([5, 6, 1, 1, 128, 75, 192, 127]);
  assert.ok(wasmBytes.includes(memSig), 'desmond.wasm deve manter min=9600 e permitir max=16320 páginas');
  assert.ok(jsSrc.includes('wasmMemory.grow('), 'desmume-core.js deve suportar crescimento dinâmico de memória');

  const modCode = `${jsSrc}\nreturn typeof createSoulinkerNdsCore === "function" ? createSoulinkerNdsCore : null;`;
  const factory = new Function('window', 'self', 'document', 'location', '__dirname', modCode);
  const createCore = factory(globalThis, globalThis, undefined, { href: 'http://localhost/' }, ROOT);

  const result = await new Promise((resolve, reject) => {
    createCore({
      wasmBinary: wasmBytes,
      onWasmReady(mod) {
        try {
          const initialBytes = mod.HEAPU8.byteLength;
          const romSize = 512 * 1024 * 1024;
          const ptr = mod._prepareRomBuffer(romSize);
          assert.ok(ptr > 0, 'DeSmuME deve alocar buffer de 512 MiB sem abortar');
          mod.HEAPU8[ptr] = 0x42;
          mod.HEAPU8[ptr + romSize - 1] = 0x99;
          resolve({
            initialBytes,
            grownBytes: mod.HEAPU8.byteLength,
            firstByte: mod.HEAPU8[ptr],
            lastByte: mod.HEAPU8[ptr + romSize - 1]
          });
        } catch (err) {
          reject(err);
        }
      },
      onAbort(reason) {
        reject(new Error(String(reason)));
      }
    });
  });

  assert.equal(result.initialBytes, 600 * 1024 * 1024);
  assert.ok(result.grownBytes > result.initialBytes, 'Heap deve crescer dinamicamente ao alocar 512 MiB');
  assert.equal(result.firstByte, 0x42);
  assert.equal(result.lastByte, 0x99);
});

test('computeTrimmedNdsSizeFromHeader and computeTrimmedNdsSize strip only trailing padding bytes', async () => {
  const { computeTrimmedNdsSizeFromHeader, computeTrimmedNdsSize } = await import(
    '../public/js/emulator/nds-bridge.js'
  );

  const totalSize = 8 * 1024 * 1024; // 8 MiB simulado
  const fakeRom = new Uint8Array(totalSize);
  fakeRom.fill(0xff);

  // Cabeçalho Pokémon Black 2 (IREO, unitCode TWL = 0x02)
  const title = 'POKEMON B2';
  for (let i = 0; i < title.length; i++) fakeRom[i] = title.charCodeAt(i);
  const code = 'IREO';
  for (let i = 0; i < 4; i++) fakeRom[0x0c + i] = code.charCodeAt(i);
  fakeRom[0x12] = 0x02;

  const dv = new DataView(fakeRom.buffer);
  dv.setUint32(0x48, 0x4000, true); // fatOffset
  dv.setUint32(0x4c, 8, true); // fatSize (1 entrada)
  dv.setUint32(0x80, 0x100000, true); // totalUsedRomSize NTR = 1 MiB
  dv.setUint32(0x210, 0x200000, true); // totalUsedRomSize TWL = 2 MiB
  dv.setUint32(0x4000, 0x10000, true); // FAT[0].start
  dv.setUint32(0x4004, 0x250100, true); // FAT[0].end (> 2 MiB)

  const minEnd = computeTrimmedNdsSizeFromHeader(fakeRom.subarray(0, 0x1000), totalSize, fakeRom.subarray(0x4000, 0x4008));
  assert.equal(minEnd, Math.ceil(0x250100 / 4096) * 4096);

  const makeMockFile = (arr) => ({
    size: arr.length,
    slice(start, end) {
      const sub = arr.subarray(start, end);
      return {
        arrayBuffer: async () => sub.slice().buffer
      };
    }
  });

  // Com apenas padding 0xFF no final, remove o espaço vazio com segurança
  const trimmed = await computeTrimmedNdsSize(makeMockFile(fakeRom));
  assert.equal(trimmed, minEnd);

  // Com byte real em 6 MiB, preserva tudo até esse byte
  fakeRom[6 * 1024 * 1024 + 5] = 0x55;
  const preserved = await computeTrimmedNdsSize(makeMockFile(fakeRom));
  assert.equal(preserved, Math.ceil((6 * 1024 * 1024 + 6) / 4096) * 4096);
});
