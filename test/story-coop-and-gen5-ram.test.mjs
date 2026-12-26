import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { patchGbaDoubleBattles, patchNdsDoubleBattles } from '../public/js/emulator/double-battle-patcher.js';
import { randomizeGbaRom, randomizeNdsRom } from '../public/js/emulator/rom-randomizer.js';
import { isQuetzalRom, nationalToInternalSpeciesId } from '../public/js/emulator/gen3-rom-parser.js';
import {
  PK5_PARTY_SIZE,
  GEN5_OPTIONS_OFFSET,
  GEN5_OPT_TEXT_SPEED_MASK,
  GEN5_OPT_TEXT_SPEED_FAST,
  GEN5_OPT_BATTLE_STYLE_SET,
  buildEncryptedPk5Bytes,
  parsePk5Struct,
  mapGen5LocationToRouteId,
  mapGen5ZoneToRouteId,
  scanGen5PartyInHeap,
  Gen5MemoryMonitor
} from '../public/js/emulator/gen5-memory.js';
import { GEN3_OFFSETS, Gen3MemoryMonitor } from '../public/js/emulator/gen3-memory.js';
import { MgbaBridge, scanSaveBlockPairInHeap } from '../public/js/emulator/mgba-bridge.js';
import {
  buildCoopMergedParty,
  detectDoubleBattleControllerTurn,
  extractCoopBattleResults,
  mergeStoryProgressFlags,
  reencryptGen3PokemonOtId
} from '../public/js/emulator/gen3-coop-battle.js';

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

function buildEmeraldRomWithTrainers() {
  const rom = new Uint8Array(0x320000);
  writeAscii(rom, 0xa0, 'POKEMON EMER');
  writeAscii(rom, 0xac, 'BPEE');
  rom[0xbc] = 0;

  const trainersOff = 0x310030;
  const partyBase = 0x315000;

  // Trainer 1: 1-Pokémon fight (must stay Single = 0)
  const p1 = partyBase;
  rom[trainersOff + 40] = 0;
  rom[trainersOff + 40 + 0x18] = 0;
  rom[trainersOff + 40 + 0x20] = 1;
  writeU32(rom, trainersOff + 40 + 0x24, 0x08000000 + p1);
  rom[p1 + 2] = 5;
  writeU16(rom, p1 + 4, nationalToInternalSpeciesId(263));

  // Trainer 2: 2-Pokémon fight (must become Double = 1)
  const p2 = partyBase + 0x40;
  rom[trainersOff + 80] = 0;
  rom[trainersOff + 80 + 0x18] = 0;
  rom[trainersOff + 80 + 0x20] = 2;
  writeU32(rom, trainersOff + 80 + 0x24, 0x08000000 + p2);
  rom[p2 + 2] = 10;
  writeU16(rom, p2 + 4, nationalToInternalSpeciesId(261));
  rom[p2 + 10] = 11;
  writeU16(rom, p2 + 12, nationalToInternalSpeciesId(263));

  // Trainer 3: Already Double Battle with 2 Pokémon (stays 1, counted as alreadyDouble)
  const p3 = partyBase + 0x80;
  rom[trainersOff + 120] = 0;
  rom[trainersOff + 120 + 0x18] = 1;
  rom[trainersOff + 120 + 0x20] = 2;
  writeU32(rom, trainersOff + 120 + 0x24, 0x08000000 + p3);
  rom[p3 + 2] = 14;
  writeU16(rom, p3 + 4, nationalToInternalSpeciesId(252));
  rom[p3 + 10] = 14;
  writeU16(rom, p3 + 12, nationalToInternalSpeciesId(258));

  // Trainers 4..20: 3-Pokémon trainers (must become Double = 1)
  const pShared = partyBase + 0xc0;
  for (let m = 0; m < 3; m++) {
    rom[pShared + m * 8 + 2] = 16 + m;
    writeU16(rom, pShared + m * 8 + 4, nationalToInternalSpeciesId(265));
  }
  for (let i = 4; i <= 20; i++) {
    const eOff = trainersOff + i * 40;
    rom[eOff] = 0;
    rom[eOff + 0x18] = 0;
    rom[eOff + 0x20] = 3;
    writeU32(rom, eOff + 0x24, 0x08000000 + pShared);
  }

  return { rom, trainersOff };
}

function buildGen5RomWithTrainerNarcs() {
  const fileCount = 110;
  const trDataSubSize = 20;
  const dBtafSize = 12 + fileCount * 8;
  const dGmifSize = 8 + fileCount * trDataSubSize;
  const dNarcSize = 16 + dBtafSize + 16 + dGmifSize;

  const pokeLens = [];
  const pokeOffsets = [];
  let pokeTotal = 0;
  for (let i = 0; i < fileCount; i++) {
    // 0: empty, 1: 1 mon (single), 2: 2 mons (single->double), 3: 3 mons (triple=2), 4: 3 mons (rotation=3), 5+: 2 mons (single->double)
    const count = i === 0 ? 0 : i === 1 ? 1 : i === 3 || i === 4 ? 3 : 2;
    const len = count * 8;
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

  writeAscii(rom, 0x00, 'POKEMON B2');
  writeAscii(rom, 0x0c, 'IREO');
  writeU32(rom, 0x48, fatOff);
  writeU32(rom, 0x4c, 80); // 10 FAT entries (minimum required by NitroFS scanner)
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
    const count = i === 0 ? 0 : i === 1 ? 1 : i === 3 || i === 4 ? 3 : 2;
    const ds = i * trDataSubSize;
    writeU32(rom, dNarc.btaf + 12 + i * 8, ds);
    writeU32(rom, dNarc.btaf + 12 + i * 8 + 4, ds + trDataSubSize);
    rom[dNarc.dataBase + ds] = 0; // format 0 (8B per mon)
    rom[dNarc.dataBase + ds + 2] = i === 3 ? 2 : i === 4 ? 3 : 0; // battleType
    rom[dNarc.dataBase + ds + 3] = count;

    const ps = pokeOffsets[i];
    const pe = ps + pokeLens[i];
    writeU32(rom, pNarc.btaf + 12 + i * 8, ps);
    writeU32(rom, pNarc.btaf + 12 + i * 8 + 4, pe);
    for (let m = 0; m < count; m++) {
      const mOff = pNarc.dataBase + ps + m * 8;
      rom[mOff] = 50;
      writeU16(rom, mOff + 2, 12 + m);
      writeU16(rom, mOff + 4, 504 + m); // Patrat/Lillipup
    }
  }

  return { rom, dDataBase: dNarc.dataBase, trDataSubSize, fileCount };
}

test('patchGbaDoubleBattles converts 2+ Pokémon trainers to Double Battles, preserves 1-Pokémon fights, and stacks with Randomizer', () => {
  const { rom, trainersOff } = buildEmeraldRomWithTrainers();
  const origSnapshot = new Uint8Array(rom);

  const res = patchGbaDoubleBattles(rom, { inPlace: false });
  assert.equal(res.applied, true);
  assert.equal(res.trainersConverted, 18); // trainer 2 + trainers 4..20
  assert.equal(res.singleSkipped, 1); // trainer 1
  assert.equal(res.alreadyDouble, 1); // trainer 3
  assert.deepEqual(rom, origSnapshot, 'inPlace=false não deve mutar ROM original');

  assert.equal(res.romBytes[trainersOff + 40 + 0x18], 0, 'Treinador com 1 Pokémon continua 1v1');
  assert.equal(res.romBytes[trainersOff + 80 + 0x18], 1, 'Treinador com 2 Pokémon vira Double Battle');
  assert.equal(res.romBytes[trainersOff + 120 + 0x18], 1, 'Treinador já Double continua Double');
  assert.equal(res.romBytes[trainersOff + 160 + 0x18], 1, 'Treinador com 3 Pokémon vira Double Battle');

  // Stacks cleanly after randomizeGbaRom
  const randRes = randomizeGbaRom(rom, {
    enabled: true,
    seed: 'EMR-DBL01',
    wildEncounters: false,
    trainers: true,
    starters: false,
    banLegendaries: true
  });
  const stacked = patchGbaDoubleBattles(randRes.romBytes, { inPlace: true });
  assert.equal(stacked.applied, true);
  assert.equal(stacked.romBytes[trainersOff + 40 + 0x18], 0);
  assert.equal(stacked.romBytes[trainersOff + 80 + 0x18], 1);
});

test('patchNdsDoubleBattles converts 2+ Pokémon Gen 5 trainers, skips 1-Pokémon fights, preserves Triple/Rotation, and stacks with Randomizer', () => {
  const { rom, dDataBase, trDataSubSize, fileCount } = buildGen5RomWithTrainerNarcs();
  const origSnapshot = new Uint8Array(rom);

  const res = patchNdsDoubleBattles(rom, { inPlace: false });
  assert.equal(res.applied, true);
  assert.equal(res.singleSkipped, 1); // trainer 1
  assert.equal(res.alreadyDouble, 0); // trainers 3 (Triple) & 4 (Rotation) preserved untouched
  assert.equal(res.trainersConverted, fileCount - 4); // trainer 2 + trainers 5..109
  assert.deepEqual(rom, origSnapshot, 'inPlace=false não deve mutar ROM DS original');

  assert.equal(res.romBytes[dDataBase + 1 * trDataSubSize + 2], 0, 'Treinador DS com 1 Pokémon continua Single');
  assert.equal(res.romBytes[dDataBase + 2 * trDataSubSize + 2], 1, 'Treinador DS com 2 Pokémon vira Double');
  assert.equal(res.romBytes[dDataBase + 3 * trDataSubSize + 2], 2, 'Triple Battle preservada');
  assert.equal(res.romBytes[dDataBase + 4 * trDataSubSize + 2], 3, 'Rotation Battle preservada');
  assert.equal(res.romBytes[dDataBase + 5 * trDataSubSize + 2], 1, 'Treinador DS 5 vira Double');

  // Stacks cleanly after randomizeNdsRom
  const randRes = randomizeNdsRom(rom, {
    enabled: true,
    seed: 'UNV-DBL01',
    wildEncounters: false,
    trainers: true,
    banLegendaries: true
  });
  const stacked = patchNdsDoubleBattles(randRes.romBytes, { inPlace: true });
  assert.equal(stacked.applied, true);
  assert.equal(stacked.romBytes[dDataBase + 1 * trDataSubSize + 2], 0);
  assert.equal(stacked.romBytes[dDataBase + 2 * trDataSubSize + 2], 1);
});

test('Gen 5 PK5 parser, heap scanner (skipping ROM range), and Gen5MemoryMonitor automatically detect captures, renames, faints, wipes, and routes', () => {
  // 1. Roundtrip PK5 encryption/decryption
  const snivyBytes = buildEncryptedPk5Bytes({
    pid: 0x12345678,
    speciesId: 495,
    heldItem: 0,
    nickname: 'Folha',
    metLocation: 4, // Nuvema Town (BW -> 4001)
    level: 5,
    hp: 20,
    maxHp: 20
  });
  const parsed = parsePk5Struct(snivyBytes, 0, PK5_PARTY_SIZE, 'bw');
  assert.ok(parsed);
  assert.equal(parsed.speciesId, 495);
  assert.equal(parsed.nickname, 'Folha');
  assert.equal(parsed.metLocation, 4);
  assert.equal(parsed.routeId, 5001);
  assert.equal(parsed.level, 5);
  assert.equal(parsed.hp, 20);
  assert.equal(parsed.maxHp, 20);
  assert.equal(mapGen5LocationToRouteId('b2w2', 117), 5101); // Aspertia City
  assert.equal(mapGen5ZoneToRouteId('b2w2', 442), 5102); // Route 19

  // 2. Build synthetic WASM heap with a fake ROM range containing a decoy party and real RAM containing the live party
  const heap = new Uint8Array(64 * 1024);
  const romStart = 0x1000;
  const romEnd = 0x5000;
  // Decoy party inside ROM range (must be skipped!)
  writeU32(heap, romStart + 0x100, 6);
  writeU32(heap, romStart + 0x104, 1);
  heap.set(snivyBytes, romStart + 0x108);

  // Real party in emulated RAM at 0x8000
  const partyStructOff = 0x8000;
  writeU32(heap, partyStructOff, 6);
  writeU32(heap, partyStructOff + 4, 1);
  heap.set(snivyBytes, partyStructOff + 8);

  const scanRes = scanGen5PartyInHeap(heap, {
    skipStart: romStart,
    skipEnd: romEnd,
    gameVersion: 'bw'
  });
  assert.ok(scanRes.found);
  assert.equal(scanRes.found.partyAddr, partyStructOff + 8);
  assert.equal(scanRes.found.count, 1);

  // 3. Full Gen5MemoryMonitor tick lifecycle
  const bridge = {
    isReady: () => true,
    getRamHeapInfo: () => ({ heap, romStart, romEnd })
  };
  const monitor = new Gen5MemoryMonitor(bridge, 'bw');
  const captures = [];
  const renames = [];
  const faints = [];
  const defeats = [];

  const cbs = {
    onNewCapture: (mon) => captures.push(mon),
    onNicknameChanged: (mon) => renames.push(mon),
    onPokemonFainted: (mon) => faints.push(mon),
    onBattleDefeat: (info) => defeats.push(info)
  };

  // Tick 1: detects Snivy capture automatically
  const t1 = monitor.tick(cbs);
  assert.equal(t1.party.length, 1);
  assert.equal(captures.length, 1);
  assert.equal(captures[0].speciesId, 495);
  assert.equal(captures[0].routeId, 5001);

  // Tick 2: player renames Snivy and catches Patrat on Route 1 (metLocation 14 -> 5002)
  const renamedSnivy = buildEncryptedPk5Bytes({
    pid: 0x12345678,
    speciesId: 495,
    nickname: 'Serperior',
    metLocation: 4,
    level: 6,
    hp: 22,
    maxHp: 22
  });
  const patratBytes = buildEncryptedPk5Bytes({
    pid: 0x87654321,
    speciesId: 504,
    nickname: 'Olho',
    metLocation: 14,
    level: 3,
    hp: 16,
    maxHp: 16
  });
  writeU32(heap, partyStructOff + 4, 2);
  heap.set(renamedSnivy, partyStructOff + 8);
  heap.set(patratBytes, partyStructOff + 8 + PK5_PARTY_SIZE);

  const t2 = monitor.tick(cbs);
  assert.equal(t2.party.length, 2);
  assert.equal(captures.length, 2);
  assert.equal(captures[1].speciesId, 504);
  assert.equal(captures[1].routeId, 5002);
  assert.equal(renames.length, 1);
  assert.equal(renames[0].nickname, 'Serperior');

  // Tick 3: Patrat faints -> fires onPokemonFainted, NOT battle defeat yet
  const faintedPatrat = buildEncryptedPk5Bytes({
    pid: 0x87654321,
    speciesId: 504,
    nickname: 'Olho',
    metLocation: 14,
    level: 3,
    hp: 0,
    maxHp: 16
  });
  heap.set(faintedPatrat, partyStructOff + 8 + PK5_PARTY_SIZE);
  monitor.tick(cbs);
  assert.equal(faints.length, 1);
  assert.equal(faints[0].speciesId, 504);
  assert.equal(defeats.length, 0);

  // Tick 4: Snivy also faints -> full wipe triggers onBattleDefeat once
  const faintedSnivy = buildEncryptedPk5Bytes({
    pid: 0x12345678,
    speciesId: 495,
    nickname: 'Serperior',
    metLocation: 4,
    level: 6,
    hp: 0,
    maxHp: 22
  });
  heap.set(faintedSnivy, partyStructOff + 8);
  monitor.tick(cbs);
  assert.equal(faints.length, 2);
  assert.equal(defeats.length, 1);

  // Tick 5: Still wiped -> does not fire duplicate defeat
  monitor.tick(cbs);
  assert.equal(defeats.length, 1);
});

test('UI contract: DS manual route/badge buttons are completely removed and Story Co-op controls exist', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const socketSrc = fs.readFileSync(path.join(ROOT, 'public', 'js', 'net', 'socket-client.js'), 'utf8');

  // Zero manual DS controls remaining
  assert.equal(appSrc.includes('renderDsRouteActions'), false, 'renderDsRouteActions deve ser removido');
  assert.equal(appSrc.includes('data-ds-capture'), false, 'Botão manual Capturar do DS deve ser removido');
  assert.equal(appSrc.includes('data-ds-fail'), false, 'Botão manual Falhou do DS deve ser removido');
  assert.equal(appSrc.includes('data-ds-search'), false, 'Busca manual de espécie do DS deve ser removida');
  assert.equal(appSrc.includes('data-ds-badge-delta'), false, 'Botões manuais +/- de insígnia do DS devem ser removidos');
  assert.equal(appSrc.includes('data-ds-faint'), false, 'Botão manual Morreu do DS deve ser removido');
  assert.equal(appSrc.includes('data-ds-release'), false, 'Botão manual Liberado do DS deve ser removido');

  // Automatic DS + Story Co-op + Quetzal Cabo Link contracts present
  assert.ok(appSrc.includes('Gen5MemoryMonitor'));
  assert.equal(appSrc.includes('patchGbaDoubleBattles'), false, 'Patcher vanilla GBA 2v2 deve estar removido do app.js');
  assert.equal(appSrc.includes('patchNdsDoubleBattles'), false, 'Patcher vanilla NDS 2v2 deve estar removido do app.js');
  assert.equal(appSrc.includes('História Co-op 2v2'), false, 'Painel antigo História Co-op 2v2 deve estar removido');
  assert.ok(appSrc.includes('Cabo Link · Quetzal'));
  assert.ok(appSrc.includes('isGbaLinkHost'));
  assert.ok(appSrc.includes('isGbaLinkGuest'));
  assert.ok(appSrc.includes('COOP_LINK_INPUT'));
  assert.ok(appSrc.includes('reapplyRandomizerToLoadedRom'));
  assert.ok(appSrc.includes('RESET_RUN_RECORDS'));
  assert.ok(appSrc.includes('renderStoryCoopPanel'));
  assert.ok(appSrc.includes('COOP_STREAM_FRAME'));
  assert.ok(appSrc.includes('COOP_SET_CONTROL'));
  assert.ok(appSrc.includes('COOP_LINK_STATE'));
  assert.ok(html.includes('id="gba-rom-overlay-title"'));
  assert.ok(html.includes('id="nds-rom-overlay-title"'));
  assert.ok(html.includes('id="nds-coop-hud-status"'));
  assert.ok(socketSrc.includes("msg.type === 'COOP_FRAME'"));
  assert.ok(socketSrc.includes("msg.type === 'COOP_REMOTE_INPUT'"));
  assert.ok(socketSrc.includes("msg.type === 'COOP_REMOTE_TOUCH'"));
  assert.ok(socketSrc.includes("msg.type === 'COOP_RELEASE_ALL'"));
  assert.ok(socketSrc.includes("msg.type === 'COOP_LINK_REMOTE_INPUT'"));
});

test('GBA and Nintendo DS monitors enforce FAST text speed and SET battle style by default without corrupting other options', () => {
  // 1. GBA Gen 3: SaveBlock2 + 0x14 (text speed = MID=1, frame = 5 -> 5<<3 | 1 = 0x29), + 0x15 (SHIFT=0, STEREO=1)
  const mem = new Map();
  const writeBytes = (addr, arr) => {
    for (let i = 0; i < arr.length; i++) mem.set(addr + i, arr[i]);
  };
  const readBytes = (addr, len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = mem.get(addr + i) || 0;
    return out;
  };
  const gbaOffsets = GEN3_OFFSETS.emerald;
  const sb2Addr = 0x02020000;
  const ptrBuf = new Uint8Array(4);
  new DataView(ptrBuf.buffer).setUint32(0, sb2Addr, true);
  writeBytes(gbaOffsets.saveBlock2Ptr, ptrBuf);
  writeBytes(sb2Addr + 0x14, new Uint8Array([(5 << 3) | 1])); // frame=5, textSpeed=MID(1)
  writeBytes(sb2Addr + 0x15, new Uint8Array([0x01])); // sound=STEREO(1), battleStyle=SHIFT(0), battleSceneOff=0

  const gbaMonitor = new Gen3MemoryMonitor({ isReady: () => true, readBytes, writeBytes }, 'emerald');
  gbaMonitor.tick({ forceSetMode: true }, {});

  const gbaOpt14 = readBytes(sb2Addr + 0x14, 1)[0];
  const gbaOpt15 = readBytes(sb2Addr + 0x15, 1)[0];
  assert.equal(gbaOpt14 & 0x07, 2, 'GBA deve aplicar Text Speed = FAST (2)');
  assert.equal(gbaOpt14 >>> 3, 5, 'GBA deve preservar o frame da caixa de texto');
  assert.equal((gbaOpt15 & 0x02) !== 0, true, 'GBA deve aplicar Battle Style = SET');
  assert.equal(gbaOpt15 & 0x01, 1, 'GBA deve preservar som STEREO');
  assert.equal(gbaOpt15 & 0x04, 0, 'GBA deve preservar Battle Scene ON');

  // 2. Nintendo DS Gen 5 (B2W2): aligned SaveData buffer with Party at +0x18E00, PlayerData at +0x19400, Options at +0x1B200, Misc at +0x21100
  const heap = new Uint8Array(0x28000);
  const saveBase = 0x1000;
  heap[saveBase] = 0; // currentBox = 0
  heap[saveBase + 0x19418] = 2; // Language = ENG
  heap[saveBase + 0x19421] = 0; // Gender = 0
  // Initial factory options: textSpeed=1 (MID), battleStyle=0 (SHIFT), battleScene=0 (ON), sound=0 (STEREO), saveBeforeIR=0 (SAVE)
  writeU16(heap, saveBase + GEN5_OPTIONS_OFFSET, 0x0001);
  // Misc (B2W2 +0x21100): Money = 3000, Badges = 0b00000111 (3 insígnias)
  writeU32(heap, saveBase + 0x21100, 3000);
  heap[saveBase + 0x21104] = 0b00000111;

  const partyStructOff = saveBase + 0x18e00;
  writeU32(heap, partyStructOff, 6);
  writeU32(heap, partyStructOff + 4, 1);
  const snivy = buildEncryptedPk5Bytes({
    pid: 0x22223333,
    speciesId: 495,
    nickname: 'Snivy',
    metLocation: 117,
    level: 5,
    hp: 20,
    maxHp: 20
  });
  heap.set(snivy, partyStructOff + 8);

  const ndsMonitor = new Gen5MemoryMonitor(
    { isReady: () => true, getRamHeapInfo: () => ({ heap, romStart: -1, romEnd: -1 }) },
    'b2w2'
  );
  const state = ndsMonitor.tick({}, { forceSetMode: true });
  const patchedOpt = heap[saveBase + GEN5_OPTIONS_OFFSET] | (heap[saveBase + GEN5_OPTIONS_OFFSET + 1] << 8);
  assert.equal(patchedOpt & GEN5_OPT_TEXT_SPEED_MASK, GEN5_OPT_TEXT_SPEED_FAST, 'DS deve aplicar Text Speed = FAST (2)');
  assert.equal((patchedOpt & GEN5_OPT_BATTLE_STYLE_SET) !== 0, true, 'DS deve aplicar Battle Style = SET');
  assert.equal((patchedOpt & 0x0080), 0, 'DS deve manter Battle Scene ON');
  assert.equal((patchedOpt & 0x0030), 0, 'DS deve manter Sound STEREO');
  assert.equal((patchedOpt & 0x0800), 0, 'DS deve manter Save Before IR = SAVE');
  assert.equal(state.badges, 3, 'DS deve ler insígnias corretamente do bloco Misc (+0x21104)');
});

function buildSyntheticGen3Mon({
  pid,
  otId,
  speciesInternalId = 277, // Treecko internal
  heldItem = 0,
  exp = 1000,
  metLocation = 16,
  level = 12,
  hp = 35,
  maxHp = 35,
  nickname = 'Mon'
}) {
  const raw = new Uint8Array(100);
  const dv = new DataView(raw.buffer);
  dv.setUint32(0x00, pid >>> 0, true);
  dv.setUint32(0x04, otId >>> 0, true);
  // Encode ASCII nickname in Gen 3 table
  for (let i = 0; i < 10; i++) {
    if (i < nickname.length) {
      const code = nickname.charCodeAt(i);
      if (code >= 65 && code <= 90) raw[0x08 + i] = 0xbb + (code - 65);
      else if (code >= 97 && code <= 122) raw[0x08 + i] = 0xd5 + (code - 97);
      else raw[0x08 + i] = 0x00;
    } else {
      raw[0x08 + i] = 0xff;
    }
  }
  raw[0x12] = 0x02; // English
  raw[0x13] = 0x02; // hasSpecies flag

  const sub = new Uint8Array(48);
  const subDv = new DataView(sub.buffer);
  // Exact Gen 3 permutation order table matching gen3-memory.js
  const ORDERS = [
    'GAEM', 'GAME', 'GEAM', 'GEMA', 'GMAE', 'GMEA',
    'AGEM', 'AGME', 'AEGM', 'AEMG', 'AMGE', 'AMEG',
    'EGAM', 'EGMA', 'EAGM', 'EAMG', 'EMGA', 'EMAG',
    'MGAE', 'MGEA', 'MAGE', 'MAEG', 'MEGA', 'MEAG'
  ];
  const order = ORDERS[(pid >>> 0) % 24];
  const gPos = order.indexOf('G') * 12;
  const mPos = order.indexOf('M') * 12;

  subDv.setUint16(gPos + 0, speciesInternalId, true);
  subDv.setUint16(gPos + 2, heldItem, true);
  subDv.setUint32(gPos + 4, exp >>> 0, true);
  sub[mPos + 1] = metLocation & 0xff;

  let checksum = 0;
  for (let i = 0; i < 48; i += 2) {
    checksum = (checksum + subDv.getUint16(i, true)) & 0xffff;
  }
  dv.setUint16(0x1c, checksum, true);

  const key = ((pid >>> 0) ^ (otId >>> 0)) >>> 0;
  for (let i = 0; i < 48; i += 4) {
    dv.setUint32(0x20 + i, (subDv.getUint32(i, true) ^ key) >>> 0, true);
  }

  raw[0x54] = level;
  dv.setUint16(0x56, hp, true);
  dv.setUint16(0x58, maxHp, true);
  return raw;
}

test('patchGbaDoubleBattles with expandSingleTrainers expands Lv>=6 1-Pokémon trainers into free 0xFF ROM space while keeping Lv.5 tutorials 1v1', () => {
  const { rom, trainersOff } = buildEmeraldRomWithTrainers();
  // Create a 1MB ROM with 0xFF free space tail + add a Lv.12 1-Pokémon trainer at index 21
  const bigRom = new Uint8Array(0x400000);
  bigRom.set(rom, 0);
  bigRom.fill(0xff, 0x350000, 0x360000);

  const t21 = trainersOff + 21 * 40;
  const p21 = 0x315200;
  bigRom[t21] = 0; // partyFlags = 0 (8 bytes/mon)
  bigRom[t21 + 0x18] = 0; // Single
  bigRom[t21 + 0x20] = 1; // 1 mon
  writeU32(bigRom, t21 + 0x24, 0x08000000 + p21);
  bigRom[p21 + 2] = 12; // Lv.12 -> eligible for 2v2 expansion!
  writeU16(bigRom, p21 + 4, nationalToInternalSpeciesId(263));

  const res = patchGbaDoubleBattles(bigRom, { inPlace: false, expandSingleTrainers: true });
  assert.equal(res.applied, true);
  assert.equal(res.singleExpanded, 1, 'Treinador Lv.12 de 1 Pokémon deve ser expandido para 2v2');
  assert.equal(res.singleSkipped, 1, 'Treinador Lv.5 inicial deve permanecer 1v1');
  assert.equal(res.romBytes[trainersOff + 40 + 0x18], 0, 'Lv.5 continua 1v1');

  assert.equal(res.romBytes[t21 + 0x18], 1, 'Treinador Lv.12 agora é Double Battle');
  assert.equal(res.romBytes[t21 + 0x20], 2, 'Treinador Lv.12 agora tem 2 Pokémon');
  const dv = new DataView(res.romBytes.buffer);
  const newPtr = dv.getUint32(t21 + 0x24, true);
  assert.ok(newPtr >= 0x08350000 && newPtr < 0x08360000, 'Ponteiro da party expandida deve apontar para o espaço livre 0xFF');
  const dest = newPtr - 0x08000000;
  assert.equal(res.romBytes[dest + 2], 12, '1º Pokémon mantém nível 12');
  assert.equal(res.romBytes[dest + 10], 11, '2º Pokémon adicionado com nível 11');
});

test('GBA 2-Character Co-op Battle engine: OTID re-encryption preserves checksum, interleaves healthy leads, and losslessly syncs EXP/HP back to both players', () => {
  const monitor = new Gen3MemoryMonitor({ isReady: () => true, readBytes: () => null, writeBytes: () => {} }, 'emerald');
  const leaderOtId = 0x11112222;
  const partnerOtId = 0x9999aaaa;

  // Leader has 4 Pokémon (slot 0 fainted, slots 1..3 healthy -> slot 3 is benched 4th mon)
  const l0 = buildSyntheticGen3Mon({ pid: 0x1001, otId: leaderOtId, speciesInternalId: 277, level: 14, hp: 0, maxHp: 40, nickname: 'FaintL' });
  const l1 = buildSyntheticGen3Mon({ pid: 0x1002, otId: leaderOtId, speciesInternalId: 280, level: 15, hp: 42, maxHp: 42, nickname: 'Torchic' });
  const l2 = buildSyntheticGen3Mon({ pid: 0x1003, otId: leaderOtId, speciesInternalId: 283, level: 13, hp: 36, maxHp: 36, nickname: 'Mudkip' });
  const l3 = buildSyntheticGen3Mon({ pid: 0x1004, otId: leaderOtId, speciesInternalId: 288, level: 11, hp: 30, maxHp: 30, nickname: 'BenchL' });

  // Partner has 2 Pokémon
  const p0 = buildSyntheticGen3Mon({ pid: 0x2001, otId: partnerOtId, speciesInternalId: 25, level: 16, hp: 45, maxHp: 45, nickname: 'Pika' });
  const p1 = buildSyntheticGen3Mon({ pid: 0x2002, otId: partnerOtId, speciesInternalId: 133, level: 12, hp: 34, maxHp: 34, nickname: 'Eevee' });

  // Verify OTID re-encryption preserves Gen 3 checksum & decrypted species/nickname
  const reenc = reencryptGen3PokemonOtId(p0, leaderOtId);
  const parsedReenc = monitor.parsePokemonStruct(reenc, 0);
  assert.ok(parsedReenc, 'Pokémon recriptografado deve passar na validação de checksum Gen 3');
  assert.equal(parsedReenc.otId, leaderOtId);
  assert.equal(parsedReenc.speciesId, 25);
  assert.equal(parsedReenc.nickname, 'Pika');

  const built = buildCoopMergedParty(
    [
      { originalIndex: 0, rawBytes: l0, speciesName: 'Treecko', nickname: 'FaintL' },
      { originalIndex: 1, rawBytes: l1, speciesName: 'Torchic', nickname: 'Torchic' },
      { originalIndex: 2, rawBytes: l2, speciesName: 'Mudkip', nickname: 'Mudkip' },
      { originalIndex: 3, rawBytes: l3, speciesName: 'Zigzagoon', nickname: 'BenchL' }
    ],
    [
      { originalIndex: 0, rawBytes: p0, speciesName: 'Pikachu', nickname: 'Pika' },
      { originalIndex: 1, rawBytes: p1, speciesName: 'Eevee', nickname: 'Eevee' }
    ],
    leaderOtId
  );

  assert.ok(built);
  assert.equal(built.mergedCount, 6);
  // Slot 0 = Leader healthy lead (l1), Slot 1 = Partner healthy lead (p0)
  const slot0 = monitor.parsePokemonStruct(built.mergedBytes.subarray(0, 100), 0);
  const slot1 = monitor.parsePokemonStruct(built.mergedBytes.subarray(100, 200), 0);
  assert.equal(slot0.pid, 0x1002, 'Slot 0 (Esquerda) deve ser o 1º Pokémon vivo do Líder');
  assert.equal(slot1.pid, 0x2001, 'Slot 1 (Direita) deve ser o 1º Pokémon vivo do Parceiro');
  assert.equal(slot1.otId, leaderOtId, 'Pokémon do Parceiro recebe OTID do Líder para nunca desobedecer');

  // Simulate battle outcome: Pika leveled up to 17 and took damage (HP 28/47), Torchic took damage (HP 30/42)
  const postPika = buildSyntheticGen3Mon({ pid: 0x2001, otId: leaderOtId, speciesInternalId: 25, exp: 3200, level: 17, hp: 28, maxHp: 47, nickname: 'Pika' });
  const postTorchic = buildSyntheticGen3Mon({ pid: 0x1002, otId: leaderOtId, speciesInternalId: 280, exp: 2500, level: 15, hp: 30, maxHp: 42, nickname: 'Torchic' });
  const postSlots = [
    { rawBytes: postPika }, // Reordered during battle!
    { rawBytes: postTorchic },
    { rawBytes: built.mergedBytes.subarray(200, 300) },
    { rawBytes: built.mergedBytes.subarray(300, 400) },
    { rawBytes: built.mergedBytes.subarray(400, 500) },
    { rawBytes: built.mergedBytes.subarray(500, 600) }
  ];

  const extracted = extractCoopBattleResults(postSlots, built.manifest);
  assert.equal(extracted.restoredLeaderCount, 4, 'Líder deve recuperar todos os seus 4 Pokémon originais');
  const restoredTorchic = monitor.parsePokemonStruct(extracted.restoredLeaderBytes.subarray(100, 200), 0);
  const restoredBench = monitor.parsePokemonStruct(extracted.restoredLeaderBytes.subarray(300, 400), 0);
  assert.equal(restoredTorchic.hp, 30, 'HP pós-batalha do Líder preservado');
  assert.equal(restoredBench.pid, 0x1004, 'Pokémon reserva do Líder preservado intacto');

  assert.equal(extracted.partnerUpdates.length, 2);
  const pikaUpd = extracted.partnerUpdates.find((u) => u.pid === 0x2001);
  assert.ok(pikaUpd);
  const pikaBytes = new Uint8Array(Buffer.from(pikaUpd.rawBase64, 'base64'));
  const parsedPartnerPika = monitor.parsePokemonStruct(pikaBytes, 0);
  assert.ok(parsedPartnerPika, 'Pokémon devolvido ao Parceiro deve passar no checksum Gen 3');
  assert.equal(parsedPartnerPika.otId, partnerOtId, 'OTID original do Parceiro restaurado');
  assert.equal(parsedPartnerPika.level, 17, 'Nível ganho na batalha 2v2 preservado para o Parceiro');
  assert.equal(parsedPartnerPika.hp, 28, 'HP pós-batalha preservado para o Parceiro');
});

test('GBA Story Co-op progress flags merge monotonically, monitor suppresses injected partner captures, and IWRAM turn detector distinguishes Left vs Right slot', () => {
  // 1. Monotonic OR merge of trainer flags & gym badges
  const a = new Uint8Array([0b00000101, 0b00010000]);
  const b = new Uint8Array([0b00001001, 0b00000010]);
  const merged = mergeStoryProgressFlags({ trainerFlags: a, badgeMask: 0b00000011 }, { trainerFlags: b, badgeMask: 0b00000101 });
  assert.equal(merged.changed, true);
  assert.equal(merged.trainerFlags[0], 0b00001101);
  assert.equal(merged.trainerFlags[1], 0b00010010);
  assert.equal(merged.badgeMask, 0b00000111);
  assert.equal(merged.badgeCount, 3);
  assert.equal(merged.defeatedTrainersCount, 5);

  // 2. Gen3MemoryMonitor suppresses bogus capture events for injected partner PIDs
  const mem = new Map();
  const writeBytes = (addr, arr) => {
    for (let i = 0; i < arr.length; i++) mem.set(addr + i, arr[i]);
  };
  const readBytes = (addr, len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = mem.get(addr + i) || 0;
    return out;
  };
  const off = GEN3_OFFSETS.emerald;
  const ownMon = buildSyntheticGen3Mon({ pid: 0xaaaa0001, otId: 0x1111, speciesInternalId: 277, level: 10, hp: 30, maxHp: 30 });
  const partnerMon = buildSyntheticGen3Mon({ pid: 0xbbbb0002, otId: 0x1111, speciesInternalId: 25, level: 10, hp: 30, maxHp: 30 });

  writeBytes(off.partyCount, new Uint8Array([1]));
  writeBytes(off.partyBase, ownMon);

  const monitor = new Gen3MemoryMonitor({ isReady: () => true, readBytes, writeBytes }, 'emerald');
  const captures = [];
  monitor.tick({}, { onNewCapture: (m) => captures.push(m) }); // initial baseline registers ownMon
  assert.equal(captures.length, 1);
  captures.length = 0;

  // Inject partner mon with PID marked as injected -> must NOT trigger onNewCapture
  monitor.setInjectedPartnerPids([0xbbbb0002]);
  writeBytes(off.partyCount, new Uint8Array([2]));
  writeBytes(off.partyBase + 100, partnerMon);
  monitor.tick({}, { onNewCapture: (m) => captures.push(m) });
  assert.equal(captures.length, 0, 'Pokémon do parceiro injetado não pode disparar captura falsa');

  // 3. IWRAM Double Battle turn detector (gBattlerControllerFuncs[4])
  const iwram = new Map();
  const base = 0x03005d60;
  const P_IDLE = 0x08057001;
  const E_IDLE = 0x08059001;
  const P_CHOOSE = 0x08057225;
  const setQuad = (f0, f1, f2, f3) => {
    iwram.set(base, f0);
    iwram.set(base + 4, f1);
    iwram.set(base + 8, f2);
    iwram.set(base + 12, f3);
  };
  const readU32 = (addr) => iwram.get(addr) || 0;
  const tracker = {};

  // Idle frame -> locates controller array and returns slot -1
  setQuad(P_IDLE, E_IDLE, P_IDLE, E_IDLE);
  let t = detectDoubleBattleControllerTurn(readU32, 'emerald', tracker);
  assert.equal(t.detected, true);
  assert.equal(t.slot, -1);

  // Left battler choosing move -> slot 0 (Leader)
  setQuad(P_CHOOSE, E_IDLE, P_IDLE, E_IDLE);
  t = detectDoubleBattleControllerTurn(readU32, 'emerald', tracker);
  assert.equal(t.slot, 0);

  // Right battler choosing move -> slot 1 (Partner)
  setQuad(P_IDLE, E_IDLE, P_CHOOSE, E_IDLE);
  t = detectDoubleBattleControllerTurn(readU32, 'emerald', tracker);
  assert.equal(t.slot, 1);

  // Contract check: old História Co-op 2v2 DOM removed; Quetzal Cabo Link & RESET_RUN_RECORDS present in server.js
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.equal(html.includes('id="coop-battle-screen"'), false);
  assert.equal(html.includes('id="coop-battle-turn-banner"'), false);
  assert.equal(html.includes('id="coop-arm-battle-btn"'), false);
  assert.ok(serverSrc.includes("msg.type === 'RESET_RUN_RECORDS'"));
  assert.ok(serverSrc.includes("msg.type === 'COOP_LINK_STATE'"));
  assert.ok(serverSrc.includes("msg.type === 'COOP_LINK_INPUT'"));
});

test('GBA mGBA bridge locates IWRAM+EWRAM with 0 Pokémon (New Game / Intro) and applies FAST text + SET battle style without false violation alerts', () => {
  // 1. Emerald with NON-4KB-aligned EWRAM & IWRAM discovered via mGBA struct GBAMemory ([bios, wram, iwram, rom])
  const heap = new Uint8Array(0x90000);
  const ewramBase = 0x10028; // intencionalmente não alinhado a 4KB!
  const iwramBase = 0x58018; // intencionalmente não alinhado a 4KB!
  const romBase = 0x62000;
  const gbaMemoryStructOff = 0x0400;

  // Fake ROM header em romBase + _lastRomBytes
  const fakeRom = new Uint8Array(0x200);
  for (let i = 0x04; i < 0x14; i++) fakeRom[i] = 0x24 + i;
  writeAscii(fakeRom, 0xa0, 'POKEMON EMER');
  writeAscii(fakeRom, 0xac, 'BPEE');
  heap.set(fakeRom, romBase);

  // struct GBAMemory: [bios, wram, iwram, rom]
  writeU32(heap, gbaMemoryStructOff + 0, 0x00100);
  writeU32(heap, gbaMemoryStructOff + 4, ewramBase);
  writeU32(heap, gbaMemoryStructOff + 8, iwramBase);
  writeU32(heap, gbaMemoryStructOff + 12, romBase);

  // IWRAM pointers da Gen 3 Emerald (partyCount = 0 — Novo Jogo!)
  const sb1Gba = 0x02025a34;
  const sb2Gba = 0x02024a88;
  const storageGba = 0x02029348;
  writeU32(heap, iwramBase + 0x5d8c, sb1Gba);
  writeU32(heap, iwramBase + 0x5d90, sb2Gba);
  writeU32(heap, iwramBase + 0x5d94, storageGba);

  // SetDefaultOptions() do Pokémon Emerald no Novo Jogo: Text Speed = MID (1), Frame = 0, Battle Style = SHIFT (0)
  const sb2Local = ewramBase + (sb2Gba & 0x03ffff);
  heap[sb2Local + 0x14] = 0x01; // MID
  heap[sb2Local + 0x15] = 0x00; // SHIFT, MONO, SCENE ON

  const pair = scanSaveBlockPairInHeap(heap, 'emerald', fakeRom, { deep: true });
  assert.ok(pair, 'scanSaveBlockPairInHeap deve localizar EWRAM+IWRAM com 0 Pokémon');
  assert.equal(pair.ewramBase, ewramBase);
  assert.equal(pair.iwramBase, iwramBase);
  assert.equal(pair.layout.version, 'emerald');

  // Testa integração completa MgbaBridge + Gen3MemoryMonitor.tick() com 0 Pokémon
  const bridge = new MgbaBridge(null, { preferredGameVersion: 'emerald' });
  bridge.mode = 'WASM';
  bridge.romLoaded = true;
  bridge.module = { HEAPU8: heap };
  bridge._lastRomBytes = fakeRom;

  const monitor = new Gen3MemoryMonitor(bridge, 'emerald');
  const violations = [];
  const state = monitor.tick({ forceSetMode: true }, { onViolation: (msg) => violations.push(msg) });

  assert.ok(state);
  assert.equal(state.party.length, 0);
  assert.equal(heap[sb2Local + 0x14] & 0x07, 2, 'Novo Jogo Emerald deve receber Text Speed = FAST (2) com 0 Pokémon');
  assert.equal((heap[sb2Local + 0x15] & 0x02) !== 0, true, 'Novo Jogo Emerald deve receber Battle Style = SET com 0 Pokémon');
  assert.equal(violations.length, 0, 'Aplicação inicial no boot/Novo Jogo não deve disparar alerta falso de violação');
  assert.equal(bridge.isCachedEwramValid(heap), true, 'Cache da EWRAM deve permanecer válido mesmo com 0 Pokémon');

  // Simula run ativa com inicial na party e tentativa do jogador voltar para SHIFT -> deve reverter e disparar onViolation
  const starter = buildSyntheticGen3Mon({ pid: 0x33445566, otId: 0x11223344, speciesInternalId: 277, level: 5, hp: 20, maxHp: 20, nickname: 'Treecko' });
  heap[ewramBase + 0x0244e9] = 1;
  heap.set(starter, ewramBase + 0x0244ec);
  heap[sb2Local + 0x15] = 0x00; // jogador mudou para SHIFT
  monitor.tick({ forceSetMode: true }, { onViolation: (msg) => violations.push(msg) });
  assert.equal((heap[sb2Local + 0x15] & 0x02) !== 0, true, 'Deve reverter SHIFT de volta para SET quando forceSetMode está ativo');
  assert.equal(violations.length, 1, 'Mudança manual para SHIFT durante a run deve disparar alerta de violação');

  // Se forceSetMode estiver explicitamente desativado na sala, permite SHIFT após o padrão inicial
  heap[sb2Local + 0x15] = 0x00;
  monitor.tick({ forceSetMode: false }, { onViolation: (msg) => violations.push(msg) });
  assert.equal(heap[sb2Local + 0x15] & 0x02, 0, 'Com forceSetMode=false, jogador pode escolher SHIFT depois do padrão inicial');
  assert.equal(violations.length, 1);

  // 2. FireRed com páginas alinhadas a 4KB e 0 Pokémon (sem forceSetMode explícito -> aplica padrão SET + FAST)
  const frHeap = new Uint8Array(0x70000);
  const frEwram = 0x10000;
  const frIwram = 0x58000;
  const frSb1 = 0x0202552c;
  const frSb2 = 0x02024588;
  const frStorage = 0x02029314;
  writeU32(frHeap, frIwram + 0x5008, frSb1);
  writeU32(frHeap, frIwram + 0x500c, frSb2);
  writeU32(frHeap, frIwram + 0x5010, frStorage);
  const frSb2Local = frEwram + (frSb2 & 0x03ffff);
  frHeap[frSb2Local + 0x14] = (3 << 3) | 1; // Frame 3, Text Speed MID (1)
  frHeap[frSb2Local + 0x15] = 0x01; // STEREO, SHIFT

  const frBridge = new MgbaBridge(null, { preferredGameVersion: 'firered' });
  frBridge.mode = 'WASM';
  frBridge.romLoaded = true;
  frBridge.module = { HEAPU8: frHeap };
  const frMonitor = new Gen3MemoryMonitor(frBridge, 'firered');
  frMonitor.tick({}, {});

  assert.equal(frHeap[frSb2Local + 0x14] & 0x07, 2, 'FireRed deve receber Text Speed = FAST (2) com 0 Pokémon');
  assert.equal(frHeap[frSb2Local + 0x14] >>> 3, 3, 'FireRed deve preservar a moldura da janela');
  assert.equal((frHeap[frSb2Local + 0x15] & 0x02) !== 0, true, 'FireRed deve receber Battle Style = SET por padrão');
  assert.equal(frHeap[frSb2Local + 0x15] & 0x01, 1, 'FireRed deve preservar som STEREO');
});

test('isQuetzalRom detects Pokémon Quetzal and randomizeGbaRom skips it without mutating bytes', () => {
  const vanillaRom = new Uint8Array(0x10000);
  writeAscii(vanillaRom, 0xa0, 'POKEMON EMER');
  writeAscii(vanillaRom, 0xac, 'BPEE');
  assert.equal(isQuetzalRom(vanillaRom, 'Pokemon Emerald.gba'), false);

  const quetzalByName = new Uint8Array(vanillaRom);
  assert.equal(isQuetzalRom(quetzalByName, 'Pokemon Quetzal Alpha 8v2.gba'), true);

  const quetzalByHeader = new Uint8Array(0x10000);
  writeAscii(quetzalByHeader, 0xa0, 'POKE QUETZAL');
  writeAscii(quetzalByHeader, 0xac, 'BPEE');
  assert.equal(isQuetzalRom(quetzalByHeader, 'jogo.gba'), true);

  const snapshot = new Uint8Array(quetzalByHeader);
  const res = randomizeGbaRom(quetzalByHeader, { enabled: true, wildEncounters: true, trainers: true, starters: true, seed: 'QTZ1' });
  assert.equal(res.applied, false);
  assert.equal(res.isQuetzal, true);
  assert.deepEqual(quetzalByHeader, snapshot, 'Bytes da ROM Quetzal não devem ser alterados');
});

test('Gen3MemoryMonitor ignores overworld/Pokémon Center/scripted heals and uninitialized SaveBlock1 flags, while catching real mid-battle bag heals', () => {
  const mem = new Map();
  const fakeBridge = {
    mode: 'WASM',
    romLoaded: true,
    cachedIwramBase: 0x1000,
    isReady: () => true,
    readBytes: (addr, len) => {
      const out = new Uint8Array(len);
      for (let i = 0; i < len; i++) out[i] = mem.get(addr + i) ?? 0;
      return out;
    },
    writeBytes: (addr, bytes) => {
      for (let i = 0; i < bytes.length; i++) mem.set(addr + i, bytes[i] & 0xff);
    },
    readU8: (addr) => mem.get(addr) ?? 0,
    readU16: (addr) => (mem.get(addr) ?? 0) | ((mem.get(addr + 1) ?? 0) << 8),
    readU32: (addr) =>
      ((mem.get(addr) ?? 0) |
        ((mem.get(addr + 1) ?? 0) << 8) |
        ((mem.get(addr + 2) ?? 0) << 16) |
        ((mem.get(addr + 3) ?? 0) << 24)) >>> 0,
    writeU8: (addr, val) => mem.set(addr, val & 0xff)
  };
  const monitor = new Gen3MemoryMonitor(fakeBridge, 'emerald');
  const off = GEN3_OFFSETS.emerald;

  // After battle ends, gBattleTypeFlags remains non-zero while gBattleOutcome != 0
  mem.set(off.battleOutcome, 1);
  mem.set(off.mainInBattle, 0x00);
  assert.equal(monitor.isInActiveBattle(0x0008), false, 'Batalha encerrada com gBattleOutcome != 0 não é combate ativo');

  // Active battle: gBattleOutcome == 0 AND gMain.inBattle bit 0x02 set
  mem.set(off.battleOutcome, 0);
  mem.set(off.mainInBattle, 0x02);
  assert.equal(monitor.isInActiveBattle(0x0008), true, 'Combate ativo deve ser detectado');

  // Out-of-battle heal (e.g. Potion on map or Pokémon Center) must NOT trigger violation
  const violations = [];
  const onViolation = (msg) => violations.push(msg);
  monitor.auditBattleItems([{ pid: 1, speciesName: 'Treecko', hp: 5, maxHp: 20, heldItem: 0 }], false, onViolation, { currentRouteId: 101 });
  monitor.auditBattleItems([{ pid: 1, speciesName: 'Treecko', hp: 20, maxHp: 20, heldItem: 0 }], false, onViolation, { currentRouteId: 101 });
  assert.equal(violations.length, 0);

  // Full party heal (Pokémon Center / scripted event) even if inBattle stayed true must NOT trigger violation
  monitor.auditBattleItems(
    [
      { pid: 1, speciesName: 'Treecko', hp: 2, maxHp: 20, heldItem: 0 },
      { pid: 2, speciesName: 'Zigzagoon', hp: 0, maxHp: 18, heldItem: 0 }
    ],
    true,
    onViolation,
    { currentRouteId: 101 }
  );
  monitor.auditBattleItems(
    [
      { pid: 1, speciesName: 'Treecko', hp: 20, maxHp: 20, heldItem: 0 },
      { pid: 2, speciesName: 'Zigzagoon', hp: 18, maxHp: 18, heldItem: 0 }
    ],
    true,
    onViolation,
    { currentRouteId: 101 }
  );
  assert.equal(violations.length, 0);

  // Map transition inside audit must NOT trigger violation
  monitor.auditBattleItems([{ pid: 1, speciesName: 'Treecko', hp: 1, maxHp: 20, heldItem: 0 }], true, onViolation, { currentRouteId: 102 });
  monitor.auditBattleItems([{ pid: 1, speciesName: 'Treecko', hp: 20, maxHp: 20, heldItem: 0 }], true, onViolation, { currentRouteId: 103 });
  assert.equal(violations.length, 0);

  // Genuine single-mon mid-battle bag heal (+18 HP, no held item) MUST still trigger violation
  monitor.auditBattleItems([{ pid: 1, speciesName: 'Treecko', hp: 2, maxHp: 20, heldItem: 0 }], true, onViolation, { currentRouteId: 103 });
  monitor.auditBattleItems([{ pid: 1, speciesName: 'Treecko', hp: 20, maxHp: 20, heldItem: 0 }], true, onViolation, { currentRouteId: 103 });
  assert.equal(violations.length, 1);

  // Uninitialized 0xFF SaveBlock1 must return null from readStoryProgressFlags()
  const sb1 = 0x02025000;
  mem.set(off.sb1Ptr, sb1 & 0xff);
  mem.set(off.sb1Ptr + 1, (sb1 >>> 8) & 0xff);
  mem.set(off.sb1Ptr + 2, (sb1 >>> 16) & 0xff);
  mem.set(off.sb1Ptr + 3, (sb1 >>> 24) & 0xff);
  for (let i = 0; i < 0x100; i++) {
    mem.set(sb1 + off.gameFlagsOffset + i, 0xff);
  }
  assert.equal(monitor.readStoryProgressFlags(), null, 'SaveBlock1 preenchido com 0xFF (tela título) deve retornar null');
});

test('MgbaBridge Link Cable session lifecycle supports start, player switching, remote P2 input, and stop', () => {
  const files = new Map();
  const events = [];
  let active = 1;
  let running = false;

  const bridge = new MgbaBridge(null, {});
  bridge.mode = 'WASM';
  bridge.romLoaded = true;
  bridge.romName = 'Pokemon Quetzal.gba';
  bridge._lastRomBytes = new Uint8Array(0x400).fill(0x42);
  bridge._cleanRomBytes = new Uint8Array(bridge._lastRomBytes);
  bridge.module = {
    FS: {
      mkdirTree: () => {},
      mkdir: () => {},
      unlink: (p) => files.delete(p),
      writeFile: (p, data) => files.set(p, new Uint8Array(data)),
      readFile: (p) => {
        if (!files.has(p)) throw new Error('ENOENT');
        return files.get(p);
      },
      stat: (p) => {
        if (!files.has(p)) throw new Error('ENOENT');
        return { size: files.get(p).length };
      }
    },
    linkLocalStartSession: (cfg) => {
      events.push(['start', cfg.player1.savePath, cfg.player2.savePath]);
      running = true;
      active = 1;
      return true;
    },
    linkLocalSetActivePlayer: (p) => {
      active = p;
      events.push(['set', p]);
    },
    linkLocalGetStatus: () => ({ running, activePlayer: active }),
    linkLocalStopSession: () => {
      running = false;
      events.push(['stop']);
    },
    buttonPress: (btn) => events.push(['down', active, btn]),
    buttonUnpress: (btn) => events.push(['up', active, btn]),
    setVolume: () => {}
  };

  assert.equal(bridge.isLinkCableSupported(), true);
  const startRes = bridge.startLinkCableSession();
  assert.equal(startRes.started, true);
  assert.equal(bridge.linkCableActive, true);
  assert.equal(bridge.getLinkCableStatus().running, true);

  assert.equal(bridge.setLinkActivePlayer(2), true);
  assert.equal(bridge.linkActivePlayer, 2);
  bridge.pressGbaButton('B');
  bridge.releaseGbaButton('B');
  assert.equal(bridge.linkActivePlayer, 2);
  assert.equal(active, 2);
  assert.ok(events.some((e) => e[0] === 'down' && e[1] === 1 && e[2] === 'B'));
  assert.ok(events.some((e) => e[0] === 'up' && e[1] === 1 && e[2] === 'B'));

  // Switch back to P1 and send remote button to P2 (must temporarily switch to 2 then restore 1)
  assert.equal(bridge.setLinkActivePlayer(1), true);
  assert.equal(bridge.sendRemoteButtonToPlayer(2, 'A', 'down'), true);
  assert.equal(bridge.linkActivePlayer, 1);
  assert.equal(active, 1);
  assert.ok(events.some((e) => e[0] === 'down' && e[1] === 2 && e[2] === 'A'));

  assert.equal(bridge.stopLinkCableSession({ reloadSinglePlayer: false }), true);
  assert.equal(bridge.linkCableActive, false);
  assert.equal(running, false);
});





