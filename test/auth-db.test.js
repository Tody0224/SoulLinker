const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateUsername,
  validatePassword,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
  parseCookies
} = require('../auth');
const { createRepository } = require('../db');

test('validateUsername and validatePassword enforce bounds cleanly', () => {
  assert.equal(validateUsername('ab').ok, false);
  assert.equal(validateUsername('bad user!').ok, false);
  assert.deepEqual(validateUsername('Red_Hoenn'), {
    ok: true,
    username: 'Red_Hoenn',
    usernameLower: 'red_hoenn'
  });

  assert.equal(validatePassword('123').ok, false);
  assert.equal(validatePassword('1234').ok, true);
});

test('hashPassword uses salted scrypt and verifyPassword rejects wrong passwords', () => {
  const hash1 = hashPassword('emerald123');
  const hash2 = hashPassword('emerald123');
  assert.ok(hash1.startsWith('scrypt:'));
  assert.notEqual(hash1, hash2);

  assert.equal(verifyPassword('emerald123', hash1), true);
  assert.equal(verifyPassword('wrongpass', hash1), false);
  assert.equal(verifyPassword('emerald123', 'corrupted'), false);
});

test('signSessionToken and verifySessionToken reject tampered tokens', () => {
  const secret = 'test-secret-0123456789abcdef0123456789';
  const token = signSessionToken({ id: 'usr_123', username: 'May_Hoenn' }, secret);
  const verified = verifySessionToken(token, secret);
  assert.deepEqual(verified, { id: 'usr_123', username: 'May_Hoenn' });

  const tampered = token.slice(0, -3) + 'xyz';
  assert.equal(verifySessionToken(tampered, secret), null);
  assert.equal(verifySessionToken(token, 'other-secret-0123456789abcdef'), null);
});

test('parseCookies extracts session cookie safely', () => {
  const parsed = parseCookies('foo=bar; sl_session=abc%2Edef; theme=dark');
  assert.equal(parsed.sl_session, 'abc.def');
  assert.equal(parsed.theme, 'dark');
});

test('PostgreSQL repository issues parameterized queries for users, rooms, and host ownership', async () => {
  const queries = [];
  const fakePool = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('INSERT INTO users')) {
        return {
          rows: [{
            id: params[0],
            username: params[1],
            username_lower: params[2],
            created_at: '2026-12-15T00:00:00.000Z'
          }]
        };
      }
      if (sql.includes('SELECT id, room_key')) {
        return {
          rows: [{
            id: 'SOUL-TEST',
            room_key: 'soul-test',
            format: '2v2',
            game_version: 'emerald',
            host_user_id: 'usr_host_1',
            host_name: 'Brendan',
            password_hash: null,
            rules: { forceSetMode: true },
            players: [{ id: 'usr_host_1', name: 'Brendan', team: 'A', isHost: true }],
            team_routes: { A: {}, B: {} },
            audit_log: [],
            updated_at: '2026-12-15T00:00:00.000Z'
          }]
        };
      }
      return { rows: [] };
    }
  };

  const repo = createRepository({
    connectionString: 'postgresql://user:pass@ep-fake.neon.tech/neondb?sslmode=require',
    pool: fakePool
  });
  assert.equal(repo.mode, 'postgres');

  const user = await repo.createUser({
    username: 'Brendan',
    usernameLower: 'brendan',
    passwordHash: 'scrypt:abc:def'
  });
  assert.equal(user.username, 'Brendan');

  const insertUserCall = queries.find((q) => q.sql.includes('INSERT INTO users'));
  assert.ok(insertUserCall);
  assert.deepEqual(insertUserCall.params.slice(1), ['Brendan', 'brendan', 'scrypt:abc:def']);

  await repo.upsertRoom({
    id: 'SOUL-TEST',
    roomKey: 'soul-test',
    format: '2v2',
    gameVersion: 'emerald',
    hostUserId: user.id,
    hostName: 'Brendan',
    passwordHash: null,
    rules: { forceSetMode: true },
    players: [{ id: user.id, name: 'Brendan', team: 'A', isHost: true }],
    teamRoutes: { A: {}, B: {} },
    auditLog: []
  });

  const upsertRoomCall = queries.find((q) => q.sql.includes('INSERT INTO rooms'));
  assert.ok(upsertRoomCall);
  assert.equal(upsertRoomCall.params[4], user.id);
  assert.equal(upsertRoomCall.params[5], 'Brendan');

  const rooms = await repo.loadAllRooms();
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].hostUserId, 'usr_host_1');
  assert.equal(rooms[0].hostName, 'Brendan');

  const deleted = await repo.deleteRoom('SOUL-TEST');
  assert.equal(deleted, false); // mock query returns no rowCount
  const deleteCall = queries.find((q) => q.sql.includes('DELETE FROM rooms'));
  assert.ok(deleteCall);
  assert.deepEqual(deleteCall.params, ['soul-test']);
});

test('PostgreSQL repository coalesces concurrent init, indexes updated_at, bounds loadAllRooms, and prunes stale rooms', async () => {
  const queries = [];
  let ddlCount = 0;
  const fakePool = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('CREATE TABLE IF NOT EXISTS users')) {
        ddlCount++;
        return { rows: [] };
      }
      if (sql.includes('DELETE FROM rooms WHERE updated_at < $1')) {
        return { rowCount: 3, rows: [] };
      }
      return { rows: [] };
    }
  };

  const repo = createRepository({
    connectionString: 'postgresql://user:pass@ep-fake.neon.tech/neondb?sslmode=require',
    pool: fakePool
  });

  await Promise.all([repo.init(), repo.init(), repo.init()]);
  assert.equal(ddlCount, 1);
  assert.ok(queries[0].sql.includes('rooms_updated_at_idx'));

  await repo.loadAllRooms(50);
  const loadCall = queries.find((q) => q.sql.includes('LIMIT $1'));
  assert.ok(loadCall);
  assert.deepEqual(loadCall.params, [50]);

  const pruned = await repo.pruneInactiveRooms(7 * 24 * 60 * 60 * 1000);
  assert.equal(pruned, 3);
});

