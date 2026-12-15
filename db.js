const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const ROOMS_FILE = path.join(__dirname, 'rooms_storage.json');
const USERS_FILE = path.join(__dirname, 'users_storage.json');

function createRepository(options = {}) {
  const connectionString = options.connectionString !== undefined ? options.connectionString : process.env.DATABASE_URL;
  const mode = connectionString ? 'postgres' : 'local';

  let pool = null;
  let initialized = false;

  if (mode === 'postgres') {
    pool = options.pool || new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000
    });
  }

  function readLocalUsers() {
    try {
      if (fs.existsSync(USERS_FILE)) {
        return JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      }
    } catch {}
    return {};
  }

  function writeLocalUsers(users) {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf-8');
  }

  function readLocalRooms() {
    try {
      if (fs.existsSync(ROOMS_FILE)) {
        return JSON.parse(fs.readFileSync(ROOMS_FILE, 'utf-8'));
      }
    } catch {}
    return {};
  }

  function writeLocalRooms(roomsObj) {
    fs.writeFileSync(ROOMS_FILE, JSON.stringify(roomsObj, null, 2), 'utf-8');
  }

  async function init() {
    if (initialized) return;
    if (mode === 'postgres') {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL,
          username_lower TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      // Garante compatibilidade caso a tabela tenha sido criada antes sem todas as colunas
      await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;`);
      await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS username_lower TEXT;`);
      await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;`);
      await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (username_lower);`);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS rooms (
          id TEXT PRIMARY KEY,
          room_key TEXT NOT NULL UNIQUE,
          format TEXT NOT NULL DEFAULT 'coop4',
          game_version TEXT NOT NULL DEFAULT 'emerald',
          host_user_id TEXT NOT NULL DEFAULT '',
          host_name TEXT NOT NULL DEFAULT 'Host',
          password_hash TEXT,
          rules JSONB NOT NULL DEFAULT '{}'::jsonb,
          randomizer JSONB NOT NULL DEFAULT '{}'::jsonb,
          players JSONB NOT NULL DEFAULT '[]'::jsonb,
          team_routes JSONB NOT NULL DEFAULT '{}'::jsonb,
          audit_log JSONB NOT NULL DEFAULT '[]'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS room_key TEXT;`);
      await pool.query(`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS host_user_id TEXT NOT NULL DEFAULT '';`);
      await pool.query(`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS host_name TEXT NOT NULL DEFAULT 'Host';`);
      await pool.query(`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS randomizer JSONB NOT NULL DEFAULT '{}'::jsonb;`);
      await pool.query(`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS players JSONB NOT NULL DEFAULT '[]'::jsonb;`);
      await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS rooms_room_key_idx ON rooms (room_key);`);

      console.info('[Neon DB] PostgreSQL conectado e tabelas inicializadas.');
    } else {
      console.info('[Storage] DATABASE_URL não definida. Usando armazenamento local (dev fallback).');
    }
    initialized = true;
  }

  async function createUser({ username, usernameLower, passwordHash }) {
    await init();
    const id = `usr_${crypto.randomUUID()}`;
    if (mode === 'postgres') {
      try {
        const res = await pool.query(
          `INSERT INTO users (id, username, username_lower, password_hash)
           VALUES ($1, $2, $3, $4)
           RETURNING id, username, username_lower, created_at`,
          [id, username, usernameLower, passwordHash]
        );
        return {
          id: res.rows[0].id,
          username: res.rows[0].username,
          usernameLower: res.rows[0].username_lower,
          createdAt: res.rows[0].created_at
        };
      } catch (err) {
        if (err && err.code === '23505') {
          const dupErr = new Error('USER_EXISTS');
          dupErr.code = 'USER_EXISTS';
          throw dupErr;
        }
        throw err;
      }
    }

    const users = readLocalUsers();
    if (users[usernameLower]) {
      const dupErr = new Error('USER_EXISTS');
      dupErr.code = 'USER_EXISTS';
      throw dupErr;
    }
    const createdAt = Date.now();
    users[usernameLower] = {
      id,
      username,
      usernameLower,
      passwordHash,
      createdAt
    };
    writeLocalUsers(users);
    return { id, username, usernameLower, createdAt };
  }

  async function findUserByUsername(username) {
    await init();
    const lower = String(username || '').trim().toLowerCase();
    if (!lower) return null;

    if (mode === 'postgres') {
      const res = await pool.query(
        `SELECT id, username, username_lower, password_hash, created_at
         FROM users
         WHERE username_lower = $1
         LIMIT 1`,
        [lower]
      );
      if (!res.rows.length) return null;
      const row = res.rows[0];
      return {
        id: row.id,
        username: row.username,
        usernameLower: row.username_lower,
        passwordHash: row.password_hash,
        createdAt: row.created_at
      };
    }

    const users = readLocalUsers();
    return users[lower] || null;
  }

  async function findUserById(userId) {
    await init();
    if (!userId) return null;

    if (mode === 'postgres') {
      const res = await pool.query(
        `SELECT id, username, username_lower, created_at
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [userId]
      );
      if (!res.rows.length) return null;
      const row = res.rows[0];
      return {
        id: row.id,
        username: row.username,
        usernameLower: row.username_lower,
        createdAt: row.created_at
      };
    }

    const users = readLocalUsers();
    for (const u of Object.values(users)) {
      if (u.id === userId) {
        return {
          id: u.id,
          username: u.username,
          usernameLower: u.usernameLower || u.username.toLowerCase(),
          createdAt: u.createdAt
        };
      }
    }
    return null;
  }

  function sanitizePlayersForStorage(players) {
    return (Array.isArray(players) ? players : []).map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      isHost: Boolean(p.isHost),
      connected: false,
      romHash: p.romHash || null,
      badgesCount: Number.isFinite(Number(p.badgesCount)) ? Number(p.badgesCount) : 0,
      currentLevelCap: Number.isFinite(Number(p.currentLevelCap)) ? Number(p.currentLevelCap) : null,
      capturesCount: Number.isFinite(Number(p.capturesCount)) ? Number(p.capturesCount) : 0,
      deathsCount: Number.isFinite(Number(p.deathsCount)) ? Number(p.deathsCount) : 0,
      party: Array.isArray(p.party) ? p.party : []
    }));
  }

  async function loadAllRooms() {
    await init();
    if (mode === 'postgres') {
      const res = await pool.query(
        `SELECT id, room_key, format, game_version, host_user_id, host_name, password_hash, rules, randomizer, players, team_routes, audit_log, updated_at
         FROM rooms
         ORDER BY updated_at DESC`
      );
      return res.rows.map((row) => ({
        id: row.id,
        roomKey: row.room_key || row.id.toLowerCase(),
        format: row.format,
        gameVersion: row.game_version,
        hostUserId: row.host_user_id || '',
        hostName: row.host_name || 'Host',
        passwordHash: row.password_hash || null,
        rules: row.rules || {},
        randomizer: row.randomizer || {},
        players: sanitizePlayersForStorage(row.players),
        teamRoutes: row.team_routes || {},
        auditLog: Array.isArray(row.audit_log) ? row.audit_log : [],
        updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now()
      }));
    }

    const raw = readLocalRooms();
    return Object.entries(raw).map(([key, r]) => ({
      id: r.id,
      roomKey: key,
      format: r.format || 'coop4',
      gameVersion: r.gameVersion || 'emerald',
      hostUserId: r.hostUserId || '',
      hostName: r.hostName || 'Host',
      passwordHash: r.passwordHash || null,
      rules: r.rules || {},
      randomizer: r.randomizer || {},
      players: sanitizePlayersForStorage(r.players),
      teamRoutes: r.teamRoutes || {},
      auditLog: Array.isArray(r.auditLog) ? r.auditLog : [],
      updatedAt: r.updatedAt || Date.now()
    }));
  }

  async function upsertRoom(room) {
    await init();
    const roomKey = String(room.roomKey || room.id).trim().toLowerCase();
    const storedPlayers = sanitizePlayersForStorage(room.players);
    const updatedAt = Date.now();

    if (mode === 'postgres') {
      await pool.query(
        `INSERT INTO rooms (id, room_key, format, game_version, host_user_id, host_name, password_hash, rules, randomizer, players, team_routes, audit_log, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, NOW())
         ON CONFLICT (room_key) DO UPDATE SET
           format = EXCLUDED.format,
           game_version = EXCLUDED.game_version,
           host_user_id = EXCLUDED.host_user_id,
           host_name = EXCLUDED.host_name,
           password_hash = EXCLUDED.password_hash,
           rules = EXCLUDED.rules,
           randomizer = EXCLUDED.randomizer,
           players = EXCLUDED.players,
           team_routes = EXCLUDED.team_routes,
           audit_log = EXCLUDED.audit_log,
           updated_at = NOW()`,
        [
          room.id,
          roomKey,
          room.format,
          room.gameVersion,
          room.hostUserId || '',
          room.hostName || 'Host',
          room.passwordHash || null,
          JSON.stringify(room.rules || {}),
          JSON.stringify(room.randomizer || {}),
          JSON.stringify(storedPlayers),
          JSON.stringify(room.teamRoutes || {}),
          JSON.stringify(room.auditLog || [])
        ]
      );
      return;
    }

    const all = readLocalRooms();
    all[roomKey] = {
      id: room.id,
      format: room.format,
      gameVersion: room.gameVersion,
      hostUserId: room.hostUserId || '',
      hostName: room.hostName || 'Host',
      passwordHash: room.passwordHash || null,
      rules: room.rules || {},
      randomizer: room.randomizer || {},
      players: storedPlayers,
      teamRoutes: room.teamRoutes || {},
      auditLog: room.auditLog || [],
      updatedAt
    };
    writeLocalRooms(all);
  }

  async function deleteRoom(roomIdOrKey) {
    await init();
    const roomKey = String(roomIdOrKey || '').trim().toLowerCase();
    if (!roomKey) return false;

    if (mode === 'postgres') {
      const res = await pool.query(
        `DELETE FROM rooms WHERE room_key = $1`,
        [roomKey]
      );
      return (res.rowCount || 0) > 0;
    }

    const all = readLocalRooms();
    if (!Object.prototype.hasOwnProperty.call(all, roomKey)) {
      return false;
    }
    delete all[roomKey];
    writeLocalRooms(all);
    return true;
  }

  return {
    mode,
    pool,
    init,
    createUser,
    findUserByUsername,
    findUserById,
    loadAllRooms,
    upsertRoom,
    deleteRoom
  };
}

module.exports = { createRepository };
