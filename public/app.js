const socket = io();
const params = new URLSearchParams(window.location.search);

if (params.get("overlay") === "1") {
  document.body.classList.add("overlay-mode");
}

let currentState = null;
let currentRoomId = params.get("room") || localStorage.getItem("ultramoon_room") || "alola-squad";
let currentPlayerName = localStorage.getItem("ultramoon_player") || "";

let activeFileHandle = null;
let lastFileModified = 0;
let pollTimer = null;

const roomInput = document.getElementById("roomInput");
const playerInput = document.getElementById("playerInput");
const joinBtn = document.getElementById("joinBtn");
const playersBar = document.getElementById("playersBar");
const graveyardBoxInput = document.getElementById("graveyardBoxInput");
const pinwheelInput = document.getElementById("pinwheelInput");
const conflictBanner = document.getElementById("conflictBanner");

const saveBar = document.getElementById("saveBar");
const watchTitle = document.getElementById("watchTitle");
const watchSubtitle = document.getElementById("watchSubtitle");
const linkSaveBtn = document.getElementById("linkSaveBtn");
const reconnectSaveBtn = document.getElementById("reconnectSaveBtn");
const manualFileInput = document.getElementById("manualFileInput");
const copyPathBtn = document.getElementById("copyPathBtn");

roomInput.value = currentRoomId;
playerInput.value = currentPlayerName;

function requirePlayerName() {
  const name = playerInput.value.trim();
  if (!name) {
    alert("Digite seu nome no campo 'Seu Nome' no topo antes de vincular ou sincronizar seu save.");
    playerInput.focus();
    return null;
  }
  if (name !== currentPlayerName) {
    connectRoom();
  }
  return name;
}

function connectRoom() {
  currentRoomId = roomInput.value.trim() || "alola-squad";
  currentPlayerName = playerInput.value.trim();
  localStorage.setItem("ultramoon_room", currentRoomId);
  localStorage.setItem("ultramoon_player", currentPlayerName);

  socket.emit("join_room", {
    room_id: currentRoomId,
    player_name: currentPlayerName,
  });
}

joinBtn.addEventListener("click", connectRoom);
socket.on("connect", connectRoom);

// Inicializa estado da API de leitura automática do save
(async function initSaveWatcherUi() {
  if (!window.Pk7Reader.supportsFileSystemAccess) {
    linkSaveBtn.classList.add("hidden");
    watchSubtitle.textContent =
      "Seu navegador ou conexão HTTP não suporta monitoramento automático. Use 'Enviar Save (Manual)' ou abra via HTTPS/localhost.";
    return;
  }

  const savedHandle = await window.Pk7Reader.loadHandleFromDb();
  if (savedHandle) {
    reconnectSaveBtn.classList.remove("hidden");
    reconnectSaveBtn.dataset.filename = savedHandle.name || "main";
  }
})();

async function processSaveFile(file, syncMode) {
  const playerName = requirePlayerName();
  if (!playerName) return;

  const buffer = await file.arrayBuffer();
  const parsed = window.Pk7Reader.parseSaveBuffer(buffer);

  socket.emit("sync_save", {
    room_id: currentRoomId,
    player_name: playerName,
    sync_mode: syncMode,
    ...parsed,
  });

  const hora = new Date().toLocaleTimeString("pt-BR");
  saveBar.classList.add("watching");
  watchTitle.textContent =
    syncMode === "browser-auto"
      ? `Monitorando save '${file.name}' em tempo real`
      : `Save '${file.name}' sincronizado manualmente`;
  watchSubtitle.textContent = `Última leitura às ${hora} • ${parsed.count} Pokémon detectados (${parsed.game_edition}). Salve no Azahar (X -> Save) para atualizar.`;
}

function startPollingHandle(handle) {
  activeFileHandle = handle;
  lastFileModified = 0;

  if (pollTimer) clearInterval(pollTimer);

  const checkFile = async () => {
    if (!activeFileHandle) return;
    try {
      const file = await activeFileHandle.getFile();
      if (file.lastModified !== lastFileModified) {
        lastFileModified = file.lastModified;
        await processSaveFile(file, "browser-auto");
      }
    } catch (err) {
      console.warn("Erro ao ler handle do save:", err);
    }
  };

  checkFile();
  pollTimer = setInterval(checkFile, 1500);
}

linkSaveBtn.addEventListener("click", async () => {
  if (!requirePlayerName()) return;
  try {
    const [handle] = await window.showOpenFilePicker({
      multiple: false,
      excludeAcceptAllOption: false,
    });
    if (!handle) return;
    await window.Pk7Reader.saveHandleToDb(handle);
    reconnectSaveBtn.classList.add("hidden");
    startPollingHandle(handle);
  } catch (err) {
    if (err.name !== "AbortError") {
      alert("Não foi possível vincular o arquivo: " + err.message);
    }
  }
});

reconnectSaveBtn.addEventListener("click", async () => {
  if (!requirePlayerName()) return;
  const savedHandle = await window.Pk7Reader.loadHandleFromDb();
  if (!savedHandle) return;

  const perm = await savedHandle.requestPermission({ mode: "read" });
  if (perm === "granted") {
    reconnectSaveBtn.classList.add("hidden");
    startPollingHandle(savedHandle);
  }
});

manualFileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  await processSaveFile(file, "browser-manual");
  manualFileInput.value = "";
});

copyPathBtn.addEventListener("click", async () => {
  const winPath = "%APPDATA%\Azahar\sdmc\Nintendo 3DS";
  try {
    await navigator.clipboard.writeText(winPath);
    const oldText = copyPathBtn.textContent;
    copyPathBtn.textContent = "Caminho Copiado!";
    setTimeout(() => (copyPathBtn.textContent = oldText), 2000);
  } catch {
    prompt("Copie o caminho abaixo e cole na janela de seleção de arquivo:", winPath);
  }
});

// Navegação de abas
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
  });
});

// Configurações da sala
graveyardBoxInput.addEventListener("change", () => {
  socket.emit("update_settings", {
    room_id: currentRoomId,
    graveyard_box: Number(graveyardBoxInput.value),
  });
});

pinwheelInput.addEventListener("change", () => {
  socket.emit("update_settings", {
    room_id: currentRoomId,
    pinwheel_route1: pinwheelInput.checked,
  });
});

// Filtros
document.getElementById("onlyPartyCheckbox").addEventListener("change", renderAll);
document.getElementById("islandFilter").addEventListener("change", renderAll);
document.getElementById("statusFilter").addEventListener("change", renderAll);
document.getElementById("routeSearch").addEventListener("input", renderAll);

socket.on("room_state", (state) => {
  currentState = state;
  graveyardBoxInput.value = state.graveyard_box;
  pinwheelInput.checked = state.pinwheel_route1;
  renderAll();
});

function spriteUrl(speciesId) {
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${speciesId}.png`;
}

function renderPlayers() {
  playersBar.innerHTML = "";
  if (!currentState || currentState.players.length === 0) {
    playersBar.innerHTML = `<span class="subtitle">Nenhum jogador na sala ainda</span>`;
    return;
  }

  for (const p of currentState.players) {
    const pill = document.createElement("div");
    pill.className = "player-pill";
    pill.innerHTML = `
      <span class="dot ${p.online ? "online" : ""}"></span>
      <strong>${escapeHtml(p.name)}</strong>
      <span class="subtitle">(${p.total_pokemon})</span>
    `;
    playersBar.appendChild(pill);
  }
}

function renderLinks() {
  const linksGrid = document.getElementById("linksGrid");
  const graveyardGrid = document.getElementById("graveyardGrid");
  const onlyParty = document.getElementById("onlyPartyCheckbox").checked;

  const aliveLinks = currentState.links.filter((l) => !l.dead);
  const deadLinks = currentState.links.filter((l) => l.dead);

  document.getElementById("countLinks").textContent = aliveLinks.length;
  document.getElementById("countDead").textContent = deadLinks.length;

  if (currentState.type_conflicts && currentState.type_conflicts.length > 0) {
    conflictBanner.classList.remove("hidden");
    conflictBanner.textContent = `Atenção (Regra de Tipagem): Vocês têm mais de um par vivo na Party compartilhando o tipo primário: ${currentState.type_conflicts.join(", ")}.`;
  } else {
    conflictBanner.classList.add("hidden");
  }

  const filteredAlive = onlyParty
    ? aliveLinks.filter((l) => l.members.some((m) => m.location_type === "party"))
    : aliveLinks;

  linksGrid.innerHTML = filteredAlive.length
    ? filteredAlive.map((link) => buildLinkCard(link)).join("")
    : `<div class="empty-state">Nenhum Pokémon sincronizado ainda.<br/>Digite seu nome no topo e clique em <strong>Vincular Save do Azahar (Auto)</strong> (ou clique em um Pokémon na aba <em>Rotas &amp; Encontros</em> para registrar manualmente).</div>`;

  graveyardGrid.innerHTML = deadLinks.length
    ? deadLinks.map((link) => buildLinkCard(link)).join("")
    : `<div class="empty-state">Nenhum Pokémon no cemitério até agora. Boa sorte em Alola!</div>`;
}

function buildLinkCard(link) {
  const firstUid = link.members[0]?.uid || "";
  const statusLabel = link.dead
    ? `MORTO (${escapeHtml(link.death_cause || "Soul Link")})`
    : link.is_linked
      ? "LINKADO"
      : "AGUARDANDO PARCEIRO";

  const membersHtml = link.members
    .map((m) => {
      const locBadge = m.manual
        ? "Manual"
        : m.location_type === "party"
          ? "Party"
          : `Box ${m.box_number}`;
      const nick = m.nickname || m.species_name;
      const typesHtml = (m.types || [])
        .map((t) => `<span class="type-badge">${escapeHtml(t)}</span>`)
        .join("");

      return `
        <div class="member-box">
          <span class="member-player">${escapeHtml(m.player)} • ${locBadge}</span>
          <img src="${spriteUrl(m.species_id)}" alt="${escapeHtml(m.species_name)}" loading="lazy" />
          <span class="member-nick">${escapeHtml(nick)}</span>
          <span class="member-species">${escapeHtml(m.species_name)}</span>
          <div class="type-tags">${typesHtml}</div>
        </div>
      `;
    })
    .join("");

  const actionBtn = link.dead
    ? `<button class="btn btn-ghost btn-sm" onclick="toggleDead('${firstUid}', false)">Reviver Link</button>`
    : `<button class="btn btn-danger btn-sm" onclick="toggleDead('${firstUid}', true)">Marcar como Morto</button>`;

  return `
    <article class="link-card ${link.is_linked ? "linked" : ""} ${link.dead ? "dead" : ""}">
      <div class="link-header">
        <span class="link-route-title">${escapeHtml(link.route_name)} (${escapeHtml(link.island)})</span>
        <span>${statusLabel}</span>
      </div>
      <div class="link-members">${membersHtml}</div>
      <div class="card-actions">${actionBtn}</div>
    </article>
  `;
}

function renderRoutes() {
  const routesList = document.getElementById("routesList");
  const islandFilter = document.getElementById("islandFilter").value;
  const statusFilter = document.getElementById("statusFilter").value;
  const search = document.getElementById("routeSearch").value.trim().toLowerCase();

  document.getElementById("countRoutes").textContent = currentState.routes.length;

  const filtered = currentState.routes.filter((route) => {
    if (islandFilter !== "ALL" && route.island !== islandFilter) return false;

    const statuses = Object.values(route.per_player).map((p) => p.status);
    const anyCaught = statuses.some((s) => s === "caught" || s === "dead");

    if (statusFilter === "CAUGHT" && !anyCaught) return false;
    if (statusFilter === "PENDING" && anyCaught) return false;

    if (search) {
      const matchRoute = route.name.toLowerCase().includes(search);
      const matchEnc = (route.encounters || []).some((e) => e.name.toLowerCase().includes(search));
      if (!matchRoute && !matchEnc) return false;
    }

    return true;
  });

  routesList.innerHTML = filtered
    .map((route) => {
      const playerEntries = Object.entries(route.per_player);
      const playersHtml = playerEntries.length
        ? playerEntries
            .map(([pName, info]) => {
              if (info.status === "caught" || info.status === "dead") {
                const label = info.status === "dead" ? "Morto" : "Capturado";
                return `<span class="status-chip ${info.status}"><strong>${escapeHtml(pName)}:</strong> ${escapeHtml(info.pokemon.species_name)} (${label})</span>`;
              }
              if (info.status === "failed") {
                return `
                  <span class="status-chip failed">
                    <strong>${escapeHtml(pName)}:</strong> Falhou
                    <button class="btn btn-ghost btn-sm" onclick="toggleFailed('${escapeHtml(pName)}', '${route.key}')">Desfazer</button>
                  </span>
                `;
              }
              return `
                <span class="status-chip">
                  <strong>${escapeHtml(pName)}:</strong> Pendente
                  <button class="btn btn-ghost btn-sm" onclick="toggleFailed('${escapeHtml(pName)}', '${route.key}')">Marcar Falha</button>
                </span>
              `;
            })
            .join("")
        : `<span class="subtitle">Entre na sala com seu nome para acompanhar cada rota</span>`;

      const encHtml = (route.encounters || [])
        .map(
          (enc) => `
          <div class="enc-pill clickable ${enc.is_dupe ? "dupe" : ""}"
               onclick="quickRegisterCapture('${route.key}', ${enc.id}, '${escapeHtml(enc.name)}')"
               title="${escapeHtml(enc.method)} (${enc.rate}%) • Clique para registrar captura manual">
            <img src="${spriteUrl(enc.id)}" alt="${escapeHtml(enc.name)}" loading="lazy" />
            <span>${escapeHtml(enc.name)}</span>
            <span class="subtitle">${enc.rate}%</span>
            ${enc.is_dupe ? `<span class="dupe-tag">DUPES</span>` : ""}
          </div>
        `
        )
        .join("");

      return `
        <article class="route-card">
          <div class="route-top">
            <div>
              <span class="route-name">${escapeHtml(route.name)}</span>
              <span class="island-tag">${escapeHtml(route.island)}</span>
            </div>
            <div class="route-players-status">${playersHtml}</div>
          </div>
          <div class="encounters-strip">${encHtml}</div>
        </article>
      `;
    })
    .join("");
}

function renderAll() {
  if (!currentState) return;
  renderPlayers();
  renderLinks();
  renderRoutes();
}

window.quickRegisterCapture = function (routeKey, speciesId, speciesName) {
  const playerName = requirePlayerName();
  if (!playerName) return;

  const nick = prompt(
    `Registrar captura manual de ${speciesName} para ${playerName} nesta rota?
(Opcional: digite um apelido ou deixe em branco)`
  );
  if (nick === null) return;

  socket.emit("manual_capture", {
    room_id: currentRoomId,
    player_name: playerName,
    route_key: routeKey,
    species_id: speciesId,
    nickname: nick,
  });
};

window.toggleDead = function (uid, dead) {
  socket.emit("toggle_dead", {
    room_id: currentRoomId,
    uid,
    dead,
    reason: currentPlayerName ? `Marcado por ${currentPlayerName}` : "Marcado no painel",
  });
};

window.toggleFailed = function (playerName, routeKey) {
  socket.emit("toggle_route_failed", {
    room_id: currentRoomId,
    player_name: playerName,
    route_key: routeKey,
  });
};

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
