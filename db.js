const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const DEFAULT_MAX_AUDIT_ENTRIES = 100;
const DEFAULT_LOAD_ROOMS_LIMIT = 200;
const DEFAULT_POOL_MAX = Number(process.env.DB_POOL_MAX) || 6;

function atomicWriteJsonSync(filePath, data) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

function createRepository(options = {}) {
  const connectionString = options.connectionString !== undefined ? options.connectionString : process.env.DATABASE_URL;
  const mode = connectionString ? 'postgres' : 'local';
  const ownsPool = !options.pool;
  const baseDir = options.dataDir ? path.resolve(options.dataDir) : __dirname;
  const roomsFile = path.join(baseDir, 'rooms_storage.json');
  const usersFile = path.join(baseDir, 'users_storage.json');

  let pool = null;
  let initialized = false;
  let initPromise = null;

  // Cache em memória para modo local evita re-leitura e JSON.parse síncrono a cada consulta
  let localUsersCache = null;
  let localRoomsCache = null;

  if (mode === 'postgres') {
    pool = options.pool || new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      max: Math.max(1, Math.min(20, DEFAULT_POOL_MAX)),
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 8000,
      statement_timeout: 10000,
      allowExitOnIdle: true
    });

    if (typeof pool.on === 'function') {
      pool.on('error', (err) => {
        console.warn('[DB Pool] Erro em conexão ociosa do PostgreSQL:', err?.message || err);
      });
    }
  }

  function readLocalUsers() {
    if (localUsersCache !== null) return localUsersCache;
    try {
      if (fs.existsSync(usersFile)) {
        localUsersCache = JSON.parse(fs.readFileSync(usersFile, 'utf-8')) || {};
        return localUsersCache;
      }
    } catch {}
    localUsersCache = {};
    return localUsersCache;
  }

  function writeLocalUsers(users) {
    localUsersCache = users;
    atomicWriteJsonSync(usersFile, users);
  }

  function readLocalRooms() {
    if (localRoomsCache !== null) return localRoomsCache;
    try {
      if (fs.existsSync(roomsFile)) {
        localRoomsCache = JSON.parse(fs.readFileSync(roomsFile, 'utf-8')) || {};
        return localRoomsCache;
      }
    } catch {}
    localRoomsCache = {};
    return localRoomsCache;
  }

  function writeLocalRooms(roomsObj) {
    localRoomsCache = roomsObj;
    atomicWriteJsonSync(roomsFile, roomsObj);
  }

  async function init() {
    if (initialized) return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      if (mode === 'postgres') {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            username_lower TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
          ALTER TABLE users ADD COLUMN IF NOT EXISTS username_lower TEXT;
          ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
          CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (username_lower);

          CREATE TABLE IF NOT EXISTS rooms (
            id TEXT PRIMARY KEY,
            room_key TEXT NOT NULL UNIQUE,
            format TEXT NOT NULL DEFAULT 'coop2_story',
            game_version TEXT NOT NULL DEFAULT 'emerald',
            host_user_id TEXT NOT NULL DEFAULT '',
            host_name TEXT NOT NULL DEFAULT 'Host',
            password_hash TEXT,
            rules JSONB NOT NULL DEFAULT '{}'::jsonb,
            randomizer JSONB NOT NULL DEFAULT '{}'::jsonb,
            players JSONB NOT NULL DEFAULT '[]'::jsonb,
            routes JSONB NOT NULL DEFAULT '{}'::jsonb,
            team_routes JSONB NOT NULL DEFAULT '{}'::jsonb,
            audit_log JSONB NOT NULL DEFAULT '[]'::jsonb,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          ALTER TABLE rooms ADD COLUMN IF NOT EXISTS room_key TEXT;
          ALTER TABLE rooms ADD COLUMN IF NOT EXISTS host_user_id TEXT NOT NULL DEFAULT '';
          ALTER TABLE rooms ADD COLUMN IF NOT EXISTS host_name TEXT NOT NULL DEFAULT 'Host';
          ALTER TABLE rooms ADD COLUMN IF NOT EXISTS randomizer JSONB NOT NULL DEFAULT '{}'::jsonb;
          ALTER TABLE rooms ADD COLUMN IF NOT EXISTS players JSONB NOT NULL DEFAULT '[]'::jsonb;
          ALTER TABLE rooms ADD COLUMN IF NOT EXISTS routes JSONB NOT NULL DEFAULT '{}'::jsonb;
          CREATE UNIQUE INDEX IF NOT EXISTS rooms_room_key_idx ON rooms (room_key);
          CREATE INDEX IF NOT EXISTS rooms_updated_at_idx ON rooms (updated_at DESC);
        `);

        console.info('[DB] PostgreSQL conectado, pool otimizado e índices inicializados.');
      } else {
        console.info('[Storage] DATABASE_URL não definida. Usando armazenamento local com cache em memória.');
      }
      initialized = true;
    })();

    try {
      await initPromise;
    } catch (err) {
      initPromise = null;
      throw err;
    }
  }

  async function createUser({ username, usernameLower, passwordHash }) {
    await init();
    const safeLower = String(usernameLower || username || '').trim().toLowerCase();
    const id = `usr_${crypto.randomUUID()}`;
    if (mode === 'postgres') {
      try {
        const res = await pool.query(
          `INSERT INTO users (id, username, username_lower, password_hash)
           VALUES ($1, $2, $3, $4)
           RETURNING id, username, username_lower, created_at`,
          [id, username, safeLower, passwordHash]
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
    if (users[safeLower]) {
      const dupErr = new Error('USER_EXISTS');
      dupErr.code = 'USER_EXISTS';
      throw dupErr;
    }
    const createdAt = Date.now();
    users[safeLower] = {
      id,
      username,
      usernameLower: safeLower,
      passwordHash,
      createdAt
    };
    writeLocalUsers(users);
    return { id, username, usernameLower: safeLower, createdAt };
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
    return (Array.isArray(players) ? players : []).map((p) => {
      const entry = {
        id: p.id,
        name: p.name,
        isHost: Boolean(p.isHost),
        connected: false,
        romHash: p.romHash || null,
        romTitle: p.romTitle || null,
        badges: Number.isFinite(Number(p.badges)) ? Number(p.badges) : (Number.isFinite(Number(p.badgesCount)) ? Number(p.badgesCount) : 0),
        badgesCount: Number.isFinite(Number(p.badgesCount)) ? Number(p.badgesCount) : (Number.isFinite(Number(p.badges)) ? Number(p.badges) : 0),
        currentLevelCap: Number.isFinite(Number(p.currentLevelCap)) ? Number(p.currentLevelCap) : null,
        capturesCount: Number.isFinite(Number(p.capturesCount)) ? Number(p.capturesCount) : 0,
        deathsCount: Number.isFinite(Number(p.deathsCount)) ? Number(p.deathsCount) : 0,
        party: Array.isArray(p.party) ? p.party.slice(0, 6) : []
      };
      if (p.team !== undefined && p.team !== null) {
        entry.team = p.team;
      }
      return entry;
    });
  }

  function trimAuditLog(auditLog) {
    return Array.isArray(auditLog) ? auditLog.slice(0, DEFAULT_MAX_AUDIT_ENTRIES) : [];
  }

  async function loadAllRooms(limit = DEFAULT_LOAD_ROOMS_LIMIT) {
    await init();
    const safeLimit = Math.max(1, Math.min(1000, Number(limit) || DEFAULT_LOAD_ROOMS_LIMIT));

    if (mode === 'postgres') {
      const res = await pool.query(
        `SELECT id, room_key, format, game_version, host_user_id, host_name, password_hash, rules, randomizer, players, routes, team_routes, audit_log, updated_at
         FROM rooms
         ORDER BY updated_at DESC
         LIMIT $1`,
        [safeLimit]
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
        routes: row.routes || {},
        teamRoutes: row.team_routes || {},
        auditLog: trimAuditLog(row.audit_log),
        updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now()
      }));
    }

    const raw = readLocalRooms();
    return Object.entries(raw)
      .map(([key, r]) => ({
        id: r.id,
        roomKey: key,
        format: r.format || 'coop2_story',
        gameVersion: r.gameVersion || 'emerald',
        hostUserId: r.hostUserId || '',
        hostName: r.hostName || 'Host',
        passwordHash: r.passwordHash || null,
        rules: r.rules || {},
        randomizer: r.randomizer || {},
        players: sanitizePlayersForStorage(r.players),
        routes: r.routes || {},
        teamRoutes: r.teamRoutes || {},
        auditLog: trimAuditLog(r.auditLog),
        updatedAt: r.updatedAt || Date.now()
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, safeLimit);
  }

  async function upsertRoom(room) {
    await init();
    const roomKey = String(room.roomKey || room.id).trim().toLowerCase();
    const storedPlayers = sanitizePlayersForStorage(room.players);
    const trimmedAudit = trimAuditLog(room.auditLog);
    const updatedAt = Date.now();

    if (mode === 'postgres') {
      await pool.query(
        `INSERT INTO rooms (id, room_key, format, game_version, host_user_id, host_name, password_hash, rules, randomizer, players, team_routes, audit_log, routes, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, NOW())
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
           routes = EXCLUDED.routes,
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
          JSON.stringify(trimmedAudit),
          JSON.stringify(room.routes || {})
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
      routes: room.routes || {},
      teamRoutes: room.teamRoutes || {},
      auditLog: trimmedAudit,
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

  async function pruneInactiveRooms(maxAgeMs = 14 * 24 * 60 * 60 * 1000) {
    await init();
    const cutoffMs = Date.now() - Math.max(60_000, Number(maxAgeMs) || 0);

    if (mode === 'postgres') {
      const res = await pool.query(
        `DELETE FROM rooms WHERE updated_at < $1`,
        [new Date(cutoffMs)]
      );
      return res.rowCount || 0;
    }

    const all = readLocalRooms();
    let removed = 0;
    for (const [key, r] of Object.entries(all)) {
      if ((r.updatedAt || 0) < cutoffMs) {
        delete all[key];
        removed++;
      }
    }
    if (removed > 0) {
      writeLocalRooms(all);
    }
    return removed;
  }

  async function close() {
    localUsersCache = null;
    localRoomsCache = null;
    if (pool && ownsPool && typeof pool.end === 'function') {
      await pool.end();
    }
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
    deleteRoom,
    pruneInactiveRooms,
    close
  };
}

module.exports = { createRepository };
