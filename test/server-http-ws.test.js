const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const WebSocket = require('ws');
const serverApi = require('../server');

let baseUrl = '';
let wsUrl = '';

function httpRequest(reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}${reqPath}`, { headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks)
        });
      });
    });
    req.on('error', reject);
  });
}

function connectWs() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const queue = [];
    const waiters = [];

    ws.on('message', (raw) => {
      const parsed = JSON.parse(String(raw));
      if (waiters.length > 0) {
        const next = waiters.shift();
        next.resolve(parsed);
      } else {
        queue.push(parsed);
      }
    });

    ws.nextMessage = (predicate = () => true, timeoutMs = 4000) => {
      return new Promise((res, rej) => {
        const tryDrain = () => {
          while (queue.length > 0) {
            const msg = queue.shift();
            if (predicate(msg)) return res(msg);
          }
          return null;
        };
        if (tryDrain() !== null) return;

        const timer = setTimeout(() => {
          rej(new Error('Timed out waiting for WebSocket message'));
        }, timeoutMs);

        const waitNext = () => {
          waiters.push({
            resolve: (msg) => {
              if (predicate(msg)) {
                clearTimeout(timer);
                res(msg);
              } else {
                waitNext();
              }
            }
          });
        };
        waitNext();
      });
    };

    ws.sendJson = (obj) => ws.send(JSON.stringify(obj));

    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

test.before(async () => {
  await new Promise((resolve) => {
    serverApi.server.listen(0, '127.0.0.1', () => {
      const { port } = serverApi.server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      wsUrl = `ws://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  for (const client of serverApi.wss.clients) {
    try {
      client.terminate();
    } catch {}
  }
  await new Promise((resolve) => serverApi.server.close(resolve));
});

test('HTTP server serves COOP/COEP/CORP headers, health endpoint, WASM gzip, and blocks path traversal', async () => {
  const indexRes = await httpRequest('/');
  assert.equal(indexRes.statusCode, 200);
  assert.equal(indexRes.headers['cross-origin-opener-policy'], 'same-origin');
  assert.equal(indexRes.headers['cross-origin-embedder-policy'], 'require-corp');
  assert.equal(indexRes.headers['cross-origin-resource-policy'], 'cross-origin');
  assert.ok(indexRes.body.toString('utf8').includes('Soulinker'));

  const healthRes = await httpRequest('/api/health');
  assert.equal(healthRes.statusCode, 200);
  const health = JSON.parse(healthRes.body.toString('utf8'));
  assert.equal(health.ok, true);
  assert.equal(health.wasmCoreAvailable, true);
  assert.equal(health.ndsCoreAvailable, true);

  const gbaWasmRes = await httpRequest('/vendor/mgba/mgba.wasm', { 'Accept-Encoding': 'gzip' });
  assert.equal(gbaWasmRes.statusCode, 200);
  assert.equal(gbaWasmRes.headers['content-type'], 'application/wasm');
  assert.equal(gbaWasmRes.headers['content-encoding'], 'gzip');
  const gbaHeader = zlib.gunzipSync(gbaWasmRes.body).subarray(0, 4);
  assert.deepEqual(Array.from(gbaHeader), [0x00, 0x61, 0x73, 0x6d]); // \0asm

  const ndsWasmRes = await httpRequest('/vendor/nds/desmond.wasm', { 'Accept-Encoding': 'gzip' });
  assert.equal(ndsWasmRes.statusCode, 200);
  assert.equal(ndsWasmRes.headers['content-type'], 'application/wasm');
  assert.equal(ndsWasmRes.headers['content-encoding'], 'gzip');
  const ndsHeader = zlib.gunzipSync(ndsWasmRes.body).subarray(0, 4);
  assert.deepEqual(Array.from(ndsHeader), [0x00, 0x61, 0x73, 0x6d]);

  const traversal1 = await httpRequest('/..%2Fpackage.json');
  assert.ok(traversal1.statusCode === 403 || traversal1.statusCode === 404);
  assert.equal(traversal1.body.toString('utf8').includes('"dependencies"'), false);

  const traversal2 = await httpRequest('/../server.js');
  assert.ok(traversal2.statusCode === 403 || traversal2.statusCode === 404);

  const badSprite0 = await httpRequest('/api/sprite/0');
  assert.equal(badSprite0.statusCode, 404);
  assert.equal(badSprite0.headers['cross-origin-embedder-policy'], 'require-corp');
  assert.equal(badSprite0.headers['cross-origin-resource-policy'], 'cross-origin');

  const badSpriteHigh = await httpRequest('/api/sprite/999');
  assert.equal(badSpriteHigh.statusCode, 404);
  const badSpriteStr = await httpRequest('/api/sprite/pikachu');
  assert.equal(badSpriteStr.statusCode, 404);
});

test('WebSocket GBA Co-op: password protection, maxPlayers guard, RAM_SYNC, PLAYER_POS relay, and host-only UPDATE_RULES', async () => {
  const roomName = `ws-gba-coop-${Date.now()}`;
  const p1 = await connectWs();
  const p2 = await connectWs();
  const p3 = await connectWs();

  try {
    // Player 1 creates password-protected GBA Co-op room
    p1.sendJson({
      type: 'JOIN_ROOM',
      playerId: 'p1-gba',
      playerName: 'Brendan',
      roomId: roomName,
      console: 'gba',
      format: 'coop2_story',
      gameVersion: 'emerald',
      password: 'hoenn'
    });
    const r1 = await p1.nextMessage((m) => m.type === 'ROOM_STATE');
    assert.equal(r1.room.console, 'gba');
    assert.equal(r1.room.isCoop, true);
    assert.equal('passwordHash' in r1.room, false);
    assert.equal('teamRoutes' in r1.room, false);
    assert.equal(r1.room.players[0].isHost, true);

    // Player 2 rejected with wrong password
    p2.sendJson({
      type: 'JOIN_ROOM',
      playerId: 'p2-gba',
      playerName: 'May',
      roomId: roomName,
      password: 'wrong'
    });
    const errPwd = await p2.nextMessage((m) => m.type === 'ERROR');
    assert.match(errPwd.message, /Senha/i);

    // Player 2 joins with correct password
    p2.sendJson({
      type: 'JOIN_ROOM',
      playerId: 'p2-gba',
      playerName: 'May',
      roomId: roomName,
      password: 'hoenn'
    });
    const r2 = await p2.nextMessage((m) => m.type === 'ROOM_STATE');
    assert.equal(r2.room.players.length, 2);
    assert.equal(r2.room.players[1].isHost, false);

    // Player 3 rejected because coop2_story maxPlayers = 2
    p3.sendJson({
      type: 'JOIN_ROOM',
      playerId: 'p3-gba',
      playerName: 'Wally',
      roomId: roomName,
      password: 'hoenn'
    });
    const errFull = await p3.nextMessage((m) => m.type === 'ERROR');
    assert.match(errFull.message, /limite máximo/i);

    // Non-host UPDATE_RULES is ignored; Host UPDATE_RULES applies
    p2.sendJson({ type: 'UPDATE_RULES', rules: { dupesClause: false } });
    p1.sendJson({ type: 'UPDATE_RULES', rules: { noItemsInBattle: false } });
    const afterRules = await p1.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.rules.noItemsInBattle === false
    );
    assert.equal(afterRules.room.rules.dupesClause, true);

    // RAM_SYNC updates party & badges
    p1.sendJson({
      type: 'RAM_SYNC',
      party: [{ pid: 1, speciesId: 258, speciesName: 'Mudkip', nickname: 'Kip', routeId: 16, level: 8, hp: 25, maxHp: 25 }],
      badges: 1
    });
    const afterSync = await p1.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.players[0].badges === 1
    );
    assert.equal(afterSync.room.players[0].party.length, 1);

    // PLAYER_POS relays PARTNER_POS directly to Player 2
    p1.sendJson({
      type: 'PLAYER_POS',
      pose: { mapGroup: 0, mapNum: 16, routeId: 16, x: 10, y: 12, facing: 'up', moving: true, gender: 0, inBattle: false },
      badges: 1
    });
    const partnerPos = await p2.nextMessage((m) => m.type === 'PARTNER_POS');
    assert.equal(partnerPos.playerId, 'p1-gba');
    assert.equal(partnerPos.pose.routeId, 16);
    assert.equal(partnerPos.pose.facing, 'up');
  } finally {
    p1.close();
    p2.close();
    p3.close();
  }
});

test('WebSocket Competitive 2v2: team isolation and SWITCH_TEAM work cleanly', async () => {
  const roomName = `ws-comp-2v2-${Date.now()}`;
  const p1 = await connectWs();
  const p2 = await connectWs();

  try {
    p1.sendJson({
      type: 'JOIN_ROOM',
      playerId: 'c1',
      playerName: 'Red',
      roomId: roomName,
      console: 'gba',
      format: '2v2',
      gameVersion: 'firered',
      team: 'A'
    });
    const r1 = await p1.nextMessage((m) => m.type === 'ROOM_STATE');
    assert.equal(r1.room.isCoop, false);
    assert.equal(r1.room.players[0].team, 'A');
    assert.ok('A' in r1.room.teamRoutes && 'B' in r1.room.teamRoutes);

    p2.sendJson({
      type: 'JOIN_ROOM',
      playerId: 'c2',
      playerName: 'Blue',
      roomId: roomName,
      team: 'A'
    });
    await p2.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.players.length === 2);

    p2.sendJson({ type: 'SWITCH_TEAM', team: 'B' });
    const afterSwitch = await p2.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.players.find((p) => p.id === 'c2')?.team === 'B'
    );
    assert.equal(afterSwitch.room.players.find((p) => p.id === 'c2').team, 'B');
  } finally {
    p1.close();
    p2.close();
  }
});

test('WebSocket Nintendo DS Soul Link lifecycle: capture, link, dupes clause, nickname sync, permadeath release, failed route, and badges', async () => {
  const roomName = `ws-nds-unova-${Date.now()}`;
  const p1 = await connectWs();
  const p2 = await connectWs();

  try {
    p1.sendJson({
      type: 'JOIN_ROOM',
      playerId: 'nds-1',
      playerName: 'Hilbert',
      roomId: roomName,
      console: 'nds',
      format: 'coop2_story',
      gameVersion: 'b2w2'
    });
    const s1 = await p1.nextMessage((m) => m.type === 'ROOM_STATE');
    assert.equal(s1.room.console, 'nds');
    assert.equal(s1.room.gameVersion, 'b2w2');

    p2.sendJson({
      type: 'JOIN_ROOM',
      playerId: 'nds-2',
      playerName: 'Hilda',
      roomId: roomName
    });
    await p2.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.players.length === 2);

    // 1. P1 captures Snivy on Route 5001 -> PARTIAL
    p1.sendJson({
      type: 'ROUTE_ENCOUNTER',
      routeId: 5001,
      routeName: 'Aspertia City (Inicial)',
      status: 'CAPTURED',
      pokemon: { pid: 101, speciesId: 495, speciesName: 'Snivy', nickname: 'Folha', routeId: 5001, level: 5, hp: 20, maxHp: 20 }
    });
    const afterCap1 = await p1.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.routes['5001']?.linkStatus === 'PARTIAL'
    );
    assert.equal(afterCap1.room.routes['5001'].syncedNickname, 'Folha');

    // 2. P1 tries capturing again on same route -> 1st Encounter Only ERROR
    p1.sendJson({
      type: 'ROUTE_ENCOUNTER',
      routeId: 5001,
      routeName: 'Aspertia City (Inicial)',
      status: 'CAPTURED',
      pokemon: { pid: 102, speciesId: 498, speciesName: 'Tepig', nickname: 'Braseiro', routeId: 5001, level: 5, hp: 20, maxHp: 20 }
    });
    const errFirst = await p1.nextMessage((m) => m.type === 'ERROR');
    assert.match(errFirst.message, /1º Encontro/i);

    // 3. P2 captures Tepig on Route 5001 -> LINKED + ENFORCE_NICKNAME("Folha")
    p2.sendJson({
      type: 'ROUTE_ENCOUNTER',
      routeId: 5001,
      routeName: 'Aspertia City (Inicial)',
      status: 'CAPTURED',
      pokemon: { pid: 201, speciesId: 498, speciesName: 'Tepig', nickname: 'Chama', routeId: 5001, level: 5, hp: 20, maxHp: 20 }
    });
    const enforce1 = await p2.nextMessage((m) => m.type === 'ENFORCE_NICKNAME');
    assert.equal(enforce1.nickname, 'Folha');
    const afterLink = await p1.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.routes['5001']?.linkStatus === 'LINKED'
    );
    assert.equal(afterLink.room.routes['5001'].members['nds-2'].pokemon.nickname, 'Folha');

    // 4. Dupes Clause blocks duplicate Snivy (495) on Route 5002
    p1.sendJson({
      type: 'ROUTE_ENCOUNTER',
      routeId: 5002,
      routeName: 'Route 19',
      status: 'CAPTURED',
      pokemon: { pid: 103, speciesId: 495, speciesName: 'Snivy', nickname: 'Outro', routeId: 5002, level: 3, hp: 15, maxHp: 15 }
    });
    const dupeAlert = await p1.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.event?.type === 'VIOLATION_ALERT'
    );
    assert.match(dupeAlert.event.detail, /Dupes Clause/i);
    assert.equal(dupeAlert.room.routes['5002'], undefined);

    // 5. NICKNAME_SET updates BOTH partners and emits ENFORCE_NICKNAME
    p1.sendJson({ type: 'NICKNAME_SET', routeId: 5001, nickname: 'Serperior' });
    const enforce2 = await p2.nextMessage((m) => m.type === 'ENFORCE_NICKNAME' && m.nickname === 'Serperior');
    assert.equal(enforce2.nickname, 'Serperior');
    const afterNick = await p1.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.routes['5001']?.syncedNickname === 'Serperior'
    );
    assert.equal(afterNick.room.routes['5001'].members['nds-1'].pokemon.nickname, 'Serperior');
    assert.equal(afterNick.room.routes['5001'].members['nds-2'].pokemon.nickname, 'Serperior');

    // 6. Permadeath: POKEMON_FAINTED -> MANDATORY_RELEASE -> both POKEMON_RELEASED -> RELEASED
    p1.sendJson({
      type: 'POKEMON_FAINTED',
      routeId: 5001,
      pid: 101,
      speciesName: 'Snivy',
      nickname: 'Serperior'
    });
    const relCmd1 = await p1.nextMessage((m) => m.type === 'MANDATORY_RELEASE');
    const relCmd2 = await p2.nextMessage((m) => m.type === 'MANDATORY_RELEASE');
    assert.equal(relCmd1.routeId, 5001);
    assert.equal(relCmd2.causedBy, 'Hilbert');

    p1.sendJson({ type: 'POKEMON_RELEASED', routeId: 5001, speciesName: 'Snivy', nickname: 'Serperior' });
    const afterRel1 = await p1.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.routes['5001']?.members['nds-1']?.released === true
    );
    assert.equal(afterRel1.room.routes['5001'].linkStatus, 'DEAD_PENDING_RELEASE');

    p2.sendJson({ type: 'POKEMON_RELEASED', routeId: 5001, speciesName: 'Tepig', nickname: 'Serperior' });
    const afterRel2 = await p2.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.routes['5001']?.linkStatus === 'RELEASED'
    );
    assert.equal(afterRel2.room.routes['5001'].linkStatus, 'RELEASED');

    // 7. FAILED encounter marks route FAILED
    p1.sendJson({
      type: 'ROUTE_ENCOUNTER',
      routeId: 5002,
      routeName: 'Route 19',
      status: 'FAILED',
      pokemon: null
    });
    const afterFail = await p1.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.routes['5002']?.linkStatus === 'FAILED'
    );
    assert.equal(afterFail.room.routes['5002'].linkStatus, 'FAILED');

    // 8. UPDATE_BADGES clamps 0..8 and broadcasts
    p1.sendJson({ type: 'UPDATE_BADGES', badges: 12 });
    const afterBadges = await p1.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.players.find((p) => p.id === 'nds-1')?.badges === 8
    );
    assert.equal(afterBadges.room.players.find((p) => p.id === 'nds-1').badges, 8);
  } finally {
    p1.close();
    p2.close();
  }
});

test('WebSocket 3-mode rooms: Create fixes console and code, Join requires existing code, Edit is host-only', async () => {
  const host = await connectWs();
  const guest = await connectWs();

  try {
    // 1. Join nonexistent room with mode:'join' must fail with ROOM_NOT_FOUND
    guest.sendJson({
      type: 'JOIN_ROOM',
      mode: 'join',
      playerId: 'guest-miss',
      playerName: 'N',
      roomId: 'UNV-ZZZZ-ZZZZ'
    });
    const missErr = await guest.nextMessage((m) => m.type === 'ERROR');
    assert.equal(missErr.code, 'ROOM_NOT_FOUND');

    // 2. Create DS room with mode:'create' fixes console, cartridge, password, randomizer, and generates code
    host.sendJson({
      type: 'JOIN_ROOM',
      mode: 'create',
      playerId: 'host-3m',
      playerName: 'Nate',
      roomId: '',
      console: 'nds',
      gameVersion: 'b2w2',
      format: 'coop2_story',
      password: 'segredo',
      randomizer: { enabled: true, seed: 'B2W-INIT9', wildEncounters: true, banLegendaries: true }
    });
    const createdState = await host.nextMessage((m) => m.type === 'ROOM_STATE');
    const code = createdState.room.roomCode;
    assert.match(code, /^B2W-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal(createdState.room.console, 'nds');
    assert.equal(createdState.room.hasPassword, true);
    assert.equal(createdState.room.randomizer.enabled, true);
    assert.equal(createdState.room.randomizer.seed, 'B2W-INIT9');

    // 3. Guest joins using lowercase code and correct password (no console override allowed)
    guest.sendJson({
      type: 'JOIN_ROOM',
      mode: 'join',
      playerId: 'guest-3m',
      playerName: 'Rosa',
      roomId: code.toLowerCase(),
      password: 'segredo',
      console: 'gba'
    });
    const joinedState = await guest.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.players.length === 2);
    assert.equal(joinedState.room.console, 'nds');
    assert.equal(joinedState.room.gameVersion, 'b2w2');
    assert.equal(joinedState.room.roomCode, code);

    // 4. Non-host UPDATE_ROOM is rejected with NOT_HOST
    guest.sendJson({
      type: 'UPDATE_ROOM',
      rules: { forceSetMode: false }
    });
    const notHostErr = await guest.nextMessage((m) => m.type === 'ERROR');
    assert.equal(notHostErr.code, 'NOT_HOST');

    // 5. Guest UPDATE_RANDOMIZER is rejected with NOT_HOST, while host can edit Randomizer live
    guest.sendJson({
      type: 'UPDATE_RANDOMIZER',
      randomizer: { enabled: false, seed: 'HACKED' }
    });
    const guestRandErr = await guest.nextMessage((m) => m.type === 'ERROR');
    assert.equal(guestRandErr.code, 'NOT_HOST');

    host.sendJson({
      type: 'UPDATE_RANDOMIZER',
      randomizer: { enabled: true, seed: 'B2W-LIVE2', banLegendaries: false }
    });
    const liveRandUpdated = await host.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.event?.kind === 'RANDOMIZER_UPDATED'
    );
    assert.equal(liveRandUpdated.room.randomizer.enabled, true);
    assert.equal(liveRandUpdated.room.randomizer.seed, 'B2W-LIVE2');
    assert.equal(liveRandUpdated.room.randomizer.banLegendaries, false);
    assert.equal(liveRandUpdated.room.rules.resetSaveOnDefeat, false);

    // 6. Host UPDATE_ROOM updates rules (including resetSaveOnDefeat), randomizer, and removes password while keeping console/code locked
    host.sendJson({
      type: 'UPDATE_ROOM',
      console: 'gba',
      gameVersion: 'emerald',
      rules: { dupesClause: false, resetSaveOnDefeat: true },
      randomizer: { enabled: false, seed: 'B2W-EDIT1' },
      removePassword: true
    });
    const edited = await host.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.event?.kind === 'ROOM_UPDATED'
    );
    assert.equal(edited.room.console, 'nds');
    assert.equal(edited.room.gameVersion, 'b2w2');
    assert.equal(edited.room.roomCode, code);
    assert.equal(edited.room.rules.dupesClause, false);
    assert.equal(edited.room.rules.resetSaveOnDefeat, true);
    assert.equal(edited.room.randomizer.enabled, false);
    assert.equal(edited.room.randomizer.seed, 'B2W-EDIT1');
    assert.equal(edited.room.hasPassword, false);

    // 7. BATTLE_DEFEAT broadcasts alert and logs automatic save reset when enabled
    host.sendJson({ type: 'BATTLE_DEFEAT', routeName: 'Route 19' });
    const defeatState = await guest.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.event?.type === 'BATTLE_DEFEAT_ALERT'
    );
    assert.equal(defeatState.event.resetSave, true);
    assert.equal(defeatState.event.playerName, 'Nate');
    assert.match(defeatState.room.auditLog[0].message, /Save resetado automaticamente/i);
  } finally {
    host.close();
    guest.close();
  }
});

test('WebSocket autoRelease rule automatically releases both player and partner on faint', async () => {
  const p1 = await connectWs();
  const p2 = await connectWs();
  try {
    p1.sendJson({
      type: 'JOIN_ROOM',
      mode: 'create',
      playerId: 'ar-1',
      playerName: 'May',
      console: 'gba',
      gameVersion: 'emerald',
      format: 'coop_duo',
      rules: { permadeathSyncRelease: true, autoRelease: true }
    });
    const created = await p1.nextMessage((m) => m.type === 'ROOM_STATE');
    assert.equal(created.room.rules.autoRelease, true);
    const code = created.room.roomCode;

    p2.sendJson({
      type: 'JOIN_ROOM',
      mode: 'join',
      playerId: 'ar-2',
      playerName: 'Brendan',
      roomId: code
    });
    await p2.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.players.length === 2);

    p1.sendJson({
      type: 'ROUTE_ENCOUNTER',
      routeId: 16,
      routeName: 'Route 101',
      status: 'CAPTURED',
      pokemon: { pid: 11, speciesId: 252, speciesName: 'Treecko', nickname: 'Gecko', hp: 20, maxHp: 20 }
    });
    await p1.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.routes['16']?.linkStatus === 'PARTIAL');

    p2.sendJson({
      type: 'ROUTE_ENCOUNTER',
      routeId: 16,
      routeName: 'Route 101',
      status: 'CAPTURED',
      pokemon: { pid: 22, speciesId: 255, speciesName: 'Torchic', nickname: 'Blaze', hp: 20, maxHp: 20 }
    });
    await p2.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.routes['16']?.linkStatus === 'LINKED');

    p1.sendJson({
      type: 'POKEMON_FAINTED',
      routeId: 16,
      pid: 11,
      speciesName: 'Treecko',
      nickname: 'Gecko'
    });

    const cmd1 = await p1.nextMessage((m) => m.type === 'MANDATORY_RELEASE');
    const cmd2 = await p2.nextMessage((m) => m.type === 'MANDATORY_RELEASE');
    assert.equal(cmd1.autoRelease, true);
    assert.equal(cmd1.originPlayerId, 'ar-1');
    assert.equal(cmd1.pid, 11);
    assert.equal(cmd2.autoRelease, true);
    assert.equal(cmd2.originPlayerId, 'ar-1');

    const afterAuto = await p2.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.routes['16']?.linkStatus === 'RELEASED'
    );
    assert.equal(afterAuto.room.routes['16'].members['ar-1'].released, true);
    assert.equal(afterAuto.room.routes['16'].members['ar-2'].released, true);
  } finally {
    p1.close();
    p2.close();
  }
});

test('WebSocket Minhas Salas: LIST_MY_ROOMS lists only creator rooms and DELETE_ROOM is creator-only with ROOM_DELETED broadcast', async () => {
  const creator = await connectWs();
  const peer = await connectWs();
  const other = await connectWs();

  try {
    // Creator creates 2 rooms (one GBA password-protected, one DS)
    creator.sendJson({
      type: 'JOIN_ROOM',
      mode: 'create',
      playerId: 'creator-1',
      playerName: 'Red',
      console: 'gba',
      gameVersion: 'firered',
      format: 'coop2_story',
      password: 'kanto'
    });
    const r1State = await creator.nextMessage((m) => m.type === 'ROOM_STATE');
    const code1 = r1State.room.roomCode;

    // Wait for automatic MY_ROOMS_LIST after join
    const list1 = await creator.nextMessage((m) => m.type === 'MY_ROOMS_LIST');
    assert.equal(list1.rooms.length, 1);
    assert.equal(list1.rooms[0].roomCode, code1);
    assert.equal(list1.rooms[0].hasPassword, true);
    assert.equal('passwordHash' in list1.rooms[0], false);

    // Other creator creates a separate room
    other.sendJson({
      type: 'JOIN_ROOM',
      mode: 'create',
      playerId: 'other-1',
      playerName: 'Blue',
      console: 'gba',
      gameVersion: 'emerald',
      format: 'coop2_story'
    });
    const otherState = await other.nextMessage((m) => m.type === 'ROOM_STATE');
    const otherCode = otherState.room.roomCode;

    // Creator creates a second room (also switches creator out of code1)
    creator.sendJson({
      type: 'JOIN_ROOM',
      mode: 'create',
      playerId: 'creator-1',
      playerName: 'Red',
      console: 'nds',
      gameVersion: 'bw',
      format: 'coop2_story'
    });
    const r2State = await creator.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.roomCode !== code1);
    const code2 = r2State.room.roomCode;

    // Explicit LIST_MY_ROOMS returns only creator-1 rooms (2), excluding other-1 room
    creator.sendJson({ type: 'LIST_MY_ROOMS', playerId: 'creator-1' });
    const myList = await creator.nextMessage((m) => m.type === 'MY_ROOMS_LIST' && m.rooms.length === 2);
    const myCodes = myList.rooms.map((r) => r.roomCode).sort();
    assert.deepEqual(myCodes, [code1, code2].sort());
    assert.equal(myList.rooms.some((r) => r.roomCode === otherCode), false);

    // Peer joins code2
    peer.sendJson({
      type: 'JOIN_ROOM',
      mode: 'join',
      playerId: 'peer-2',
      playerName: 'Leaf',
      roomId: code2
    });
    await peer.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.players.length === 2);

    // Peer (not creator) cannot delete code2
    peer.sendJson({ type: 'DELETE_ROOM', playerId: 'peer-2', roomCode: code2 });
    const notHostErr = await peer.nextMessage((m) => m.type === 'ERROR');
    assert.equal(notHostErr.code, 'NOT_HOST');

    // Creator can re-enter password-protected code1 using creator playerId without re-entering password
    creator.sendJson({
      type: 'JOIN_ROOM',
      mode: 'join',
      playerId: 'creator-1',
      playerName: 'Red',
      roomId: code1,
      password: ''
    });
    const rejoined = await creator.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.roomCode === code1);
    assert.equal(rejoined.room.roomCode, code1);

    // Creator deletes code2 (which peer is currently inside) -> peer gets ROOM_DELETED, creator gets updated MY_ROOMS_LIST
    creator.sendJson({ type: 'DELETE_ROOM', playerId: 'creator-1', roomCode: code2 });
    const peerDeleted = await peer.nextMessage((m) => m.type === 'ROOM_DELETED');
    assert.equal(peerDeleted.roomCode, code2);
    const afterDelList = await creator.nextMessage((m) => m.type === 'MY_ROOMS_LIST' && m.rooms.length === 1);
    assert.equal(afterDelList.rooms[0].roomCode, code1);
    assert.equal(serverApi.findRoomByCodeOrId(code2), null);

    // Creator deletes their remaining active room code1
    creator.sendJson({ type: 'DELETE_ROOM', playerId: 'creator-1', roomCode: code1 });
    const selfDeleted = await creator.nextMessage((m) => m.type === 'ROOM_DELETED');
    assert.equal(selfDeleted.roomCode, code1);
    const emptyList = await creator.nextMessage((m) => m.type === 'MY_ROOMS_LIST' && m.rooms.length === 0);
    assert.equal(emptyList.rooms.length, 0);
    assert.equal(serverApi.findRoomByCodeOrId(code1), null);
  } finally {
    creator.close();
    peer.close();
    other.close();
  }
});

test('WebSocket Story Co-op (coop2_story): shared-save stream relay, remote input/touch, control handoff, and double battle state', async () => {
  const host = await connectWs();
  const guest = await connectWs();

  try {
    host.sendJson({
      type: 'JOIN_ROOM',
      mode: 'create',
      playerId: 'sc-host',
      playerName: 'Lucas',
      console: 'nds',
      gameVersion: 'b2w2',
      format: 'coop2_story'
    });
    const created = await host.nextMessage((m) => m.type === 'ROOM_STATE');
    assert.equal(created.room.storyCoop.sharedSave, true);
    assert.equal(created.room.storyCoop.controlMode, 'shared');
    assert.equal(created.room.storyCoop.activeControllerId, 'sc-host');
    const code = created.room.roomCode;

    guest.sendJson({
      type: 'JOIN_ROOM',
      mode: 'join',
      playerId: 'sc-guest',
      playerName: 'Dawn',
      roomId: code
    });
    await guest.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.players.length === 2);

    // 1. Host streams a frame -> Guest receives COOP_FRAME
    host.sendJson({
      type: 'COOP_STREAM_FRAME',
      console: 'nds',
      frame: 'data:image/jpeg;base64,AAAA',
      bottomFrame: 'data:image/jpeg;base64,BBBB',
      seq: 1
    });
    const frameMsg = await guest.nextMessage((m) => m.type === 'COOP_FRAME');
    assert.equal(frameMsg.frame, 'data:image/jpeg;base64,AAAA');
    assert.equal(frameMsg.bottomFrame, 'data:image/jpeg;base64,BBBB');
    assert.equal(frameMsg.console, 'nds');

    // 2. Shared mode: Guest input and clamped DS touch relay to Host
    guest.sendJson({ type: 'COOP_INPUT', button: 'A', state: 'down' });
    const remoteIn = await host.nextMessage((m) => m.type === 'COOP_REMOTE_INPUT');
    assert.equal(remoteIn.button, 'A');
    assert.equal(remoteIn.state, 'down');
    assert.equal(remoteIn.fromPlayerId, 'sc-guest');

    guest.sendJson({ type: 'COOP_TOUCH', action: 'down', x: 999, y: -15 });
    const remoteTouch = await host.nextMessage((m) => m.type === 'COOP_REMOTE_TOUCH');
    assert.equal(remoteTouch.action, 'down');
    assert.equal(remoteTouch.x, 255);
    assert.equal(remoteTouch.y, 0);

    // 3. Turn mode with Host active: Host gets COOP_RELEASE_ALL and Guest inputs are blocked
    host.sendJson({ type: 'COOP_SET_CONTROL', controlMode: 'turn', activeControllerId: 'sc-host' });
    const relAll1 = await host.nextMessage((m) => m.type === 'COOP_RELEASE_ALL');
    assert.equal(relAll1.type, 'COOP_RELEASE_ALL');
    const turnStateHost = await guest.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.storyCoop?.controlMode === 'turn' && m.room.storyCoop?.activeControllerId === 'sc-host'
    );
    assert.equal(turnStateHost.room.storyCoop.controlMode, 'turn');

    // Guest input while Host owns turn must be ignored; send COOP_BATTLE_STATE right after so we verify state update
    guest.sendJson({ type: 'COOP_INPUT', button: 'B', state: 'down' });
    host.sendJson({ type: 'COOP_BATTLE_STATE', doubleBattleActive: true, doubleBattlesPatched: 185 });
    const battleState = await host.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.storyCoop?.doubleBattleActive === true
    );
    assert.equal(battleState.room.storyCoop.doubleBattlesPatched, 185);

    // 4. Host hands turn to Guest -> Guest input now relays cleanly
    host.sendJson({ type: 'COOP_SET_CONTROL', controlMode: 'turn', activeControllerId: 'sc-guest' });
    await guest.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.room.storyCoop?.activeControllerId === 'sc-guest'
    );
    guest.sendJson({ type: 'COOP_INPUT', button: 'Start', state: 'down' });
    const remoteStart = await host.nextMessage((m) => m.type === 'COOP_REMOTE_INPUT' && m.button === 'Start');
    assert.equal(remoteStart.state, 'down');

    // 5. Host stops stream -> Guest receives COOP_STREAM_ENDED
    host.sendJson({ type: 'COOP_STREAM_STOP' });
    const ended = await guest.nextMessage((m) => m.type === 'COOP_STREAM_ENDED');
    assert.equal(ended.type, 'COOP_STREAM_ENDED');
  } finally {
    host.close();
    guest.close();
  }
});

test('WebSocket GBA Quetzal Cabo Link relay and RESET_RUN_RECORDS clear routes, party, badges, and progressSync', async () => {
  const host = await connectWs();
  const guest = await connectWs();
  try {
    host.sendJson({
      type: 'JOIN_ROOM',
      mode: 'create',
      playerId: 'qz-host',
      playerName: 'Ash',
      roomName: 'Quetzal Sala',
      console: 'gba',
      format: 'coop2_story',
      gameVersion: 'emerald',
      rules: {}
    });
    const hostJoined = await host.nextMessage((m) => m.type === 'ROOM_STATE');
    const code = hostJoined.room.roomCode;

    guest.sendJson({
      type: 'JOIN_ROOM',
      mode: 'join',
      playerId: 'qz-guest',
      playerName: 'Misty',
      roomId: code
    });
    await guest.nextMessage((m) => m.type === 'ROOM_STATE');

    // Host populates a captured route and party
    host.sendJson({
      type: 'ROUTE_ENCOUNTER',
      routeId: 101,
      routeName: 'Route 101',
      status: 'CAPTURED',
      pokemon: { pid: 1001, speciesId: 277, speciesName: 'Treecko', nickname: 'JELEIA', level: 5, hp: 19, maxHp: 19 }
    });
    host.sendJson({
      type: 'RAM_SYNC',
      badges: 2,
      party: [{ pid: 1001, speciesId: 277, speciesName: 'Treecko', nickname: 'JELEIA', level: 5, hp: 19, maxHp: 19 }]
    });
    await host.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.routes?.['101'] && m.room.players.find((p) => p.id === 'qz-host')?.badges === 2);

    // Host enables Cabo Link and guest sends remote P2 input -> Host receives COOP_LINK_REMOTE_INPUT
    host.sendJson({ type: 'COOP_LINK_STATE', active: true, activePlayer: 1, romTitle: 'Pokémon Quetzal' });
    const linkState = await guest.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.event?.kind === 'LINK_CABLE_UPDATED'
    );
    assert.equal(linkState.room.storyCoop.linkCable.active, true);
    assert.equal(linkState.room.storyCoop.linkCable.romTitle, 'Pokémon Quetzal');

    // Host streams GBA frame while Cabo Link is active -> Guest receives COOP_FRAME
    host.sendJson({
      type: 'COOP_STREAM_FRAME',
      console: 'gba',
      frame: 'data:image/jpeg;base64,QUETZALP1',
      seq: 1
    });
    const gbaFrame = await guest.nextMessage((m) => m.type === 'COOP_FRAME');
    assert.equal(gbaFrame.console, 'gba');
    assert.equal(gbaFrame.frame, 'data:image/jpeg;base64,QUETZALP1');

    // Guest can switch active viewport to Tela P2
    guest.sendJson({ type: 'COOP_LINK_STATE', activePlayer: 2 });
    const viewSwitched = await host.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.event?.kind === 'LINK_CABLE_UPDATED' && m.room.storyCoop?.linkCable?.activePlayer === 2
    );
    assert.equal(viewSwitched.room.storyCoop.linkCable.activePlayer, 2);

    guest.sendJson({ type: 'COOP_LINK_INPUT', button: 'A', state: 'down' });
    const remoteBtn = await host.nextMessage((m) => m.type === 'COOP_LINK_REMOTE_INPUT');
    assert.equal(remoteBtn.button, 'A');
    assert.equal(remoteBtn.state, 'down');
    assert.equal(remoteBtn.fromPlayerId, 'qz-guest');

    // Host stops Cabo Link -> Guest receives COOP_STREAM_ENDED and Host receives COOP_RELEASE_ALL
    host.sendJson({ type: 'COOP_LINK_STATE', active: false, activePlayer: 1 });
    const releaseAll = await host.nextMessage((m) => m.type === 'COOP_RELEASE_ALL');
    assert.equal(releaseAll.type, 'COOP_RELEASE_ALL');
    const linkStopped = await guest.nextMessage((m) => m.type === 'COOP_STREAM_ENDED');
    assert.equal(linkStopped.type, 'COOP_STREAM_ENDED');

    // Re-enable Cabo Link and verify Guest disconnect releases held P2 keys on Host
    host.sendJson({ type: 'COOP_LINK_STATE', active: true, activePlayer: 1 });
    await guest.nextMessage((m) => m.type === 'ROOM_STATE' && m.room.storyCoop?.linkCable?.active === true);
    guest.close();
    const guestDropRelease = await host.nextMessage((m) => m.type === 'COOP_RELEASE_ALL');
    assert.equal(guestDropRelease.type, 'COOP_RELEASE_ALL');

    // Host erases save -> RESET_RUN_RECORDS wipes routes, party, badges, and progressSync
    host.sendJson({ type: 'RESET_RUN_RECORDS', clearGroup: true, reason: 'save_erased' });
    const resetMsg = await host.nextMessage(
      (m) => m.type === 'ROOM_STATE' && m.event?.kind === 'RUN_RECORDS_RESET'
    );
    assert.deepEqual(resetMsg.room.routes, {});
    assert.equal(resetMsg.room.players.find((p) => p.id === 'qz-host')?.badges, 0);
    assert.deepEqual(resetMsg.room.players.find((p) => p.id === 'qz-host')?.party, []);
    assert.equal(resetMsg.room.storyCoop.progressSync.defeatedTrainersCount, 0);
    assert.equal(resetMsg.room.storyCoop.progressSync.badgeCount, 0);
  } finally {
    host.close();
    guest.close();
  }
});
