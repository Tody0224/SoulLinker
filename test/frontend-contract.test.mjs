import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DEFAULT_KEYMAP, MgbaBridge } from '../public/js/emulator/mgba-bridge.js';
import { DEFAULT_NDS_KEYMAP, NdsBridge } from '../public/js/emulator/nds-bridge.js';
import { TouchGamepadController, resolveDpadDirections } from '../public/js/emulator/touch-gamepad.js';
import { SoulLinkSocketClient } from '../public/js/net/socket-client.js';

const require = createRequire(import.meta.url);
const { createRepository } = require('../db.js');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

test('HTML contract preserves all GBA, Nintendo DS, Lobby, and Mobile MyBoy! controls with zero Sandbox remnants and zero external CDN scripts', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app.js'), 'utf8');
  const serverJs = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

  // Zero Sandbox mode remnants
  for (const [label, src] of [
    ['index.html', html],
    ['app.js', appJs],
    ['server.js', serverJs]
  ]) {
    assert.equal(/sandbox/i.test(src), false, `${label} não deve conter resquícios do modo Sandbox`);
  }

  // Zero external CDN script/stylesheet tags that would break under COEP: require-corp
  assert.equal(/<(script|link)[^>]+https?:\/\//i.test(html), false, 'index.html não deve carregar scripts/CSS externos');

  // Required DOM IDs across Lobby, GBA, Nintendo DS, and Mobile MyBoy! UI
  const requiredIds = [
    'lobby-modal',
    'lobby-console-switch',
    'input-console',
    'input-game-version',
    'input-format',
    'join-room-form',
    'my-rooms-view',
    'my-rooms-list',
    'my-rooms-empty',
    'my-rooms-count-badge',
    'gba-shell',
    'gba-screen',
    'coop-overlay',
    'power-led',
    'rom-overlay',
    'select-rom-btn',
    'nds-shell',
    'nds-screen-top',
    'nds-screen-bottom',
    'nds-power-led',
    'nds-rom-overlay',
    'nds-loading-status',
    'select-nds-rom-btn',
    'nds-touch-ripple',
    'nds-layout-btn',
    'nds-pause-btn',
    'controls-modal',
    'keymap-grid',
    'toggle-left-btn',
    'toggle-right-btn',
    'routes-list',
    'right-panel-content',
    'mobile-menu-fab',
    'mobile-drawer-backdrop',
    'mobile-hide-chrome-btn',
    'close-left-drawer-btn',
    'close-right-drawer-btn',
    'touch-gamepad',
    'toggle-touch-pad-btn'
  ];

  for (const id of requiredIds) {
    assert.ok(html.includes(`id="${id}"`), `ID obrigatório ausente no HTML: #${id}`);
  }

  // Both consoles selectable in Lobby
  assert.ok(html.includes('data-console="gba"'));
  assert.ok(html.includes('data-console="nds"'));
  assert.ok(html.includes('data-lobby-mode="my-rooms"'));
  const socketJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'net', 'socket-client.js'), 'utf8');
  assert.ok(appJs.includes('LIST_MY_ROOMS'));
  assert.ok(appJs.includes('DELETE_ROOM'));
  assert.ok(appJs.includes('handleRoomDeleted'));
  assert.ok(socketJs.includes('ROOM_DELETED'));
  assert.ok(socketJs.includes('MY_ROOMS_LIST'));

  // All virtual touch buttons present
  for (const btn of ['L', 'R', 'X', 'Y', 'B', 'A', 'Select', 'Start']) {
    assert.ok(html.includes(`data-touch-btn="${btn}"`), `Botão virtual ausente: ${btn}`);
  }
  assert.ok(html.includes('data-touch-dpad'));
});

test('CSS contract has balanced braces and preserves Desktop, Nintendo DS dual-layout, and Mobile MyBoy! retractable rules', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'styles.css'), 'utf8');

  let depth = 0;
  for (const ch of css) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    assert.ok(depth >= 0, 'CSS possui chave "}" sobrando');
  }
  assert.equal(depth, 0, 'CSS possui bloco "{" sem fechar');

  assert.ok(css.includes('.nds-shell[data-layout="side-by-side"]'));
  assert.ok(css.includes('.rom-overlay.nds-rom-overlay'));
  assert.ok(css.includes('@media (max-width: 900px), (hover: none) and (pointer: coarse)'));
  assert.ok(css.includes('@media (max-height: 520px) and (orientation: landscape)'));
  assert.ok(css.includes('.mobile-menu-fab'));
  assert.ok(css.includes('.touch-gamepad'));
  assert.ok(css.includes('.ds-encounters-strip'));
  assert.ok(css.includes('.badge-stepper'));
  assert.ok(css.includes('.shader-control-group'));
  assert.ok(css.includes('.randomizer-live-card'));
  assert.ok(css.includes('--gba-cap'));
  assert.ok(css.includes('container-type: size'));
  assert.ok(css.includes('100cqh'));
  assert.ok(css.includes('.lobby-modal-card'));
  assert.ok(css.includes('.my-room-card'));
  assert.ok(css.includes('height: min(760px, 92dvh)'));
});

test('MgbaBridge and NdsBridge implement the unified ConsoleAdapter contract', () => {
  const requiredMethods = [
    'loadRomFile',
    'setVolume',
    'toggleMute',
    'setButtonMapping',
    'resetKeymap',
    'importSaveFile',
    'exportSaveFile',
    'pressButton',
    'releaseButton',
    'releaseSession',
    'dispose'
  ];

  for (const method of requiredMethods) {
    assert.equal(typeof MgbaBridge.prototype[method], 'function', `MgbaBridge.${method} ausente`);
    assert.equal(typeof NdsBridge.prototype[method], 'function', `NdsBridge.${method} ausente`);
  }

  assert.equal(DEFAULT_KEYMAP.A.code, 'KeyZ');
  assert.equal(DEFAULT_KEYMAP.B.code, 'KeyX');
  assert.equal(DEFAULT_KEYMAP.Start.code, 'Enter');
  assert.equal(DEFAULT_KEYMAP.Select.code, 'Backspace');
  assert.equal(DEFAULT_NDS_KEYMAP.A.code, 'KeyZ');
  assert.equal(DEFAULT_NDS_KEYMAP.B.code, 'KeyX');
  assert.equal(DEFAULT_NDS_KEYMAP.X.code, 'KeyC');
  assert.equal(DEFAULT_NDS_KEYMAP.Y.code, 'KeyV');
  assert.equal(DEFAULT_NDS_KEYMAP.Start.code, 'Enter');
  assert.equal(DEFAULT_NDS_KEYMAP.Select.code, 'Backspace');

  assert.equal(typeof SoulLinkSocketClient, 'function');
});

test('TouchGamepadController handles multi-touch button press/release, D-Pad thumb slide, releaseAll, and dispose', () => {
  const makeMockEl = (attrs = {}) => {
    const listeners = new Map();
    const classes = new Set();
    return {
      dataset: { ...attrs },
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c)
      },
      addEventListener: (ev, fn) => listeners.set(ev, fn),
      removeEventListener: (ev) => listeners.delete(ev),
      setPointerCapture: () => {},
      releasePointerCapture: () => {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 120 }),
      trigger(ev, payload) {
        listeners.get(ev)?.({ preventDefault() {}, currentTarget: this, ...payload });
      }
    };
  };

  const btnA = makeMockEl({ touchBtn: 'A' });
  const btnB = makeMockEl({ touchBtn: 'B' });
  const armUp = makeMockEl({ dpadArm: 'Up' });
  const armRight = makeMockEl({ dpadArm: 'Right' });
  const dpad = {
    ...makeMockEl({}),
    querySelector: (sel) => {
      if (sel === '[data-dpad-arm="Up"]') return armUp;
      if (sel === '[data-dpad-arm="Right"]') return armRight;
      return null;
    }
  };

  const root = {
    querySelectorAll: (sel) => {
      if (sel === '[data-touch-btn]') return [btnA, btnB];
      return [];
    },
    querySelector: (sel) => (sel === '[data-touch-dpad]' ? dpad : null)
  };

  const events = [];
  const prevWindow = globalThis.window;
  globalThis.window = {
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  try {
    const pad = new TouchGamepadController(root, {
      onPress: (b) => events.push(`+${b}`),
      onRelease: (b) => events.push(`-${b}`)
    });

    // Multi-touch: press A (pointer 1) and B (pointer 2) simultaneously
    btnA.trigger('pointerdown', { pointerId: 1 });
    btnB.trigger('pointerdown', { pointerId: 2 });
    assert.equal(btnA.classList.contains('pressed'), true);
    assert.equal(btnB.classList.contains('pressed'), true);
    assert.deepEqual(events, ['+A', '+B']);

    // Release B while A stays pressed
    btnB.trigger('pointerup', { pointerId: 2 });
    assert.equal(btnB.classList.contains('pressed'), false);
    assert.equal(btnA.classList.contains('pressed'), true);

    // D-Pad slide to Up-Right diagonal (pointer 3), then releaseAll
    dpad.trigger('pointerdown', { pointerId: 3, clientX: 105, clientY: 15 });
    assert.equal(armUp.classList.contains('pressed'), true);
    assert.equal(armRight.classList.contains('pressed'), true);

    pad.releaseAll();
    assert.equal(btnA.classList.contains('pressed'), false);
    assert.equal(armUp.classList.contains('pressed'), false);
    assert.equal(armRight.classList.contains('pressed'), false);

    pad.dispose();
  } finally {
    globalThis.window = prevWindow;
  }

  // Sanity check exported pure helper
  assert.deepEqual(resolveDpadDirections(0, -60, 60), ['Up']);
});

test('Local file repository fallback persists users and rooms atomically and prunes stale rooms', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soulinker-db-test-'));
  try {
    const repo = createRepository({ connectionString: '', dataDir: tmpDir });
    assert.equal(repo.mode, 'local');

    const user = await repo.createUser({
      username: 'Cynthia',
      usernameLower: 'cynthia',
      passwordHash: 'scrypt:salt:hash'
    });
    assert.equal(user.username, 'Cynthia');

    await assert.rejects(
      () => repo.createUser({ username: 'Cynthia', usernameLower: 'cynthia', passwordHash: 'scrypt:salt:hash' }),
      (err) => err && err.code === 'USER_EXISTS'
    );

    const foundByName = await repo.findUserByUsername('cynthia');
    assert.equal(foundByName?.id, user.id);
    const foundById = await repo.findUserById(user.id);
    assert.equal(foundById?.username, 'Cynthia');

    await repo.upsertRoom({
      id: 'UNOVA-LOCAL',
      roomKey: 'unova-local',
      format: 'coop2_story',
      gameVersion: 'bw',
      hostUserId: user.id,
      hostName: 'Cynthia',
      rules: { forceSetMode: true },
      players: [{ id: user.id, name: 'Cynthia', isHost: true }],
      routes: {},
      auditLog: []
    });

    const loaded = await repo.loadAllRooms(20);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].roomKey, 'unova-local');

    const prunedFresh = await repo.pruneInactiveRooms(24 * 60 * 60 * 1000);
    assert.equal(prunedFresh, 0);

    const deleted = await repo.deleteRoom('UNOVA-LOCAL');
    assert.equal(deleted, true);
    assert.equal((await repo.loadAllRooms(20)).length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
