const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');
const { hashPassword, verifyPassword } = require('./auth');
const { createRepository } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000; // 2h sem jogadores conectados -> libera RAM
const PERSIST_DEBOUNCE_MS = 1500;
const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.wasm']);
const IMMUTABLE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.woff', '.woff2', '.ico']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

const FORMAT_META = {
  'coop2_story': { label: 'História Co-op em Dupla (2 Jogadores)', isCoop: true, isStoryCoop: true, maxPlayers: 2, teams: [] },
  '2v2': { label: '2v2 (2 Duplas)', isCoop: false, teams: ['A', 'B'], perTeam: 2, maxPlayers: 4 },
  '2v2v2': { label: '2v2v2 (3 Duplas)', isCoop: false, teams: ['A', 'B', 'C'], perTeam: 2, maxPlayers: 6 },
  '3v3': { label: '3v3 (2 Trios)', isCoop: false, teams: ['A', 'B'], perTeam: 3, maxPlayers: 6 },
  'coop2': { label: 'Cooperativo 2 Jogadores', isCoop: true, maxPlayers: 2, teams: [] },
  'coop3': { label: 'Cooperativo 3 Jogadores', isCoop: true, maxPlayers: 3, teams: [] },
  'coop4': { label: 'Cooperativo 4 Jogadores', isCoop: true, maxPlayers: 4, teams: [] }
};

function isCoopRoom(room) {
  return Boolean(room?.formatMeta?.isCoop);
}

function isStoryCoopRoom(room) {
  return Boolean(room?.formatMeta?.isStoryCoop);
}

const ALLOWED_COOP_BUTTONS = new Set([
  'Up', 'Down', 'Left', 'Right', 'A', 'B', 'L', 'R', 'Start', 'Select', 'X', 'Y'
]);
const MAX_COOP_FRAME_BYTES = 180 * 1024;
const MAX_COOP_RAW_PARTY_SLOTS = 6;
const MAX_STORY_FLAGS_HEX_LEN = 256;

function popcountByteServer(b) {
  let x = b & 0xff;
  let c = 0;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}

function mergeStoryProgressHex(curHex, nextHex, curBadgeMask, nextBadgeMask) {
  const cleanA = String(curHex || '').replace(/[^0-9a-f]/gi, '').slice(0, MAX_STORY_FLAGS_HEX_LEN);
  const cleanB = String(nextHex || '').replace(/[^0-9a-f]/gi, '').slice(0, MAX_STORY_FLAGS_HEX_LEN);
  const byteLen = Math.max(Math.floor(cleanA.length / 2), Math.floor(cleanB.length / 2));
  let outHex = '';
  let changed = false;
  let defeatedTrainersCount = 0;

  for (let i = 0; i < byteLen; i++) {
    const a = i * 2 + 2 <= cleanA.length ? parseInt(cleanA.slice(i * 2, i * 2 + 2), 16) : 0;
    const b = i * 2 + 2 <= cleanB.length ? parseInt(cleanB.slice(i * 2, i * 2 + 2), 16) : 0;
    const m = (a | b) & 0xff;
    if (m !== a) changed = true;
    defeatedTrainersCount += popcountByteServer(m);
    outHex += m.toString(16).padStart(2, '0');
  }

  const mA = (Number(curBadgeMask) || 0) & 0xff;
  const mB = (Number(nextBadgeMask) || 0) & 0xff;
  const badgeMask = (mA | mB) & 0xff;
  if (badgeMask !== mA) changed = true;
  const badgeCount = popcountByteServer(badgeMask);

  return {
    trainerFlagsHex: outHex,
    badgeMask,
    changed,
    defeatedTrainersCount,
    badgeCount
  };
}

function sanitizeCoopRawPartySlots(rawSlots) {
  if (!Array.isArray(rawSlots)) return [];
  const out = [];
  for (let i = 0; i < Math.min(MAX_COOP_RAW_PARTY_SLOTS, rawSlots.length); i++) {
    const s = rawSlots[i];
    if (!s || typeof s.rawBase64 !== 'string' || s.rawBase64.length < 100 || s.rawBase64.length > 260) {
      continue;
    }
    out.push({
      originalIndex: Number.isInteger(s.originalIndex) ? Math.max(0, Math.min(5, s.originalIndex)) : i,
      pid: (Number(s.pid) || 0) >>> 0,
      otId: (Number(s.otId) || 0) >>> 0,
      speciesId: Math.max(0, Math.min(1000, Math.floor(Number(s.speciesId) || 0))),
      speciesName: String(s.speciesName || 'Pokémon').slice(0, 24),
      nickname: String(s.nickname || s.speciesName || 'Pokémon').slice(0, 20),
      level: Math.max(1, Math.min(100, Math.floor(Number(s.level) || 1))),
      hp: Math.max(0, Math.min(999, Math.floor(Number(s.hp) || 0))),
      maxHp: Math.max(1, Math.min(999, Math.floor(Number(s.maxHp) || 1))),
      rawBase64: s.rawBase64
    });
  }
  return out;
}

function sanitizeCoopMonPreviewList(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 6).map((m) => ({
    pid: (Number(m?.pid) || 0) >>> 0,
    speciesId: Math.max(0, Math.min(1000, Math.floor(Number(m?.speciesId) || 0))),
    speciesName: String(m?.speciesName || 'Pokémon').slice(0, 24),
    nickname: String(m?.nickname || m?.speciesName || 'Pokémon').slice(0, 20),
    level: Math.max(1, Math.min(100, Math.floor(Number(m?.level) || 1))),
    hp: Math.max(0, Math.min(999, Math.floor(Number(m?.hp) || 0))),
    maxHp: Math.max(1, Math.min(999, Math.floor(Number(m?.maxHp) || 1)))
  }));
}

function createInitialStoryCoopState(hostPlayerId = '', consoleType = 'gba') {
  const isNds = consoleType === 'nds';
  return {
    mode: isNds ? 'shared_save' : 'dual_character',
    sharedSave: isNds,
    controlMode: 'shared', // NDS: 'shared' | 'turn'
    activeControllerId: String(hostPlayerId || '').slice(0, 40),
    hostStreaming: false,
    doubleBattleActive: false,
    doubleBattlesPatched: 0,
    doubleBattlesExpanded: 0,
    battleTurnSlot: -1,
    battleControlMode: 'auto', // GBA 2P: 'auto' (P1 Esq / P2 Dir) | 'shared' (controle livre)
    squadArmedBy: '',
    squadLeaderName: '',
    activeBattle: null,
    progressSync: {
      trainerFlagsHex: '',
      badgeMask: 0,
      defeatedTrainersCount: 0,
      badgeCount: 0
    },
    linkCable: {
      active: false,
      activePlayer: 1,
      romTitle: ''
    }
  };
}

function getRouteBag(room, player) {
  if (!room) return null;
  if (isCoopRoom(room)) return room.routes;
  return room.teamRoutes?.[player?.team] || null;
}

function isSameGroup(room, playerA, playerB) {
  if (isCoopRoom(room)) return true;
  return Boolean(playerA?.team && playerA.team === playerB?.team);
}

const DEFAULT_RULES = {
  forceSetMode: true,
  noItemsInBattle: true,
  permadeathSyncRelease: true,
  autoRelease: false,
  resetSaveOnDefeat: false,
  syncNicknames: true,
  firstEncounterOnly: true,
  dupesClause: true
};

const DEFAULT_RANDOMIZER = {
  enabled: false,
  seed: '',
  wildEncounters: true,
  trainers: true,
  starters: true,
  powerScaled: true,
  banLegendaries: true
};

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomFromAlphabet(length) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

function generateFixedRoomCode(consoleType, gameVersion) {
  const prefixMap = {
    emerald: 'EMR',
    firered: 'FRD',
    bw: 'UNV',
    b2w2: 'B2W'
  };
  const prefix = prefixMap[gameVersion] || (consoleType === 'nds' ? 'NDS' : 'GBA');
  return `${prefix}-${randomFromAlphabet(4)}-${randomFromAlphabet(4)}`;
}

function generateRandomizerSeed(consoleType, gameVersion) {
  const prefix = gameVersion === 'b2w2' ? 'B2W' : gameVersion === 'bw' ? 'UNV' : gameVersion === 'firered' ? 'KNT' : consoleType === 'nds' ? 'NDS' : 'HNN';
  return `${prefix}-${randomFromAlphabet(6)}`;
}

function isHashLikeRoomId(value) {
  return /^[0-9a-f]{16}$/i.test(String(value || '').trim());
}

function normalizeRandomizerConfig(raw, consoleType, gameVersion) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled = Boolean(src.enabled);
  const rawSeed = String(src.seed || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  const seed = enabled ? (rawSeed || generateRandomizerSeed(consoleType, gameVersion)) : rawSeed;
  return {
    enabled,
    seed,
    wildEncounters: src.wildEncounters !== false,
    trainers: src.trainers !== false,
    starters: src.starters !== false,
    powerScaled: src.powerScaled !== false,
    banLegendaries: src.banLegendaries !== false
  };
}

const VALID_CONSOLES = new Set(['gba', 'nds']);
const NDS_GAME_VERSIONS = new Set(['bw', 'b2w2']);

function resolveConsoleAndGame(requestedConsole, requestedGameVersion) {
  const gv = String(requestedGameVersion || '').toLowerCase();
  const cons = String(requestedConsole || '').toLowerCase();
  if (NDS_GAME_VERSIONS.has(gv)) {
    return { console: 'nds', gameVersion: gv };
  }
  if (cons === 'nds') {
    return { console: 'nds', gameVersion: 'bw' };
  }
  return {
    console: 'gba',
    gameVersion: gv === 'firered' ? 'firered' : 'emerald'
  };
}

const rooms = new Map();
const pendingPersistTimers = new Map();
const dbRepo = process.env.DATABASE_URL ? createRepository() : null;
let cachedWasmAvailable = null;
let cachedNdsCoreAvailable = null;

function checkWasmCoreAvailable() {
  if (cachedWasmAvailable !== null) return cachedWasmAvailable;
  const vendorDir = path.join(PUBLIC_DIR, 'vendor', 'mgba');
  cachedWasmAvailable =
    fs.existsSync(path.join(vendorDir, 'mgba.js')) &&
    fs.existsSync(path.join(vendorDir, 'mgba.wasm'));
  return cachedWasmAvailable;
}

function checkNdsCoreAvailable() {
  if (cachedNdsCoreAvailable !== null) return cachedNdsCoreAvailable;
  const vendorDir = path.join(PUBLIC_DIR, 'vendor', 'nds');
  cachedNdsCoreAvailable =
    fs.existsSync(path.join(vendorDir, 'desmume-core.js')) &&
    fs.existsSync(path.join(vendorDir, 'desmond.wasm'));
  return cachedNdsCoreAvailable;
}

function scheduleRoomPersist(room) {
  if (!dbRepo || !room) return;
  const key = room.id;
  if (pendingPersistTimers.has(key)) return;
  const timer = setTimeout(() => {
    pendingPersistTimers.delete(key);
    if (!rooms.has(key)) return;
    const hostPlayer = room.players.find((p) => p.isHost) || room.players[0];
    dbRepo
      .upsertRoom({
        id: room.displayName || room.id,
        roomKey: room.id,
        format: room.format,
        gameVersion: room.gameVersion,
        hostUserId: room.hostPlayerId || hostPlayer?.id || '',
        hostName: hostPlayer?.name || 'Host',
        passwordHash: room.passwordHash || null,
        rules: room.rules,
        randomizer: room.randomizer || DEFAULT_RANDOMIZER,
        players: room.players,
        routes: room.routes || {},
        teamRoutes: room.teamRoutes || {},
        auditLog: room.auditLog
      })
      .catch((err) => {
        console.warn('[DB] Erro ao persistir sala:', err?.message || err);
      });
  }, PERSIST_DEBOUNCE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  pendingPersistTimers.set(key, timer);
}

function sweepIdleRooms(now = Date.now(), ttlMs = ROOM_IDLE_TTL_MS) {
  let evicted = 0;
  for (const [id, room] of rooms.entries()) {
    const hasConnected = room.players.some((p) => p.connected);
    if (!hasConnected && now - (room.lastActivityAt || 0) >= ttlMs) {
      const pending = pendingPersistTimers.get(id);
      if (pending) {
        clearTimeout(pending);
        pendingPersistTimers.delete(id);
      }
      rooms.delete(id);
      evicted++;
    }
  }
  return evicted;
}

const SPRITE_CACHE_MAX = 400;
const SPRITE_NEG_TTL_MS = 60 * 1000;
const SPRITE_MAX_BYTES = 128 * 1024;
const spriteCache = new Map(); // id -> { buf: Buffer | null, expiresAt: number }
const spriteInFlight = new Map(); // id -> Promise<Buffer | null>

function setSpriteCache(id, buf, ttlMs = 0) {
  if (spriteCache.has(id)) spriteCache.delete(id);
  if (spriteCache.size >= SPRITE_CACHE_MAX) {
    const oldest = spriteCache.keys().next().value;
    if (oldest !== undefined) spriteCache.delete(oldest);
  }
  spriteCache.set(id, { buf, expiresAt: ttlMs > 0 ? Date.now() + ttlMs : 0 });
}

function fetchSpritePngFromUpstream(speciesId) {
  const url = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${speciesId}.png`;
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: 4000, headers: { 'User-Agent': 'SouLinker/1.0' } }, (upRes) => {
      const ct = String(upRes.headers['content-type'] || '');
      if (upRes.statusCode !== 200 || !ct.startsWith('image/png')) {
        upRes.resume();
        resolve(null);
        return;
      }
      const chunks = [];
      let total = 0;
      upRes.on('data', (chunk) => {
        total += chunk.length;
        if (total > SPRITE_MAX_BYTES) {
          upRes.destroy();
          req.destroy();
          resolve(null);
          return;
        }
        chunks.push(chunk);
      });
      upRes.on('end', () => resolve(total > 0 ? Buffer.concat(chunks, total) : null));
      upRes.on('error', () => resolve(null));
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

async function getPokemonSpritePng(speciesId) {
  const cached = spriteCache.get(speciesId);
  if (cached) {
    if (cached.expiresAt === 0 || cached.expiresAt > Date.now()) {
      spriteCache.delete(speciesId);
      spriteCache.set(speciesId, cached);
      return cached.buf;
    }
    spriteCache.delete(speciesId);
  }
  if (spriteInFlight.has(speciesId)) {
    return spriteInFlight.get(speciesId);
  }
  const promise = fetchSpritePngFromUpstream(speciesId)
    .then((buf) => {
      setSpriteCache(speciesId, buf, buf ? 0 : SPRITE_NEG_TTL_MS);
      return buf;
    })
    .finally(() => {
      spriteInFlight.delete(speciesId);
    });
  spriteInFlight.set(speciesId, promise);
  return promise;
}

function applyIsolationHeaders(res) {
  // Obrigatório para habilitar SharedArrayBuffer (crossOriginIsolated = true) no mGBA WASM
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

const server = http.createServer((req, res) => {
  applyIsolationHeaders(res);

  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(reqUrl.pathname);

  if (pathname === '/api/health' || pathname === '/health') {
    const wasmCoreAvailable = checkWasmCoreAvailable();
    const ndsCoreAvailable = checkNdsCoreAvailable();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        ok: true,
        wasmCoreAvailable,
        ndsCoreAvailable,
        timestamp: new Date().toISOString()
      })
    );
    return;
  }

  const spriteMatch = /^\/api\/sprite\/(\d{1,3})$/.exec(pathname);
  if (spriteMatch) {
    const speciesId = Number(spriteMatch[1]);
    if (!Number.isInteger(speciesId) || speciesId < 1 || speciesId > 649) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    getPokemonSpritePng(speciesId)
      .then((buf) => {
        if (!buf) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=60' });
          res.end('Sprite unavailable');
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': buf.length,
          'Cache-Control': 'public, max-age=604800, immutable'
        });
        res.end(buf);
      })
      .catch(() => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Bad Gateway');
        }
      });
    return;
  }

  if (pathname === '/vendor/mgba/mgba.data') {
    const realDataPath = path.join(PUBLIC_DIR, 'vendor', 'mgba', 'mgba.data');
    if (!fs.existsSync(realDataPath)) {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': 0,
        'Cache-Control': 'no-cache'
      });
      res.end();
      return;
    }
  }

  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolvedPath = path.resolve(PUBLIC_DIR, relativePath);

  // Bloqueia path traversal fora de /public com barreira explícita de separador
  if (resolvedPath !== PUBLIC_DIR && !resolvedPath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(resolvedPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const useGzip = stats.size > 1024 && COMPRESSIBLE_EXTS.has(ext) && /\bgzip\b/i.test(acceptEncoding);
    const cacheControl = IMMUTABLE_EXTS.has(ext) ? 'public, max-age=86400' : 'no-cache';

    const headers = {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      Vary: 'Accept-Encoding'
    };

    if (useGzip) {
      headers['Content-Encoding'] = 'gzip';
    } else {
      headers['Content-Length'] = stats.size;
    }

    res.writeHead(200, headers);

    const stream = fs.createReadStream(resolvedPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    });

    if (useGzip) {
      const gzip = zlib.createGzip({ level: 4 });
      gzip.on('error', () => res.end());
      stream.pipe(gzip).pipe(res);
    } else {
      stream.pipe(res);
    }
  });
});

// ======================== MULTIPLAYER SOUL LINK ENGINE ========================

function findRoomByCodeOrId(rawInput) {
  const trimmed = String(rawInput || '').trim().slice(0, 32);
  if (!trimmed) return null;

  const normalized = trimmed.toUpperCase();
  const hashed = crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 16);
  const hashedUpper = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
  const lower = trimmed.toLowerCase();

  if (rooms.has(lower)) return rooms.get(lower);
  if (rooms.has(hashed)) return rooms.get(hashed);
  if (rooms.has(hashedUpper)) return rooms.get(hashedUpper);

  for (const r of rooms.values()) {
    const code = String(r.roomCode || r.displayName || '').trim().toUpperCase();
    if (code && code === normalized) return r;
  }
  return null;
}

function getOrCreateRoom(roomId, options = {}) {
  const { console: roomConsole, gameVersion } = resolveConsoleAndGame(options.console, options.gameVersion);
  const trimmedInput = String(roomId || '').trim().slice(0, 32);
  const rawId = trimmedInput && !isHashLikeRoomId(trimmedInput)
    ? trimmedInput
    : (trimmedInput || generateFixedRoomCode(roomConsole, gameVersion));
  const cleanId = isHashLikeRoomId(rawId)
    ? rawId.toLowerCase()
    : crypto.createHash('sha256').update(rawId).digest('hex').slice(0, 16);

  if (rooms.has(cleanId)) {
    const r = rooms.get(cleanId);
    r.lastActivityAt = Date.now();
    if (options.password && !r.passwordHash) {
      r.passwordHash = hashPassword(String(options.password));
    }
    return r;
  }

  const format = FORMAT_META[options.format] ? options.format : 'coop2_story';
  const formatMeta = FORMAT_META[format];
  const isCoop = Boolean(formatMeta.isCoop);
  const passwordHash = options.password ? hashPassword(String(options.password)) : null;
  const fixedCode = isHashLikeRoomId(rawId)
    ? generateFixedRoomCode(roomConsole, gameVersion)
    : rawId;

  let teamRoutes = null;
  let routes = null;
  if (isCoop) {
    routes = {};
  } else {
    teamRoutes = {};
    for (const t of formatMeta.teams) {
      teamRoutes[t] = {};
    }
  }

  const room = {
    id: cleanId,
    roomCode: fixedCode,
    displayName: fixedCode,
    console: roomConsole,
    format,
    formatMeta,
    isCoop,
    gameVersion,
    hostPlayerId: options.hostPlayerId ? String(options.hostPlayerId).slice(0, 40) : '',
    passwordHash,
    rules: { ...DEFAULT_RULES, ...(options.rules || {}) },
    randomizer: normalizeRandomizerConfig(options.randomizer, roomConsole, gameVersion),
    storyCoop: formatMeta.isStoryCoop ? createInitialStoryCoopState(options.hostPlayerId, roomConsole) : null,
    players: [],
    routes,
    teamRoutes,
    auditLog: [],
    lastActivityAt: Date.now()
  };

  rooms.set(cleanId, room);
  return room;
}

function isRoomCreator(room, playerId) {
  const cleanId = String(playerId || '').trim().slice(0, 40);
  if (!room || !cleanId) return false;
  if (room.hostPlayerId && room.hostPlayerId === cleanId) return true;
  return Array.isArray(room.players) && room.players.some((p) => p.id === cleanId && p.isHost);
}

function serializeRoomSummary(room) {
  const safeCode = room.roomCode || (!isHashLikeRoomId(room.displayName) ? room.displayName : '') || room.id;
  const roomConsole = room.console || (NDS_GAME_VERSIONS.has(room.gameVersion) ? 'nds' : 'gba');
  const players = Array.isArray(room.players) ? room.players : [];
  return {
    id: room.id,
    roomCode: safeCode,
    console: roomConsole,
    gameVersion: room.gameVersion,
    format: room.format,
    formatLabel: room.formatMeta?.label || room.format,
    isCoop: isCoopRoom(room),
    hasPassword: Boolean(room.passwordHash),
    randomizerEnabled: Boolean(room.randomizer?.enabled),
    randomizerSeed: room.randomizer?.enabled ? (room.randomizer?.seed || '') : '',
    playersCount: players.length,
    connectedCount: players.filter((p) => p.connected).length,
    maxPlayers: room.formatMeta?.maxPlayers || Math.max(2, players.length),
    lastActivityAt: room.lastActivityAt || Date.now()
  };
}

function listRoomsCreatedBy(playerId) {
  const cleanId = String(playerId || '').trim().slice(0, 40);
  if (!cleanId) return [];
  const list = [];
  for (const room of rooms.values()) {
    if (isRoomCreator(room, cleanId)) {
      list.push(serializeRoomSummary(room));
    }
  }
  list.sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0));
  return list;
}

async function deleteRoomByCreator(room, actorPlayerId) {
  if (!room) return { deleted: false, code: 'ROOM_NOT_FOUND' };
  if (!isRoomCreator(room, actorPlayerId)) {
    return { deleted: false, code: 'NOT_HOST' };
  }

  const pending = pendingPersistTimers.get(room.id);
  if (pending) {
    clearTimeout(pending);
    pendingPersistTimers.delete(room.id);
  }

  const safeCode = room.roomCode || (!isHashLikeRoomId(room.displayName) ? room.displayName : '') || room.id;
  rooms.delete(room.id);

  const payload = JSON.stringify({
    type: 'ROOM_DELETED',
    roomId: room.id,
    roomCode: safeCode
  });
  for (const p of room.players || []) {
    p.connected = false;
    const peerWs = p.ws;
    p.ws = null;
    p.pose = null;
    if (peerWs && peerWs.readyState === 1) {
      peerWs.send(payload);
    }
  }

  if (dbRepo) {
    try {
      await dbRepo.deleteRoom(room.id);
    } catch (err) {
      console.warn('[DB] Erro ao apagar sala:', err?.message || err);
    }
  }

  return { deleted: true, roomId: room.id, roomCode: safeCode };
}

function addAudit(room, severity, message) {
  room.lastActivityAt = Date.now();
  room.auditLog.unshift({
    timestamp: Date.now(),
    severity,
    message
  });
  if (room.auditLog.length > 100) {
    room.auditLog.length = 100;
  }
}

function serializeRoom(room) {
  const isCoop = isCoopRoom(room);
  const safeCode = room.roomCode || (!isHashLikeRoomId(room.displayName) ? room.displayName : '') || room.id;
  return {
    id: room.id,
    roomCode: safeCode,
    displayName: safeCode,
    console: room.console || (NDS_GAME_VERSIONS.has(room.gameVersion) ? 'nds' : 'gba'),
    format: room.format,
    formatMeta: room.formatMeta,
    isCoop,
    gameVersion: room.gameVersion,
    hasPassword: Boolean(room.passwordHash),
    rules: room.rules,
    randomizer: room.randomizer || { ...DEFAULT_RANDOMIZER },
    storyCoop: isStoryCoopRoom(room)
      ? (room.storyCoop || createInitialStoryCoopState(room.hostPlayerId, room.console))
      : null,
    players: room.players.map((p) => {
      const base = {
        id: p.id,
        name: p.name,
        isHost: p.isHost,
        connected: p.connected,
        romHash: p.romHash,
        romTitle: p.romTitle || null,
        badges: p.badges || 0,
        pose: p.pose
          ? {
              mapGroup: p.pose.mapGroup,
              mapNum: p.pose.mapNum,
              routeId: p.pose.routeId,
              inBattle: Boolean(p.pose.inBattle)
            }
          : null,
        party: p.party
      };
      if (!isCoop) {
        base.team = p.team;
      }
      return base;
    }),
    ...(isCoop ? { routes: room.routes } : { teamRoutes: room.teamRoutes }),
    auditLog: room.auditLog
  };
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room, event = null, persist = true) {
  room.lastActivityAt = Date.now();
  const snapshot = JSON.stringify({
    type: 'ROOM_STATE',
    room: serializeRoom(room),
    event
  });

  for (const p of room.players) {
    if (p.ws && p.ws.readyState === 1) {
      p.ws.send(snapshot);
    }
  }

  if (persist) {
    scheduleRoomPersist(room);
  }
}

function pickAvailableTeam(room, requestedTeam) {
  if (isCoopRoom(room)) return null;
  const validTeams = room.formatMeta.teams;
  const maxPerTeam = room.formatMeta.perTeam;

  if (validTeams.includes(requestedTeam)) {
    const count = room.players.filter((p) => p.team === requestedTeam).length;
    if (count < maxPerTeam) return requestedTeam;
  }

  for (const t of validTeams) {
    const count = room.players.filter((p) => p.team === t).length;
    if (count < maxPerTeam) return t;
  }

  return null;
}

const wss = new WebSocketServer({
  server,
  maxPayload: 256 * 1024 // Limite de 256KB por frame WebSocket contra picos de RAM
});

const heartbeatInterval = setInterval(() => {
  for (const client of wss.clients) {
    if (client.isAlive === false) {
      client.terminate();
      continue;
    }
    client.isAlive = false;
    client.ping();
  }
}, 30000);
if (typeof heartbeatInterval.unref === 'function') heartbeatInterval.unref();

const idleSweepInterval = setInterval(() => {
  sweepIdleRooms();
}, 10 * 60 * 1000);
if (typeof idleSweepInterval.unref === 'function') idleSweepInterval.unref();

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  let currentRoom = null;
  let currentPlayer = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (msg.type === 'JOIN_ROOM') {
      const reqMode = msg.mode === 'join' ? 'join' : (msg.mode === 'create' ? 'create' : 'auto');
      let room = null;

      if (reqMode === 'join') {
        const lookupCode = String(msg.roomId || '').trim();
        if (!lookupCode) {
          sendJson(ws, { type: 'ERROR', code: 'ROOM_CODE_REQUIRED', message: 'Informe o código fixo da sala para entrar.' });
          return;
        }
        room = findRoomByCodeOrId(lookupCode);
        if (!room) {
          sendJson(ws, { type: 'ERROR', code: 'ROOM_NOT_FOUND', message: 'Sala não encontrada. Confira o código ou crie uma nova sala.' });
          return;
        }
        room.lastActivityAt = Date.now();
      } else {
        const targetRoomId = reqMode === 'create' ? '' : msg.roomId;
        room = getOrCreateRoom(targetRoomId, {
          console: msg.console,
          format: msg.format,
          gameVersion: msg.gameVersion,
          rules: msg.rules,
          randomizer: msg.randomizer,
          password: msg.password,
          hostPlayerId: msg.playerId
        });
      }

      const playerId = String(msg.playerId || `p-${Date.now()}`).slice(0, 40);
      const isExistingPlayer = room.players.some((p) => p.id === playerId);

      if (room.passwordHash && !isExistingPlayer) {
        if (!verifyPassword(String(msg.password || ''), room.passwordHash)) {
          sendJson(ws, { type: 'ERROR', code: 'BAD_PASSWORD', message: 'Senha da sala incorreta ou protegida por senha.' });
          return;
        }
      }
      const playerName = String(msg.playerName || 'Treinador').trim().slice(0, 20) || 'Treinador';

      if (currentRoom && currentPlayer && currentRoom.id !== room.id) {
        currentPlayer.connected = false;
        currentPlayer.ws = null;
        currentPlayer.pose = null;
        if (rooms.has(currentRoom.id)) {
          const leftPayload = JSON.stringify({
            type: 'PARTNER_LEFT',
            playerId: currentPlayer.id
          });
          for (const peer of currentRoom.players) {
            if (isSameGroup(currentRoom, peer, currentPlayer) && peer.id !== currentPlayer.id && peer.ws && peer.ws.readyState === 1) {
              peer.ws.send(leftPayload);
            }
          }
          broadcastRoom(currentRoom);
        }
      }

      let player = room.players.find((p) => p.id === playerId);
      if (player) {
        player.name = playerName;
        player.connected = true;
        player.ws = ws;
      } else {
        const isCoop = isCoopRoom(room);
        let chosenTeam = null;

        if (isCoop) {
          if (room.players.length >= room.formatMeta.maxPlayers) {
            sendJson(ws, { type: 'ERROR', message: 'Esta sala já atingiu o limite máximo de jogadores.' });
            return;
          }
        } else {
          chosenTeam = pickAvailableTeam(room, msg.team);
          if (!chosenTeam) {
            sendJson(ws, { type: 'ERROR', message: 'Esta sala já atingiu o limite máximo de jogadores.' });
            return;
          }
        }

        const isFirstHost = room.players.length === 0;
        if (isFirstHost && !room.hostPlayerId) {
          room.hostPlayerId = playerId;
        }
        if (isStoryCoopRoom(room)) {
          if (!room.storyCoop) {
            room.storyCoop = createInitialStoryCoopState(room.hostPlayerId || playerId, room.console);
          } else if (isFirstHost && !room.storyCoop.activeControllerId) {
            room.storyCoop.activeControllerId = playerId;
          }
        }

        player = {
          id: playerId,
          name: playerName,
          ...(isCoop ? {} : { team: chosenTeam }),
          isHost: isFirstHost,
          connected: true,
          romHash: null,
          romTitle: null,
          badges: 0,
          pose: null,
          party: [],
          rawParty: [],
          ws
        };
        room.players.push(player);
        addAudit(
          room,
          'INFO',
          isCoop ? `${player.name} entrou na sala.` : `${player.name} entrou na sala no Time ${player.team}.`
        );
      }

      currentRoom = room;
      currentPlayer = player;
      broadcastRoom(room);
      sendJson(ws, {
        type: 'MY_ROOMS_LIST',
        rooms: listRoomsCreatedBy(playerId)
      });
      if (isStoryCoopRoom(room) && room.console === 'gba') {
        for (const peer of room.players) {
          if (peer.id !== player.id && Array.isArray(peer.rawParty) && peer.rawParty.length > 0) {
            sendJson(ws, {
              type: 'PARTNER_PARTY_SYNC',
              playerId: peer.id,
              playerName: peer.name,
              slots: peer.rawParty
            });
          }
        }
        if (room.storyCoop?.progressSync?.trainerFlagsHex || room.storyCoop?.progressSync?.badgeMask) {
          sendJson(ws, {
            type: 'COOP_STORY_PROGRESS',
            trainerFlagsHex: room.storyCoop.progressSync.trainerFlagsHex,
            badgeMask: room.storyCoop.progressSync.badgeMask,
            defeatedTrainersCount: room.storyCoop.progressSync.defeatedTrainersCount,
            badgeCount: room.storyCoop.progressSync.badgeCount
          });
        }
      }
      return;
    }

    if (msg.type === 'LIST_MY_ROOMS') {
      const reqPlayerId = String(msg.playerId || currentPlayer?.id || '').trim().slice(0, 40);
      sendJson(ws, {
        type: 'MY_ROOMS_LIST',
        rooms: listRoomsCreatedBy(reqPlayerId)
      });
      return;
    }

    if (msg.type === 'DELETE_ROOM') {
      const reqPlayerId = String(msg.playerId || currentPlayer?.id || '').trim().slice(0, 40);
      const lookup = String(msg.roomId || msg.roomCode || '').trim().slice(0, 40);
      const targetRoom = lookup ? findRoomByCodeOrId(lookup) : currentRoom;
      if (!targetRoom) {
        sendJson(ws, { type: 'ERROR', code: 'ROOM_NOT_FOUND', message: 'Sala não encontrada.' });
        sendJson(ws, { type: 'MY_ROOMS_LIST', rooms: listRoomsCreatedBy(reqPlayerId) });
        return;
      }

      const actorId = currentRoom && targetRoom.id === currentRoom.id && currentPlayer?.id
        ? currentPlayer.id
        : reqPlayerId;

      Promise.resolve(deleteRoomByCreator(targetRoom, actorId)).then((result) => {
        if (!result.deleted) {
          if (result.code === 'NOT_HOST') {
            sendJson(ws, { type: 'ERROR', code: 'NOT_HOST', message: 'Apenas quem criou a sala pode apagá-la.' });
          } else {
            sendJson(ws, { type: 'ERROR', code: 'ROOM_NOT_FOUND', message: 'Sala não encontrada.' });
          }
          return;
        }
        if (currentRoom && currentRoom.id === result.roomId) {
          currentRoom = null;
          currentPlayer = null;
        }
        sendJson(ws, {
          type: 'MY_ROOMS_LIST',
          rooms: listRoomsCreatedBy(actorId)
        });
      });
      return;
    }

    if (!currentRoom || !currentPlayer) return;
    if (!rooms.has(currentRoom.id)) {
      currentRoom = null;
      currentPlayer = null;
      return;
    }
    const room = currentRoom;
    const player = currentPlayer;

    if (msg.type === 'SWITCH_TEAM') {
      if (isCoopRoom(room)) return;
      const targetTeam = msg.team;
      if (!room.formatMeta.teams.includes(targetTeam) || targetTeam === player.team) return;

      const count = room.players.filter((p) => p.team === targetTeam).length;
      if (count >= room.formatMeta.perTeam) {
        sendJson(ws, { type: 'ERROR', message: `O Time ${targetTeam} já está cheio.` });
        return;
      }

      player.team = targetTeam;
      addAudit(room, 'INFO', `${player.name} mudou para o Time ${targetTeam}.`);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'UPDATE_RULES') {
      if (!player.isHost || !msg.rules) return;
      Object.assign(room.rules, msg.rules);
      addAudit(room, 'INFO', `${player.name} atualizou as regras da sala.`);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'UPDATE_RANDOMIZER') {
      if (!player.isHost) {
        sendJson(ws, {
          type: 'ERROR',
          code: 'NOT_HOST',
          message: 'Apenas o host pode alterar o Randomizer da sala.'
        });
        return;
      }
      if (!msg.randomizer || typeof msg.randomizer !== 'object') return;
      const merged = { ...(room.randomizer || DEFAULT_RANDOMIZER), ...msg.randomizer };
      room.randomizer = normalizeRandomizerConfig(merged, room.console, room.gameVersion);
      addAudit(
        room,
        'INFO',
        room.randomizer.enabled
          ? `${player.name} atualizou o Randomizer (Seed: ${room.randomizer.seed || 'AUTO'}).`
          : `${player.name} desativou o Randomizer da sala.`
      );
      broadcastRoom(room, { kind: 'RANDOMIZER_UPDATED' });
      return;
    }

    if (msg.type === 'UPDATE_ROOM') {
      if (!player.isHost) {
        sendJson(ws, { type: 'ERROR', code: 'NOT_HOST', message: 'Apenas o host pode editar as configurações da sala.' });
        return;
      }

      const changes = [];
      if (msg.rules && typeof msg.rules === 'object') {
        for (const key of Object.keys(DEFAULT_RULES)) {
          if (typeof msg.rules[key] === 'boolean') {
            room.rules[key] = msg.rules[key];
          }
        }
        changes.push('regras');
      }

      let randomizerChanged = false;
      if (msg.randomizer && typeof msg.randomizer === 'object') {
        const mergedRand = { ...(room.randomizer || DEFAULT_RANDOMIZER), ...msg.randomizer };
        const nextRand = normalizeRandomizerConfig(mergedRand, room.console, room.gameVersion);
        if (JSON.stringify(nextRand) !== JSON.stringify(room.randomizer || DEFAULT_RANDOMIZER)) {
          room.randomizer = nextRand;
          randomizerChanged = true;
          changes.push('randomizer');
        }
      }

      if (msg.removePassword === true) {
        if (room.passwordHash) {
          room.passwordHash = null;
          changes.push('senha removida');
        }
      } else if (typeof msg.newPassword === 'string' && msg.newPassword.trim().length > 0) {
        room.passwordHash = hashPassword(msg.newPassword.trim().slice(0, 32));
        changes.push('senha atualizada');
      }

      if (changes.length > 0) {
        addAudit(room, 'INFO', `${player.name} editou a sala: ${changes.join(', ')}.`);
      }
      broadcastRoom(room, { kind: 'ROOM_UPDATED', randomizerChanged });
      return;
    }

    if (msg.type === 'ROM_LOADED') {
      player.romHash = msg.romHash || 'loaded';
      player.romTitle = msg.romTitle ? String(msg.romTitle).trim().slice(0, 48) : null;
      const romDesc = player.romTitle || (room.console === 'nds' ? 'cartucho Nintendo DS' : 'cartucho GBA');
      addAudit(room, 'INFO', `${player.name} carregou ${romDesc}.`);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'UPDATE_BADGES') {
      const raw = Number(msg.badges);
      if (!Number.isFinite(raw)) return;
      const nextBadges = Math.max(0, Math.min(8, Math.floor(raw)));
      if (nextBadges !== (player.badges || 0)) {
        if (nextBadges > (player.badges || 0)) {
          addAudit(room, 'LINK', `${player.name} conquistou a ${nextBadges}ª Insígnia!`);
        }
        player.badges = nextBadges;
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'RAM_SYNC') {
      if (Array.isArray(msg.party)) {
        player.party = msg.party.slice(0, 6);
        if (typeof msg.badges === 'number' && Number.isFinite(msg.badges)) {
          const nextBadges = Math.max(0, Math.min(8, Math.floor(msg.badges)));
          if (nextBadges > (player.badges || 0)) {
            addAudit(room, 'LINK', `${player.name} conquistou a ${nextBadges}ª Insígnia!`);
          }
          player.badges = nextBadges;
        }
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'PLAYER_POS' && msg.pose) {
      const rawPose = msg.pose;
      const mapGroup = Number(rawPose.mapGroup);
      const mapNum = Number(rawPose.mapNum);
      const x = Number(rawPose.x);
      const y = Number(rawPose.y);
      if (
        !Number.isFinite(mapGroup) ||
        !Number.isFinite(mapNum) ||
        !Number.isFinite(x) ||
        !Number.isFinite(y)
      ) {
        return;
      }

      const validFacing = ['up', 'down', 'left', 'right'].includes(rawPose.facing) ? rawPose.facing : 'down';
      const sanitizedPose = {
        mapGroup: Math.max(0, Math.min(255, Math.floor(mapGroup))),
        mapNum: Math.max(0, Math.min(255, Math.floor(mapNum))),
        routeId: rawPose.routeId !== null && rawPose.routeId !== undefined ? Number(rawPose.routeId) : null,
        x: Math.max(0, Math.min(1024, Math.floor(x))),
        y: Math.max(0, Math.min(1024, Math.floor(y))),
        facing: validFacing,
        moving: Boolean(rawPose.moving),
        gender: rawPose.gender === 1 ? 1 : 0,
        inBattle: Boolean(rawPose.inBattle)
      };

      player.pose = sanitizedPose;

      let badgesChanged = false;
      if (typeof msg.badges === 'number' && Number.isFinite(msg.badges)) {
        const nextBadges = Math.max(0, Math.min(8, Math.floor(msg.badges)));
        if (nextBadges !== (player.badges || 0)) {
          if (nextBadges > (player.badges || 0)) {
            addAudit(room, 'LINK', `${player.name} conquistou a ${nextBadges}ª Insígnia!`);
          }
          player.badges = nextBadges;
          badgesChanged = true;
        }
      }

      const isCoop = isCoopRoom(room);
      const relayObj = {
        type: 'PARTNER_POS',
        playerId: player.id,
        playerName: player.name,
        pose: sanitizedPose,
        badges: player.badges || 0
      };
      if (!isCoop) {
        relayObj.team = player.team;
      }
      const relayPayload = JSON.stringify(relayObj);

      for (const peer of room.players) {
        if (isSameGroup(room, peer, player) && peer.id !== player.id && peer.ws && peer.ws.readyState === 1) {
          peer.ws.send(relayPayload);
        }
      }

      if (badgesChanged) {
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'ROUTE_ENCOUNTER') {
      const isCoop = isCoopRoom(room);
      const routeId = Number(msg.routeId);
      const routeName = String(msg.routeName || `Rota #${routeId}`);
      const routeBag = getRouteBag(room, player);
      if (!routeBag) return;

      let record = routeBag[routeId];

      if (
        room.rules.firstEncounterOnly &&
        record &&
        (record.linkStatus === 'FAILED' ||
          record.linkStatus === 'DEAD_PENDING_RELEASE' ||
          record.linkStatus === 'RELEASED' ||
          record.members[player.id])
      ) {
        sendJson(ws, {
          type: 'ERROR',
          message: isCoop
            ? `1º Encontro: ${routeName} já foi utilizada ou bloqueada nesta sala.`
            : `1º Encontro: ${routeName} já foi utilizada ou bloqueada para o Time ${player.team}.`
        });
        return;
      }

      if (msg.status === 'CAPTURED' && msg.pokemon && room.rules.dupesClause) {
        const isDupe = Object.values(routeBag).some(
          (r) =>
            r.routeId !== routeId &&
            r.linkStatus !== 'RELEASED' &&
            Object.values(r.members).some((m) => m.pokemon && m.pokemon.speciesId === msg.pokemon.speciesId)
        );
        if (isDupe) {
          const detail = isCoop
            ? `Dupes Clause: ${msg.pokemon.speciesName} repetido na ${routeName}.`
            : `Dupes Clause: ${msg.pokemon.speciesName} repetido na ${routeName} (Time ${player.team}).`;
          addAudit(room, 'VIOLATION', `${player.name}: ${detail}`);
          broadcastRoom(room, { type: 'VIOLATION_ALERT', player: player.name, detail });
          return;
        }
      }

      if (!record) {
        record = {
          routeId,
          routeName,
          linkStatus: 'AVAILABLE',
          syncedNickname: null,
          members: {}
        };
        routeBag[routeId] = record;
      }

      record.members[player.id] = {
        playerId: player.id,
        playerName: player.name,
        status: msg.status,
        pokemon: msg.pokemon || null
      };

      if (msg.status === 'FAILED') {
        record.linkStatus = 'FAILED';
        addAudit(
          room,
          'DEATH',
          isCoop
            ? `${player.name} falhou o encontro em ${routeName}.`
            : `${player.name} falhou o encontro em ${routeName} (Time ${player.team}).`
        );
        broadcastRoom(room);
        return;
      }

      if (msg.status === 'CAPTURED' && msg.pokemon) {
        if (!record.syncedNickname && msg.pokemon.nickname) {
          record.syncedNickname = msg.pokemon.nickname;
        } else if (
          room.rules.syncNicknames &&
          record.syncedNickname &&
          msg.pokemon.nickname !== record.syncedNickname
        ) {
          msg.pokemon.nickname = record.syncedNickname;
          sendJson(ws, {
            type: 'ENFORCE_NICKNAME',
            routeId,
            pid: msg.pokemon.pid,
            nickname: record.syncedNickname
          });
        }

        const groupPlayers = room.players.filter((p) => isSameGroup(room, p, player));
        const targetCount = Math.max(2, groupPlayers.length);
        const capturedCount = Object.values(record.members).filter((m) => m.status === 'CAPTURED').length;

        record.linkStatus = capturedCount >= targetCount ? 'LINKED' : 'PARTIAL';

        const linkSuffix = isCoop ? '' : ` (Time ${player.team})`;
        addAudit(
          room,
          record.linkStatus === 'LINKED' ? 'LINK' : 'CAPTURE',
          record.linkStatus === 'LINKED'
            ? `Soul Link formado em ${routeName}${linkSuffix} — "${record.syncedNickname}"!`
            : `${player.name} capturou ${msg.pokemon.nickname || msg.pokemon.speciesName} em ${routeName}.`
        );
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'NICKNAME_SET') {
      const routeId = Number(msg.routeId);
      const record = getRouteBag(room, player)?.[routeId];
      const cleanNick = String(msg.nickname || '').trim().slice(0, 12);
      if (!record || !cleanNick) return;

      record.syncedNickname = cleanNick;
      if (record.members[player.id]?.pokemon) {
        record.members[player.id].pokemon.nickname = cleanNick;
      }

      if (room.rules.syncNicknames) {
        for (const member of Object.values(record.members)) {
          if (member?.pokemon) {
            member.pokemon.nickname = cleanNick;
          }
        }
        for (const peer of room.players) {
          if (isSameGroup(room, peer, player) && peer.id !== player.id) {
            sendJson(peer.ws, {
              type: 'ENFORCE_NICKNAME',
              routeId,
              pid: null,
              nickname: cleanNick
            });
          }
        }
      }

      addAudit(room, 'INFO', `${player.name} definiu apelido "${cleanNick}" em ${record.routeName}.`);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'POKEMON_FAINTED') {
      const isCoop = isCoopRoom(room);
      const routeId = Number(msg.routeId);
      const record = getRouteBag(room, player)?.[routeId];
      const victimName = msg.nickname || msg.speciesName || 'Pokémon';
      const autoReleaseActive = Boolean(room.rules.permadeathSyncRelease && room.rules.autoRelease);

      if (record) {
        if (record.members[player.id]?.pokemon) {
          record.members[player.id].pokemon.hp = 0;
        }
        if (room.rules.permadeathSyncRelease) {
          if (autoReleaseActive) {
            for (const member of Object.values(record.members)) {
              if (member.status === 'CAPTURED') {
                member.released = true;
              }
            }
            record.linkStatus = 'RELEASED';
          } else {
            record.linkStatus = 'DEAD_PENDING_RELEASE';
          }
          for (const peer of room.players) {
            if (isSameGroup(room, peer, player)) {
              sendJson(peer.ws, {
                type: 'MANDATORY_RELEASE',
                routeId,
                routeName: record.routeName,
                victimName,
                causedBy: player.name,
                originPlayerId: player.id,
                pid: msg.pid || null,
                autoRelease: autoReleaseActive
              });
            }
          }
        }
      }

      const suffix = autoReleaseActive ? ' Release automático aplicado em você e na dupla.' : '';
      addAudit(
        room,
        'DEATH',
        isCoop
          ? `${victimName} de ${player.name} morreu em ${record?.routeName || `Rota #${routeId}`}!${suffix}`
          : `${victimName} de ${player.name} morreu em ${record?.routeName || `Rota #${routeId}`} (Time ${player.team})!${suffix}`
      );
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'POKEMON_RELEASED') {
      const routeId = Number(msg.routeId);
      const record = getRouteBag(room, player)?.[routeId];
      const autoReleaseActive = Boolean(room.rules.permadeathSyncRelease && room.rules.autoRelease);
      const victimName = msg.nickname || msg.speciesName || 'Pokémon';
      if (record && record.members[player.id]) {
        record.members[player.id].released = true;
        if (autoReleaseActive) {
          for (const member of Object.values(record.members)) {
            if (member.status === 'CAPTURED') {
              member.released = true;
            }
          }
          record.linkStatus = 'RELEASED';
          for (const peer of room.players) {
            if (isSameGroup(room, peer, player) && peer.id !== player.id) {
              sendJson(peer.ws, {
                type: 'MANDATORY_RELEASE',
                routeId,
                routeName: record.routeName,
                victimName,
                causedBy: player.name,
                originPlayerId: player.id,
                pid: null,
                autoRelease: true
              });
            }
          }
        } else {
          const capturedMembers = Object.values(record.members).filter((m) => m.status === 'CAPTURED');
          if (capturedMembers.every((m) => m.released)) {
            record.linkStatus = 'RELEASED';
          }
        }
      }
      addAudit(
        room,
        'INFO',
        autoReleaseActive
          ? `${player.name} fez Release de ${victimName} (${record?.routeName || `Rota #${routeId}`}) — Release automático replicado para a dupla.`
          : `${player.name} fez Release de ${victimName} (${record?.routeName || `Rota #${routeId}`}).`
      );
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'BATTLE_DEFEAT') {
      const resetSave = Boolean(room.rules.resetSaveOnDefeat);
      const routeName = String(msg.routeName || '').trim().slice(0, 48);
      const locSuffix = routeName ? ` (${routeName})` : '';
      const resetSuffix = resetSave ? ' Save resetado automaticamente.' : '';
      addAudit(room, 'DEATH', `${player.name} perdeu a batalha${locSuffix}!${resetSuffix}`);
      broadcastRoom(room, {
        type: 'BATTLE_DEFEAT_ALERT',
        playerId: player.id,
        playerName: player.name,
        routeName,
        resetSave
      });
      return;
    }

    if (msg.type === 'RESET_RUN_RECORDS') {
      const clearGroup = msg.clearGroup !== false;
      player.party = [];
      player.badges = 0;
      player.pose = null;

      if (clearGroup) {
        if (isCoopRoom(room)) {
          room.routes = {};
          if (room.storyCoop) {
            room.storyCoop.doubleBattleActive = false;
            room.storyCoop.battleTurnSlot = -1;
            room.storyCoop.squadArmedBy = '';
            room.storyCoop.squadLeaderName = '';
            room.storyCoop.activeBattle = null;
            room.storyCoop.progressSync = {
              trainerFlagsHex: '',
              badgeMask: 0,
              defeatedTrainersCount: 0,
              badgeCount: 0
            };
          }
          for (const p of room.players) {
            p.party = [];
            p.badges = 0;
            p.pose = null;
          }
        } else if (player.team && room.teamRoutes?.[player.team]) {
          room.teamRoutes[player.team] = {};
          for (const p of room.players) {
            if (p.team === player.team) {
              p.party = [];
              p.badges = 0;
              p.pose = null;
            }
          }
        }
      }

      const reason = msg.reason === 'defeat' ? 'após derrota' : 'ao apagar o save';
      addAudit(room, 'INFO', `${player.name} limpou os registros da run (${reason}).`);
      broadcastRoom(room, {
        kind: 'RUN_RECORDS_RESET',
        playerId: player.id,
        playerName: player.name,
        clearGroup
      });
      return;
    }

    if (msg.type === 'COOP_LINK_STATE') {
      if (!isCoopRoom(room) || room.console !== 'gba') return;
      if (!room.storyCoop) room.storyCoop = createInitialStoryCoopState(room.hostPlayerId || player.id, 'gba');
      if (!room.storyCoop.linkCable) {
        room.storyCoop.linkCable = { active: false, activePlayer: 1, romTitle: '' };
      }
      const nextActive = typeof msg.active === 'boolean' && player.isHost ? msg.active : room.storyCoop.linkCable.active;
      if (typeof msg.active === 'boolean' && player.isHost) {
        room.storyCoop.linkCable.active = msg.active;
        if (!msg.active) {
          room.storyCoop.hostStreaming = false;
        }
      }
      if ((msg.activePlayer === 1 || msg.activePlayer === 2) && (player.isHost || nextActive)) {
        room.storyCoop.linkCable.activePlayer = msg.activePlayer;
      }
      if (typeof msg.romTitle === 'string' && player.isHost) {
        room.storyCoop.linkCable.romTitle = msg.romTitle.trim().slice(0, 48);
      }
      if (player.isHost && msg.active === true) {
        addAudit(room, 'LINK', `${player.name} iniciou sessão Cabo Link (2 jogadores) no ${room.storyCoop.linkCable.romTitle || 'GBA'}.`);
      } else if (player.isHost && msg.active === false) {
        addAudit(room, 'INFO', `${player.name} encerrou a sessão Cabo Link.`);
        const stopPayload = JSON.stringify({ type: 'COOP_STREAM_ENDED', hostPlayerId: player.id });
        const hostPeer = room.players.find((p) => p.isHost && p.ws && p.ws.readyState === 1);
        if (hostPeer) sendJson(hostPeer.ws, { type: 'COOP_RELEASE_ALL' });
        for (const peer of room.players) {
          if (peer.id !== player.id && peer.ws && peer.ws.readyState === 1) {
            peer.ws.send(stopPayload);
          }
        }
      }
      broadcastRoom(room, { kind: 'LINK_CABLE_UPDATED' });
      return;
    }

    if (msg.type === 'COOP_LINK_INPUT') {
      if (!isCoopRoom(room) || room.console !== 'gba' || player.isHost) return;
      const button = String(msg.button || '');
      const state = msg.state === 'down' ? 'down' : msg.state === 'up' ? 'up' : '';
      if (!state || !ALLOWED_COOP_BUTTONS.has(button)) return;
      const hostPeer = room.players.find((p) => p.isHost && p.ws && p.ws.readyState === 1);
      if (hostPeer) {
        sendJson(hostPeer.ws, {
          type: 'COOP_LINK_REMOTE_INPUT',
          fromPlayerId: player.id,
          fromPlayerName: player.name,
          button,
          state
        });
      }
      return;
    }

    if (msg.type === 'COOP_STREAM_FRAME') {
      const linkActive = Boolean(isCoopRoom(room) && room.storyCoop?.linkCable?.active);
      if ((!isStoryCoopRoom(room) && !linkActive) || !player.isHost) return;
      if (!room.storyCoop) room.storyCoop = createInitialStoryCoopState(player.id);

      const frame = typeof msg.frame === 'string' ? msg.frame : '';
      const bottomFrame = typeof msg.bottomFrame === 'string' ? msg.bottomFrame : null;
      if (!frame.startsWith('data:image/') || frame.length > MAX_COOP_FRAME_BYTES) return;
      if (bottomFrame && (!bottomFrame.startsWith('data:image/') || bottomFrame.length > MAX_COOP_FRAME_BYTES)) return;

      const wasStreaming = Boolean(room.storyCoop.hostStreaming);
      room.storyCoop.hostStreaming = true;
      room.lastActivityAt = Date.now();

      const relay = JSON.stringify({
        type: 'COOP_FRAME',
        hostPlayerId: player.id,
        console: msg.console === 'nds' ? 'nds' : 'gba',
        frame,
        ...(bottomFrame ? { bottomFrame } : {}),
        seq: Number(msg.seq) || 0
      });

      for (const peer of room.players) {
        if (peer.id !== player.id && peer.ws && peer.ws.readyState === 1 && peer.ws.bufferedAmount < 256 * 1024) {
          peer.ws.send(relay);
        }
      }

      if (!wasStreaming) {
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'COOP_STREAM_STOP') {
      const linkCoop = Boolean(isCoopRoom(room) && room.console === 'gba');
      if ((!isStoryCoopRoom(room) && !linkCoop) || !player.isHost) return;
      if (room.storyCoop) {
        room.storyCoop.hostStreaming = false;
      }
      const stopPayload = JSON.stringify({ type: 'COOP_STREAM_ENDED', hostPlayerId: player.id });
      for (const peer of room.players) {
        if (peer.id !== player.id && peer.ws && peer.ws.readyState === 1) {
          peer.ws.send(stopPayload);
        }
      }
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'COOP_INPUT') {
      if (!isStoryCoopRoom(room) || player.isHost) return;
      const button = String(msg.button || '');
      const state = msg.state === 'down' ? 'down' : msg.state === 'up' ? 'up' : '';
      if (!state || !ALLOWED_COOP_BUTTONS.has(button)) return;

      const sc = room.storyCoop || createInitialStoryCoopState(room.hostPlayerId);
      const allowed = state === 'up' || sc.controlMode === 'shared' || sc.activeControllerId === player.id;
      if (!allowed) return;

      const hostPeer = room.players.find((p) => p.isHost && p.ws && p.ws.readyState === 1);
      if (hostPeer) {
        sendJson(hostPeer.ws, {
          type: 'COOP_REMOTE_INPUT',
          fromPlayerId: player.id,
          fromPlayerName: player.name,
          button,
          state
        });
      }
      return;
    }

    if (msg.type === 'COOP_TOUCH') {
      if (!isStoryCoopRoom(room) || player.isHost) return;
      const action = msg.action === 'down' || msg.action === 'move' || msg.action === 'up' ? msg.action : '';
      if (!action) return;

      const sc = room.storyCoop || createInitialStoryCoopState(room.hostPlayerId);
      const allowed = action === 'up' || sc.controlMode === 'shared' || sc.activeControllerId === player.id;
      if (!allowed) return;

      const x = Math.max(0, Math.min(255, Math.round(Number(msg.x) || 0)));
      const y = Math.max(0, Math.min(191, Math.round(Number(msg.y) || 0)));

      const hostPeer = room.players.find((p) => p.isHost && p.ws && p.ws.readyState === 1);
      if (hostPeer) {
        sendJson(hostPeer.ws, {
          type: 'COOP_REMOTE_TOUCH',
          fromPlayerId: player.id,
          fromPlayerName: player.name,
          action,
          x,
          y
        });
      }
      return;
    }

    if (msg.type === 'COOP_SET_CONTROL') {
      if (!isStoryCoopRoom(room)) return;
      if (!room.storyCoop) room.storyCoop = createInitialStoryCoopState(room.hostPlayerId);
      const sc = room.storyCoop;

      const canManage =
        player.isHost ||
        sc.controlMode === 'shared' ||
        sc.activeControllerId === player.id;

      if (!canManage) {
        sendJson(ws, {
          type: 'ERROR',
          code: 'NO_CONTROL',
          message: 'Aguarde o parceiro passar o controle.'
        });
        return;
      }

      let changed = false;
      if (player.isHost && (msg.controlMode === 'shared' || msg.controlMode === 'turn')) {
        if (sc.controlMode !== msg.controlMode) {
          sc.controlMode = msg.controlMode;
          changed = true;
        }
      }

      if (typeof msg.activeControllerId === 'string' && msg.activeControllerId.trim()) {
        const target = room.players.find((p) => p.id === msg.activeControllerId.trim());
        if (target && sc.activeControllerId !== target.id) {
          sc.activeControllerId = target.id;
          changed = true;
        }
      }

      if (msg.battleTurnSlot === 0 || msg.battleTurnSlot === 1) {
        if (sc.battleTurnSlot !== msg.battleTurnSlot) {
          sc.battleTurnSlot = msg.battleTurnSlot;
          changed = true;
        }
      }

      if (changed) {
        const hostPeer = room.players.find((p) => p.isHost && p.ws && p.ws.readyState === 1);
        if (hostPeer) {
          sendJson(hostPeer.ws, { type: 'COOP_RELEASE_ALL' });
        }
        broadcastRoom(room, { kind: 'COOP_CONTROL_UPDATED' });
      }
      return;
    }

    if (msg.type === 'COOP_BATTLE_STATE') {
      if (!isStoryCoopRoom(room)) return;
      if (!room.storyCoop) room.storyCoop = createInitialStoryCoopState(room.hostPlayerId, room.console);
      let changed = false;
      if (typeof msg.doubleBattleActive === 'boolean' && room.storyCoop.doubleBattleActive !== msg.doubleBattleActive) {
        room.storyCoop.doubleBattleActive = msg.doubleBattleActive;
        changed = true;
      }
      if (typeof msg.doubleBattlesPatched === 'number' && Number.isFinite(msg.doubleBattlesPatched)) {
        const nextCount = Math.max(0, Math.min(2000, Math.floor(msg.doubleBattlesPatched)));
        if (nextCount > (room.storyCoop.doubleBattlesPatched || 0) || player.isHost) {
          if (room.storyCoop.doubleBattlesPatched !== nextCount) {
            room.storyCoop.doubleBattlesPatched = nextCount;
            changed = true;
          }
        }
      }
      if (typeof msg.doubleBattlesExpanded === 'number' && Number.isFinite(msg.doubleBattlesExpanded)) {
        const nextExp = Math.max(0, Math.min(1000, Math.floor(msg.doubleBattlesExpanded)));
        if (room.storyCoop.doubleBattlesExpanded !== nextExp) {
          room.storyCoop.doubleBattlesExpanded = nextExp;
          changed = true;
        }
      }
      if (changed) {
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'COOP_PARTY_SYNC') {
      if (!isStoryCoopRoom(room) || room.console !== 'gba') return;
      const slots = sanitizeCoopRawPartySlots(msg.slots);
      player.rawParty = slots;
      const relay = JSON.stringify({
        type: 'PARTNER_PARTY_SYNC',
        playerId: player.id,
        playerName: player.name,
        slots
      });
      for (const peer of room.players) {
        if (peer.id !== player.id && peer.ws && peer.ws.readyState === 1) {
          peer.ws.send(relay);
        }
      }
      return;
    }

    if (msg.type === 'COOP_STORY_PROGRESS') {
      if (!isStoryCoopRoom(room) || room.console !== 'gba') return;
      if (!room.storyCoop) room.storyCoop = createInitialStoryCoopState(room.hostPlayerId, room.console);
      const cur = room.storyCoop.progressSync || {
        trainerFlagsHex: '',
        badgeMask: 0,
        defeatedTrainersCount: 0,
        badgeCount: 0
      };
      const merged = mergeStoryProgressHex(cur.trainerFlagsHex, msg.trainerFlagsHex, cur.badgeMask, msg.badgeMask);
      if (merged.changed || (!cur.trainerFlagsHex && merged.trainerFlagsHex)) {
        room.storyCoop.progressSync = {
          trainerFlagsHex: merged.trainerFlagsHex,
          badgeMask: merged.badgeMask,
          defeatedTrainersCount: merged.defeatedTrainersCount,
          badgeCount: merged.badgeCount
        };
        const relay = JSON.stringify({
          type: 'COOP_STORY_PROGRESS',
          fromPlayerId: player.id,
          fromPlayerName: player.name,
          trainerFlagsHex: merged.trainerFlagsHex,
          badgeMask: merged.badgeMask,
          defeatedTrainersCount: merged.defeatedTrainersCount,
          badgeCount: merged.badgeCount
        });
        for (const peer of room.players) {
          if (peer.id !== player.id && peer.ws && peer.ws.readyState === 1) {
            peer.ws.send(relay);
          }
        }
        broadcastRoom(room, null, true);
      }
      return;
    }

    if (msg.type === 'COOP_BATTLE_ARM') {
      if (!isStoryCoopRoom(room) || room.console !== 'gba') return;
      if (!room.storyCoop) room.storyCoop = createInitialStoryCoopState(room.hostPlayerId, room.console);
      const armed = Boolean(msg.armed);
      if (armed) {
        room.storyCoop.squadArmedBy = player.id;
        room.storyCoop.squadLeaderName = player.name;
      } else if (room.storyCoop.squadArmedBy === player.id) {
        room.storyCoop.squadArmedBy = '';
        room.storyCoop.squadLeaderName = '';
      }
      const payload = JSON.stringify({
        type: 'COOP_BATTLE_ARMED',
        armed,
        leaderId: player.id,
        leaderName: player.name,
        leaderMons: sanitizeCoopMonPreviewList(msg.leaderMons),
        partnerMons: sanitizeCoopMonPreviewList(msg.partnerMons)
      });
      for (const peer of room.players) {
        if (peer.id !== player.id && peer.ws && peer.ws.readyState === 1) {
          peer.ws.send(payload);
        }
      }
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'COOP_BATTLE_START') {
      if (!isStoryCoopRoom(room) || room.console !== 'gba') return;
      if (!room.storyCoop) room.storyCoop = createInitialStoryCoopState(room.hostPlayerId, room.console);
      const partner = room.players.find((p) => p.id !== player.id);
      if (!partner) return;

      const leaderMons = sanitizeCoopMonPreviewList(msg.leaderMons);
      const partnerMons = sanitizeCoopMonPreviewList(msg.partnerMons);
      room.storyCoop.doubleBattleActive = true;
      room.storyCoop.battleTurnSlot = -1;
      room.storyCoop.squadArmedBy = player.id;
      room.storyCoop.squadLeaderName = player.name;
      room.storyCoop.activeBattle = {
        leaderId: player.id,
        leaderName: player.name,
        partnerId: partner.id,
        partnerName: partner.name,
        activeTurnSlot: -1,
        startedAt: Date.now(),
        leaderMons,
        partnerMons
      };

      if (partner.ws && partner.ws.readyState === 1) {
        sendJson(partner.ws, {
          type: 'COOP_BATTLE_STARTED',
          leaderId: player.id,
          leaderName: player.name,
          partnerId: partner.id,
          partnerName: partner.name,
          leaderMons,
          partnerMons
        });
      }
      addAudit(room, 'LINK', `${player.name} e ${partner.name} entraram em Batalha em Dupla Co-op!`);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'COOP_BATTLE_TURN') {
      if (!isStoryCoopRoom(room) || room.console !== 'gba') return;
      const ab = room.storyCoop?.activeBattle;
      if (!ab || ab.leaderId !== player.id) return;
      const nextSlot = msg.slot === 0 || msg.slot === 1 ? msg.slot : -1;
      if (ab.activeTurnSlot === nextSlot) return;
      ab.activeTurnSlot = nextSlot;
      room.storyCoop.battleTurnSlot = nextSlot;

      const turnMsg = JSON.stringify({
        type: 'COOP_BATTLE_TURN_UPDATE',
        slot: nextSlot,
        leaderId: ab.leaderId,
        partnerId: ab.partnerId,
        battleControlMode: room.storyCoop.battleControlMode || 'auto'
      });
      for (const peer of room.players) {
        if (peer.ws && peer.ws.readyState === 1) {
          peer.ws.send(turnMsg);
        }
      }
      // Solta botões remotos ao trocar de turno para não vazar comandos entre P1 e P2
      sendJson(ws, { type: 'COOP_RELEASE_ALL' });
      return;
    }

    if (msg.type === 'COOP_BATTLE_CONTROL_MODE') {
      if (!isStoryCoopRoom(room) || room.console !== 'gba') return;
      if (!room.storyCoop) room.storyCoop = createInitialStoryCoopState(room.hostPlayerId, room.console);
      let changed = false;
      if (msg.battleControlMode === 'auto' || msg.battleControlMode === 'shared') {
        if (room.storyCoop.battleControlMode !== msg.battleControlMode) {
          room.storyCoop.battleControlMode = msg.battleControlMode;
          changed = true;
        }
      }
      if (room.storyCoop.activeBattle && (msg.forceTurnSlot === 0 || msg.forceTurnSlot === 1 || msg.forceTurnSlot === -1)) {
        room.storyCoop.activeBattle.activeTurnSlot = msg.forceTurnSlot;
        room.storyCoop.battleTurnSlot = msg.forceTurnSlot;
        changed = true;
        const leaderPeer = room.players.find((p) => p.id === room.storyCoop.activeBattle.leaderId && p.ws?.readyState === 1);
        if (leaderPeer) sendJson(leaderPeer.ws, { type: 'COOP_RELEASE_ALL' });
      }
      if (changed) {
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'COOP_BATTLE_FRAME') {
      if (!isStoryCoopRoom(room) || room.console !== 'gba') return;
      const ab = room.storyCoop?.activeBattle;
      if (!ab || ab.leaderId !== player.id) return;
      const frame = typeof msg.frame === 'string' ? msg.frame : '';
      if (!frame.startsWith('data:image/') || frame.length > MAX_COOP_FRAME_BYTES) return;
      const partnerPeer = room.players.find((p) => p.id === ab.partnerId && p.ws && p.ws.readyState === 1);
      if (partnerPeer && partnerPeer.ws.bufferedAmount < 256 * 1024) {
        partnerPeer.ws.send(
          JSON.stringify({
            type: 'COOP_BATTLE_FRAME',
            leaderId: player.id,
            frame,
            seq: Number(msg.seq) || 0,
            activeTurnSlot: ab.activeTurnSlot
          })
        );
      }
      return;
    }

    if (msg.type === 'COOP_BATTLE_INPUT') {
      if (!isStoryCoopRoom(room) || room.console !== 'gba') return;
      const ab = room.storyCoop?.activeBattle;
      if (!ab || ab.partnerId !== player.id) return;
      const button = String(msg.button || '');
      const state = msg.state === 'down' ? 'down' : msg.state === 'up' ? 'up' : '';
      if (!state || !ALLOWED_COOP_BUTTONS.has(button)) return;

      const mode = room.storyCoop.battleControlMode || 'auto';
      const allowed = state === 'up' || mode === 'shared' || ab.activeTurnSlot === 1;
      if (!allowed) return;

      const leaderPeer = room.players.find((p) => p.id === ab.leaderId && p.ws && p.ws.readyState === 1);
      if (leaderPeer) {
        sendJson(leaderPeer.ws, {
          type: 'COOP_BATTLE_REMOTE_INPUT',
          fromPlayerId: player.id,
          fromPlayerName: player.name,
          button,
          state
        });
      }
      return;
    }

    if (msg.type === 'COOP_BATTLE_END') {
      if (!isStoryCoopRoom(room) || room.console !== 'gba') return;
      if (!room.storyCoop) return;
      const ab = room.storyCoop.activeBattle;
      const partnerId = ab?.partnerId || '';
      const partnerUpdates = sanitizeCoopRawPartySlots(msg.partnerUpdates);

      room.storyCoop.activeBattle = null;
      room.storyCoop.doubleBattleActive = false;
      room.storyCoop.battleTurnSlot = -1;
      if (room.storyCoop.squadArmedBy === player.id) {
        room.storyCoop.squadArmedBy = '';
        room.storyCoop.squadLeaderName = '';
      }

      if (partnerId) {
        const partnerPeer = room.players.find((p) => p.id === partnerId && p.ws && p.ws.readyState === 1);
        if (partnerPeer) {
          sendJson(partnerPeer.ws, {
            type: 'COOP_BATTLE_SYNC_BACK',
            leaderId: player.id,
            leaderName: player.name,
            partnerUpdates
          });
        }
      }
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'RULE_VIOLATION') {
      const detail = String(msg.detail || 'Infração de regra detectada.');
      addAudit(room, 'VIOLATION', `${player.name}: ${detail}`);
      broadcastRoom(room, {
        type: 'VIOLATION_ALERT',
        player: player.name,
        detail
      });
    }
  });

  ws.on('close', () => {
    if (currentRoom && currentPlayer) {
      if (!rooms.has(currentRoom.id)) {
        currentRoom = null;
        currentPlayer = null;
        return;
      }
      currentPlayer.connected = false;
      currentPlayer.ws = null;
      currentPlayer.pose = null;
      const leftPayload = JSON.stringify({
        type: 'PARTNER_LEFT',
        playerId: currentPlayer.id
      });
      for (const peer of currentRoom.players) {
        if (isSameGroup(currentRoom, peer, currentPlayer) && peer.id !== currentPlayer.id && peer.ws && peer.ws.readyState === 1) {
          peer.ws.send(leftPayload);
        }
      }
      if (isStoryCoopRoom(currentRoom)) {
        const sc = currentRoom.storyCoop;
        if (sc?.activeBattle && (sc.activeBattle.leaderId === currentPlayer.id || sc.activeBattle.partnerId === currentPlayer.id)) {
          const otherId = sc.activeBattle.leaderId === currentPlayer.id
            ? sc.activeBattle.partnerId
            : sc.activeBattle.leaderId;
          sc.activeBattle = null;
          sc.doubleBattleActive = false;
          sc.battleTurnSlot = -1;
          if (sc.squadArmedBy === currentPlayer.id) {
            sc.squadArmedBy = '';
            sc.squadLeaderName = '';
          }
          const otherPeer = currentRoom.players.find((p) => p.id === otherId && p.ws && p.ws.readyState === 1);
          if (otherPeer) {
            sendJson(otherPeer.ws, {
              type: 'COOP_BATTLE_SYNC_BACK',
              leaderId: currentPlayer.id,
              leaderName: currentPlayer.name,
              partnerUpdates: [],
              aborted: true
            });
            sendJson(otherPeer.ws, { type: 'COOP_RELEASE_ALL' });
          }
        } else if (sc?.squadArmedBy === currentPlayer.id) {
          sc.squadArmedBy = '';
          sc.squadLeaderName = '';
        }

        if (currentPlayer.isHost && sc) {
          sc.hostStreaming = false;
          if (sc.linkCable) sc.linkCable.active = false;
          const stopPayload = JSON.stringify({ type: 'COOP_STREAM_ENDED', hostPlayerId: currentPlayer.id });
          for (const peer of currentRoom.players) {
            if (peer.id !== currentPlayer.id && peer.ws && peer.ws.readyState === 1) {
              peer.ws.send(stopPayload);
            }
          }
        } else if (!currentPlayer.isHost) {
          const hostPeer = currentRoom.players.find((p) => p.isHost && p.ws && p.ws.readyState === 1);
          if (hostPeer) {
            sendJson(hostPeer.ws, { type: 'COOP_RELEASE_ALL', fromPlayerId: currentPlayer.id });
          }
        }
      } else if (isCoopRoom(currentRoom) && currentRoom.storyCoop?.linkCable?.active) {
        const sc = currentRoom.storyCoop;
        if (currentPlayer.isHost) {
          sc.linkCable.active = false;
          sc.hostStreaming = false;
          const stopPayload = JSON.stringify({ type: 'COOP_STREAM_ENDED', hostPlayerId: currentPlayer.id });
          for (const peer of currentRoom.players) {
            if (peer.id !== currentPlayer.id && peer.ws && peer.ws.readyState === 1) {
              peer.ws.send(stopPayload);
            }
          }
        } else {
          const hostPeer = currentRoom.players.find((p) => p.isHost && p.ws && p.ws.readyState === 1);
          if (hostPeer) {
            sendJson(hostPeer.ws, { type: 'COOP_RELEASE_ALL', fromPlayerId: currentPlayer.id });
          }
        }
      }
      broadcastRoom(currentRoom);
    }
  });
});

async function hydrateRoomsFromDb() {
  if (!dbRepo) return;
  try {
    const stored = await dbRepo.loadAllRooms(200);
    for (const r of stored) {
      const format = FORMAT_META[r.format] ? r.format : 'coop2_story';
      const formatMeta = FORMAT_META[format];
      const isCoop = Boolean(formatMeta.isCoop);
      const cleanId = r.roomKey || crypto.createHash('sha256').update(String(r.id)).digest('hex').slice(0, 16);
      if (rooms.has(cleanId)) continue;
      const resolved = resolveConsoleAndGame(null, r.gameVersion);
      const hydratedCode = !isHashLikeRoomId(r.id) ? r.id : generateFixedRoomCode(resolved.console, resolved.gameVersion);
      const hydratedPlayers = (r.players || []).map((p) => ({ ...p, connected: false, ws: null, pose: null, rawParty: [] }));
      const hostPlayerId = r.hostUserId || hydratedPlayers.find((p) => p.isHost)?.id || '';
      rooms.set(cleanId, {
        id: cleanId,
        roomCode: hydratedCode,
        displayName: hydratedCode,
        console: resolved.console,
        format,
        formatMeta,
        isCoop,
        gameVersion: resolved.gameVersion,
        hostPlayerId,
        passwordHash: r.passwordHash || null,
        rules: { ...DEFAULT_RULES, ...(r.rules || {}) },
        randomizer: normalizeRandomizerConfig(r.randomizer, resolved.console, resolved.gameVersion),
        storyCoop: formatMeta.isStoryCoop ? createInitialStoryCoopState(hostPlayerId, resolved.console) : null,
        players: hydratedPlayers,
        routes: isCoop ? (r.routes || {}) : null,
        teamRoutes: isCoop ? null : (r.teamRoutes || {}),
        auditLog: Array.isArray(r.auditLog) ? r.auditLog.slice(0, 100) : [],
        lastActivityAt: r.updatedAt || Date.now()
      });
    }
    if (stored.length > 0) {
      console.info(`[DB] ${stored.length} sala(s) restaurada(s) do PostgreSQL.`);
    }
  } catch (err) {
    console.warn('[DB] Não foi possível hidratar salas na inicialização:', err?.message || err);
  }
}

async function shutdownGracefully() {
  clearInterval(heartbeatInterval);
  clearInterval(idleSweepInterval);
  for (const timer of pendingPersistTimers.values()) {
    clearTimeout(timer);
  }
  pendingPersistTimers.clear();
  try {
    wss.close();
    server.close();
    if (dbRepo) await dbRepo.close();
  } catch {}
  process.exit(0);
}

if (require.main === module) {
  hydrateRoomsFromDb().finally(() => {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(
        `[Soulinker] Web Server rodando na porta ${PORT} (GBA WASM: ${checkWasmCoreAvailable()}, NDS WASM: ${checkNdsCoreAvailable()})`
      );
    });
  });
  process.once('SIGTERM', shutdownGracefully);
  process.once('SIGINT', shutdownGracefully);
}

module.exports = {
  server,
  wss,
  rooms,
  FORMAT_META,
  VALID_CONSOLES,
  resolveConsoleAndGame,
  generateFixedRoomCode,
  normalizeRandomizerConfig,
  checkWasmCoreAvailable,
  checkNdsCoreAvailable,
  isCoopRoom,
  getRouteBag,
  isSameGroup,
  getOrCreateRoom,
  findRoomByCodeOrId,
  serializeRoom,
  serializeRoomSummary,
  isRoomCreator,
  listRoomsCreatedBy,
  deleteRoomByCreator,
  pickAvailableTeam,
  sweepIdleRooms
};
