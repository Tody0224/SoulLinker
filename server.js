const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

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
  'coop2_story': { label: 'História Co-op em Dupla (2 Jogadores)', teams: ['A'], perTeam: 2, isStoryCoop: true },
  '2v2': { label: '2v2 (2 Duplas)', teams: ['A', 'B'], perTeam: 2 },
  '2v2v2': { label: '2v2v2 (3 Duplas)', teams: ['A', 'B', 'C'], perTeam: 2 },
  '3v3': { label: '3v3 (2 Trios)', teams: ['A', 'B'], perTeam: 3 },
  'coop2': { label: 'Cooperativo 2 Jogadores', teams: ['A'], perTeam: 2 },
  'coop3': { label: 'Cooperativo 3 Jogadores', teams: ['A'], perTeam: 3 },
  'coop4': { label: 'Cooperativo 4 Jogadores (Sem Competição)', teams: ['A'], perTeam: 4 }
};

const DEFAULT_RULES = {
  forceSetMode: true,
  noItemsInBattle: true,
  permadeathSyncRelease: true,
  syncNicknames: true,
  firstEncounterOnly: true,
  dupesClause: true
};

const rooms = new Map();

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

const server = http.createServer((req, res) => {
  applyIsolationHeaders(res);

  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(reqUrl.pathname);

  if (pathname === '/api/health' || pathname === '/health') {
    const wasmCoreAvailable = checkWasmCoreAvailable();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        ok: true,
        wasmCoreAvailable,
        timestamp: new Date().toISOString()
      })
    );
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

function getOrCreateRoom(roomId, options = {}) {
  const rawId = String(roomId || 'emerald-link').trim() || 'emerald-link';
  const cleanId = crypto.createHash('sha256').update(rawId).digest('hex').slice(0, 16);
  if (rooms.has(cleanId)) {
    const r = rooms.get(cleanId);
    if (options.password && !r.passwordHash) {
      r.passwordHash = crypto.createHash('sha256').update(String(options.password)).digest('hex');
    }
    return r;
  }

  const format = FORMAT_META[options.format] ? options.format : 'coop4';
  const formatMeta = FORMAT_META[format];
  const gameVersion = options.gameVersion === 'firered' ? 'firered' : 'emerald';
  const passwordHash = options.password ? crypto.createHash('sha256').update(String(options.password)).digest('hex') : null;

  const teamRoutes = {};
  for (const t of formatMeta.teams) {
    teamRoutes[t] = {};
  }

  const room = {
    id: cleanId,
    displayName: rawId,
    format,
    formatMeta,
    gameVersion,
    passwordHash,
    rules: { ...DEFAULT_RULES, ...(options.rules || {}) },
    players: [],
    teamRoutes,
    auditLog: []
  };

  rooms.set(cleanId, room);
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
}

function serializeRoom(room) {
  return {
    id: room.id,
    displayName: room.displayName || room.id,
    format: room.format,
    formatMeta: room.formatMeta,
    gameVersion: room.gameVersion,
    rules: room.rules,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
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

wss.on('connection', (ws) => {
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
      const room = getOrCreateRoom(msg.roomId, {
        format: msg.format,
        gameVersion: msg.gameVersion,
        rules: msg.rules,
        password: msg.password
      });

      const playerId = String(msg.playerId || `p-${Date.now()}`).slice(0, 40);
      const isExistingPlayer = room.players.some((p) => p.id === playerId);

      if (room.passwordHash && !isExistingPlayer) {
        const passHash = crypto.createHash('sha256').update(String(msg.password || '')).digest('hex');
        if (passHash !== room.passwordHash) {
          sendJson(ws, { type: 'ERROR', message: 'Senha da sala incorreta ou protegida por senha.' });
          return;
        }
      }
      const playerName = String(msg.playerName || 'Treinador').trim().slice(0, 20) || 'Treinador';

      let player = room.players.find((p) => p.id === playerId);
      if (player) {
        player.name = playerName;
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
          isHost: room.players.length === 0,
          connected: true,
          romHash: null,
          romTitle: null,
          badges: 0,
          pose: null,
          party: [],
          ws
        };
        room.players.push(player);
        addAudit(room, 'INFO', `${player.name} entrou na sala no Time ${player.team}.`);
      }

      currentRoom = room;
      currentPlayer = player;
      broadcastRoom(room);
      return;
    }

    if (!currentRoom || !currentPlayer) return;
    const room = currentRoom;
    const player = currentPlayer;

    if (msg.type === 'SWITCH_TEAM') {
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

    if (msg.type === 'ROM_LOADED') {
      player.romHash = msg.romHash || 'loaded';
      player.romTitle = msg.romTitle ? String(msg.romTitle).trim().slice(0, 48) : null;
      const romDesc = player.romTitle ? player.romTitle : 'cartucho GBA';
      addAudit(room, 'INFO', `${player.name} carregou ${romDesc}.`);
      broadcastRoom(room);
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

      const relayPayload = JSON.stringify({
        type: 'PARTNER_POS',
        playerId: player.id,
        playerName: player.name,
        team: player.team,
        pose: sanitizedPose,
        badges: player.badges || 0
      });

      for (const teammate of room.players) {
        if (teammate.team === player.team && teammate.id !== player.id && teammate.ws && teammate.ws.readyState === 1) {
          teammate.ws.send(relayPayload);
        }
      }

      if (badgesChanged) {
        broadcastRoom(room);
      }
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
        sendJson(ws, {
          type: 'ERROR',
          message: `1º Encontro: ${routeName} já foi utilizada ou bloqueada para o Time ${player.team}.`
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
          const detail = `Dupes Clause: ${msg.pokemon.speciesName} repetido na ${routeName} (Time ${player.team}).`;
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
        addAudit(room, 'DEATH', `${player.name} falhou o encontro em ${routeName} (Time ${player.team}).`);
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

        const teamPlayers = room.players.filter((p) => p.team === player.team);
        const targetCount = Math.max(2, teamPlayers.length);
        const capturedCount = Object.values(record.members).filter((m) => m.status === 'CAPTURED').length;

        record.linkStatus = capturedCount >= targetCount ? 'LINKED' : 'PARTIAL';

        addAudit(
          room,
          record.linkStatus === 'LINKED' ? 'LINK' : 'CAPTURE',
          record.linkStatus === 'LINKED'
            ? `Soul Link formado em ${routeName} (Time ${player.team}) — "${record.syncedNickname}"!`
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
      if (record.members[player.id]?.pokemon) {
        record.members[player.id].pokemon.nickname = msg.nickname;
      }

      if (room.rules.syncNicknames) {
        for (const teammate of room.players) {
          if (teammate.team === player.team && teammate.id !== player.id) {
            sendJson(teammate.ws, {
              type: 'ENFORCE_NICKNAME',
              routeId,
              pid: null,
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

      addAudit(
        room,
        'DEATH',
        `${victimName} de ${player.name} morreu em ${record?.routeName || `Rota #${routeId}`} (Time ${player.team})!`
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
      currentPlayer.connected = false;
      currentPlayer.ws = null;
      currentPlayer.pose = null;
      const leftPayload = JSON.stringify({
        type: 'PARTNER_LEFT',
        playerId: currentPlayer.id
      });
      for (const teammate of currentRoom.players) {
        if (teammate.team === currentPlayer.team && teammate.id !== currentPlayer.id && teammate.ws && teammate.ws.readyState === 1) {
          teammate.ws.send(leftPayload);
        }
      }
      broadcastRoom(currentRoom);
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Emerald Soul Link] Web Server rodando na porta ${PORT} (WASM Ready: ${checkWasmCoreAvailable()})`);
});
