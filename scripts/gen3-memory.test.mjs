import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeGbaString,
  internalToNationalSpeciesId,
  mapCoordsToRouteId,
  SPECIES_NAMES
} from '../public/js/data/routes-gen3.js';
import {
  isValidGen3PokemonAt,
  scanEwramInHeap,
  scanIwramInHeap,
  GEN3_EWRAM_LAYOUTS
} from '../public/js/emulator/mgba-bridge.js';
import { Gen3MemoryMonitor } from '../public/js/emulator/gen3-memory.js';
import {
  decompressGbaLz77,
  decodeGbaPaletteBgr555,
  decodeGba4bppTiles,
  extractSpeciesFrontSpritePixels,
  Gen3RomCatalog,
  nationalToInternalSpeciesId,
  parseGfRomHeader,
  trimRgbaSpriteToSquare
} from '../public/js/emulator/gen3-rom-parser.js';
import {
  buildGen5SpriteSvg,
  getGen5Routes,
  getGen5SpeciesList,
  getGen5SpeciesName,
  isNdsGameVersion
} from '../public/js/data/routes-gen5.js';
import {
  buildKeyMaskFromSet,
  mapPointerToNdsTouch,
  NDS_BUTTON_LIST,
  parseNdsRomHeader
} from '../public/js/emulator/nds-bridge.js';
import { computePartnerScreenPosition } from '../public/js/emulator/coop-overlay.js';
import { resolveDpadDirections } from '../public/js/emulator/touch-gamepad.js';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const serverApi = require('../server.js');

const SUBSTRUCTURE_ORDERS = [
  'GAEM', 'GAME', 'GEAM', 'GEMA', 'GMAE', 'GMEA',
  'AGEM', 'AGME', 'AEGM', 'AEMG', 'AMGE', 'AMEG',
  'EGAM', 'EGMA', 'EAGM', 'EAMG', 'EMGA', 'EMAG',
  'MGAE', 'MGEA', 'MAGE', 'MAEG', 'MEGA', 'MEAG'
];

function buildGen3PokemonBytes({
  pid = 0x12345678,
  otId = 44925,
  internalSpeciesId = 283, // Mudkip in Gen 3 internal table
  nickname = 'SUS',
  metLocation = 16, // Route 101
  level = 7,
  hp = 24,
  maxHp = 24,
  language = 2
}) {
  const bytes = new Uint8Array(100);
  const view = new DataView(bytes.buffer);
  view.setUint32(0x00, pid, true);
  view.setUint32(0x04, otId, true);
  bytes.set(encodeGbaString(nickname, 10), 0x08);
  bytes[0x12] = language;
  bytes[0x13] = 0x02; // hasSpecies = 1, isBadEgg = 0

  const plain = new Uint8Array(48);
  const plainView = new DataView(plain.buffer);
  const order = SUBSTRUCTURE_ORDERS[pid % 24];
  const gOff = order.indexOf('G') * 12;
  const mOff = order.indexOf('M') * 12;

  plainView.setUint16(gOff + 0x00, internalSpeciesId, true);
  plain[mOff + 0x01] = metLocation;
  plainView.setUint32(mOff + 0x04, 0x00000000, true); // not an egg

  let checksum = 0;
  for (let i = 0; i < 48; i += 2) {
    checksum = (checksum + plainView.getUint16(i, true)) & 0xffff;
  }
  view.setUint16(0x1c, checksum, true);

  const key = (pid ^ otId) >>> 0;
  for (let i = 0; i < 48; i += 4) {
    const word = plainView.getUint32(i, true);
    view.setUint32(0x20 + i, (word ^ key) >>> 0, true);
  }

  bytes[0x54] = level;
  view.setUint16(0x56, hp, true);
  view.setUint16(0x58, maxHp, true);
  return bytes;
}

test('internalToNationalSpeciesId maps Gen 3 Hoenn internal IDs to National Dex IDs', () => {
  assert.equal(internalToNationalSpeciesId(1), 1);
  assert.equal(internalToNationalSpeciesId(251), 251);
  assert.equal(internalToNationalSpeciesId(277), 252); // Treecko
  assert.equal(internalToNationalSpeciesId(280), 255); // Torchic
  assert.equal(internalToNationalSpeciesId(283), 258); // Mudkip
  assert.equal(internalToNationalSpeciesId(392), 280); // Ralts
  assert.equal(internalToNationalSpeciesId(406), 384); // Rayquaza
  assert.equal(internalToNationalSpeciesId(411), 358); // Chimecho
  assert.equal(SPECIES_NAMES[252], 'Treecko');
  assert.equal(SPECIES_NAMES[255], 'Torchic');
  assert.equal(SPECIES_NAMES[258], 'Mudkip');
  assert.equal(SPECIES_NAMES[280], 'Ralts');
});

test('mapCoordsToRouteId maps Hoenn and Kanto overworld coordinates accurately', () => {
  assert.equal(mapCoordsToRouteId('emerald', 0, 9), 0);   // Littleroot Town
  assert.equal(mapCoordsToRouteId('emerald', 0, 16), 16); // Route 101
  assert.equal(mapCoordsToRouteId('emerald', 1, 0), 0);   // Indoor Littleroot
  assert.equal(mapCoordsToRouteId('emerald', 24, 11), 59); // Petalburg Woods
  assert.equal(mapCoordsToRouteId('firered', 3, 0), 88);  // Pallet Town
  assert.equal(mapCoordsToRouteId('firered', 3, 19), 101); // Route 1
});

test('scanEwramInHeap & scanIwramInHeap locate EWRAM/IWRAM inside a 256MB SharedArrayBuffer', () => {
  const sab = new SharedArrayBuffer(256 * 1024 * 1024);
  const heap = new Uint8Array(sab);
  const view = new DataView(sab);

  // Plant fake EWRAM pointer decoys early in heap to prove IWRAM scanner rejects false positives
  view.setUint32(0x10000 + 0x005d90, 0x02025000, true);

  const ewramBase = 0x04010000; // 4KB-aligned like Emscripten mmap
  const iwramBase = 0x04060000;

  const mudkip = buildGen3PokemonBytes({
    pid: 0xabcdef12,
    otId: 44925,
    internalSpeciesId: 283,
    nickname: 'SUS',
    metLocation: 16,
    level: 7,
    hp: 24,
    maxHp: 24
  });

  heap[ewramBase + 0x0244e9] = 1;
  heap.set(mudkip, ewramBase + 0x0244ec);
  assert.equal(isValidGen3PokemonAt(heap, ewramBase + 0x0244ec), true);

  // Set SaveBlock1, SaveBlock2, PokemonStorage pointers in IWRAM
  const sb1Gba = 0x02025a00;
  const sb2Gba = 0x02024a00;
  const storageGba = 0x02029000;
  view.setUint32(iwramBase + 0x005d8c, sb1Gba, true);
  view.setUint32(iwramBase + 0x005d90, sb2Gba, true);
  view.setUint32(iwramBase + 0x005d94, storageGba, true);

  // Populate SaveBlock1 (mapGroup=0, mapNum=16 -> Route 101) & SaveBlock2 (gender=0, trainerId=44925)
  heap[ewramBase + (sb1Gba & 0x3ffff) + 0x04] = 0;
  heap[ewramBase + (sb1Gba & 0x3ffff) + 0x05] = 16;
  heap[ewramBase + (sb2Gba & 0x3ffff) + 0x08] = 0;
  view.setUint32(ewramBase + (sb2Gba & 0x3ffff) + 0x0a, 44925, true);
  heap[ewramBase + (sb2Gba & 0x3ffff) + 0x13] = 0x00; // optionsButtonMode = NORMAL
  heap[ewramBase + (sb2Gba & 0x3ffff) + 0x15] = 0x01; // sound stereo, battleStyle = SHIFT (bit 1 = 0)
  view.setUint32(ewramBase + (storageGba & 0x3ffff), 0, true); // currentBox = 0

  const t0 = performance.now();
  const found = scanEwramInHeap(heap, 'emerald');
  const foundIwram = scanIwramInHeap(heap, found.base, found.layout);
  const elapsed = performance.now() - t0;

  assert.equal(found.base, ewramBase);
  assert.equal(found.layout.version, 'emerald');
  assert.equal(foundIwram, iwramBase);
  assert.ok(elapsed < 500, `Expected fast heap scan (<500ms), took ${elapsed.toFixed(1)}ms`);
});

test('Gen3MemoryMonitor detects starter Mudkip, enforces real SET bit (0x15 bit 1), and syncs nickname', () => {
  const ewram = new Uint8Array(0x40000);
  const iwram = new Uint8Array(0x8000);
  const ewramView = new DataView(ewram.buffer);
  const iwramView = new DataView(iwram.buffer);

  const sb1Gba = 0x02025a00;
  const sb2Gba = 0x02024a00;
  const storageGba = 0x02029000;
  iwramView.setUint32(0x005d8c, sb1Gba, true);
  iwramView.setUint32(0x005d90, sb2Gba, true);
  iwramView.setUint32(0x005d94, storageGba, true);

  ewram[0x025a04] = 0;
  ewram[0x025a05] = 9; // Littleroot Town
  ewram[0x024a13] = 0x00; // buttonMode NORMAL (must NOT be modified!)
  ewram[0x024a15] = 0x01; // stereo, SHIFT (bit 1 = 0)

  const mudkip = buildGen3PokemonBytes({
    pid: 0x11223344,
    otId: 44925,
    internalSpeciesId: 283,
    nickname: 'SUS',
    metLocation: 16,
    level: 7,
    hp: 24,
    maxHp: 24
  });
  ewram[0x0244e9] = 1;
  ewram.set(mudkip, 0x0244ec);

  const mockBridge = {
    isReady: () => true,
    readBytes(addr, len) {
      const region = (addr >>> 24) & 0xff;
      const off = addr & 0x00ffffff;
      if (region === 0x02) return ewram.slice(off, off + len);
      if (region === 0x03) return iwram.slice(off, off + len);
      return new Uint8Array(len);
    },
    writeBytes(addr, data) {
      const region = (addr >>> 24) & 0xff;
      const off = addr & 0x00ffffff;
      if (region === 0x02) ewram.set(data, off);
      if (region === 0x03) iwram.set(data, off);
    }
  };

  const monitor = new Gen3MemoryMonitor(mockBridge, 'emerald');
  const captures = [];
  const violations = [];

  const state = monitor.tick(
    { forceSetMode: true, noItemsInBattle: true },
    {
      onNewCapture: (m) => captures.push(m),
      onViolation: (v) => violations.push(v)
    }
  );

  assert.equal(captures.length, 1);
  assert.equal(captures[0].speciesId, 258);
  assert.equal(captures[0].speciesName, 'Mudkip');
  assert.equal(captures[0].nickname, 'SUS');
  assert.equal(captures[0].routeId, 16);
  assert.equal(captures[0].level, 7);
  assert.equal(state.currentRouteId, 0); // Littleroot Town

  // SET mode must patch 0x15 bit 1 (0x02) and leave 0x13 untouched!
  assert.equal(ewram[0x024a13], 0x00);
  assert.equal(ewram[0x024a15], 0x03);
  assert.equal(violations.length, 1);

  // Second tick should NOT re-trigger SET mode violation
  monitor.tick(
    { forceSetMode: true, noItemsInBattle: true },
    { onViolation: (v) => violations.push(v) }
  );
  assert.equal(violations.length, 1);

  // Synced nickname injection preserves checksum and updates decoded name
  assert.equal(monitor.injectSyncedNickname(16, 0x11223344, 'LINKED'), true);
  const updatedParty = monitor.readParty();
  assert.equal(updatedParty.length, 1);
  assert.equal(updatedParty[0].nickname, 'LINKED');
});

function compressGbaLz77Raw(rawBytes) {
  // Codifica usando blocos literais válidos no formato GBA BIOS LZ77 (0x10)
  const out = [0x10, rawBytes.length & 0xff, (rawBytes.length >> 8) & 0xff, (rawBytes.length >> 16) & 0xff];
  for (let i = 0; i < rawBytes.length; i += 8) {
    out.push(0x00); // 8 bytes literais
    for (let j = 0; j < 8 && i + j < rawBytes.length; j++) {
      out.push(rawBytes[i + j]);
    }
  }
  return new Uint8Array(out);
}

function buildSyntheticEmeraldRom({ repointWildTo = null } = {}) {
  const rom = new Uint8Array(0x00650000); // ~6.3 MB sintético cobrindo offsets de Emerald
  const view = new DataView(rom.buffer);

  // Cabeçalho GBA: título em 0xA0, gameCode "BPEE" em 0xAC, version 0 em 0xBC
  const title = 'POKEMON EMER';
  for (let i = 0; i < title.length; i++) rom[0xa0 + i] = title.charCodeAt(i);
  const code = 'BPEE';
  for (let i = 0; i < 4; i++) rom[0xac + i] = code.charCodeAt(i);
  rom[0xbc] = 0;

  // Popula gSpeciesNames em 0x003185c8 (11 bytes por espécie)
  const namesOff = 0x003185c8;
  const speciesToWrite = [
    [1, 'BULBASAUR'],
    [2, 'IVYSAUR'],
    [3, 'VENUSAUR'],
    [4, 'CHARMANDER'],
    [25, 'PIKACHU'],
    [129, 'MAGIKARP'],
    [283, 'MUDKIP'],
    [286, 'POOCHYENA'],
    [288, 'ZIGZAGOON'],
    [290, 'WURMPLE'],
    [309, 'WINGULL']
  ];
  for (const [intId, name] of speciesToWrite) {
    rom.set(encodeGbaString(name, 11), namesOff + intId * 11);
  }

  // Constrói tabelas de encontros para Route 101 (group=0, num=16) e Route 102 (group=0, num=17)
  let dataCursor = 0x00560000;
  const writeU32 = (off, val) => view.setUint32(off, val >>> 0, true);
  const writeWildInfo = (slots) => {
    const tableOff = dataCursor;
    for (let i = 0; i < slots.length; i++) {
      const [minLv, maxLv, intId] = slots[i];
      rom[tableOff + i * 4] = minLv;
      rom[tableOff + i * 4 + 1] = maxLv;
      view.setUint16(tableOff + i * 4 + 2, intId, true);
    }
    dataCursor += slots.length * 4;
    const infoOff = dataCursor;
    rom[infoOff] = 20; // encounterRate
    writeU32(infoOff + 4, 0x08000000 + tableOff);
    dataCursor += 8;
    return 0x08000000 + infoOff;
  };

  // Route 101: Land (12 slots -> Poochyena 45%, Zigzagoon 45%, Wurmple 10%), Water (5 slots -> Wingull 90%, Mudkip 10%), Fishing (10 slots)
  const r101Land = writeWildInfo([
    [2, 2, 286], [2, 2, 288], [3, 3, 286], [3, 3, 288],
    [2, 3, 286], [2, 3, 288], [3, 3, 290], [2, 2, 290],
    [3, 3, 286], [3, 3, 288], [4, 4, 286], [4, 4, 288]
  ]);
  const r101Water = writeWildInfo([
    [5, 10, 309], [10, 15, 309], [15, 20, 283], [20, 25, 283], [25, 30, 283]
  ]);
  const r101Rock = writeWildInfo([
    [5, 10, 288], [5, 10, 288], [10, 15, 286], [10, 15, 286], [15, 20, 283]
  ]);
  const r101Fish = writeWildInfo([
    // Old Rod (0..1: 70%, 30%)
    [5, 10, 129], [5, 10, 129],
    // Good Rod (2..4: 60%, 20%, 20%)
    [10, 20, 129], [10, 20, 309], [10, 20, 283],
    // Super Rod (5..9: 40%, 40%, 15%, 4%, 1%)
    [25, 30, 283], [25, 30, 129], [30, 35, 283], [35, 40, 309], [40, 45, 283]
  ]);

  const r102Land = writeWildInfo([
    [3, 3, 288], [3, 3, 290], [4, 4, 286], [4, 4, 288],
    [3, 4, 288], [3, 4, 290], [4, 4, 286], [3, 3, 286],
    [4, 4, 288], [4, 4, 290], [5, 5, 283], [5, 5, 283]
  ]);

  const headersOff = repointWildTo ?? 0x00552d48;
  // Header 0: Route 101 (group=0, num=16)
  rom[headersOff] = 0;
  rom[headersOff + 1] = 16;
  writeU32(headersOff + 4, r101Land);
  writeU32(headersOff + 8, r101Water);
  writeU32(headersOff + 12, r101Rock);
  writeU32(headersOff + 16, r101Fish);

  // Header 1: Route 102 (group=0, num=17)
  rom[headersOff + 20] = 0;
  rom[headersOff + 21] = 17;
  writeU32(headersOff + 24, r102Land);

  // Terminador 0xFF 0xFF
  rom[headersOff + 40] = 0xff;
  rom[headersOff + 41] = 0xff;

  // Se reponteado, aponta literal pool (como faz o Universal Pokemon Randomizer)
  if (repointWildTo !== null) {
    writeU32(0x000b4c5c, 0x08000000 + repointWildTo);
  }

  // Sprite LZ77 64x64 + paleta BGR555 para Mudkip (internalId = 283)
  const rawPal = new Uint8Array(32);
  const palView = new DataView(rawPal.buffer);
  palView.setUint16(0, 0x0000, true); // índice 0 transparente
  palView.setUint16(2, (31 << 10) | (16 << 5) | 4, true); // índice 1 azul Mudkip
  const lzPal = compressGbaLz77Raw(rawPal);
  const palOff = dataCursor;
  rom.set(lzPal, palOff);
  dataCursor = (dataCursor + lzPal.length + 3) & ~3;

  const rawTiles = new Uint8Array(2048);
  rawTiles.fill(0x11); // todos os pixels usando índice 1 da paleta
  const lzTiles = compressGbaLz77Raw(rawTiles);
  const picOff = dataCursor;
  rom.set(lzTiles, picOff);

  writeU32(0x00301418 + 283 * 8, 0x08000000 + picOff);
  writeU32(0x00303678 + 283 * 8, 0x08000000 + palOff);

  return rom;
}

test('Gen3RomCatalog extracts wild encounters (%), levels, names and LZ77 sprites directly from ROM', () => {
  const rom = buildSyntheticEmeraldRom();
  const catalog = new Gen3RomCatalog(rom);
  const summary = catalog.getSummary();

  assert.equal(summary.gameCode, 'BPEE');
  assert.equal(summary.gameVersion, 'emerald');
  assert.equal(summary.namesFromRom, true);
  assert.equal(summary.encountersFromRom, true);
  assert.equal(summary.routesDiscovered, 2);

  // Route 101: Grama consolidada deve somar 100%
  const r101 = catalog.getRouteEncounters(16);
  assert.equal(r101.source, 'ROM');
  const landTotal = r101.methods.land.reduce((acc, e) => acc + e.chance, 0);
  assert.equal(landTotal, 100);
  const poochyena = r101.methods.land.find((e) => e.speciesId === 261);
  assert.ok(poochyena);
  assert.equal(poochyena.name, 'Poochyena');
  assert.equal(poochyena.chance, 45);
  assert.equal(poochyena.minLevel, 2);
  assert.equal(poochyena.maxLevel, 4);

  // Água e Pesca (Old/Good/Super Rod) devem somar 100% cada
  assert.equal(r101.methods.water.reduce((acc, e) => acc + e.chance, 0), 100);
  assert.equal(r101.methods.rockSmash.reduce((acc, e) => acc + e.chance, 0), 100);
  assert.equal(r101.methods.fishingOld.reduce((acc, e) => acc + e.chance, 0), 100);
  assert.equal(r101.methods.fishingGood.reduce((acc, e) => acc + e.chance, 0), 100);
  assert.equal(r101.methods.fishingSuper.reduce((acc, e) => acc + e.chance, 0), 100);

  // Sprite frontal 64x64 de Mudkip (National 258 -> Internal 283) decodificado da ROM
  assert.equal(nationalToInternalSpeciesId(258), 283);
  const sprite = extractSpeciesFrontSpritePixels(rom, catalog.profile, 258);
  assert.ok(sprite);
  assert.equal(sprite.width, 64);
  assert.equal(sprite.height, 64);
  assert.equal(sprite.pixels.length, 64 * 64 * 4);
  assert.equal(sprite.pixels[3], 255); // alpha opaco do índice 1
  assert.ok(sprite.pixels[2] > 200);   // canal azul alto

  // Verifica descompressão LZ77 + BGR555 isoladamente
  const sample = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const roundTrip = decompressGbaLz77(compressGbaLz77Raw(sample), 0);
  assert.deepEqual(Array.from(roundTrip), Array.from(sample));

  const palBytes = new Uint8Array(32);
  new DataView(palBytes.buffer).setUint16(2, 0x001f, true); // vermelho puro
  const pal = decodeGbaPaletteBgr555(palBytes);
  assert.equal(pal[0][3], 0);   // índice 0 transparente
  assert.equal(pal[1][0], 255); // R=255
  const decoded4bpp = decodeGba4bppTiles(new Uint8Array(32).fill(0x10), pal, 1, 1);
  assert.equal(decoded4bpp.pixels[3], 0);   // pixel 0 (low nibble = 0) transparente
  assert.equal(decoded4bpp.pixels[4], 255); // pixel 1 (high nibble = 1) vermelho
});

test('Gen3RomCatalog discovers repointed gWildMonHeaders in Randomizers / ROM hacks', () => {
  const rom = buildSyntheticEmeraldRom({ repointWildTo: 0x00610000 });
  const catalog = new Gen3RomCatalog(rom);
  assert.equal(catalog.encountersFromRom, true);
  assert.equal(catalog.wildHeadersOffset, 0x00610000);
  assert.equal(catalog.getRouteEncounters(17).source, 'ROM');
});

test('Gen3MemoryMonitor reads live overworld pose and gym badge count', () => {
  const ewram = new Uint8Array(0x40000);
  const iwram = new Uint8Array(0x8000);
  const ewramView = new DataView(ewram.buffer);
  const iwramView = new DataView(iwram.buffer);

  const sb1Gba = 0x02025a00;
  const sb2Gba = 0x02024a00;
  iwramView.setUint32(0x005d8c, sb1Gba, true);
  iwramView.setUint32(0x005d90, sb2Gba, true);

  // Coordenadas (x=14, y=22) e mapa Route 101 (group=0, num=16)
  ewramView.setUint16(0x025a00, 14, true);
  ewramView.setUint16(0x025a02, 22, true);
  ewram[0x025a04] = 0;
  ewram[0x025a05] = 16;

  // Gender = 1 (May) em SaveBlock2 + 0x08
  ewram[0x024a08] = 1;

  // Player ObjectEvent (Emerald: 0x02037360): active=1 + singleMovementActive=1 em +0x00, currentCoords (+7 borda) em +0x10/+0x12, facing=4 (right) em +0x18
  ewram[0x037360 + 0x00] = 0x03;
  ewramView.setInt16(0x037360 + 0x10, 14 + 7, true);
  ewramView.setInt16(0x037360 + 0x12, 22 + 7, true);
  ewram[0x037360 + 0x18] = 0x04;

  // 3 insígnias (flags 0x867, 0x868, 0x869 em SaveBlock1 + 0x1270)
  for (const flagId of [0x867, 0x868, 0x869]) {
    const byteOff = 0x025a00 + 0x1270 + (flagId >> 3);
    ewram[byteOff] |= 1 << (flagId & 7);
  }

  const mockBridge = {
    isReady: () => true,
    readBytes(addr, len) {
      const region = (addr >>> 24) & 0xff;
      const off = addr & 0x00ffffff;
      if (region === 0x02) return ewram.slice(off, off + len);
      if (region === 0x03) return iwram.slice(off, off + len);
      return new Uint8Array(len);
    },
    writeBytes() {}
  };

  const monitor = new Gen3MemoryMonitor(mockBridge, 'emerald');
  const pose = monitor.readPlayerPose();
  assert.ok(pose);
  assert.equal(pose.x, 14);
  assert.equal(pose.y, 22);
  assert.equal(pose.mapGroup, 0);
  assert.equal(pose.mapNum, 16);
  assert.equal(pose.routeId, 16);
  assert.equal(pose.facing, 'right');
  assert.equal(pose.moving, true);
  assert.equal(pose.gender, 1);
  assert.equal(pose.inBattle, false);
  assert.equal(monitor.readBadgeCount(), 3);
});

test('computePartnerScreenPosition projects same-map partner, edge indicators, and hides other maps', () => {
  const local = { mapGroup: 0, mapNum: 16, x: 10, y: 10 };

  // Parceiro 1 tile à direita -> visível exatamente 16px ao lado do centro (112+16=128, 64)
  const rightNext = computePartnerScreenPosition(local, { mapGroup: 0, mapNum: 16, x: 11, y: 10 });
  assert.equal(rightNext.sameMap, true);
  assert.equal(rightNext.visible, true);
  assert.equal(rightNext.screenX, 128);
  assert.equal(rightNext.screenY, 64);
  assert.equal(rightNext.tileDist, 1);

  // Parceiro 20 tiles à direita no mesmo mapa -> fora da tela, seta na borda direita
  const farRight = computePartnerScreenPosition(local, { mapGroup: 0, mapNum: 16, x: 30, y: 10 });
  assert.equal(farRight.sameMap, true);
  assert.equal(farRight.visible, false);
  assert.equal(farRight.edge, 'right');
  assert.equal(farRight.tileDist, 20);

  // Parceiro em outro mapa -> oculto
  const otherMap = computePartnerScreenPosition(local, { mapGroup: 0, mapNum: 17, x: 10, y: 10 });
  assert.equal(otherMap.sameMap, false);
  assert.equal(otherMap.visible, false);
});

test('parseGfRomHeader discovers sprite tables for any Gen 3 ROM and trimRgbaSpriteToSquare trims margins', () => {
  const rom = buildSyntheticEmeraldRom();
  const view = new DataView(rom.buffer);
  const gfName = 'pokemon emerald version';
  for (let i = 0; i < gfName.length; i++) rom[0x108 + i] = gfName.charCodeAt(i);
  view.setUint32(0x128, 0x08301418, true);
  view.setUint32(0x130, 0x08303678, true);
  view.setUint32(0x144, 0x083185c8, true);

  const gf = parseGfRomHeader(rom);
  assert.ok(gf);
  assert.equal(gf.frontPicTableOffset, 0x00301418);
  assert.equal(gf.paletteTableOffset, 0x00303678);
  assert.equal(gf.speciesNamesOffset, 0x003185c8);

  const sprite = new Uint8ClampedArray(64 * 64 * 4);
  for (let y = 20; y < 36; y++) {
    for (let x = 22; x < 34; x++) {
      const idx = (y * 64 + x) * 4;
      sprite[idx] = 40;
      sprite[idx + 1] = 220;
      sprite[idx + 2] = 160;
      sprite[idx + 3] = 255;
    }
  }
  const trimmed = trimRgbaSpriteToSquare({ width: 64, height: 64, pixels: sprite });
  assert.ok(trimmed);
  assert.equal(trimmed.width, 18); // 16px content + 2px padding
  assert.equal(trimmed.height, 18);
});

test('Co-op backend rooms remove team structures completely while competitive rooms keep teams', () => {
  const coopRoom = serverApi.getOrCreateRoom('unit-coop-no-teams', { format: 'coop2_story', gameVersion: 'emerald' });
  assert.equal(serverApi.isCoopRoom(coopRoom), true);
  assert.equal(coopRoom.teamRoutes, null);
  assert.deepEqual(coopRoom.routes, {});
  assert.equal(serverApi.pickAvailableTeam(coopRoom, 'A'), null);

  coopRoom.players.push({
    id: 'p1',
    name: 'Ash',
    isHost: true,
    connected: true,
    romHash: null,
    romTitle: null,
    badges: 0,
    pose: null,
    party: []
  });
  const serializedCoop = serverApi.serializeRoom(coopRoom);
  assert.equal(serializedCoop.isCoop, true);
  assert.equal('teamRoutes' in serializedCoop, false);
  assert.deepEqual(serializedCoop.routes, {});
  assert.equal('team' in serializedCoop.players[0], false);

  const vsRoom = serverApi.getOrCreateRoom('unit-2v2-teams', { format: '2v2', gameVersion: 'emerald' });
  assert.equal(serverApi.isCoopRoom(vsRoom), false);
  assert.equal(serverApi.pickAvailableTeam(vsRoom, 'B'), 'B');
  const serializedVs = serverApi.serializeRoom(vsRoom);
  assert.equal(serializedVs.isCoop, false);
  assert.equal('routes' in serializedVs, false);
  assert.ok(serializedVs.teamRoutes.A);
  assert.ok(serializedVs.teamRoutes.B);
});

test('sweepIdleRooms evicts disconnected idle rooms while preserving active rooms and Gen3RomCatalog.dispose frees memory', () => {
  const idleRoom = serverApi.getOrCreateRoom('unit-idle-gc', { format: 'coop2_story', gameVersion: 'emerald' });
  idleRoom.lastActivityAt = Date.now() - 10 * 60 * 60 * 1000;

  const activeRoom = serverApi.getOrCreateRoom('unit-active-gc', { format: 'coop2_story', gameVersion: 'emerald' });
  activeRoom.lastActivityAt = Date.now() - 10 * 60 * 60 * 1000;
  activeRoom.players.push({ id: 'live-p1', name: 'May', connected: true });

  const evicted = serverApi.sweepIdleRooms(Date.now(), 60 * 60 * 1000);
  assert.ok(evicted >= 1);
  assert.equal(serverApi.rooms.has(idleRoom.id), false);
  assert.equal(serverApi.rooms.has(activeRoom.id), true);

  serverApi.rooms.delete(activeRoom.id);

  const tinyRom = new Uint8Array(0x200);
  const catalog = new Gen3RomCatalog(tinyRom);
  catalog._maxSpriteCache = 3;
  catalog.getSpriteDataUrl(1);
  catalog.getSpriteDataUrl(4);
  catalog.getSpriteDataUrl(7);
  catalog.getSpriteDataUrl(25);
  assert.equal(catalog._spriteCache.size, 3);
  assert.equal(catalog._spriteCache.has(1), false);
  assert.equal(catalog._spriteCache.has(25), true);

  catalog.dispose();
  assert.equal(catalog.rom, null);
  assert.equal(catalog._spriteCache.size, 0);
});

test('Gen 5 Unova routes catalog covers BW and B2W2 with unique IDs and offline SVG sprites', () => {
  assert.equal(isNdsGameVersion('bw'), true);
  assert.equal(isNdsGameVersion('b2w2'), true);
  assert.equal(isNdsGameVersion('emerald'), false);

  const bwRoutes = getGen5Routes('bw');
  const b2w2Routes = getGen5Routes('b2w2');
  assert.ok(bwRoutes.length >= 35, 'BW should list Unova routes');
  assert.ok(b2w2Routes.length >= 35, 'B2W2 should list Unova routes');
  assert.ok(bwRoutes[0].name.includes('Nuvema Town'));
  assert.ok(b2w2Routes[0].name.includes('Aspertia City'));

  const bwIds = new Set(bwRoutes.map((r) => r.id));
  const b2w2Ids = new Set(b2w2Routes.map((r) => r.id));
  assert.equal(bwIds.size, bwRoutes.length);
  assert.equal(b2w2Ids.size, b2w2Routes.length);

  assert.equal(getGen5SpeciesName(495), 'Snivy');
  assert.equal(getGen5SpeciesName(635), 'Hydreigon');
  assert.ok(getGen5SpeciesList().length >= 150);

  const svgUri = buildGen5SpriteSvg(495, 'Snivy');
  assert.ok(svgUri.startsWith('data:image/svg+xml;utf8,'));
});

test('NDS pure helpers parse BW/B2W2 ROM headers, clamp stylus touch coords, and encode 12-button keyMask', () => {
  assert.equal(NDS_BUTTON_LIST.length, 12);

  const makeFakeNdsRom = (title, code) => {
    const buf = new Uint8Array(0x200);
    for (let i = 0; i < title.length && i < 12; i++) buf[i] = title.charCodeAt(i);
    for (let i = 0; i < code.length && i < 4; i++) buf[0x0c + i] = code.charCodeAt(i);
    return buf;
  };

  const blackHdr = parseNdsRomHeader(makeFakeNdsRom('POKEMON B', 'IRBO'));
  assert.equal(blackHdr.valid, true);
  assert.equal(blackHdr.gameVersion, 'bw');
  assert.equal(blackHdr.gameName, 'Pokémon Black');

  const white2Hdr = parseNdsRomHeader(makeFakeNdsRom('POKEMON W2', 'IRDO'));
  assert.equal(white2Hdr.valid, true);
  assert.equal(white2Hdr.gameVersion, 'b2w2');
  assert.equal(white2Hdr.gameName, 'Pokémon White 2');

  const rect = { left: 100, top: 50, width: 256, height: 192 };
  const center = mapPointerToNdsTouch(228, 146, rect);
  assert.equal(center.x, 128);
  assert.equal(center.y, 96);

  const clamped = mapPointerToNdsTouch(999, -20, rect);
  assert.equal(clamped.x, 255);
  assert.equal(clamped.y, 0);

  const mask = buildKeyMaskFromSet(new Set(['Right', 'A', 'X', 'Start']));
  assert.equal(mask, (1 << 0) | (1 << 7) | (1 << 9) | (1 << 5));
});

test('server supports Nintendo DS rooms (bw/b2w2), console normalization, and detects NDS WASM core', () => {
  assert.deepEqual(serverApi.resolveConsoleAndGame('nds', 'b2w2'), { console: 'nds', gameVersion: 'b2w2' });
  assert.deepEqual(serverApi.resolveConsoleAndGame('nds', 'emerald'), { console: 'nds', gameVersion: 'bw' });
  assert.deepEqual(serverApi.resolveConsoleAndGame('gba', 'bw'), { console: 'nds', gameVersion: 'bw' });
  assert.deepEqual(serverApi.resolveConsoleAndGame('gba', 'firered'), { console: 'gba', gameVersion: 'firered' });

  const ndsRoom = serverApi.getOrCreateRoom('unit-unova-coop', {
    console: 'nds',
    format: 'coop2_story',
    gameVersion: 'b2w2'
  });
  assert.equal(ndsRoom.console, 'nds');
  assert.equal(ndsRoom.gameVersion, 'b2w2');
  assert.equal(serverApi.isCoopRoom(ndsRoom), true);

  const serialized = serverApi.serializeRoom(ndsRoom);
  assert.equal(serialized.console, 'nds');
  assert.equal(serialized.gameVersion, 'b2w2');
  assert.equal(serialized.isCoop, true);
  assert.equal('teamRoutes' in serialized, false);

  assert.equal(serverApi.checkNdsCoreAvailable(), true);
  serverApi.rooms.delete(ndsRoom.id);
});

test('resolveDpadDirections resolves deadzone, 4 cardinal directions, and 4 diagonals accurately', () => {
  // Deadzone center and invalid radius
  assert.deepEqual(resolveDpadDirections(0, 0, 70), []);
  assert.deepEqual(resolveDpadDirections(10, -8, 70), []);
  assert.deepEqual(resolveDpadDirections(40, 0, 0), []);

  // 4 cardinal directions
  assert.deepEqual(resolveDpadDirections(50, 0, 70), ['Right']);
  assert.deepEqual(resolveDpadDirections(-50, 5, 70), ['Left']);
  assert.deepEqual(resolveDpadDirections(0, -50, 70), ['Up']);
  assert.deepEqual(resolveDpadDirections(-4, 55, 70), ['Down']);

  // 4 diagonals
  assert.deepEqual(resolveDpadDirections(45, -45, 70), ['Right', 'Up']);
  assert.deepEqual(resolveDpadDirections(45, 45, 70), ['Right', 'Down']);
  assert.deepEqual(resolveDpadDirections(-45, 45, 70), ['Left', 'Down']);
  assert.deepEqual(resolveDpadDirections(-45, -45, 70), ['Left', 'Up']);
});



