const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { createRepository } = require('./db');
const {
  validateUsername,
  validatePassword,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
  buildSessionCookie,
  clearSessionCookie,
  extractTokenFromRequest
} = require('./auth');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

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
  '2v2': { label: '2v2 (2 Duplas)', teams: ['A', 'B'], perTeam: 2 },
  '2v2v2': { label: '2v2v2 (3 Duplas)', teams: ['A', 'B', 'C'], perTeam: 2 },
  '3v3': { label: '3v3 (2 Trios)', teams: ['A', 'B'], perTeam: 3 },
  'coop2': { label: 'Cooperativo 2 Jogadores', teams: ['A'], perTeam: 2 },
  'coop3': { label: 'Cooperativo 3 Jogadores', teams: ['A'], perTeam: 3 },
  'coop4': { label: 'Cooperativo 4 Jogadores', teams: ['A'], perTeam: 4 }
};

function isCompetitiveRoom(room) {
  return Boolean(room?.formatMeta?.teams && room.formatMeta.teams.length > 1);
}

const DEFAULT_RULES = {
  forceSetMode: true,
  noItemsInBattle: true,
  permadeathSyncRelease: true,
  syncNicknames: true,
  firstEncounterOnly: true,
  dupesClause: true,
  enforceLevelCap: true,
  notifyAllItems: false
};

const DEFAULT_RANDOMIZER = {
  enabled: false,
  seed: '',
  wild: true,
  starters: true,
  trainers: true,
  items: false,
  abilities: false,
  moves: false,
  fixImpossibleEvos: true
};

function sanitizeRules(rawRules = {}) {
  const out = { ...DEFAULT_RULES };
  if (!rawRules || typeof rawRules !== 'object') return out;
  for (const key of Object.keys(DEFAULT_RULES)) {
    if (typeof rawRules[key] === 'boolean') {
      out[key] = rawRules[key];
    }
  }
  return out;
}

function sanitizeRandomizer(raw = {}) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_RANDOMIZER };
  const cleanSeed = String(raw.seed || '')
    .replace(/[\r\n\t\0]/g, '')
    .trim()
    .slice(0, 24);
  return {
    enabled: Boolean(raw.enabled && cleanSeed),
    seed: cleanSeed,
    wild: raw.wild !== undefined ? Boolean(raw.wild) : true,
    starters: raw.starters !== undefined ? Boolean(raw.starters) : true,
    trainers: raw.trainers !== undefined ? Boolean(raw.trainers) : true,
    items: raw.items !== undefined ? Boolean(raw.items) : false,
    abilities: raw.abilities !== undefined ? Boolean(raw.abilities) : false,
    moves: raw.moves !== undefined ? Boolean(raw.moves) : false,
    fixImpossibleEvos: raw.fixImpossibleEvos !== undefined ? Boolean(raw.fixImpossibleEvos) : true
  };
}

function defaultInitialCap(gameVersion) {
  return gameVersion === 'firered' ? 14 : 15;
}

const repo = createRepository();
const rooms = new Map();
const pendingRoomWrites = new Map();

function queuePersistRoom(room) {
  const key = room.roomKey || room.id.toLowerCase();
  if (pendingRoomWrites.has(key)) return;
  const timer = setTimeout(async () => {
    pendingRoomWrites.delete(key);
    try {
      await repo.upsertRoom(room);
    } catch (err) {
      console.error('[DB] Erro ao persistir sala:', err);
    }
  }, 50);
  pendingRoomWrites.set(key, timer);
}

async function flushPersistRoom(room) {
  const key = room.roomKey || room.id.toLowerCase();
  if (pendingRoomWrites.has(key)) {
    clearTimeout(pendingRoomWrites.get(key));
    pendingRoomWrites.delete(key);
  }
  try {
    await repo.upsertRoom(room);
  } catch (err) {
    console.error('[DB] Erro ao salvar sala:', err);
  }
}

function cancelPendingRoomWrite(roomKey) {
  if (pendingRoomWrites.has(roomKey)) {
    clearTimeout(pendingRoomWrites.get(roomKey));
    pendingRoomWrites.delete(roomKey);
  }
}

function isSameOriginOrHeaderVerified(req) {
  if (String(req.headers.authorization || '').startsWith('Bearer ')) {
    return true;
  }
  if (String(req.headers['x-requested-with'] || '').toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === String(host).split(',')[0].trim();
  } catch {
    return false;
  }
}

async function bootstrapRooms() {
  try {
    await repo.init();
    const loaded = await repo.loadAllRooms();
    for (const r of loaded) {
      const key = (r.roomKey || r.id).toLowerCase();
      const gameVer = r.gameVersion === 'firered' ? 'firered' : 'emerald';
      rooms.set(key, {
        ...r,
        roomKey: key,
        gameVersion: gameVer,
        formatMeta: FORMAT_META[r.format] || FORMAT_META['coop4'],
        rules: sanitizeRules(r.rules),
        randomizer: sanitizeRandomizer(r.randomizer),
        milestoneKeys: new Set(),
        players: (r.players || []).map((p) => ({
          ...p,
          isHost: Boolean(r.hostUserId && p.id === r.hostUserId) || Boolean(p.isHost),
          badgesCount: Number.isFinite(Number(p.badgesCount)) ? Number(p.badgesCount) : 0,
          currentLevelCap: Number.isFinite(Number(p.currentLevelCap)) ? Number(p.currentLevelCap) : defaultInitialCap(gameVer),
          capturesCount: Number.isFinite(Number(p.capturesCount)) ? Number(p.capturesCount) : 0,
          deathsCount: Number.isFinite(Number(p.deathsCount)) ? Number(p.deathsCount) : 0,
          ws: null,
          connected: false
        }))
      });
    }
    console.info(`[Rooms] ${rooms.size} sala(s) carregada(s) (${repo.mode}).`);
  } catch (err) {
    console.error('[Bootstrap] Falha ao carregar banco/salas:', err);
  }
}

const bootstrapReady = bootstrapRooms();

function checkWasmCoreAvailable() {
  const vendorDir = path.join(PUBLIC_DIR, 'vendor', 'mgba');
  return (
    fs.existsSync(path.join(vendorDir, 'mgba.js')) &&
    fs.existsSync(path.join(vendorDir, 'mgba.wasm'))
  );
}

function applyIsolationHeaders(res) {
  // Obrigatório para habilitar SharedArrayBuffer (crossOriginIsolated = true) no mGBA WASM
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

function sendHttpJson(res, statusCode, data, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        settled = true;
        reject(Object.assign(new Error('Payload muito grande.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (settled) return;
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error('JSON inválido.'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => {
      if (!settled) reject(err);
    });
  });
}

async function resolveAuthenticatedUser(req, explicitToken = null) {
  const token = explicitToken || extractTokenFromRequest(req);
  if (!token) return null;
  const decoded = verifySessionToken(token);
  if (!decoded) return null;
  const user = await repo.findUserById(decoded.id);
  if (!user) return null;
  return { id: user.id, username: user.username };
}

const server = http.createServer(async (req, res) => {
  applyIsolationHeaders(res);

  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(reqUrl.pathname);

  if (pathname === '/api/health' || pathname === '/health') {
    await bootstrapReady;
    const wasmCoreAvailable = checkWasmCoreAvailable();
    sendHttpJson(res, 200, {
      ok: true,
      wasmCoreAvailable,
      dbMode: repo.mode,
      timestamp: new Date().toISOString()
    });
    return;
  }

  if (pathname === '/api/auth/register' && req.method === 'POST') {
    await bootstrapReady;
    try {
      const body = await readJsonBody(req);
      const userCheck = validateUsername(body.username);
      if (!userCheck.ok) {
        sendHttpJson(res, 400, { error: userCheck.error });
        return;
      }
      const passCheck = validatePassword(body.password);
      if (!passCheck.ok) {
        sendHttpJson(res, 400, { error: passCheck.error });
        return;
      }

      const passwordHash = hashPassword(passCheck.password);
      const created = await repo.createUser({
        username: userCheck.username,
        usernameLower: userCheck.usernameLower,
        passwordHash
      });

      const token = signSessionToken({ id: created.id, username: created.username });
      sendHttpJson(
        res,
        201,
        { ok: true, user: { id: created.id, username: created.username }, token },
        { 'Set-Cookie': buildSessionCookie(token, req) }
      );
    } catch (err) {
      if (err && err.code === 'USER_EXISTS') {
        sendHttpJson(res, 409, { error: 'Este nome de usuário já está em uso.' });
        return;
      }
      if (err && err.statusCode) {
        sendHttpJson(res, err.statusCode, { error: err.message });
        return;
      }
      console.error('[Auth] Erro no cadastro:', err);
      sendHttpJson(res, 500, { error: 'Erro interno ao criar conta.' });
    }
    return;
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    await bootstrapReady;
    try {
      const body = await readJsonBody(req);
      const cleanUser = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!cleanUser || !password) {
        sendHttpJson(res, 400, { error: 'Informe usuário e senha.' });
        return;
      }
      if (cleanUser.length > 20 || password.length > 64) {
        sendHttpJson(res, 400, { error: 'Usuário (máx. 20) ou senha (máx. 64) excede o limite de caracteres.' });
        return;
      }

      const found = await repo.findUserByUsername(cleanUser);
      if (!found || !verifyPassword(password, found.passwordHash)) {
        sendHttpJson(res, 401, { error: 'Usuário ou senha incorretos.' });
        return;
      }

      const token = signSessionToken({ id: found.id, username: found.username });
      sendHttpJson(
        res,
        200,
        { ok: true, user: { id: found.id, username: found.username }, token },
        { 'Set-Cookie': buildSessionCookie(token, req) }
      );
    } catch (err) {
      if (err && err.statusCode) {
        sendHttpJson(res, err.statusCode, { error: err.message });
        return;
      }
      console.error('[Auth] Erro no login:', err);
      sendHttpJson(res, 500, { error: 'Erro interno no login.' });
    }
    return;
  }

  if (pathname === '/api/auth/me' && req.method === 'GET') {
    await bootstrapReady;
    try {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendHttpJson(res, 200, { ok: true, authenticated: false, user: null });
        return;
      }
      sendHttpJson(res, 200, { ok: true, authenticated: true, user });
    } catch (err) {
      console.error('[Auth] Erro ao verificar sessão:', err);
      sendHttpJson(res, 500, { error: 'Erro ao validar sessão.' });
    }
    return;
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    sendHttpJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': clearSessionCookie(req) }
    );
    return;
  }

  if (pathname === '/api/rooms/mine' && req.method === 'GET') {
    await bootstrapReady;
    try {
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendHttpJson(res, 401, { error: 'Autenticação necessária.' });
        return;
      }

      const myRooms = [];
      for (const room of rooms.values()) {
        const isHost = room.hostUserId === user.id;
        const member = room.players.find((p) => p.id === user.id);
        if (isHost || member) {
          myRooms.push({
            id: room.id,
            format: room.format,
            gameVersion: room.gameVersion,
            isHost,
            hostName: room.hostName || 'Host',
            hasPassword: Boolean(room.passwordHash),
            team: member?.team || 'A',
            playerCount: room.players.length,
            onlineCount: room.players.filter((p) => p.connected).length,
            randomizerEnabled: Boolean(room.randomizer?.enabled),
            randomizerSeed: room.randomizer?.seed || '',
            updatedAt: room.updatedAt || Date.now()
          });
        }
      }
      myRooms.sort((a, b) => b.updatedAt - a.updatedAt);
      sendHttpJson(res, 200, { ok: true, rooms: myRooms.slice(0, 12) });
    } catch (err) {
      console.error('[Rooms] Erro ao listar salas:', err);
      sendHttpJson(res, 500, { error: 'Erro ao listar suas salas.' });
    }
    return;
  }

  if (pathname.startsWith('/api/rooms/') && req.method === 'DELETE') {
    await bootstrapReady;
    try {
      if (!isSameOriginOrHeaderVerified(req)) {
        sendHttpJson(res, 403, { error: 'Origem da requisição não autorizada.' });
        return;
      }

      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        sendHttpJson(res, 401, { error: 'Autenticação necessária.' });
        return;
      }

      const rawRoomId = pathname.slice('/api/rooms/'.length).trim();
      const roomKey = rawRoomId.slice(0, 32).toLowerCase();
      if (!roomKey || roomKey === 'mine' || rawRoomId.includes('/')) {
        sendHttpJson(res, 400, { error: 'Código da sala inválido.' });
        return;
      }

      const room = rooms.get(roomKey);
      if (!room) {
        sendHttpJson(res, 404, { error: 'Sala não encontrada.' });
        return;
      }

      if (!room.hostUserId || room.hostUserId !== user.id) {
        sendHttpJson(res, 403, { error: 'Apenas o criador (Host) da sala pode apagá-la.' });
        return;
      }

      cancelPendingRoomWrite(roomKey);
      rooms.delete(roomKey);
      await repo.deleteRoom(roomKey);

      for (const p of room.players) {
        if (typeof p.detachDeletedRoom === 'function') {
          p.detachDeletedRoom();
        }
        if (p.ws && p.ws.readyState === 1) {
          sendJson(p.ws, {
            type: 'ROOM_DELETED',
            roomId: room.id,
            deletedBy: user.username
          });
        }
      }

      sendHttpJson(res, 200, { ok: true, deletedRoomId: room.id });
    } catch (err) {
      console.error('[Rooms] Erro ao apagar sala:', err);
      sendHttpJson(res, 500, { error: 'Erro interno ao apagar sala.' });
    }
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
  const resolvedPath = path.normalize(path.join(PUBLIC_DIR, relativePath));

  // Bloqueia path traversal fora de /public
  if (!resolvedPath.startsWith(PUBLIC_DIR)) {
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

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stats.size,
      'Cache-Control': ext === '.wasm' ? 'public, max-age=3600' : 'no-cache'
    });

    const stream = fs.createReadStream(resolvedPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    });
    stream.pipe(res);
  });
});

// ======================== MULTIPLAYER SOUL LINK ENGINE ========================

function generateUniqueRoomCode(existingRoomsMap = rooms) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 24; attempt++) {
    let code = 'SOUL-';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    code += '-';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    if (!existingRoomsMap.has(code.toLowerCase())) {
      return code;
    }
  }
  return `SOUL-${Date.now().toString(36).toUpperCase().slice(-8)}`;
}

function getOrCreateRoom(roomId, options = {}, hostUser = null) {
  const rawId = String(roomId || 'emerald-link').trim().slice(0, 32) || 'emerald-link';
  const roomKey = rawId.toLowerCase();
  const cleanPassword = options.password ? String(options.password).slice(0, 32) : '';
  if (rooms.has(roomKey)) {
    const r = rooms.get(roomKey);
    if (!r.hostUserId && hostUser) {
      r.hostUserId = hostUser.id;
      r.hostName = hostUser.username;
    }
    if (cleanPassword && !r.passwordHash && hostUser && r.hostUserId === hostUser.id) {
      r.passwordHash = hashPassword(cleanPassword);
    }
    return r;
  }

  const format = FORMAT_META[options.format] ? options.format : 'coop4';
  const formatMeta = FORMAT_META[format];
  const gameVersion = options.gameVersion === 'firered' ? 'firered' : 'emerald';
  const passwordHash = cleanPassword ? hashPassword(cleanPassword) : null;

  const teamRoutes = {};
  for (const t of formatMeta.teams) {
    teamRoutes[t] = {};
  }

  const room = {
    id: rawId,
    roomKey,
    format,
    formatMeta,
    gameVersion,
    hostUserId: hostUser?.id || '',
    hostName: hostUser?.username || 'Host',
    passwordHash,
    rules: sanitizeRules(options.rules),
    randomizer: sanitizeRandomizer(options.randomizer),
    milestoneKeys: new Set(),
    players: [],
    teamRoutes,
    auditLog: [],
    updatedAt: Date.now()
  };

  rooms.set(roomKey, room);
  flushPersistRoom(room);
  return room;
}

function addAudit(room, severity, message) {
  room.auditLog.unshift({
    timestamp: Date.now(),
    severity,
    message
  });
  if (room.auditLog.length > 120) {
    room.auditLog.length = 120;
  }
  room.updatedAt = Date.now();
  queuePersistRoom(room);
}

function isValidScreenFrame(frame) {
  if (typeof frame !== 'string') return false;
  if (frame.length < 32 || frame.length > 131072) return false;
  return /^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(frame);
}

function serializeRoom(room) {
  return {
    id: room.id,
    format: room.format,
    formatMeta: room.formatMeta,
    gameVersion: room.gameVersion,
    hostUserId: room.hostUserId,
    hostName: room.hostName,
    rules: room.rules,
    randomizer: room.randomizer || { ...DEFAULT_RANDOMIZER },
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      isHost: Boolean(room.hostUserId ? p.id === room.hostUserId : p.isHost),
      connected: p.connected,
      sharingScreen: Boolean(p.sharingScreen),
      romHash: p.romHash,
      badgesCount: Number.isFinite(Number(p.badgesCount)) ? Number(p.badgesCount) : 0,
      currentLevelCap: Number.isFinite(Number(p.currentLevelCap)) ? Number(p.currentLevelCap) : defaultInitialCap(room.gameVersion),
      capturesCount: Number.isFinite(Number(p.capturesCount)) ? Number(p.capturesCount) : 0,
      deathsCount: Number.isFinite(Number(p.deathsCount)) ? Number(p.deathsCount) : 0,
      party: p.party
    })),
    teamRoutes: room.teamRoutes,
    auditLog: room.auditLog
  };
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room, event = null) {
  room.updatedAt = Date.now();
  queuePersistRoom(room);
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
}

function pickAvailableTeam(room, requestedTeam) {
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

const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  let currentRoom = null;
  let currentPlayer = null;
  let socketAuthUser = null;

  const upgradeAuthPromise = resolveAuthenticatedUser(req)
    .then((u) => {
      if (u) socketAuthUser = u;
      return u;
    })
    .catch(() => null);

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (msg.type === 'JOIN_ROOM') {
      await bootstrapReady;
      await upgradeAuthPromise;

      let authUser = socketAuthUser;
      if (msg.authToken) {
        const verified = await resolveAuthenticatedUser(req, String(msg.authToken));
        if (verified) {
          authUser = verified;
          socketAuthUser = verified;
        }
      }

      if (!authUser) {
        sendJson(ws, {
          type: 'AUTH_REQUIRED',
          message: 'Faça login ou crie uma conta antes de criar ou entrar em uma sala.'
        });
        return;
      }

      const joinIntent = msg.intent === 'join' || msg.intent === 'create' ? msg.intent : '';
      const rawRequestedRoomId = String(msg.roomId || '').trim().slice(0, 32);
      const effectiveRoomId =
        joinIntent === 'create' && !rawRequestedRoomId
          ? generateUniqueRoomCode(rooms)
          : (rawRequestedRoomId || 'emerald-link');
      const normalizedRoomKey = effectiveRoomId.toLowerCase();
      const existingRoom = rooms.get(normalizedRoomKey);

      if (joinIntent === 'join' && !existingRoom) {
        sendJson(ws, {
          type: 'ERROR',
          message: 'Sala não encontrada. Confira o código ou use a aba "Criar Sala".'
        });
        return;
      }

      if (joinIntent === 'create' && existingRoom) {
        sendJson(ws, {
          type: 'ERROR',
          message: 'Já existe uma sala com esse código. Escolha outro código ou use a aba "Entrar em Sala".'
        });
        return;
      }

      if (existingRoom && existingRoom.passwordHash) {
        const isExistingMember =
          existingRoom.hostUserId === authUser.id ||
          existingRoom.players.some((p) => p.id === authUser.id);
        if (!isExistingMember && !verifyPassword(String(msg.password || '').slice(0, 32), existingRoom.passwordHash)) {
          sendJson(ws, { type: 'ERROR', message: 'Senha da sala incorreta ou sala protegida por senha.' });
          return;
        }
      }

      const room = getOrCreateRoom(
        effectiveRoomId,
        {
          format: msg.format,
          gameVersion: msg.gameVersion,
          rules: msg.rules,
          randomizer: msg.randomizer,
          password: msg.password
        },
        authUser
      );

      const playerId = authUser.id;
      const playerName = String(msg.playerName || authUser.username || 'Treinador').trim().slice(0, 20) || authUser.username;
      const isHost = room.hostUserId === authUser.id;

      if (isHost && msg.applyLobbyConfig === true) {
        if (msg.rules && typeof msg.rules === 'object' && Object.keys(msg.rules).length > 0) {
          room.rules = sanitizeRules({ ...room.rules, ...msg.rules });
        }
        if (msg.randomizer && typeof msg.randomizer === 'object') {
          const prevJson = JSON.stringify(room.randomizer || {});
          const nextRand = sanitizeRandomizer(msg.randomizer);
          room.randomizer = nextRand;
          if (JSON.stringify(nextRand) !== prevJson) {
            addAudit(
              room,
              'INFO',
              nextRand.enabled
                ? `${playerName} ativou Randomizer da sala (Seed: ${nextRand.seed}).`
                : `${playerName} desativou o Randomizer da sala.`
            );
          }
        }
      }

      let player = room.players.find((p) => p.id === playerId);
      if (player) {
        player.name = playerName;
        player.isHost = isHost;
        player.connected = true;
        player.ws = ws;
      } else {
        const chosenTeam = pickAvailableTeam(room, msg.team);
        if (!chosenTeam) {
          sendJson(ws, { type: 'ERROR', message: 'Esta sala já atingiu o limite máximo de jogadores.' });
          return;
        }
        player = {
          id: playerId,
          name: playerName,
          team: chosenTeam,
          isHost,
          connected: true,
          sharingScreen: false,
          lastFrame: null,
          romHash: null,
          badgesCount: 0,
          currentLevelCap: defaultInitialCap(room.gameVersion),
          capturesCount: 0,
          deathsCount: 0,
          party: [],
          ws
        };
        room.players.push(player);
        const joinSuffix = isCompetitiveRoom(room) ? ` no Time ${player.team}` : '';
        addAudit(
          room,
          'INFO',
          `${player.name}${isHost ? ' (Host)' : ''} entrou na sala${joinSuffix}.`
        );
      }

      if (currentRoom && currentRoom !== room && currentPlayer) {
        currentPlayer.connected = false;
        currentPlayer.sharingScreen = false;
        currentPlayer.lastFrame = null;
        currentPlayer.ws = null;
        for (const p of currentRoom.players) {
          if (p.id !== currentPlayer.id && p.ws && p.ws.readyState === 1) {
            sendJson(p.ws, { type: 'PLAYER_SCREEN_OFF', playerId: currentPlayer.id });
          }
        }
        broadcastRoom(currentRoom);
      }

      currentRoom = room;
      currentPlayer = player;
      player.detachDeletedRoom = () => {
        if (currentRoom === room) {
          currentRoom = null;
          currentPlayer = null;
        }
      };
      broadcastRoom(room);

      for (const other of room.players) {
        if (other.id !== player.id && other.connected && other.sharingScreen && other.lastFrame) {
          sendJson(ws, {
            type: 'PLAYER_SCREEN',
            playerId: other.id,
            playerName: other.name,
            team: other.team,
            frame: other.lastFrame,
            timestamp: other.lastFrameAt || Date.now()
          });
        }
      }
      return;
    }

    if (!currentRoom || !currentPlayer || !rooms.has(currentRoom.roomKey)) {
      currentRoom = null;
      currentPlayer = null;
      return;
    }
    const room = currentRoom;
    const player = currentPlayer;

    if (msg.type === 'SWITCH_TEAM') {
      if (!isCompetitiveRoom(room)) return;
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
      if (!player.isHost || room.hostUserId !== player.id || !msg.rules) return;
      for (const key of Object.keys(DEFAULT_RULES)) {
        if (typeof msg.rules[key] === 'boolean') {
          room.rules[key] = msg.rules[key];
        }
      }
      addAudit(room, 'INFO', `${player.name} atualizou as regras da sala.`);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'UPDATE_RANDOMIZER') {
      if (!player.isHost || room.hostUserId !== player.id || !msg.randomizer) return;
      room.randomizer = sanitizeRandomizer(msg.randomizer);
      const statusMsg = room.randomizer.enabled
        ? `Randomizer ativado (Seed: ${room.randomizer.seed}).`
        : 'Randomizer desativado pelo Host.';
      addAudit(room, 'INFO', `${player.name}: ${statusMsg}`);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'UPDATE_ROOM_CONFIG') {
      const nextName = String(msg.playerName || '').trim().slice(0, 20);
      let changed = false;
      if (nextName.length >= 2 && nextName !== player.name) {
        player.name = nextName;
        changed = true;
      }

      if (player.isHost && room.hostUserId === player.id) {
        if (msg.rules && typeof msg.rules === 'object') {
          const nextRules = sanitizeRules({ ...room.rules, ...msg.rules });
          if (JSON.stringify(nextRules) !== JSON.stringify(room.rules)) {
            room.rules = nextRules;
            changed = true;
            addAudit(room, 'INFO', `${player.name} atualizou as regras da sala.`);
          }
        }
        if (msg.randomizer && typeof msg.randomizer === 'object') {
          const prevJson = JSON.stringify(room.randomizer || {});
          const nextRand = sanitizeRandomizer(msg.randomizer);
          room.randomizer = nextRand;
          if (JSON.stringify(nextRand) !== prevJson) {
            changed = true;
            addAudit(
              room,
              'INFO',
              nextRand.enabled
                ? `${player.name} atualizou o Randomizer da sala (Seed: ${nextRand.seed}).`
                : `${player.name} desativou o Randomizer da sala.`
            );
          }
        }
        if (typeof msg.password === 'string' && msg.password.length > 0) {
          room.passwordHash = hashPassword(msg.password.slice(0, 32));
          changed = true;
        }
      }

      if (changed) {
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'ROM_LOADED') {
      player.romHash = msg.romHash || 'loaded';
      const randTag = msg.randomizedSeed ? ` [Randomizer Seed: ${String(msg.randomizedSeed).slice(0, 24)}]` : '';
      addAudit(room, 'INFO', `${player.name} carregou a ROM (${String(player.romHash).slice(0, 8)}...)${randTag}.`);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'RAM_SYNC') {
      if (Array.isArray(msg.party)) {
        player.party = msg.party.slice(0, 6);
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'PLAYER_PROGRESS') {
      const nextBadges = Number(msg.badgesCount);
      const nextCap = Number(msg.currentLevelCap);
      let changed = false;
      if (Number.isFinite(nextBadges)) {
        const clamped = Math.max(0, Math.min(8, Math.floor(nextBadges)));
        if (player.badgesCount !== clamped) {
          player.badgesCount = clamped;
          changed = true;
        }
      }
      if (Number.isFinite(nextCap)) {
        const clampedCap = Math.max(1, Math.min(100, Math.floor(nextCap)));
        if (player.currentLevelCap !== clampedCap) {
          player.currentLevelCap = clampedCap;
          changed = true;
        }
      }
      if (changed) {
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'MILESTONE_EVENT') {
      const kind = ['BADGE', 'EVOLUTION', 'SHINY', 'LEVEL_CAP'].includes(msg.kind) ? msg.kind : 'INFO';
      const detail = String(msg.detail || '').replace(/[\r\n\t\0]/g, '').trim().slice(0, 180);
      const dedupeKey = String(msg.key || '').trim().slice(0, 120);
      if (!detail) return;
      if (!room.milestoneKeys) room.milestoneKeys = new Set();
      if (dedupeKey) {
        const scopedKey = `${player.id}:${dedupeKey}`;
        if (room.milestoneKeys.has(scopedKey)) return;
        room.milestoneKeys.add(scopedKey);
        if (room.milestoneKeys.size > 600) {
          const first = room.milestoneKeys.values().next().value;
          room.milestoneKeys.delete(first);
        }
      }
      const severity = kind === 'LEVEL_CAP' ? 'VIOLATION' : (kind === 'BADGE' || kind === 'SHINY' ? 'LINK' : 'INFO');
      addAudit(room, severity, `${player.name}: ${detail}`);
      broadcastRoom(room, {
        type: 'MILESTONE_ALERT',
        kind,
        player: player.name,
        detail
      });
      return;
    }

    if (msg.type === 'ITEM_EVENT') {
      const now = Date.now();
      const itemName = String(msg.itemName || '').replace(/[\r\n\t\0]/g, '').trim().slice(0, 48);
      if (!itemName) return;
      const qty = Math.max(1, Math.min(999, Math.floor(Number(msg.quantity) || 1)));
      const important = Boolean(msg.important);
      if (!important && !room.rules.notifyAllItems) return;

      const itemKey = `${itemName}:${qty}`;
      if (player._lastItemKey === itemKey && now - (player._lastItemAt || 0) < 1500) return;
      player._lastItemKey = itemKey;
      player._lastItemAt = now;

      const qtyText = qty > 1 ? `${qty}x ` : '';
      const label = important ? `[Item Raro] ` : '';
      const message = `${label}${player.name} obteve ${qtyText}${itemName}.`;
      addAudit(room, 'INFO', message);
      broadcastRoom(room, {
        type: 'ITEM_ALERT',
        player: player.name,
        itemName,
        quantity: qty,
        important
      });
      return;
    }

    if (msg.type === 'ROOM_CHAT') {
      const now = Date.now();
      if (now - (player._lastChatAt || 0) < 350) return;
      const text = String(msg.text || '')
        .replace(/[\r\n\t\0]/g, ' ')
        .trim()
        .slice(0, 120);
      if (!text) return;
      player._lastChatAt = now;

      addAudit(room, 'CHAT', `${player.name}: ${text}`);
      broadcastRoom(room, {
        type: 'CHAT_MESSAGE',
        player: player.name,
        text
      });
      return;
    }

    if (msg.type === 'ROUTE_ENCOUNTER') {
      const routeId = Number(msg.routeId);
      const routeName = String(msg.routeName || `Rota #${routeId}`);
      const teamBag = room.teamRoutes[player.team];
      if (!teamBag) return;

      let record = teamBag[routeId];

      if (
        room.rules.firstEncounterOnly &&
        record &&
        (record.linkStatus === 'FAILED' ||
          record.linkStatus === 'DEAD_PENDING_RELEASE' ||
          record.linkStatus === 'RELEASED' ||
          record.members[player.id])
      ) {
        const scopeMsg = isCompetitiveRoom(room) ? ` para o Time ${player.team}` : '';
        sendJson(ws, {
          type: 'ERROR',
          message: `1º Encontro: ${routeName} já foi utilizada ou bloqueada${scopeMsg}.`
        });
        return;
      }

      if (msg.status === 'CAPTURED' && msg.pokemon && room.rules.dupesClause) {
        const isDupe = Object.values(teamBag).some(
          (r) =>
            r.routeId !== routeId &&
            r.linkStatus !== 'RELEASED' &&
            Object.values(r.members).some((m) => m.pokemon && m.pokemon.speciesId === msg.pokemon.speciesId)
        );
        if (isDupe) {
          const teamTag = isCompetitiveRoom(room) ? ` (Time ${player.team})` : '';
          const detail = `Dupes Clause: ${msg.pokemon.speciesName} repetido na ${routeName}${teamTag}.`;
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
        teamBag[routeId] = record;
      }

      record.members[player.id] = {
        playerId: player.id,
        playerName: player.name,
        status: msg.status,
        pokemon: msg.pokemon || null
      };

      if (msg.status === 'FAILED') {
        record.linkStatus = 'FAILED';
        const teamTag = isCompetitiveRoom(room) ? ` (Time ${player.team})` : '';
        addAudit(room, 'DEATH', `${player.name} falhou o encontro em ${routeName}${teamTag}.`);
        broadcastRoom(room);
        return;
      }

      if (msg.status === 'CAPTURED' && msg.pokemon) {
        const isCustomNick = (pk) =>
          Boolean(pk?.nickname) &&
          pk.nickname.trim().toLowerCase() !== String(pk.speciesName || '').trim().toLowerCase();

        if (!record.syncedNickname && msg.pokemon.nickname) {
          record.syncedNickname = msg.pokemon.nickname;
        } else if (
          room.rules.syncNicknames &&
          record.syncedNickname &&
          isCustomNick(msg.pokemon) &&
          Object.values(record.members).every((m) => !isCustomNick(m.pokemon) || m.playerId === player.id) &&
          msg.pokemon.nickname !== record.syncedNickname
        ) {
          // Primeiro jogador não deu apelido próprio, segundo deu: promove o apelido customizado para todo o time
          record.syncedNickname = msg.pokemon.nickname;
          for (const teammate of room.players) {
            if (teammate.team === player.team && teammate.id !== player.id && record.members[teammate.id]?.pokemon) {
              record.members[teammate.id].pokemon.nickname = record.syncedNickname;
              sendJson(teammate.ws, {
                type: 'ENFORCE_NICKNAME',
                routeId,
                pid: record.members[teammate.id].pokemon.pid || null,
                nickname: record.syncedNickname
              });
            }
          }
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

        const teamPlayers = room.players.filter((p) => p.team === player.team);
        const targetCount = Math.max(2, teamPlayers.length);
        const capturedCount = Object.values(record.members).filter((m) => m.status === 'CAPTURED').length;

        record.linkStatus = capturedCount >= targetCount ? 'LINKED' : 'PARTIAL';

        player.capturesCount = (player.capturesCount || 0) + 1;
        const teamTag = isCompetitiveRoom(room) ? ` (Time ${player.team})` : '';
        addAudit(
          room,
          record.linkStatus === 'LINKED' ? 'LINK' : 'CAPTURE',
          record.linkStatus === 'LINKED'
            ? `Soul Link formado em ${routeName}${teamTag} — "${record.syncedNickname}"!`
            : `${player.name} capturou ${msg.pokemon.nickname || msg.pokemon.speciesName} em ${routeName}.`
        );
        broadcastRoom(room);
      }
      return;
    }

    if (msg.type === 'NICKNAME_SET') {
      const routeId = Number(msg.routeId);
      const record = room.teamRoutes[player.team]?.[routeId];
      if (!record || !msg.nickname) return;

      record.syncedNickname = msg.nickname;
      for (const member of Object.values(record.members)) {
        if (member.pokemon) {
          member.pokemon.nickname = msg.nickname;
        }
      }

      if (room.rules.syncNicknames) {
        for (const teammate of room.players) {
          if (teammate.team === player.team && teammate.id !== player.id) {
            const tmPid = record.members[teammate.id]?.pokemon?.pid || null;
            sendJson(teammate.ws, {
              type: 'ENFORCE_NICKNAME',
              routeId,
              pid: tmPid,
              nickname: msg.nickname
            });
          }
        }
      }

      addAudit(room, 'INFO', `${player.name} definiu apelido "${msg.nickname}" em ${record.routeName}.`);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'POKEMON_FAINTED') {
      const routeId = Number(msg.routeId);
      const record = room.teamRoutes[player.team]?.[routeId];
      const victimName = msg.nickname || msg.speciesName || 'Pokémon';
      player.deathsCount = (player.deathsCount || 0) + 1;

      if (record) {
        if (record.members[player.id]?.pokemon) {
          record.members[player.id].pokemon.hp = 0;
        }
        if (room.rules.permadeathSyncRelease) {
          record.linkStatus = 'DEAD_PENDING_RELEASE';
          for (const teammate of room.players) {
            if (teammate.team === player.team) {
              sendJson(teammate.ws, {
                type: 'MANDATORY_RELEASE',
                routeId,
                routeName: record.routeName,
                victimName,
                causedBy: player.name
              });
            }
          }
        }
      }

      const teamTag = isCompetitiveRoom(room) ? ` (Time ${player.team})` : '';
      addAudit(
        room,
        'DEATH',
        `${victimName} de ${player.name} morreu em ${record?.routeName || `Rota #${routeId}`}${teamTag}!`
      );
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'POKEMON_RELEASED') {
      const routeId = Number(msg.routeId);
      const record = room.teamRoutes[player.team]?.[routeId];
      if (record && record.members[player.id]) {
        record.members[player.id].released = true;
        const capturedMembers = Object.values(record.members).filter((m) => m.status === 'CAPTURED');
        if (capturedMembers.every((m) => m.released)) {
          record.linkStatus = 'RELEASED';
        }
      }
      addAudit(
        room,
        'INFO',
        `${player.name} fez Release de ${msg.nickname || msg.speciesName} (${record?.routeName || `Rota #${routeId}`}).`
      );
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'SCREEN_FRAME') {
      const now = Date.now();
      if (now - (player._lastFrameServerAt || 0) < 40) return;
      if (!isValidScreenFrame(msg.frame)) return;
      player._lastFrameServerAt = now;
      player.sharingScreen = true;
      player.lastFrame = msg.frame;
      player.lastFrameAt = now;

      const payload = JSON.stringify({
        type: 'PLAYER_SCREEN',
        playerId: player.id,
        playerName: player.name,
        team: player.team,
        frame: msg.frame,
        timestamp: now
      });
      for (const other of room.players) {
        if (other.id !== player.id && other.ws && other.ws.readyState === 1 && other.ws.bufferedAmount < 262144) {
          other.ws.send(payload);
        }
      }
      return;
    }

    if (msg.type === 'SCREEN_SHARE_STOP') {
      player.sharingScreen = false;
      player.lastFrame = null;
      for (const other of room.players) {
        if (other.id !== player.id && other.ws && other.ws.readyState === 1) {
          sendJson(other.ws, { type: 'PLAYER_SCREEN_OFF', playerId: player.id });
        }
      }
      return;
    }

    if (msg.type === 'RULE_VIOLATION') {
      const detail = String(msg.detail || 'Infração de regra detectada.').slice(0, 200);
      addAudit(room, 'VIOLATION', `${player.name}: ${detail}`);
      broadcastRoom(room, {
        type: 'VIOLATION_ALERT',
        player: player.name,
        detail
      });
    }
  });

  ws.on('close', () => {
    if (currentRoom && currentPlayer && rooms.has(currentRoom.roomKey)) {
      currentPlayer.connected = false;
      currentPlayer.sharingScreen = false;
      currentPlayer.lastFrame = null;
      currentPlayer.ws = null;
      for (const other of currentRoom.players) {
        if (other.id !== currentPlayer.id && other.ws && other.ws.readyState === 1) {
          sendJson(other.ws, { type: 'PLAYER_SCREEN_OFF', playerId: currentPlayer.id });
        }
      }
      broadcastRoom(currentRoom);
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Emerald Soul Link] Web Server rodando na porta ${PORT} (WASM Ready: ${checkWasmCoreAvailable()})`);
});
