const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MGBA_PKG_ROOT = path.join(__dirname, 'node_modules', '@thenick775', 'mgba-wasm');
const MGBA_DIST_DIR = path.join(MGBA_PKG_ROOT, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const rooms = new Map();

const FORMAT_CONFIG = {
  '2v2': { maxPlayers: 4, teams: ['A', 'B'], perTeam: 2, label: '2v2 (2 Duplas)' },
  '2v2v2': { maxPlayers: 6, teams: ['A', 'B', 'C'], perTeam: 2, label: '2v2v2 (3 Duplas)' },
  '3v3': { maxPlayers: 6, teams: ['A', 'B'], perTeam: 3, label: '3v3 (2 Trios)' }
};

const DEFAULT_RULES = {
  forceSetMode: true,          // Modo SET obrigatório
  noItemsInBattle: true,       // Proibir itens em batalha (exceto Pokébolas)
  permadeathSyncRelease: true, // Morreu = release seu e do seu Soul Link
  syncNicknames: true,         // Apelidos obrigatórios e sincronizados
  firstEncounterOnly: true,    // Apenas 1º encontro por rota
  dupesClause: true            // Cláusula de espécies repetidas por time
};

function createRoom(roomId, hostName, options = {}) {
  const format = FORMAT_CONFIG[options.format] ? options.format : '2v2';
  const gameVersion = options.gameVersion === 'firered' ? 'firered' : 'emerald';
  const rules = { ...DEFAULT_RULES, ...(options.rules || {}) };

  const room = {
    id: roomId,
    format,
    formatMeta: FORMAT_CONFIG[format],
    gameVersion,
    romHash: null,
    rules,
    createdAt: Date.now(),
    players: new Map(),
    teamRoutes: {},
    auditLog: []
  };

  for (const teamId of FORMAT_CONFIG[format].teams) {
    room.teamRoutes[teamId] = {};
  }

  rooms.set(roomId, room);
  appendAudit(room, 'SYSTEM', `Sala "${roomId}" criada (${FORMAT_CONFIG[format].label} • ${gameVersion.toUpperCase()}) por ${hostName}.`);
  return room;
}

function appendAudit(room, severity, message, extra = {}) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    severity,
    message,
    ...extra
  };
  room.auditLog.unshift(entry);
  if (room.auditLog.length > 120) {
    room.auditLog.length = 120;
  }
  return entry;
}

function serializeRoom(room) {
  const playersList = [];
  for (const [, p] of room.players) {
    playersList.push({
      id: p.id,
      name: p.name,
      team: p.team,
      isHost: p.isHost,
      connected: p.connected,
      romHash: p.romHash,
      currentRouteId: p.currentRouteId,
      party: p.party || []
    });
  }

  return {
    id: room.id,
    format: room.format,
    formatMeta: room.formatMeta,
    gameVersion: room.gameVersion,
    romHash: room.romHash,
    rules: room.rules,
    players: playersList,
    teamRoutes: room.teamRoutes,
    auditLog: room.auditLog.slice(0, 60)
  };
}

function broadcastRoom(room, extraPayload = null) {
  const snapshot = serializeRoom(room);
  const msg = JSON.stringify({
    type: 'ROOM_STATE',
    room: snapshot,
    event: extraPayload
  });

  for (const [, player] of room.players) {
    if (player.ws && player.ws.readyState === 1) {
      player.ws.send(msg);
    }
  }
}

function evaluateRouteLinkStatus(room, teamId, routeId) {
  const routeRecord = room.teamRoutes[teamId]?.[routeId];
  if (!routeRecord) return;

  const teamMembers = Array.from(room.players.values()).filter((p) => p.team === teamId);
  const expectedCount = room.formatMeta.perTeam;
  const entries = Object.values(routeRecord.members);

  if (room.rules.firstEncounterOnly && entries.some((e) => e.status === 'FAILED')) {
    routeRecord.linkStatus = 'FAILED';
    return;
  }

  if (room.rules.permadeathSyncRelease && entries.some((e) => e.status === 'DEAD' || e.status === 'RELEASED')) {
    const relevant = entries.filter((e) => e.status !== 'NONE');
    const allReleased = relevant.length > 0 && relevant.every((e) => e.status === 'RELEASED');
    routeRecord.linkStatus = allReleased ? 'RELEASED' : 'DEAD_PENDING_RELEASE';
    return;
  }

  const capturedCount = entries.filter((e) => e.status === 'CAPTURED').length;
  if (capturedCount === 0) {
    routeRecord.linkStatus = 'AVAILABLE';
  } else if (capturedCount < Math.max(expectedCount, teamMembers.length)) {
    routeRecord.linkStatus = 'PARTIAL';
  } else {
    routeRecord.linkStatus = 'LINKED';
  }
}

function teamHasSpecies(room, teamId, speciesId, excludeRouteId) {
  const routes = room.teamRoutes[teamId] || {};
  for (const [rId, rec] of Object.entries(routes)) {
    if (Number(rId) === Number(excludeRouteId)) continue;
    for (const member of Object.values(rec.members || {})) {
      if (member.pokemon && member.pokemon.speciesId === speciesId) {
        return rec.routeName || `Rota #${rId}`;
      }
    }
  }
  return null;
}

function resolveMgbaAsset(relName) {
  const candidates = [
    path.join(PUBLIC_DIR, 'vendor', 'mgba', relName),
    path.join(MGBA_DIST_DIR, relName),
    path.join(MGBA_PKG_ROOT, relName)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

const server = http.createServer((req, res) => {
  // Cabeçalhos obrigatórios para SharedArrayBuffer / mGBA WebAssembly pthreads
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

  const cleanUrl = req.url.split('?')[0];

  if (cleanUrl === '/api/health') {
    const wasmReady = Boolean(resolveMgbaAsset('mgba.wasm'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      defaultGame: 'emerald',
      wasmCoreAvailable: wasmReady,
      activeRooms: rooms.size,
      uptimeSec: Math.floor(process.uptime())
    }));
    return;
  }

  if (cleanUrl.startsWith('/vendor/mgba/')) {
    const relName = path.basename(cleanUrl);
    const target = resolveMgbaAsset(relName);

    if (target) {
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=86400'
      });
      fs.createReadStream(target).pipe(res);
      return;
    }
  }

  const filePath = path.join(PUBLIC_DIR, cleanUrl === '/' ? 'index.html' : cleanUrl);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Arquivo não encontrado');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
});

const wss = new WebSocketServer({ server });

// Heartbeat para evitar queda de conexão WebSocket no proxy do Render
const heartbeatInterval = setInterval(() => {
  wss.clients.forEach((client) => {
    if (client.isAlive === false) return client.terminate();
    client.isAlive = false;
    client.ping();
  });
}, 30000);

wss.on('close', () => clearInterval(heartbeatInterval));

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  let boundRoomId = null;
  let boundPlayerId = null;

  ws.on('message', (raw) => {
    let data;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (data.type === 'JOIN_ROOM') {
      const roomId = String(data.roomId || 'emerald-link').trim().toLowerCase().slice(0, 32);
      const playerName = String(data.playerName || 'Treinador').trim().slice(0, 20);
      const playerId = String(data.playerId || `p-${Math.random().toString(36).slice(2, 9)}`);

      let room = rooms.get(roomId);
      let isHost = false;

      if (!room) {
        room = createRoom(roomId, playerName, {
          format: data.format,
          gameVersion: data.gameVersion,
          rules: data.rules
        });
        isHost = true;
      }

      if (!room.players.has(playerId) && room.players.size >= room.formatMeta.maxPlayers) {
        ws.send(JSON.stringify({
          type: 'ERROR',
          message: `A sala "${roomId}" atingiu o limite máximo de ${room.formatMeta.maxPlayers} jogadores (${room.formatMeta.label}).`
        }));
        return;
      }

      const validTeams = room.formatMeta.teams;
      let chosenTeam = validTeams.includes(data.team) ? data.team : validTeams[0];
      const countInChosen = Array.from(room.players.values()).filter(
        (p) => p.team === chosenTeam && p.id !== playerId
      ).length;

      if (countInChosen >= room.formatMeta.perTeam) {
        const freeTeam = validTeams.find((t) => {
          const cnt = Array.from(room.players.values()).filter((p) => p.team === t && p.id !== playerId).length;
          return cnt < room.formatMeta.perTeam;
        });
        if (freeTeam) chosenTeam = freeTeam;
      }

      const existing = room.players.get(playerId);
      const playerRecord = {
        id: playerId,
        name: playerName,
        team: chosenTeam,
        isHost: existing ? existing.isHost : isHost,
        connected: true,
        romHash: existing?.romHash || null,
        currentRouteId: existing?.currentRouteId || null,
        party: existing?.party || [],
        ws
      };

      room.players.set(playerId, playerRecord);
      boundRoomId = roomId;
      boundPlayerId = playerId;

      appendAudit(room, 'INFO', `${playerName} entrou no Time ${chosenTeam}.`);
      broadcastRoom(room);
      return;
    }

    const room = boundRoomId ? rooms.get(boundRoomId) : null;
    const player = room && boundPlayerId ? room.players.get(boundPlayerId) : null;
    if (!room || !player) return;

    if (data.type === 'UPDATE_RULES') {
      if (!player.isHost) return;
      room.rules = { ...room.rules, ...(data.rules || {}) };
      appendAudit(room, 'SYSTEM', `${player.name} atualizou as regras ativas da sala.`);
      broadcastRoom(room, { type: 'RULES_UPDATED', rules: room.rules });
      return;
    }

    if (data.type === 'SWITCH_TEAM') {
      const targetTeam = data.team;
      if (!room.formatMeta.teams.includes(targetTeam)) return;
      const currentCount = Array.from(room.players.values()).filter((p) => p.team === targetTeam).length;
      if (currentCount >= room.formatMeta.perTeam) {
        ws.send(JSON.stringify({ type: 'ERROR', message: `O Time ${targetTeam} já está completo.` }));
        return;
      }
      player.team = targetTeam;
      appendAudit(room, 'INFO', `${player.name} mudou para o Time ${targetTeam}.`);
      broadcastRoom(room);
      return;
    }

    if (data.type === 'ROM_LOADED') {
      player.romHash = data.romHash;
      if (!room.romHash) {
        room.romHash = data.romHash;
        appendAudit(room, 'SYSTEM', `Hash oficial da ROM definido por ${player.name}: ${data.romHash.slice(0, 12)}...`);
      } else if (room.romHash !== data.romHash) {
        appendAudit(
          room,
          'VIOLATION',
          `ALERTA DE ROM: ${player.name} carregou uma ROM com hash diferente (${data.romHash.slice(0, 10)}...)!`
        );
      } else {
        appendAudit(room, 'INFO', `${player.name} carregou a ROM verificada.`);
      }
      broadcastRoom(room);
      return;
    }

    if (data.type === 'RAM_SYNC') {
      player.currentRouteId = data.currentRouteId ?? player.currentRouteId;
      if (Array.isArray(data.party)) {
        player.party = data.party.slice(0, 6);
      }
      broadcastRoom(room);
      return;
    }

    if (data.type === 'ROUTE_ENCOUNTER') {
      const { routeId, routeName, status, pokemon } = data;
      const teamId = player.team;
      if (!room.teamRoutes[teamId][routeId]) {
        room.teamRoutes[teamId][routeId] = {
          routeId,
          routeName: routeName || `Rota #${routeId}`,
          linkStatus: 'AVAILABLE',
          syncedNickname: null,
          members: {}
        };
      }

      const routeEntry = room.teamRoutes[teamId][routeId];

      if (room.rules.firstEncounterOnly && routeEntry.members[player.id] && routeEntry.members[player.id].status !== 'NONE') {
        return;
      }

      routeEntry.members[player.id] = {
        playerId: player.id,
        playerName: player.name,
        status,
        pokemon: pokemon || null,
        updatedAt: Date.now()
      };

      if (status === 'CAPTURED' && pokemon) {
        if (room.rules.dupesClause) {
          const prevRoute = teamHasSpecies(room, teamId, pokemon.speciesId, routeId);
          if (prevRoute) {
            appendAudit(
              room,
              'VIOLATION',
              `[Time ${teamId}] Dupes Clause: ${player.name} capturou ${pokemon.speciesName}, já registrado pelo time em ${prevRoute}.`
            );
          }
        }

        const hasCustomNickname = pokemon.nickname && pokemon.nickname.toUpperCase() !== pokemon.speciesName?.toUpperCase();
        if (room.rules.syncNicknames) {
          if (!routeEntry.syncedNickname && hasCustomNickname) {
            routeEntry.syncedNickname = pokemon.nickname;
            appendAudit(
              room,
              'LINK',
              `[Time ${teamId}] Apelido "${pokemon.nickname}" sincronizado para a rota ${routeEntry.routeName}!`
            );
          } else if (routeEntry.syncedNickname && pokemon.nickname !== routeEntry.syncedNickname) {
            ws.send(JSON.stringify({
              type: 'ENFORCE_NICKNAME',
              routeId,
              pid: pokemon.pid,
              nickname: routeEntry.syncedNickname
            }));
          }
        }

        appendAudit(
          room,
          'CAPTURE',
          `[Time ${teamId}] ${player.name} capturou ${pokemon.speciesName} (${pokemon.nickname || 'Sem apelido'}) em ${routeEntry.routeName}.`
        );
      } else if (status === 'FAILED') {
        appendAudit(
          room,
          'DEATH',
          `[Time ${teamId}] ${player.name} falhou na captura em ${routeEntry.routeName}!`
        );
      }

      evaluateRouteLinkStatus(room, teamId, routeId);
      broadcastRoom(room);
      return;
    }

    if (data.type === 'NICKNAME_SET') {
      const { routeId, nickname } = data;
      const teamId = player.team;
      const routeEntry = room.teamRoutes[teamId]?.[routeId];
      if (!routeEntry || !nickname) return;

      if (room.rules.syncNicknames) {
        routeEntry.syncedNickname = nickname;
        if (routeEntry.members[player.id]?.pokemon) {
          routeEntry.members[player.id].pokemon.nickname = nickname;
        }

        for (const [, member] of room.players) {
          if (member.team === teamId && member.id !== player.id && member.ws?.readyState === 1) {
            const partnerPoke = routeEntry.members[member.id]?.pokemon;
            member.ws.send(JSON.stringify({
              type: 'ENFORCE_NICKNAME',
              routeId,
              pid: partnerPoke?.pid || null,
              nickname
            }));
          }
        }

        appendAudit(
          room,
          'LINK',
          `[Time ${teamId}] ${player.name} definiu o apelido "${nickname}" em ${routeEntry.routeName} — sincronizado com o time.`
        );
        broadcastRoom(room);
      }
      return;
    }

    if (data.type === 'POKEMON_FAINTED') {
      const { routeId, speciesName, nickname } = data;
      const teamId = player.team;
      const routeEntry = room.teamRoutes[teamId]?.[routeId];

      if (routeEntry && routeEntry.members[player.id]) {
        routeEntry.members[player.id].status = 'DEAD';
        if (routeEntry.members[player.id].pokemon) {
          routeEntry.members[player.id].pokemon.hp = 0;
        }
      }

      if (room.rules.permadeathSyncRelease) {
        if (routeEntry) {
          for (const mId of Object.keys(routeEntry.members)) {
            if (routeEntry.members[mId].status === 'CAPTURED') {
              routeEntry.members[mId].status = 'DEAD';
            }
          }
          evaluateRouteLinkStatus(room, teamId, routeId);
        }

        appendAudit(
          room,
          'DEATH',
          `💀 [Time ${teamId}] ${nickname || speciesName} de ${player.name} (${routeEntry?.routeName || `Rota #${routeId}`}) morreu! Release obrigatório para todo o vínculo.`
        );

        for (const [, member] of room.players) {
          if (member.team === teamId && member.ws?.readyState === 1) {
            member.ws.send(JSON.stringify({
              type: 'MANDATORY_RELEASE',
              routeId,
              routeName: routeEntry?.routeName || `Rota #${routeId}`,
              victimName: nickname || speciesName,
              causedBy: player.name
            }));
          }
        }
      } else {
        appendAudit(
          room,
          'INFO',
          `[Time ${teamId}] ${nickname || speciesName} de ${player.name} desmaiou (Regra de Permadeath/Release desativada).`
        );
      }

      broadcastRoom(room);
      return;
    }

    if (data.type === 'POKEMON_RELEASED') {
      const { routeId, speciesName, nickname } = data;
      const teamId = player.team;
      const routeEntry = room.teamRoutes[teamId]?.[routeId];
      if (routeEntry && routeEntry.members[player.id]) {
        routeEntry.members[player.id].status = 'RELEASED';
        evaluateRouteLinkStatus(room, teamId, routeId);
      }
      appendAudit(
        room,
        'LINK',
        `🕊️ [Time ${teamId}] ${player.name} concluiu o Release de ${nickname || speciesName} (${routeEntry?.routeName || `Rota #${routeId}`}).`
      );
      broadcastRoom(room);
      return;
    }

    if (data.type === 'RULE_VIOLATION') {
      appendAudit(
        room,
        'VIOLATION',
        `🚨 [Time ${player.team}] ${player.name}: ${data.detail}`
      );
      broadcastRoom(room, { type: 'VIOLATION_ALERT', player: player.name, detail: data.detail });
    }
  });

  ws.on('close', () => {
    if (!boundRoomId || !boundPlayerId) return;
    const room = rooms.get(boundRoomId);
    if (!room) return;
    const player = room.players.get(boundPlayerId);
    if (player) {
      player.connected = false;
      player.ws = null;
      appendAudit(room, 'INFO', `${player.name} desconectou da sala.`);
      broadcastRoom(room);
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`=========================================================`);
  console.log(` Pokémon Emerald Soul Link Online em http://${HOST}:${PORT}`);
  console.log(` Core mGBA WebAssembly + WebSocket prontos para Render`);
  console.log(`=========================================================`);
});
