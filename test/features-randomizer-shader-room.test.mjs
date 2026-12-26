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
  isAllowedHeldItemHeal,
  isPartyWiped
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
  assert.equal(html.includes('id="shader-select"'), false, 'Filtro de imagem removido da barra do emulador');
  assert.equal(html.includes('id="color-correction-btn"'), false, 'Botão Cor removido da barra do emulador');
  assert.ok(html.includes('id="erase-save-btn"'));
  assert.ok(html.includes('id="confirm-modal"'));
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
  assert.ok(html.includes('id="edit-rand-cfg-enabled"'), 'Randomizer deve ser editável na aba Editar Sala');
  assert.ok(html.includes('id="edit-rand-cfg-seed"'));
  assert.ok(html.includes('id="lobby-error-banner"'));
  assert.ok(html.includes('id="rule-cfg-autoRelease"'));
  assert.ok(html.includes('id="edit-rule-cfg-autoRelease"'));
  assert.ok(html.includes('id="rule-cfg-resetSaveOnDefeat"'));
  assert.ok(html.includes('id="edit-rule-cfg-resetSaveOnDefeat"'));
  assert.equal(/id="rule-cfg-resetSaveOnDefeat"[^>]*checked/.test(html), false, 'Derrota = Reset do save deve vir desmarcado por padrão');
  assert.ok(html.includes('held items OK'));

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

test('GBA randomizer handles 0/255 encounter rates, empty slots, shared tables, altered game codes, and mapGroup=0xFF terminator', () => {
  const rom = new Uint8Array(0x5000);
  writeAscii(rom, 0xa0, 'POKEMON EMER');
  writeAscii(rom, 0xac, 'BPES'); // Código traduzido / não listado em ROM_PROFILES
  rom[0xbc] = 0;

  const headersOff = 0x2000;
  const info0Off = 0x2200;
  const land0Off = 0x2300;
  const info1Off = 0x2400;
  const land1Off = 0x2500;

  const zig = nationalToInternalSpeciesId(263);
  const poo = nationalToInternalSpeciesId(261);
  const wur = nationalToInternalSpeciesId(265);

  // Entry 0: encounterRate=0, contém slots vazios (species=0, minLv=0, maxLv=0)
  rom[headersOff] = 0;
  rom[headersOff + 1] = 16;
  writeU32(rom, headersOff + 4, 0x08000000 + info0Off);
  rom[info0Off] = 0;
  writeU32(rom, info0Off + 4, 0x08000000 + land0Off);
  for (let i = 0; i < 12; i++) {
    if (i < 4) {
      // Slots vazios SPECIES_NONE
      writeU16(rom, land0Off + i * 4, 0);
      writeU16(rom, land0Off + i * 4 + 2, 0);
    } else {
      writeU16(rom, land0Off + i * 4, (4 << 8) | 2);
      writeU16(rom, land0Off + i * 4 + 2, i % 2 === 0 ? zig : poo);
    }
  }

  // Entry 1: encounterRate=255
  rom[headersOff + 20] = 0;
  rom[headersOff + 21] = 17;
  writeU32(rom, headersOff + 24, 0x08000000 + info1Off);
  rom[info1Off] = 255;
  writeU32(rom, info1Off + 4, 0x08000000 + land1Off);
  for (let i = 0; i < 12; i++) {
    writeU16(rom, land1Off + i * 4, (6 << 8) | 3);
    writeU16(rom, land1Off + i * 4 + 2, wur);
  }

  // Entry 2: compartilha exatamente o mesmo infoPtr/tableOff que Entry 1 (não deve randomizar duas vezes)
  rom[headersOff + 40] = 0;
  rom[headersOff + 41] = 18;
  writeU32(rom, headersOff + 44, 0x08000000 + info1Off);

  // Entry 3..9: mais 7 entradas válidas para atender heurística estrita (>= 8 quando mapNum != 0xFF)
  for (let k = 0; k < 7; k++) {
    const e = headersOff + 60 + k * 20;
    rom[e] = 0;
    rom[e + 1] = 19 + k;
    writeU32(rom, e + 4, 0x08000000 + info1Off);
  }

  // Terminador oficial GBA: mapGroup=0xFF com mapNum!=0xFF e ponteiros nulos
  rom[headersOff + 200] = 0xff;
  rom[headersOff + 201] = 0x00;

  const res = randomizeGbaRom(rom, {
    enabled: true,
    seed: 'HNN-EDGE99',
    wildEncounters: true,
    powerScaled: true,
    banLegendaries: true
  });

  assert.equal(res.applied, true, 'Deve localizar e randomizar tabela mesmo com rate 0/255, slots vazios e código BPES');
  assert.equal(res.headersOffset, headersOff);
  assert.equal(res.routesPatched, 10);

  // Slots vazios continuam vazios
  for (let i = 0; i < 4; i++) {
    assert.equal(res.romBytes[land0Off + i * 4 + 2] | (res.romBytes[land0Off + i * 4 + 3] << 8), 0);
  }

  // Slots preenchidos foram convertidos para espécies válidas não lendárias mantendo níveis
  for (let i = 4; i < 12; i++) {
    assert.equal(res.romBytes[land0Off + i * 4], 2);
    assert.equal(res.romBytes[land0Off + i * 4 + 1], 4);
    const natId = internalToNationalSpeciesId(
      res.romBytes[land0Off + i * 4 + 2] | (res.romBytes[land0Off + i * 4 + 3] << 8)
    );
    assert.ok(natId >= 1 && natId <= 386);
    assert.equal(GEN3_LEGENDARY_IDS.has(natId), false);
  }

  // Tabela compartilhada foi randomizada de forma consistente (todas as 12 posições de Wurmple viraram a mesma espécie)
  const firstShared = res.romBytes[land1Off + 2] | (res.romBytes[land1Off + 3] << 8);
  for (let i = 1; i < 12; i++) {
    const cur = res.romBytes[land1Off + i * 4 + 2] | (res.romBytes[land1Off + i * 4 + 3] << 8);
    assert.equal(cur, firstShared);
  }

  // ROM sem tabela retorna applied=false com motivo explícito
  const emptyRom = new Uint8Array(0x4000);
  writeAscii(emptyRom, 0xa0, 'INVALID ROM');
  writeAscii(emptyRom, 0xac, 'XXXX');
  const failed = randomizeGbaRom(emptyRom, { enabled: true, seed: 'HNN-FAIL1', wildEncounters: true });
  assert.equal(failed.applied, false);
  assert.ok(failed.reason && failed.reason.length > 0);
});

test('app.js normalizes randomizer config on GBA load and warns user when randomizer fails', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.match(appSrc, /const randCfg = normalizeRandomizerConfig\(this\.room\?\.randomizer\);/);
  assert.match(appSrc, /Aviso: não foi possível randomizar esta ROM GBA/);
  assert.match(appSrc, /setStarterOverrides/);
  assert.match(appSrc, /rand-cfg-trainers/);
  assert.match(appSrc, /rand-cfg-starters/);
  assert.ok(html.includes('id="rand-cfg-trainers"'));
  assert.ok(html.includes('id="rand-cfg-starters"'));
});

test('GBA randomizer patches Emerald NPC trainers (8B & 16B entries, shared parties) and sStarterMon', () => {
  const rom = new Uint8Array(0x320000);
  writeAscii(rom, 0xa0, 'POKEMON EMER');
  writeAscii(rom, 0xac, 'BPEE');
  rom[0xbc] = 0;

  // Populate 18 valid Trainer structs at official Emerald gTrainers offset (0x310030)
  const trainersOff = 0x310030;
  const partyBase = 0x315000;
  const sharedPartyOff = partyBase + 0x200;

  // Entry 0: dummy empty trainer (index 0)
  // Entry 1: partyFlags=0 (8B struct: ivs(2), lvl(1), pad(1), species(2), pad(2)), 2 mons
  const p1 = partyBase;
  rom[trainersOff + 40] = 0; // partyFlags = 0
  rom[trainersOff + 40 + 0x20] = 2; // partySize = 2
  writeU32(rom, trainersOff + 40 + 0x24, 0x08000000 + p1);
  writeU16(rom, p1, 0);
  rom[p1 + 2] = 7;
  writeU16(rom, p1 + 4, nationalToInternalSpeciesId(263)); // Zigzagoon
  writeU16(rom, p1 + 8, 0);
  rom[p1 + 10] = 9;
  writeU16(rom, p1 + 12, nationalToInternalSpeciesId(261)); // Poochyena

  // Entry 2: partyFlags=3 (16B struct with item & moves), 2 mons
  const p2 = partyBase + 0x80;
  rom[trainersOff + 80] = 3; // partyFlags = 3 (custom moves + held item)
  rom[trainersOff + 80 + 0x20] = 2;
  writeU32(rom, trainersOff + 80 + 0x24, 0x08000000 + p2);
  writeU16(rom, p2, 100); // iv
  rom[p2 + 2] = 18; // lvl
  writeU16(rom, p2 + 4, nationalToInternalSpeciesId(252)); // Treecko
  writeU16(rom, p2 + 6, 13); // held item (Potion/test)
  writeU16(rom, p2 + 8, 33); // move 1 (Tackle)
  writeU16(rom, p2 + 10, 43); // move 2 (Leer)
  writeU16(rom, p2 + 16, 120);
  rom[p2 + 18] = 20;
  writeU16(rom, p2 + 20, nationalToInternalSpeciesId(258)); // Mudkip
  writeU16(rom, p2 + 22, 142); // Sitrus Berry
  writeU16(rom, p2 + 24, 55); // Water Gun

  // Entries 3..18: share sharedPartyOff (1 mon each) to verify deduplication
  rom[sharedPartyOff + 2] = 12;
  writeU16(rom, sharedPartyOff + 4, nationalToInternalSpeciesId(265)); // Wurmple
  for (let i = 3; i <= 18; i++) {
    const eOff = trainersOff + i * 40;
    rom[eOff] = 0;
    rom[eOff + 0x20] = 1;
    writeU32(rom, eOff + 0x24, 0x08000000 + sharedPartyOff);
  }

  // Place Emerald sStarterMon signature [277, 280, 283] inside scan window
  const starterOff = 0x2000;
  writeU16(rom, starterOff, 277);
  writeU16(rom, starterOff + 2, 280);
  writeU16(rom, starterOff + 4, 283);

  const snapshot = new Uint8Array(rom);
  const res = randomizeGbaRom(rom, {
    enabled: true,
    seed: 'EMR-FULL01',
    wildEncounters: true,
    trainers: true,
    starters: true,
    powerScaled: true,
    banLegendaries: true
  });

  assert.equal(res.applied, true);
  assert.equal(res.trainersOffset, trainersOff);
  assert.equal(res.trainersPatched, 18);
  assert.equal(res.startersPatched, 3);
  assert.equal(res.starterIds.length, 3);
  assert.equal(new Set(res.starterIds).size, 3, 'Iniciais devem ser 3 espécies distintas');
  assert.deepEqual(rom, snapshot, 'ROM original não deve ser mutada');

  // Verify trainer 1 preserved levels & patched species
  assert.equal(res.romBytes[p1 + 2], 7);
  assert.equal(res.romBytes[p1 + 10], 9);
  const tr1Sp0 = internalToNationalSpeciesId(res.romBytes[p1 + 4] | (res.romBytes[p1 + 5] << 8));
  assert.ok(tr1Sp0 >= 1 && tr1Sp0 <= 386);
  assert.equal(GEN3_LEGENDARY_IDS.has(tr1Sp0), false);

  // Verify trainer 2 (16B) preserved level, held item, and moves
  assert.equal(res.romBytes[p2 + 18], 20);
  assert.equal(res.romBytes[p2 + 6] | (res.romBytes[p2 + 7] << 8), 13);
  assert.equal(res.romBytes[p2 + 8] | (res.romBytes[p2 + 9] << 8), 33);
  assert.equal(res.romBytes[p2 + 10] | (res.romBytes[p2 + 11] << 8), 43);
  assert.equal(res.romBytes[p2 + 22] | (res.romBytes[p2 + 23] << 8), 142);
  assert.equal(res.romBytes[p2 + 24] | (res.romBytes[p2 + 25] << 8), 55);

  // Verify Emerald sStarterMon bytes match starterIds
  for (let i = 0; i < 3; i++) {
    const intId = res.romBytes[starterOff + i * 2] | (res.romBytes[starterOff + i * 2 + 1] << 8);
    assert.equal(internalToNationalSpeciesId(intId), res.starterIds[i]);
    assert.equal(GEN3_LEGENDARY_IDS.has(res.starterIds[i]), false);
  }

  // Verify Gen3RomCatalog reflects starter overrides on Route 101
  const catalog = new Gen3RomCatalog(res.romBytes, { gameVersion: 'emerald', title: 'POKEMON EMER', code: 'BPEE' });
  catalog.setStarterOverrides(res.starterIds);
  assert.deepEqual(
    catalog.getRouteEncounters(16).starters.map((s) => s.speciesId),
    res.starterIds
  );
});

test('GBA randomizer patches FireRed Oak Lab starter scripts without corrupting VAR_STARTER_MON', () => {
  const rom = new Uint8Array(0x170000);
  writeAscii(rom, 0xa0, 'POKEMON FIRE');
  writeAscii(rom, 0xac, 'BPRE');
  rom[0xbc] = 0;

  const base = 0x169000;
  // showpokepic 1/4/7, 10, 3
  rom[base] = 0x75; writeU16(rom, base + 1, 1); rom[base + 3] = 0x0a; rom[base + 4] = 0x03;
  rom[base + 8] = 0x75; writeU16(rom, base + 9, 4); rom[base + 11] = 0x0a; rom[base + 12] = 0x03;
  rom[base + 16] = 0x75; writeU16(rom, base + 17, 7); rom[base + 19] = 0x0a; rom[base + 20] = 0x03;

  // givepokemon 1/4/7, 5, 0, 0
  rom[base + 32] = 0x79; writeU16(rom, base + 33, 1); rom[base + 35] = 0x05;
  rom[base + 48] = 0x79; writeU16(rom, base + 49, 4); rom[base + 51] = 0x05;
  rom[base + 64] = 0x79; writeU16(rom, base + 65, 7); rom[base + 67] = 0x05;

  // bufferspeciesname 0, 1/4/7
  rom[base + 80] = 0x85; rom[base + 81] = 0x00; writeU16(rom, base + 82, 1);
  rom[base + 88] = 0x85; rom[base + 89] = 0x00; writeU16(rom, base + 90, 4);
  rom[base + 96] = 0x85; rom[base + 97] = 0x00; writeU16(rom, base + 98, 7);

  // Temp var 0x4031 holds {1, 4, 7} -> SHOULD be patched
  rom[base + 110] = 0x16; rom[base + 111] = 0x31; rom[base + 112] = 0x40; writeU16(rom, base + 113, 1);
  rom[base + 118] = 0x16; rom[base + 119] = 0x31; rom[base + 120] = 0x40; writeU16(rom, base + 121, 4);
  rom[base + 126] = 0x16; rom[base + 127] = 0x31; rom[base + 128] = 0x40; writeU16(rom, base + 129, 7);

  // VAR_STARTER_MON (0x4032) holds {0, 1, 2} -> MUST NOT be patched
  rom[base + 140] = 0x16; rom[base + 141] = 0x32; rom[base + 142] = 0x40; writeU16(rom, base + 143, 0);
  rom[base + 148] = 0x16; rom[base + 149] = 0x32; rom[base + 150] = 0x40; writeU16(rom, base + 151, 1);
  rom[base + 156] = 0x16; rom[base + 157] = 0x32; rom[base + 158] = 0x40; writeU16(rom, base + 159, 2);

  const res = randomizeGbaRom(rom, {
    enabled: true,
    seed: 'KNT-START1',
    wildEncounters: false,
    trainers: false,
    starters: true,
    powerScaled: true,
    banLegendaries: true
  });

  assert.equal(res.applied, true);
  assert.equal(res.startersPatched, 3);
  assert.equal(new Set(res.starterIds).size, 3);

  const expected = res.starterIds.map((n) => nationalToInternalSpeciesId(n));
  // showpokepic
  assert.equal(res.romBytes[base + 1] | (res.romBytes[base + 2] << 8), expected[0]);
  assert.equal(res.romBytes[base + 9] | (res.romBytes[base + 10] << 8), expected[1]);
  assert.equal(res.romBytes[base + 17] | (res.romBytes[base + 18] << 8), expected[2]);
  // givepokemon
  assert.equal(res.romBytes[base + 33] | (res.romBytes[base + 34] << 8), expected[0]);
  assert.equal(res.romBytes[base + 49] | (res.romBytes[base + 50] << 8), expected[1]);
  assert.equal(res.romBytes[base + 65] | (res.romBytes[base + 66] << 8), expected[2]);
  // bufferspeciesname
  assert.equal(res.romBytes[base + 82] | (res.romBytes[base + 83] << 8), expected[0]);
  assert.equal(res.romBytes[base + 90] | (res.romBytes[base + 91] << 8), expected[1]);
  assert.equal(res.romBytes[base + 98] | (res.romBytes[base + 99] << 8), expected[2]);
  // temp var 0x4031 patched
  assert.equal(res.romBytes[base + 113] | (res.romBytes[base + 114] << 8), expected[0]);
  assert.equal(res.romBytes[base + 121] | (res.romBytes[base + 122] << 8), expected[1]);
  assert.equal(res.romBytes[base + 129] | (res.romBytes[base + 130] << 8), expected[2]);
  // VAR_STARTER_MON 0x4032 untouched
  assert.equal(res.romBytes[base + 143] | (res.romBytes[base + 144] << 8), 0);
  assert.equal(res.romBytes[base + 151] | (res.romBytes[base + 152] << 8), 1);
  assert.equal(res.romBytes[base + 159] | (res.romBytes[base + 160] << 8), 2);
});

test('Nintendo DS randomizer patches consecutive trdata/trpoke NARCs across formats 0..3 and resets form=0', () => {
  const fileCount = 110;
  const entrySizes = [8, 16, 10, 18]; // format 0, 1, 2, 3

  // Build trdata NARC (each subfile = 20B)
  const trDataSubSize = 20;
  const dBtafSize = 12 + fileCount * 8;
  const dGmifSize = 8 + fileCount * trDataSubSize;
  const dNarcSize = 16 + dBtafSize + 16 + dGmifSize;

  // Build trpoke NARC (1 mon per trainer, format = i % 4)
  const pokeLens = [];
  const pokeOffsets = [];
  let pokeTotal = 0;
  for (let i = 0; i < fileCount; i++) {
    const fmt = i % 4;
    const len = i === 0 ? 0 : entrySizes[fmt];
    pokeOffsets.push(pokeTotal);
    pokeLens.push(len);
    pokeTotal += len;
  }
  const pBtafSize = 12 + fileCount * 8;
  const pGmifSize = 8 + pokeTotal;
  const pNarcSize = 16 + pBtafSize + 16 + pGmifSize;

  const fatOff = 0x400;
  const dStart = 0x1000;
  const pStart = dStart + dNarcSize + 0x100;
  const rom = new Uint8Array(pStart + pNarcSize + 0x200);

  writeAscii(rom, 0x00, 'POKEMON B');
  writeAscii(rom, 0x0c, 'IRBO');
  writeU32(rom, 0x48, fatOff);
  writeU32(rom, 0x4c, 80); // 10 FAT entries

  writeU32(rom, fatOff, dStart);
  writeU32(rom, fatOff + 4, dStart + dNarcSize);
  writeU32(rom, fatOff + 8, pStart);
  writeU32(rom, fatOff + 12, pStart + pNarcSize);

  const writeNarcHeader = (off, total, btafSize, gmifSize) => {
    writeAscii(rom, off, 'NARC');
    writeU16(rom, off + 4, 0xfffe);
    writeU16(rom, off + 6, 0x0100);
    writeU32(rom, off + 8, total);
    writeU16(rom, off + 12, 16);
    writeU16(rom, off + 14, 3);
    const btaf = off + 16;
    writeAscii(rom, btaf, 'BTAF');
    writeU32(rom, btaf + 4, btafSize);
    writeU32(rom, btaf + 8, fileCount);
    const btnf = btaf + btafSize;
    writeAscii(rom, btnf, 'BTNF');
    writeU32(rom, btnf + 4, 16);
    const gmif = btnf + 16;
    writeAscii(rom, gmif, 'GMIF');
    writeU32(rom, gmif + 4, gmifSize);
    return { btaf, dataBase: gmif + 8 };
  };

  const dNarc = writeNarcHeader(dStart, dNarcSize, dBtafSize, dGmifSize);
  const pNarc = writeNarcHeader(pStart, pNarcSize, pBtafSize, pGmifSize);

  for (let i = 0; i < fileCount; i++) {
    const fmt = i % 4;
    const ds = i * trDataSubSize;
    writeU32(rom, dNarc.btaf + 12 + i * 8, ds);
    writeU32(rom, dNarc.btaf + 12 + i * 8 + 4, ds + trDataSubSize);
    rom[dNarc.dataBase + ds] = fmt;
    rom[dNarc.dataBase + ds + 3] = i === 0 ? 0 : 1;

    const ps = pokeOffsets[i];
    const pe = ps + pokeLens[i];
    writeU32(rom, pNarc.btaf + 12 + i * 8, ps);
    writeU32(rom, pNarc.btaf + 12 + i * 8 + 4, pe);
    if (i > 0) {
      const mOff = pNarc.dataBase + ps;
      rom[mOff] = 100; // IV
      rom[mOff + 1] = 1; // ability
      writeU16(rom, mOff + 2, 15 + (i % 30)); // lvl
      writeU16(rom, mOff + 4, 504); // Patrat
      writeU16(rom, mOff + 6, 2); // non-zero form (should reset to 0)
      if (fmt === 1) {
        writeU16(rom, mOff + 8, 33); // move 1
      } else if (fmt === 2) {
        writeU16(rom, mOff + 8, 155); // Oran Berry item
      } else if (fmt === 3) {
        writeU16(rom, mOff + 8, 234); // Leftovers item
        writeU16(rom, mOff + 10, 85); // Thunderbolt move
      }
    }
  }

  const snapshot = new Uint8Array(rom);
  const res = randomizeNdsRom(rom, {
    enabled: true,
    seed: 'UNV-TRAIN1',
    wildEncounters: true,
    trainers: true,
    powerScaled: true,
    banLegendaries: true
  });

  assert.equal(res.applied, true);
  assert.equal(res.trainersPatched, fileCount - 1);
  assert.equal(res.trainerMonsPatched, fileCount - 1);
  assert.deepEqual(rom, snapshot, 'ROM NDS original não deve ser mutada');

  for (let i = 1; i < fileCount; i++) {
    const fmt = i % 4;
    const mOff = pNarc.dataBase + pokeOffsets[i];
    assert.equal(res.romBytes[mOff + 2] | (res.romBytes[mOff + 3] << 8), 15 + (i % 30));
    const sp = res.romBytes[mOff + 4] | (res.romBytes[mOff + 5] << 8);
    assert.ok(sp >= 1 && sp <= 649);
    assert.equal(GEN5_LEGENDARY_IDS.has(sp), false);
    assert.equal(res.romBytes[mOff + 6] | (res.romBytes[mOff + 7] << 8), 0, 'form deve ser resetado para 0');
    if (fmt === 1) assert.equal(res.romBytes[mOff + 8] | (res.romBytes[mOff + 9] << 8), 33);
    if (fmt === 2) assert.equal(res.romBytes[mOff + 8] | (res.romBytes[mOff + 9] << 8), 155);
    if (fmt === 3) {
      assert.equal(res.romBytes[mOff + 8] | (res.romBytes[mOff + 9] << 8), 234);
      assert.equal(res.romBytes[mOff + 10] | (res.romBytes[mOff + 11] << 8), 85);
    }
  }
});

test('FireRed randomizer patches real Oak Lab 3-ball setvar triad even when VAR_TEMP_2/3 are reused elsewhere', () => {
  const rom = new Uint8Array(0x180000);
  writeAscii(rom, 0xa0, 'POKEMON FIRE');
  writeAscii(rom, 0xac, 'BPRE');
  rom[0xbc] = 0;

  const base = 0x169ba0;
  // Unrelated map script inside the same window reuses VAR_TEMP_2 (0x4002) with 0 and 2!
  const otherMap = 0x168500;
  rom[otherMap] = 0x16; rom[otherMap + 1] = 0x02; rom[otherMap + 2] = 0x40; writeU16(rom, otherMap + 3, 0);
  rom[otherMap + 8] = 0x16; rom[otherMap + 9] = 0x02; rom[otherMap + 10] = 0x40; writeU16(rom, otherMap + 11, 2);
  rom[otherMap + 16] = 0x16; rom[otherMap + 17] = 0x02; rom[otherMap + 18] = 0x40; writeU16(rom, otherMap + 19, 1);

  // Real Oak's Lab 3 Poké Ball scripts:
  // Bulbasaur ball: setvar 0x4001, 0; setvar 0x4002, 1; setvar 0x4003, 4
  const b1 = base;
  rom[b1] = 0x16; rom[b1 + 1] = 0x01; rom[b1 + 2] = 0x40; writeU16(rom, b1 + 3, 0);
  rom[b1 + 5] = 0x16; rom[b1 + 6] = 0x02; rom[b1 + 7] = 0x40; writeU16(rom, b1 + 8, 1);
  rom[b1 + 10] = 0x16; rom[b1 + 11] = 0x03; rom[b1 + 12] = 0x40; writeU16(rom, b1 + 13, 4);

  // Squirtle ball: setvar 0x4001, 1; setvar 0x4002, 7; setvar 0x4003, 1
  const b2 = base + 0x1d0;
  rom[b2] = 0x16; rom[b2 + 1] = 0x01; rom[b2 + 2] = 0x40; writeU16(rom, b2 + 3, 1);
  rom[b2 + 5] = 0x16; rom[b2 + 6] = 0x02; rom[b2 + 7] = 0x40; writeU16(rom, b2 + 8, 7);
  rom[b2 + 10] = 0x16; rom[b2 + 11] = 0x03; rom[b2 + 12] = 0x40; writeU16(rom, b2 + 13, 1);

  // Charmander ball: setvar 0x4001, 2; setvar 0x4002, 4; setvar 0x4003, 7
  const b3 = base + 0x208;
  rom[b3] = 0x16; rom[b3 + 1] = 0x01; rom[b3 + 2] = 0x40; writeU16(rom, b3 + 3, 2);
  rom[b3 + 5] = 0x16; rom[b3 + 6] = 0x02; rom[b3 + 7] = 0x40; writeU16(rom, b3 + 8, 4);
  rom[b3 + 10] = 0x16; rom[b3 + 11] = 0x03; rom[b3 + 12] = 0x40; writeU16(rom, b3 + 13, 7);

  const res = randomizeGbaRom(rom, {
    enabled: true,
    seed: 'KNT-REAL01',
    wildEncounters: false,
    trainers: false,
    starters: true,
    powerScaled: true,
    banLegendaries: true
  });

  assert.equal(res.applied, true);
  assert.equal(res.startersPatched, 3);
  assert.equal(new Set(res.starterIds).size, 3);

  const [bulba, charm, squirt] = res.starterIds.map((n) => nationalToInternalSpeciesId(n));
  // Unrelated map VAR_TEMP_2 instructions MUST remain completely untouched
  assert.equal(res.romBytes[otherMap + 3] | (res.romBytes[otherMap + 4] << 8), 0);
  assert.equal(res.romBytes[otherMap + 11] | (res.romBytes[otherMap + 12] << 8), 2);
  assert.equal(res.romBytes[otherMap + 19] | (res.romBytes[otherMap + 20] << 8), 1);

  // PLAYER_STARTER_NUM (0x4001) untouched
  assert.equal(res.romBytes[b1 + 3] | (res.romBytes[b1 + 4] << 8), 0);
  assert.equal(res.romBytes[b2 + 3] | (res.romBytes[b2 + 4] << 8), 1);
  assert.equal(res.romBytes[b3 + 3] | (res.romBytes[b3 + 4] << 8), 2);

  // Player & rival species triangles updated consistently
  assert.equal(res.romBytes[b1 + 8] | (res.romBytes[b1 + 9] << 8), bulba);
  assert.equal(res.romBytes[b1 + 13] | (res.romBytes[b1 + 14] << 8), charm);
  assert.equal(res.romBytes[b2 + 8] | (res.romBytes[b2 + 9] << 8), squirt);
  assert.equal(res.romBytes[b2 + 13] | (res.romBytes[b2 + 14] << 8), bulba);
  assert.equal(res.romBytes[b3 + 8] | (res.romBytes[b3 + 9] << 8), charm);
  assert.equal(res.romBytes[b3 + 13] | (res.romBytes[b3 + 14] << 8), squirt);
});

test('GBA randomizer finds repointed gTrainers table anchored by TRAINER_NONE', () => {
  const rom = new Uint8Array(0x280000);
  writeAscii(rom, 0xa0, 'POKEMON FIRE');
  writeAscii(rom, 0xac, 'BPRS'); // Código alterado / tradução
  rom[0xbc] = 0;

  // Repointed gTrainers outside vanilla offsets
  const trainersOff = 0x260000;
  const partyOff = 0x265000;
  rom[partyOff + 2] = 10;
  writeU16(rom, partyOff + 4, nationalToInternalSpeciesId(19)); // Rattata

  // Entry 0 is TRAINER_NONE (all zeros)
  // Entries 1..26 are valid trainers
  for (let i = 1; i <= 26; i++) {
    const eOff = trainersOff + i * 40;
    rom[eOff] = 0;
    rom[eOff + 0x20] = 1;
    writeU32(rom, eOff + 0x24, 0x08000000 + partyOff);
  }

  const res = randomizeGbaRom(rom, {
    enabled: true,
    seed: 'KNT-REPT01',
    wildEncounters: false,
    trainers: true,
    starters: false,
    powerScaled: true,
    banLegendaries: true
  });

  assert.equal(res.applied, true);
  assert.equal(res.trainersOffset, trainersOff);
  assert.equal(res.trainersPatched, 26);
  const newSp = internalToNationalSpeciesId(res.romBytes[partyOff + 4] | (res.romBytes[partyOff + 5] << 8));
  assert.ok(newSp >= 1 && newSp <= 386);
  assert.equal(GEN3_LEGENDARY_IDS.has(newSp), false);
});

test('findEmeraldStarterMonOffset skips decoy bytes and selects pointer-referenced sStarterMon in Hoenn ROMs', async () => {
  const { findEmeraldStarterMonOffset } = await import('../public/js/emulator/gen3-rom-parser.js');
  const rom = new Uint8Array(0x280000);
  writeAscii(rom, 0xa0, 'POKEMON EMER');
  writeAscii(rom, 0xac, 'BPES'); // Emerald traduzido fora do offset vanilla 0x5b1df8

  // Falso positivo logo no início do arquivo
  const decoyOff = 0x2000;
  writeU16(rom, decoyOff, 277);
  writeU16(rom, decoyOff + 2, 280);
  writeU16(rom, decoyOff + 4, 283);

  // Tabela real em .rodata referenciada por ponteiro GBA no literal pool
  const realOff = 0x240000;
  writeU16(rom, realOff, 277);
  writeU16(rom, realOff + 2, 280);
  writeU16(rom, realOff + 4, 283);
  writeU32(rom, 0x4000, 0x08000000 + realOff);

  assert.equal(findEmeraldStarterMonOffset(rom, null), realOff);

  const res = randomizeGbaRom(rom, {
    enabled: true,
    seed: 'HNN-PTR01',
    wildEncounters: false,
    trainers: false,
    starters: true,
    powerScaled: true,
    banLegendaries: true
  });
  assert.equal(res.applied, true);
  assert.equal(res.startersPatched, 3);
  // Decoy não deve ser alterado
  assert.equal(res.romBytes[decoyOff] | (res.romBytes[decoyOff + 1] << 8), 277);
  // Tabela real foi alterada para os novos iniciais
  assert.equal(
    internalToNationalSpeciesId(res.romBytes[realOff] | (res.romBytes[realOff + 1] << 8)),
    res.starterIds[0]
  );
});

test('processNdsAudioFrames handles 1x passthrough, FF box-average downsampling, and bounds safely', async () => {
  const { processNdsAudioFrames } = await import('../public/js/emulator/nds-bridge.js');
  const src = new Int16Array([
    100, -100, 300, -300,
    500, -500, 700, -700,
    900, -900, 1100, -1100
  ]);
  const dst = new Int16Array(16);

  // 1x copia estéreo exato
  const out1 = processNdsAudioFrames(src, dst, 6, 1);
  assert.equal(out1, 6);
  assert.deepEqual(Array.from(dst.subarray(0, 12)), Array.from(src));

  // 2x faz média em janela preservando estéreo L/R
  const out2 = processNdsAudioFrames(src, dst, 6, 2);
  assert.equal(out2, 3);
  assert.deepEqual(Array.from(dst.subarray(0, 6)), [200, -200, 600, -600, 1000, -1000]);

  // 3x arredonda para baixo sem leitura fora dos limites
  const out3 = processNdsAudioFrames(src, dst, 5, 3);
  assert.equal(out3, 1);
  assert.deepEqual(Array.from(dst.subarray(0, 2)), [300, -300]);

  // Limite excedendo src.length ou dst.length é clampado com segurança
  const tinyDst = new Int16Array(4);
  assert.equal(processNdsAudioFrames(src, tinyDst, 999, 1), 2);
  assert.equal(processNdsAudioFrames(src, dst, 0, 2), 0);
});

test('Randomizer hides route/starter spoilers until encounter completion on both GBA and DS and uses real COEP-safe sprites', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  const ndsBridgeSrc = fs.readFileSync(path.join(ROOT, 'public/js/emulator/nds-bridge.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public/css/styles.css'), 'utf8');

  // Spoiler helpers & reveal-after-encounter logic
  assert.ok(appSrc.includes('isRouteEncounterCompleted('));
  assert.ok(appSrc.includes('shouldHideRouteSpoilers('));
  assert.ok(appSrc.includes('shouldHideStarterSpoilers('));
  assert.ok(appSrc.includes('Oculto até o encontro desta rota ser concluído.'));
  assert.ok(appSrc.includes('Gen5MemoryMonitor'));
  assert.equal(appSrc.includes('Selecione o Pokémon capturado...'), false);

  // Sprites via proxy /api/sprite/:id com fallback offline sem onerror inline
  assert.ok(appSrc.includes('/api/sprite/${id}'));
  assert.ok(appSrc.includes('renderSpriteImg('));
  assert.equal(appSrc.includes('onerror='), false);

  // NDS reset de áudio ao sair/mudar Fast-Forward
  assert.ok(ndsBridgeSrc.includes('_resetAudioPipeline('));
  assert.ok(ndsBridgeSrc.includes("this.workletNode?.port.postMessage('clear')"));

  // Telas DS ampliadas sem quebrar proporção 4:3
  assert.ok(css.includes('aspect-ratio: 256 / 192;'));
  assert.ok(css.includes('--nds-vert-cap: 620px;'));
  assert.ok(css.includes('--nds-sbs-cap: 1380px;'));
  assert.ok(css.includes('.encounters-spoiler-note'));
});

test('Gen3MemoryMonitor detects battle defeat once when all party Pokemon faint and resets cleanly', () => {
  assert.equal(isPartyWiped([]), false);
  assert.equal(isPartyWiped([{ hp: 5 }, { hp: 0 }]), false);
  assert.equal(isPartyWiped([{ hp: 0 }, { hp: 0 }]), true);

  const mem = new Map();
  const writeBytes = (addr, arr) => {
    for (let i = 0; i < arr.length; i++) mem.set(addr + i, arr[i]);
  };
  const writeU32Mem = (addr, val) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, val, true);
    writeBytes(addr, b);
  };
  const readBytes = (addr, len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = mem.get(addr + i) || 0;
    return out;
  };

  const bridge = { isReady: () => true, readBytes, writeBytes };
  const offsets = GEN3_OFFSETS.emerald;
  const monitor = new Gen3MemoryMonitor(bridge, 'emerald');
  const defeats = [];
  const rules = { resetSaveOnDefeat: true };
  const cbs = { onBattleDefeat: (info) => defeats.push(info) };

  // Sem party (tela título) -> não dispara
  writeBytes(offsets.partyCount, new Uint8Array([0]));
  monitor.tick(rules, cbs);
  assert.equal(defeats.length, 0);

  // Entra em batalha com 2 Pokémon vivos
  writeU32Mem(offsets.battleTypeFlags, 0x04);
  writeBytes(offsets.partyCount, new Uint8Array([2]));
  writeBytes(offsets.partyBase, buildGen3PartyMonBytes({ pid: 501, speciesNational: 252, hp: 18, maxHp: 20 }));
  writeBytes(offsets.partyBase + 100, buildGen3PartyMonBytes({ pid: 502, speciesNational: 261, hp: 12, maxHp: 18 }));
  monitor.tick(rules, cbs);
  assert.equal(defeats.length, 0);

  // Primeiro desmaia, segundo ainda vivo -> ainda não é derrota
  writeBytes(offsets.partyBase, buildGen3PartyMonBytes({ pid: 501, speciesNational: 252, hp: 0, maxHp: 20 }));
  monitor.tick(rules, cbs);
  assert.equal(defeats.length, 0);

  // Segundo também desmaia -> dispara derrota UMA vez
  writeBytes(offsets.partyBase + 100, buildGen3PartyMonBytes({ pid: 502, speciesNational: 261, hp: 0, maxHp: 18 }));
  monitor.tick(rules, cbs);
  assert.equal(defeats.length, 1);

  // Ticks seguintes com party ainda zerada não disparam novamente
  monitor.tick(rules, cbs);
  writeU32Mem(offsets.battleTypeFlags, 0);
  monitor.tick(rules, cbs);
  assert.equal(defeats.length, 1);

  // Após cura e nova batalha + wipe, volta a detectar corretamente
  writeBytes(offsets.partyBase, buildGen3PartyMonBytes({ pid: 501, speciesNational: 252, hp: 20, maxHp: 20 }));
  writeU32Mem(offsets.battleTypeFlags, 0x04);
  monitor.tick(rules, cbs);
  writeBytes(offsets.partyBase, buildGen3PartyMonBytes({ pid: 501, speciesNational: 252, hp: 0, maxHp: 20 }));
  monitor.tick(rules, cbs);
  assert.equal(defeats.length, 2);
});

test('Live Randomizer editor in Rules tab and save-erase methods exist for both GBA and DS', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  const mgbaSrc = fs.readFileSync(path.join(ROOT, 'public/js/emulator/mgba-bridge.js'), 'utf8');
  const ndsSrc = fs.readFileSync(path.join(ROOT, 'public/js/emulator/nds-bridge.js'), 'utf8');

  assert.ok(appSrc.includes('data-live-rand="enabled"'));
  assert.ok(appSrc.includes('id="live-rand-seed-input"'));
  assert.ok(appSrc.includes('openConfirmModal('));
  assert.ok(appSrc.includes('eraseCurrentRomSave('));
  assert.ok(appSrc.includes('handleAutomaticBattleDefeatReset('));
  assert.ok(mgbaSrc.includes('async eraseSaveData('));
  assert.ok(ndsSrc.includes('async eraseSaveData('));
});

