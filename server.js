const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;
const ROUTES_FILE = path.join(__dirname, "data", "routes_ultramoon.json");
const STATE_FILE = path.join(__dirname, "data", "run_state.json");

const routesCatalog = JSON.parse(fs.readFileSync(ROUTES_FILE, "utf-8"));

const locationIdToRoute = new Map();
const routeKeyToRoute = new Map();
const speciesMeta = new Map();

for (const route of routesCatalog.routes) {
  routeKeyToRoute.set(route.key, route);
  for (const locId of route.location_ids) {
    locationIdToRoute.set(Number(locId), route);
  }
  for (const enc of route.encounters || []) {
    if (!speciesMeta.has(enc.id)) {
      speciesMeta.set(enc.id, { name: enc.name, types: enc.types });
    }
  }
}

function loadState() {
  if (fs.existsSync(STATE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
    } catch (err) {
      console.error("Erro ao ler run_state.json, iniciando estado limpo:", err);
    }
  }
  return { rooms: {} };
}

let state = loadState();

function saveState() {
  try {
    const tmp = STATE_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf-8");
    fs.renameSync(tmp, STATE_FILE);
  } catch (err) {
    console.error("Aviso ao salvar run_state.json:", err.message);
  }
}

function getOrCreateRoom(roomId) {
  const cleanId = (roomId || "alola-squad").trim().toLowerCase();
  if (!state.rooms[cleanId]) {
    state.rooms[cleanId] = {
      room_id: cleanId,
      graveyard_box: routesCatalog.graveyard_box_default || 32,
      pinwheel_route1: false,
      players: {},
      dead_uids: {},
      updated_at: new Date().toISOString(),
    };
  }
  return state.rooms[cleanId];
}

function ensurePlayer(room, playerName) {
  const clean = playerName.trim();
  if (!room.players[clean]) {
    room.players[clean] = {
      name: clean,
      last_sync: null,
      sync_mode: "manual",
      pokemons: {},
      failed_routes: [],
    };
  }
  return room.players[clean];
}

function resolveRouteForLocation(metLocationId, pinwheelRoute1) {
  const id = Number(metLocationId);
  if (pinwheelRoute1 && [4, 6, 8].includes(id)) {
    return {
      key: "route-1",
      name: "Route 1 (Agrupada)",
      island: "Melemele",
      location_ids: [4, 6, 8],
    };
  }
  const found = locationIdToRoute.get(id);
  if (found) return found;

  return {
    key: `loc-${id}`,
    name: `Local #${id}`,
    island: "Alola",
    location_ids: [id],
    encounters: [],
  };
}

function buildRoomSnapshot(room, onlineSockets) {
  const playerNames = Object.keys(room.players);
  const caughtSpeciesIds = new Set();
  const routeCaptures = {};

  for (const pName of playerNames) {
    const pData = room.players[pName];
    const pokeList = Object.values(pData.pokemons || {});

    for (const pk of pokeList) {
      if (pk.is_egg) continue;
      caughtSpeciesIds.add(pk.species_id);

      const route = resolveRouteForLocation(pk.met_location, room.pinwheel_route1);
      if (!routeCaptures[route.key]) {
        routeCaptures[route.key] = {
          route,
          by_player: {},
        };
      }
      if (!routeCaptures[route.key].by_player[pName]) {
        routeCaptures[route.key].by_player[pName] = pk;
      }
    }
  }

  const links = [];
  const allRouteKeys = new Set([
    ...routesCatalog.routes.map((r) => r.key),
    ...Object.keys(routeCaptures),
  ]);

  for (const rKey of allRouteKeys) {
    const entry = routeCaptures[rKey];
    if (!entry) continue;

    const participants = Object.entries(entry.by_player);
    if (participants.length === 0) continue;

    let isDead = false;
    let deathCause = null;

    for (const [pName, pk] of participants) {
      const inGraveyardBox =
        pk.location_type === "box" && Number(pk.box_number) === Number(room.graveyard_box);
      const manuallyDead = Boolean(room.dead_uids[pk.uid]?.dead);
      if (inGraveyardBox || manuallyDead) {
        isDead = true;
        deathCause = room.dead_uids[pk.uid]?.reason || `${pName} (Box ${room.graveyard_box})`;
        room.dead_uids[pk.uid] = {
          dead: true,
          reason: deathCause,
          timestamp: room.dead_uids[pk.uid]?.timestamp || new Date().toISOString(),
        };
      }
    }

    if (isDead) {
      for (const [, pk] of participants) {
        if (!room.dead_uids[pk.uid]?.dead) {
          room.dead_uids[pk.uid] = {
            dead: true,
            reason: `Soul Link: ${deathCause}`,
            timestamp: new Date().toISOString(),
          };
        }
      }
    }

    const enrichedMembers = participants.map(([pName, pk]) => {
      const meta = speciesMeta.get(pk.species_id) || {
        name: pk.species_name || `Pokémon #${pk.species_id}`,
        types: pk.types || [],
      };
      return {
        player: pName,
        ...pk,
        species_name: meta.name,
        types: meta.types,
        dead: isDead,
      };
    });

    links.push({
      route_key: rKey,
      route_name: entry.route.name,
      island: entry.route.island,
      is_linked: enrichedMembers.length >= 2,
      dead: isDead,
      death_cause: deathCause,
      members: enrichedMembers,
    });
  }

  // Validador de tipagem primária na Party
  const activeAliveLinks = links.filter(
    (l) => !l.dead && l.members.some((m) => m.location_type === "party")
  );
  const primaryTypeCount = {};
  for (const link of activeAliveLinks) {
    const primaryTypes = new Set();
    for (const m of link.members) {
      if (m.types && m.types[0]) primaryTypes.add(m.types[0]);
    }
    for (const t of primaryTypes) {
      primaryTypeCount[t] = (primaryTypeCount[t] || 0) + 1;
    }
  }
  const typeConflicts = Object.entries(primaryTypeCount)
    .filter(([, count]) => count > 1)
    .map(([type]) => type);

  const routesStatus = routesCatalog.routes.map((route) => {
    const perPlayer = {};
    for (const pName of playerNames) {
      const pData = room.players[pName];
      const captured = routeCaptures[route.key]?.by_player?.[pName] || null;
      const failed = (pData.failed_routes || []).includes(route.key);

      if (captured) {
        const meta = speciesMeta.get(captured.species_id) || {
          name: captured.species_name || `#${captured.species_id}`,
          types: captured.types || [],
        };
        perPlayer[pName] = {
          status: room.dead_uids[captured.uid]?.dead ? "dead" : "caught",
          pokemon: {
            ...captured,
            species_name: meta.name,
            types: meta.types,
          },
        };
      } else if (failed) {
        perPlayer[pName] = { status: "failed", pokemon: null };
      } else {
        perPlayer[pName] = { status: "pending", pokemon: null };
      }
    }

    const encountersWithDupes = (route.encounters || []).map((enc) => ({
      ...enc,
      is_dupe: caughtSpeciesIds.has(enc.id),
    }));

    return {
      key: route.key,
      name: route.name,
      island: route.island,
      location_ids: route.location_ids,
      per_player: perPlayer,
      encounters: encountersWithDupes,
    };
  });

  return {
    room_id: room.room_id,
    graveyard_box: room.graveyard_box,
    pinwheel_route1: room.pinwheel_route1,
    players: playerNames.map((name) => ({
      name,
      last_sync: room.players[name].last_sync,
      sync_mode: room.players[name].sync_mode || "manual",
      online: onlineSockets.has(name),
      total_pokemon: Object.keys(room.players[name].pokemons || {}).length,
    })),
    links,
    routes: routesStatus,
    caught_species_ids: Array.from(caughtSpeciesIds),
    type_conflicts: typeConflicts,
    updated_at: room.updated_at,
  };
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => {
  res.json({ status: "ok", game: "Pokémon Ultra Moon Soul Link" });
});

const roomOnlinePlayers = new Map();

function broadcastRoom(roomId) {
  const room = getOrCreateRoom(roomId);
  const onlineMap = roomOnlinePlayers.get(room.room_id) || new Map();
  const onlineNames = new Set(onlineMap.values());
  const snapshot = buildRoomSnapshot(room, onlineNames);
  io.to(room.room_id).emit("room_state", snapshot);
}

io.on("connection", (socket) => {
  let currentRoom = null;
  let currentPlayer = null;

  socket.on("join_room", ({ room_id, player_name }) => {
    const room = getOrCreateRoom(room_id);
    currentRoom = room.room_id;
    socket.join(currentRoom);

    if (player_name && player_name.trim()) {
      const p = ensurePlayer(room, player_name);
      currentPlayer = p.name;
      if (!roomOnlinePlayers.has(currentRoom)) {
        roomOnlinePlayers.set(currentRoom, new Map());
      }
      roomOnlinePlayers.get(currentRoom).set(socket.id, currentPlayer);
      saveState();
    }

    broadcastRoom(currentRoom);
  });

  // Sincronização automática ou manual do arquivo 'main' do Azahar lido no navegador
  socket.on("sync_save", (payload) => {
    const { room_id, player_name, pokemons, sync_mode } = payload || {};
    if (!player_name || !Array.isArray(pokemons)) return;

    const room = getOrCreateRoom(room_id || currentRoom || "alola-squad");
    const player = ensurePlayer(room, player_name);

    const updatedMap = {};
    for (const pk of pokemons) {
      if (!pk.uid) continue;
      updatedMap[pk.uid] = pk;
    }

    player.pokemons = updatedMap;
    player.last_sync = new Date().toISOString();
    player.sync_mode = sync_mode || "browser-auto";
    room.updated_at = new Date().toISOString();

    saveState();
    broadcastRoom(room.room_id);
  });

  // Registro rápido manual de captura pela aba de Rotas (caso o jogador não esteja com o save vinculado)
  socket.on("manual_capture", ({ room_id, player_name, route_key, species_id, nickname }) => {
    const room = getOrCreateRoom(room_id || currentRoom);
    if (!player_name || !route_key || !species_id) return;

    const route = routeKeyToRoute.get(route_key);
    if (!route) return;

    const player = ensurePlayer(room, player_name);
    const locId = route.location_ids[0];

    // Remove captura manual anterior nesta mesma rota, se houver
    for (const [uid, pk] of Object.entries(player.pokemons)) {
      if (pk.manual && Number(pk.met_location) === Number(locId)) {
        delete player.pokemons[uid];
      }
    }

    const uid = `manual_${player.name.toLowerCase()}_${route_key}_${Date.now()}`;
    player.pokemons[uid] = {
      uid,
      manual: true,
      species_id: Number(species_id),
      nickname: (nickname || "").trim(),
      met_location: locId,
      is_egg: false,
      location_type: "party",
      box_number: null,
      slot: 1,
    };

    // Remove de failed_routes se estava marcada como falha
    player.failed_routes = (player.failed_routes || []).filter((k) => k !== route_key);
    player.last_sync = new Date().toISOString();
    room.updated_at = new Date().toISOString();

    saveState();
    broadcastRoom(room.room_id);
  });

  socket.on("toggle_dead", ({ room_id, uid, dead, reason }) => {
    const room = getOrCreateRoom(room_id || currentRoom);
    if (!uid) return;

    if (dead) {
      room.dead_uids[uid] = {
        dead: true,
        reason: reason || "Marcado manualmente no painel",
        timestamp: new Date().toISOString(),
      };
    } else {
      delete room.dead_uids[uid];
      for (const pData of Object.values(room.players)) {
        const target = pData.pokemons?.[uid];
        if (target) {
          const targetRoute = resolveRouteForLocation(target.met_location, room.pinwheel_route1).key;
          for (const otherPlayer of Object.values(room.players)) {
            for (const otherPk of Object.values(otherPlayer.pokemons || {})) {
              const otherRoute = resolveRouteForLocation(otherPk.met_location, room.pinwheel_route1).key;
              if (otherRoute === targetRoute) {
                delete room.dead_uids[otherPk.uid];
              }
            }
          }
        }
      }
    }

    room.updated_at = new Date().toISOString();
    saveState();
    broadcastRoom(room.room_id);
  });

  socket.on("toggle_route_failed", ({ room_id, player_name, route_key }) => {
    const room = getOrCreateRoom(room_id || currentRoom);
    const pData = room.players[player_name];
    if (!pData || !route_key) return;

    const list = new Set(pData.failed_routes || []);
    if (list.has(route_key)) {
      list.delete(route_key);
    } else {
      list.add(route_key);
    }
    pData.failed_routes = Array.from(list);
    room.updated_at = new Date().toISOString();
    saveState();
    broadcastRoom(room.room_id);
  });

  socket.on("update_settings", ({ room_id, graveyard_box, pinwheel_route1 }) => {
    const room = getOrCreateRoom(room_id || currentRoom);
    if (graveyard_box !== undefined) {
      room.graveyard_box = Math.max(1, Math.min(32, Number(graveyard_box) || 32));
    }
    if (pinwheel_route1 !== undefined) {
      room.pinwheel_route1 = Boolean(pinwheel_route1);
    }
    room.updated_at = new Date().toISOString();
    saveState();
    broadcastRoom(room.room_id);
  });

  socket.on("disconnect", () => {
    if (currentRoom && roomOnlinePlayers.has(currentRoom)) {
      roomOnlinePlayers.get(currentRoom).delete(socket.id);
      broadcastRoom(currentRoom);
    }
  });
});

server.listen(PORT, () => {
  console.log(`=========================================================`);
  console.log(`  Pokémon Ultra Moon — Soul Link Web rodando na porta ${PORT}`);
  console.log(`  Acesse: http://localhost:${PORT}`);
  console.log(`  Overlay OBS: http://localhost:${PORT}/?overlay=1`);
  console.log(`=========================================================`);
});
