import { getRoutesForGame, SPECIES_NAMES } from './data/routes-gen3.js';
import { getLevelCapInfo } from './data/gen3-progression.js';
import { GBA_BUTTON_LIST, MgbaBridge } from './emulator/mgba-bridge.js';
import { Gen3MemoryMonitor } from './emulator/gen3-memory.js';
import { applyRomRandomizer, DEFAULT_RANDOMIZER_CONFIG } from './emulator/rom-randomizer.js';
import { SoulLinkSocketClient } from './net/socket-client.js';

const RULE_LABELS = [
  { key: 'forceSetMode', title: 'Modo SET Obrigatório', desc: 'Bloqueia o estilo SHIFT no jogo.' },
  { key: 'noItemsInBattle', title: 'Proibir Itens em Batalha', desc: 'Audita uso de cura/itens durante combates (Pokébolas liberadas).' },
  { key: 'permadeathSyncRelease', title: 'Morte = Release no Soul Link', desc: 'HP zerado exige Release de todos os Pokémon vinculados naquela rota.' },
  { key: 'syncNicknames', title: 'Apelidos Obrigatórios e Sincronizados', desc: 'Sincroniza e injeta o apelido nos parceiros do mesmo time.' },
  { key: 'firstEncounterOnly', title: '1º Encontro por Rota', desc: 'Falhar na captura bloqueia a rota para o time inteiro.' },
  { key: 'dupesClause', title: 'Dupes Clause (Sem Repetidos)', desc: 'Sinaliza espécies repetidas dentro do mesmo time.' },
  { key: 'enforceLevelCap', title: 'Bloquear XP no Level Cap', desc: 'Impede ganho de XP acima do teto do próximo ginásio.' },
  { key: 'notifyAllItems', title: 'Notificar Todos os Itens', desc: 'Desmarcado: alerta itens raros, TMs, pedras e itens-chave; marcado: todos os itens.' }
];

function getPokeSpriteUrl(speciesId) {
  const dexId = Number(speciesId);
  if (!dexId) return '';
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${dexId}.png`;
}

const COMPETITIVE_FORMATS = new Set(['2v2', '2v2v2', '3v3']);

function isCompetitiveFormat(format) {
  return COMPETITIVE_FORMATS.has(format);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

class SoulLinkApp {
  constructor() {
    this.playerId = localStorage.getItem('sl_player_id') || `trainer-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem('sl_player_id', this.playerId);

    this.currentUser = null;
    this.authToken = null;
    this.activeAuthTab = 'login';
    this.lobbyViewMode = 'enter';
    this._pendingLobbyCloseOnJoin = false;
    this.dbMode = 'local';
    this.myRooms = [];

    this.room = null;
    this.routeFilter = 'AVAILABLE';
    this.routeSearch = '';
    this.expandAllRoutes = false;
    this.activeRightTab = 'teams';
    this.lastPartySignature = '';
    this.listeningButtonId = null;
    this.sentEncounterKeys = new Set();
    this.pokeballsUnlocked = false;
    this.hasFishingRod = false;
    this.lastSyncedBadgesCount = null;
    this.lastSyncedCap = null;
    this.currentBadgesCount = 0;
    this.currentLevelCapInfo = getLevelCapInfo('emerald', 0);

    this.shareScreenEnabled = true;
    this.showGroupScreens = true;
    this.isGridLayout = false;
    this.remoteScreens = new Map();
    this.spotlightPlayerId = null;
    this._lastGroupRosterSig = '';
    this._lastCleanRomBytes = null;
    this._lastCleanRomName = '';
    this._lastAppliedRandSig = '';
    this._lastRandomizerSummary = [];
    this._lastRandomizerWarnings = [];
    this._romSyncDismissedKey = '';
    this._currentRomSyncKey = '';
    this._lastSentScreenFrame = '';
    this._lastSentScreenAt = 0;

    const params = new URLSearchParams(window.location.search);
    const urlRoom = (params.get('room') || params.get('sala') || '').trim();
    const urlFormat = (params.get('format') || '').trim();
    const urlGame = (params.get('game') || '').trim();
    const validFormats = ['2v2', '2v2v2', '3v3', 'coop2', 'coop3', 'coop4'];
    const validGames = ['emerald', 'firered'];

    const savedName = localStorage.getItem('sl_player_name');
    const savedRoom = localStorage.getItem('sl_last_room');
    const savedFormat = localStorage.getItem('sl_last_format');
    const savedGameVersion = localStorage.getItem('sl_game_version');
    const savedTeam = localStorage.getItem('sl_last_team');

    if (savedName) {
      const cleanName = savedName.slice(0, 20);
      const createNameEl = document.getElementById('input-player-name');
      const enterNameEl = document.getElementById('input-enter-player-name');
      const currNameEl = document.getElementById('input-player-name-curr');
      if (createNameEl) createNameEl.value = cleanName;
      if (enterNameEl) enterNameEl.value = cleanName;
      if (currNameEl) currNameEl.value = cleanName;
    }
    const enterRoomInput = document.getElementById('input-enter-room-id');
    if (urlRoom) {
      const cleanUrlRoom = urlRoom.slice(0, 32);
      if (enterRoomInput) enterRoomInput.value = cleanUrlRoom;
    } else if (savedRoom) {
      if (enterRoomInput) enterRoomInput.value = savedRoom.slice(0, 32);
    }
    if (validFormats.includes(urlFormat)) {
      document.getElementById('input-format').value = urlFormat;
    } else if (savedFormat) {
      document.getElementById('input-format').value = savedFormat;
    }
    if (validGames.includes(urlGame)) {
      document.getElementById('input-game-version').value = urlGame;
    } else if (savedGameVersion) {
      document.getElementById('input-game-version').value = savedGameVersion;
    }
    if (savedTeam) document.getElementById('input-team').value = savedTeam;

    this.inviteRoomCode = urlRoom.slice(0, 32);
    this.hasPendingInviteUrl = Boolean(urlRoom && (!savedRoom || urlRoom.toLowerCase() !== savedRoom.toLowerCase()));
    this.activeRoomCode = (urlRoom || savedRoom || '').slice(0, 32);

    this.canvas = document.getElementById('gba-screen');
    this.bridge = new MgbaBridge(this.canvas, {
      onFastForwardChange: (speed) => this.updateFastForwardUi(speed),
      onKeymapChange: () => this.updateKeysHintDisplay(),
      onAudioChange: () => this.updateAudioUi()
    });
    this.monitor = new Gen3MemoryMonitor(this.bridge, 'emerald');

    this.socket = new SoulLinkSocketClient({
      onConnectionChange: (ok) => {
        this.updateConnBadge(ok);
        if (ok) {
          this.tryAutoRejoinSavedRoom();
        }
      },
      onRoomState: (room, evt) => this.handleRoomState(room, evt),
      onEnforceNickname: (cmd) => this.handleEnforceNickname(cmd),
      onMandatoryRelease: (cmd) => this.handleMandatoryRelease(cmd),
      onAuthRequired: (msg) => {
        this._pendingLobbyCloseOnJoin = false;
        this.currentUser = null;
        this.authToken = null;
        this.room = null;
        this.remoteScreens.clear();
        this.renderGroupScreensDock(true);
        this.updateAuthUi();
        this.showAuthError(msg || 'Faça login ou crie uma conta para continuar.');
        document.getElementById('lobby-modal').classList.remove('hidden');
      },
      onPlayerScreen: (msg) => this.handlePlayerScreen(msg),
      onPlayerScreenOff: (msg) => this.handlePlayerScreenOff(msg),
      onRoomDeleted: (msg) => this.handleRoomDeleted(msg.roomId, msg.deletedBy),
      onError: (msg) => {
        this._pendingLobbyCloseOnJoin = false;
        this.showToast(msg, 'danger');
      }
    });

    this.bindUiEvents();
    this.switchAuthTab('login');
    this.updateAuthUi();
    this.updateTeamSelectVisibility();
    this.updateRandomizerOptionsUi();
    this.updateCharCounters();
    this.updateAudioUi();
    this.updateLevelCapBanner();
    this.updateChatBarVisibility();
    this.updateKeysHintDisplay();
    this.updateFastForwardUi(1);
    this.updateScreenShareUi();
    this.checkServerHealth();
    this.bootstrapAuth();
    this.socket.connect();

    setInterval(() => this.pollRam(), 500);
    setInterval(() => this.broadcastLocalScreenFrame(), 50);
  }

  authHeaders(extra = {}) {
    const headers = { ...extra };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }
    return headers;
  }

  async checkServerHealth() {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      if (data.dbMode) {
        this.dbMode = data.dbMode;
        this.updateAuthUi();
      }
      const badge = document.getElementById('wasm-core-badge');
      if (badge) {
        badge.textContent = data.wasmCoreAvailable ? 'mGBA WASM: Pronto' : 'mGBA WASM: Fallback';
        badge.className = `pill ${data.wasmCoreAvailable ? 'pill-accent' : ''}`;
      }
    } catch {
      // Ignora offline check
    }
  }

  async bootstrapAuth() {
    try {
      const res = await fetch('/api/auth/me', {
        credentials: 'same-origin',
        headers: this.authHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.authenticated && data.user) {
          this.onAuthenticated(data.user, null, { silent: true });
          return;
        }
      }
    } catch {
      // Offline or unauthenticated
    }
    this.currentUser = null;
    this.updateAuthUi();
  }

  onAuthenticated(user, token = null, opts = {}) {
    this.currentUser = user;
    if (token) this.authToken = token;
    this.playerId = user.id;
    localStorage.setItem('sl_player_id', user.id);

    const cleanUserName = String(user.username || 'Treinador').slice(0, 20);
    for (const id of ['input-player-name', 'input-enter-player-name', 'input-player-name-curr']) {
      const el = document.getElementById(id);
      if (el && (!el.value || el.value === 'Treinador')) {
        el.value = cleanUserName;
      }
    }
    const primaryName = document.getElementById('input-player-name')?.value || cleanUserName;
    localStorage.setItem('sl_player_name', primaryName);

    this.clearAuthError();
    this.updateAuthUi();
    this.updateCharCounters();
    this.refreshMyRooms();

    if (!opts.silent) {
      this.showToast(`Bem-vindo, ${user.username}! Agora crie ou entre em uma sala.`, 'info');
    }

    if (this.socket.connected) {
      this.tryAutoRejoinSavedRoom();
    }
  }

  tryAutoRejoinSavedRoom() {
    if (!this.currentUser || this.room || this.hasPendingInviteUrl) return;
    const r = localStorage.getItem('sl_last_room');
    if (!r) return;

    const n = document.getElementById('input-player-name')?.value || this.currentUser.username || 'Treinador';
    const f = localStorage.getItem('sl_last_format') || 'coop4';
    const g = localStorage.getItem('sl_game_version') || 'emerald';
    const rawT = localStorage.getItem('sl_last_team') || 'A';
    const t = isCompetitiveFormat(f) ? rawT : 'A';

    this.activeRoomCode = r;
    this.socket.send({
      type: 'JOIN_ROOM',
      authToken: this.authToken,
      playerId: this.playerId,
      playerName: n,
      roomId: r,
      format: f,
      gameVersion: g,
      team: t,
      rules: {}
    });
    document.getElementById('lobby-modal').classList.add('hidden');
  }

  switchAuthTab(tabName) {
    this.activeAuthTab = tabName === 'register' ? 'register' : 'login';
    const loginTabBtn = document.getElementById('auth-tab-login');
    const regTabBtn = document.getElementById('auth-tab-register');
    const loginForm = document.getElementById('login-form');
    const regForm = document.getElementById('register-form');

    const isLogin = this.activeAuthTab === 'login';
    loginTabBtn?.classList.toggle('active', isLogin);
    loginTabBtn?.setAttribute('aria-selected', String(isLogin));
    regTabBtn?.classList.toggle('active', !isLogin);
    regTabBtn?.setAttribute('aria-selected', String(!isLogin));

    loginForm?.classList.toggle('hidden', !isLogin);
    regForm?.classList.toggle('hidden', isLogin);
    this.clearAuthError();
  }

  showAuthError(msg) {
    const box = document.getElementById('auth-error-msg');
    if (!box) return;
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  clearAuthError() {
    const box = document.getElementById('auth-error-msg');
    if (!box) return;
    box.textContent = '';
    box.classList.add('hidden');
  }

  updateAuthUi() {
    const authStep = document.getElementById('auth-step');
    const roomStep = document.getElementById('room-step');
    const modalCard = document.querySelector('#lobby-modal .modal-card');
    const headerAccountBtn = document.getElementById('header-account-btn');
    const loggedUsernameText = document.getElementById('logged-username-text');
    const loggedUsernameTextCurr = document.getElementById('logged-username-text-curr');
    const loggedUsernameTextEnter = document.getElementById('logged-username-text-enter');
    const dbCaption = document.getElementById('db-mode-caption');
    const dbCaptionCurr = document.getElementById('db-mode-caption-curr');
    const dbCaptionEnter = document.getElementById('db-mode-caption-enter');
    const inviteBanner = document.getElementById('auth-invite-banner');

    const isLoggedIn = Boolean(this.currentUser);
    authStep?.classList.toggle('hidden', isLoggedIn);
    roomStep?.classList.toggle('hidden', !isLoggedIn);
    modalCard?.classList.toggle('room-wide', isLoggedIn);

    if (headerAccountBtn) {
      headerAccountBtn.textContent = isLoggedIn ? `@${this.currentUser.username}` : 'Entrar';
      headerAccountBtn.title = isLoggedIn
        ? `Logado como ${this.currentUser.username} (clique para abrir conta/sala)`
        : 'Fazer login ou criar conta';
    }

    if (this.currentUser) {
      const userLabel = `@${this.currentUser.username}`;
      if (loggedUsernameText) loggedUsernameText.textContent = userLabel;
      if (loggedUsernameTextCurr) loggedUsernameTextCurr.textContent = userLabel;
      if (loggedUsernameTextEnter) loggedUsernameTextEnter.textContent = userLabel;
    }

    const dbText =
      this.dbMode === 'postgres'
        ? 'Neon PostgreSQL conectado — salas e Host salvos na nuvem'
        : 'Armazenamento local ativo (adicione DATABASE_URL para Neon)';
    if (dbCaption) dbCaption.textContent = dbText;
    if (dbCaptionCurr) dbCaptionCurr.textContent = dbText;
    if (dbCaptionEnter) dbCaptionEnter.textContent = dbText;

    if (inviteBanner) {
      if (!isLoggedIn && this.inviteRoomCode) {
        inviteBanner.textContent = `Convite para a sala "${this.inviteRoomCode}". Entre ou crie sua conta primeiro para acessar a sala.`;
        inviteBanner.classList.remove('hidden');
      } else {
        inviteBanner.classList.add('hidden');
      }
    }

    document.getElementById('close-lobby-auth-btn')?.classList.toggle('hidden', !this.room);
    document.getElementById('close-lobby-btn')?.classList.toggle('hidden', !this.room);

    const hostBar = document.getElementById('current-room-host-bar');
    const hostRoomNameEl = document.getElementById('current-room-host-name');
    const isHostOfActiveRoom = Boolean(isLoggedIn && this.room && this.getMe()?.isHost);
    if (hostBar) {
      hostBar.classList.toggle('hidden', !isHostOfActiveRoom);
    }
    if (hostRoomNameEl && isHostOfActiveRoom) {
      hostRoomNameEl.textContent = this.room.id;
    }

    if (isLoggedIn) {
      const preferredMode = this.room
        ? (['current', 'enter', 'create'].includes(this.lobbyViewMode) ? this.lobbyViewMode : 'current')
        : (this.lobbyViewMode === 'create' ? 'create' : 'enter');
      this.switchLobbyMode(preferredMode);
    } else {
      this.lobbyViewMode = 'enter';
    }
  }

  bindTwoStepDelete(btn, idleLabel, confirmLabel, onConfirmed) {
    if (!btn) return;
    let armTimer = null;
    btn.addEventListener('click', async () => {
      if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.classList.add('armed');
        btn.textContent = confirmLabel;
        clearTimeout(armTimer);
        armTimer = setTimeout(() => {
          btn.dataset.armed = '0';
          btn.classList.remove('armed');
          btn.textContent = idleLabel;
        }, 4000);
        return;
      }
      clearTimeout(armTimer);
      btn.dataset.armed = '0';
      btn.classList.remove('armed');
      btn.disabled = true;
      btn.textContent = 'Apagando...';
      try {
        await onConfirmed();
      } finally {
        if (btn.isConnected) {
          btn.disabled = false;
          btn.textContent = idleLabel;
        }
      }
    });
  }

  async deleteRoom(roomId) {
    const cleanId = String(roomId || '').trim();
    if (!cleanId) return false;
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(cleanId)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: this.authHeaders({ 'X-Requested-With': 'XMLHttpRequest' })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        this.showToast(data.error || 'Não foi possível apagar a sala.', 'danger');
        return false;
      }
      if (!this.room || this.room.id.toLowerCase() !== cleanId.toLowerCase()) {
        this.showToast(`Sala "${data.deletedRoomId || cleanId}" apagada.`, 'info');
        await this.refreshMyRooms();
      }
      return true;
    } catch {
      this.showToast('Erro de conexão ao tentar apagar a sala.', 'danger');
      return false;
    }
  }

  handleRoomDeleted(roomId, deletedBy = '') {
    const removedActive = Boolean(this.room && (!roomId || this.room.id.toLowerCase() === String(roomId).toLowerCase()));
    if (removedActive) {
      this.room = null;
      this.activeRoomCode = '';
      this.hasPendingInviteUrl = false;
      this.socket.lastJoinPayload = null;
      localStorage.removeItem('sl_last_room');
      this.remoteScreens.clear();
      this.spotlightPlayerId = null;
      document.getElementById('screen-spotlight-modal')?.classList.add('hidden');
      this.renderGroupScreensDock(true);

      document.getElementById('header-room-title').textContent = 'Sem Sala';
      document.getElementById('header-room-title')?.removeAttribute('title');
      document.getElementById('copy-room-link-btn')?.classList.add('hidden');
      const badgeEl = document.getElementById('header-team-badge');
      if (badgeEl) {
        badgeEl.textContent = 'Treinador';
        badgeEl.classList.add('hidden');
      }
      const routesEl = document.getElementById('routes-list');
      if (routesEl) routesEl.innerHTML = '';
      const rightEl = document.getElementById('right-panel-content');
      if (rightEl) rightEl.innerHTML = '';
      document.getElementById('route-stats-summary').textContent = 'Aguardando sala...';

      try {
        const cleanUrl = window.location.pathname || '/';
        if (window.location.search) {
          window.history.replaceState(null, '', cleanUrl);
        }
      } catch {}

      this.updateLevelCapBanner();
      this.updateRomRandomizerBanner();
      this.updateRomSyncBar();
      this.updateChatBarVisibility();
      this.updateAuthUi();
      document.getElementById('lobby-modal')?.classList.remove('hidden');
    }

    this.refreshMyRooms();
    const byText = deletedBy ? ` por ${deletedBy}` : '';
    this.showToast(`Sala "${roomId}" apagada${byText}.`, 'info');
  }

  async refreshMyRooms() {
    const section = document.getElementById('my-rooms-section');
    const listEl = document.getElementById('my-rooms-list');
    const emptyEl = document.getElementById('my-rooms-empty');
    if (!section || !listEl || !this.currentUser) {
      section?.classList.add('hidden');
      return;
    }

    try {
      const res = await fetch('/api/rooms/mine', {
        credentials: 'same-origin',
        headers: this.authHeaders()
      });
      if (!res.ok) {
        listEl.innerHTML = '';
        emptyEl?.classList.remove('hidden');
        section.classList.remove('hidden');
        return;
      }
      const data = await res.json();
      const list = Array.isArray(data.rooms) ? data.rooms : [];
      this.myRooms = list;

      if (list.length === 0) {
        listEl.innerHTML = '';
        emptyEl?.classList.remove('hidden');
        section.classList.remove('hidden');
        return;
      }

      emptyEl?.classList.add('hidden');
      listEl.innerHTML = '';
      for (const r of list) {
        const row = document.createElement('div');
        row.className = 'my-room-item';

        const meta = document.createElement('div');
        meta.className = 'my-room-meta';

        const title = document.createElement('strong');
        title.textContent = `${r.id}${r.isHost ? ' (Host)' : ''}`;

        const sub = document.createElement('span');
        sub.className = 'my-room-sub';
        const teamPart = isCompetitiveFormat(r.format) ? ` • Time ${r.team}` : '';
        sub.textContent = `${r.format} • ${r.gameVersion.toUpperCase()}${teamPart} • ${r.playerCount} jogador(es)`;

        meta.appendChild(title);
        meta.appendChild(sub);

        const actions = document.createElement('div');
        actions.className = 'my-room-actions';

        const joinBtn = document.createElement('button');
        joinBtn.type = 'button';
        joinBtn.className = 'btn-xs btn-primary';
        joinBtn.textContent = 'Entrar';
        joinBtn.addEventListener('click', () => {
          const enterRoomInput = document.getElementById('input-enter-room-id');
          const enterPassInput = document.getElementById('input-enter-room-password');
          const enterTeamInput = document.getElementById('input-enter-team');
          if (enterRoomInput) enterRoomInput.value = String(r.id || '').slice(0, 32);
          if (enterPassInput) enterPassInput.value = '';
          if (enterTeamInput) {
            enterTeamInput.value = isCompetitiveFormat(r.format) ? (r.team || '') : '';
          }
          this.updateCharCounters();
          document.getElementById('enter-room-form')?.requestSubmit();
        });
        actions.appendChild(joinBtn);

        if (r.isHost) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn-xs btn-danger-xs';
          delBtn.textContent = 'Apagar';
          delBtn.title = `Apagar sala ${r.id}`;
          this.bindTwoStepDelete(delBtn, 'Apagar', 'Confirmar?', () => this.deleteRoom(r.id));
          actions.appendChild(delBtn);
        }

        row.appendChild(meta);
        row.appendChild(actions);
        listEl.appendChild(row);
      }

      section.classList.remove('hidden');
    } catch {
      listEl.innerHTML = '';
      emptyEl?.classList.remove('hidden');
      section.classList.remove('hidden');
    }
  }

  getMe() {
    if (!this.room) return null;
    return this.room.players.find((p) => p.id === this.playerId) || null;
  }

  bindUiEvents() {
    const syncSidebarToggleLabels = () => {
      const ws = document.getElementById('workspace');
      if (!ws) return;
      const leftCollapsed = ws.classList.contains('left-collapsed');
      const rightCollapsed = ws.classList.contains('right-collapsed');
      const leftBtn = document.getElementById('toggle-left-btn');
      const rightBtn = document.getElementById('toggle-right-btn');
      if (leftBtn) leftBtn.textContent = leftCollapsed ? 'Rotas ▶' : '◀ Rotas';
      if (rightBtn) rightBtn.textContent = rightCollapsed ? '◀ Painel' : 'Painel ▶';
    };

    const wsEl = document.getElementById('workspace');
    if (wsEl && window.innerWidth <= 960) {
      wsEl.classList.add('left-collapsed', 'right-collapsed');
    }
    syncSidebarToggleLabels();

    wsEl?.addEventListener('transitionend', (e) => {
      if (e.target === wsEl) {
        this.bridge.syncDisplayCanvasScale();
      }
    });

    document.getElementById('toggle-left-btn').addEventListener('click', () => {
      const ws = document.getElementById('workspace');
      ws.classList.toggle('left-collapsed');
      syncSidebarToggleLabels();
      requestAnimationFrame(() => this.bridge.syncDisplayCanvasScale());
    });
    document.getElementById('toggle-right-btn').addEventListener('click', () => {
      const ws = document.getElementById('workspace');
      ws.classList.toggle('right-collapsed');
      syncSidebarToggleLabels();
      requestAnimationFrame(() => this.bridge.syncDisplayCanvasScale());
    });

    this.populateCurrentRoomForm = () => {
      if (!this.room) return;
      const me = this.getMe();
      const isHost = Boolean(me?.isHost);

      const nameCurr = document.getElementById('input-player-name-curr');
      if (nameCurr) {
        const preferredName =
          me?.name ||
          document.getElementById('input-enter-player-name')?.value ||
          document.getElementById('input-player-name')?.value ||
          this.currentUser?.username ||
          'Treinador';
        nameCurr.value = String(preferredName).slice(0, 20);
      }

      const overviewIdEl = document.getElementById('current-room-overview-id');
      if (overviewIdEl) overviewIdEl.textContent = this.room.id;

      const formatLabel = this.room.formatMeta?.label || this.room.format;
      const overviewMetaEl = document.getElementById('current-room-overview-meta');
      if (overviewMetaEl) {
        overviewMetaEl.textContent = `${formatLabel} • ${this.room.gameVersion.toUpperCase()} • ${this.room.players.length} jogador(es)`;
      }

      const roleTagEl = document.getElementById('current-room-role-tag');
      if (roleTagEl) {
        roleTagEl.textContent = isHost ? 'Host da Sala' : 'Membro da Sala';
        roleTagEl.className = `lobby-role-tag ${isHost ? 'pill-accent' : ''}`;
      }

      const hostBar = document.getElementById('current-room-host-bar');
      const hostRoomNameEl = document.getElementById('current-room-host-name');
      if (hostBar) hostBar.classList.toggle('hidden', !isHost);
      if (hostRoomNameEl && isHost) hostRoomNameEl.textContent = this.room.id;

      const passCurr = document.getElementById('input-room-password-curr');
      if (passCurr) {
        passCurr.disabled = !isHost;
        passCurr.placeholder = isHost ? 'Opcional (máx. 32 caracteres)' : 'Somente o Host pode alterar a senha';
        if (!isHost) passCurr.value = '';
      }

      for (const r of RULE_LABELS) {
        const el = document.getElementById(`rule-cfg-${r.key}-curr`);
        if (el && this.room.rules && typeof this.room.rules[r.key] === 'boolean') {
          el.checked = this.room.rules[r.key];
          el.disabled = !isHost;
        }
      }

      const rand = { ...DEFAULT_RANDOMIZER_CONFIG, ...(this.room.randomizer || {}) };
      const randEnabledEl = document.getElementById('rand-cfg-enabled-curr');
      const randSeedEl = document.getElementById('rand-cfg-seed-curr');
      if (randEnabledEl) {
        randEnabledEl.checked = Boolean(rand.enabled);
        randEnabledEl.disabled = !isHost;
      }
      if (randSeedEl) {
        randSeedEl.value = String(rand.seed || '').slice(0, 24);
        randSeedEl.disabled = !isHost;
      }
      for (const k of ['wild', 'starters', 'trainers', 'items', 'abilities', 'moves', 'fixImpossibleEvos']) {
        const chk = document.getElementById(`rand-cfg-${k}-curr`);
        if (chk) {
          chk.checked = Boolean(rand[k]);
          chk.disabled = !isHost;
        }
      }

      this.updateRandomizerOptionsUi();
      this.updateCurrRomPatchStatus();
      this.updateCharCounters();
    };

    const openLobbyModal = () => {
      this.listeningButtonId = null;
      this.bridge.isRemapping = false;
      this.bridge._releaseAllHeldButtons?.();
      if (document.activeElement === this.bridge.canvas) {
        this.bridge.canvas?.blur();
      }

      this.lobbyViewMode = this.room ? 'current' : 'enter';

      for (const r of RULE_LABELS) {
        const el = document.getElementById(`rule-cfg-${r.key}`);
        if (el) el.disabled = false;
      }
      const randEnabledEl = document.getElementById('rand-cfg-enabled');
      const randSeedEl = document.getElementById('rand-cfg-seed');
      if (randEnabledEl) randEnabledEl.disabled = false;
      if (randSeedEl) randSeedEl.disabled = false;
      for (const k of ['wild', 'starters', 'trainers', 'items', 'abilities', 'moves', 'fixImpossibleEvos']) {
        const chk = document.getElementById(`rand-cfg-${k}`);
        if (chk) chk.disabled = false;
      }

      this.updateTeamSelectVisibility();
      this.updateAuthUi();
      this.updateRandomizerOptionsUi();
      this.updateCurrRomPatchStatus();
      this.updateCharCounters();
      if (this.currentUser) {
        this.refreshMyRooms();
      }
      document.getElementById('lobby-modal').classList.remove('hidden');
    };

    this.switchLobbyMode = (mode) => {
      const requested = ['current', 'enter', 'create'].includes(mode) ? mode : 'enter';
      this.lobbyViewMode = requested === 'current' && !this.room ? 'enter' : requested;

      const isCurrent = this.lobbyViewMode === 'current' && Boolean(this.room);
      const isEnter = this.lobbyViewMode === 'enter';
      const isCreate = this.lobbyViewMode === 'create';

      const tabCurrent = document.getElementById('lobby-tab-current');
      const tabEnter = document.getElementById('lobby-tab-enter');
      const tabCreate = document.getElementById('lobby-tab-create');
      const modeTabsWrap = document.getElementById('lobby-mode-tabs');
      const currentForm = document.getElementById('current-room-form');
      const enterForm = document.getElementById('enter-room-form');
      const createForm = document.getElementById('create-room-form');
      const modalCard = document.querySelector('#lobby-modal .modal-card');
      const titleEl = document.getElementById('lobby-modal-title');
      const subtitleEl = document.getElementById('lobby-modal-subtitle');

      modeTabsWrap?.classList.remove('hidden');
      tabCurrent?.classList.toggle('hidden', !this.room);

      tabCurrent?.classList.toggle('active', isCurrent);
      tabCurrent?.setAttribute('aria-selected', String(isCurrent));
      tabEnter?.classList.toggle('active', isEnter);
      tabEnter?.setAttribute('aria-selected', String(isEnter));
      tabCreate?.classList.toggle('active', isCreate);
      tabCreate?.setAttribute('aria-selected', String(isCreate));

      currentForm?.classList.toggle('hidden', !isCurrent);
      enterForm?.classList.toggle('hidden', !isEnter);
      createForm?.classList.toggle('hidden', !isCreate);
      modalCard?.classList.toggle('room-wide', Boolean(this.currentUser));

      if (isCurrent && this.room) {
        this.populateCurrentRoomForm();
        if (titleEl) titleEl.textContent = `Configurações da Sala: ${this.room.id}`;
        if (subtitleEl) subtitleEl.textContent = 'Gerencie as regras, seed do randomizer e patch da ROM na sala ativa.';
      } else if (isCreate) {
        if (titleEl) titleEl.textContent = 'Criar Nova Sala Soul Link';
        if (subtitleEl) subtitleEl.textContent = 'Defina formato, jogo base, regras e seed do randomizer antes de criar.';
      } else {
        if (titleEl) titleEl.textContent = 'Entrar em Sala Soul Link';
        if (subtitleEl) subtitleEl.textContent = 'Entre com o código de uma sala existente ou acesse suas salas salvas.';
      }
    };

    document.getElementById('lobby-tab-current')?.addEventListener('click', () => this.switchLobbyMode('current'));
    document.getElementById('lobby-tab-enter')?.addEventListener('click', () => this.switchLobbyMode('enter'));
    document.getElementById('lobby-tab-create')?.addEventListener('click', () => this.switchLobbyMode('create'));

    document.getElementById('current-copy-code-btn')?.addEventListener('click', async () => {
      if (!this.room) return;
      await this.copyTextToClipboard(this.room.id, 'Código da sala copiado!');
    });
    document.getElementById('current-copy-link-btn')?.addEventListener('click', async () => {
      if (!this.room) return;
      await this.copyRoomInviteLink(this.room.id, this.room.format, this.room.gameVersion);
    });

    document.getElementById('open-lobby-btn').addEventListener('click', openLobbyModal);
    document.getElementById('header-account-btn')?.addEventListener('click', openLobbyModal);
    document.getElementById('close-lobby-btn').addEventListener('click', () => {
      if (this.room) document.getElementById('lobby-modal').classList.add('hidden');
    });
    document.getElementById('close-lobby-auth-btn')?.addEventListener('click', () => {
      if (this.room) document.getElementById('lobby-modal').classList.add('hidden');
    });
    document.getElementById('lobby-modal').addEventListener('click', (e) => {
      if (e.target.id === 'lobby-modal' && this.room) {
        document.getElementById('lobby-modal').classList.add('hidden');
      }
    });

    document.getElementById('auth-tab-login')?.addEventListener('click', () => this.switchAuthTab('login'));
    document.getElementById('auth-tab-register')?.addEventListener('click', () => this.switchAuthTab('register'));

    this.bindTwoStepDelete(
      document.getElementById('delete-current-room-btn'),
      'Apagar Sala',
      'Confirmar Exclusão?',
      () => this.deleteRoom(this.room?.id)
    );

    document.getElementById('login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      this.clearAuthError();
      const username = document.getElementById('login-username')?.value.trim() || '';
      const password = document.getElementById('login-password')?.value || '';
      const submitBtn = document.getElementById('login-submit-btn');
      if (submitBtn) submitBtn.disabled = true;

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          this.showAuthError(data.error || 'Não foi possível entrar na conta.');
          return;
        }
        document.getElementById('login-password').value = '';
        this.updateCharCounters();
        this.onAuthenticated(data.user, data.token);
      } catch {
        this.showAuthError('Erro de conexão ao tentar entrar.');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById('register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      this.clearAuthError();
      const username = document.getElementById('register-username')?.value.trim() || '';
      const password = document.getElementById('register-password')?.value || '';
      const confirmPass = document.getElementById('register-password-confirm')?.value || '';

      if (password !== confirmPass) {
        this.showAuthError('As senhas digitadas não conferem.');
        return;
      }

      const submitBtn = document.getElementById('register-submit-btn');
      if (submitBtn) submitBtn.disabled = true;

      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          this.showAuthError(data.error || 'Não foi possível criar a conta.');
          return;
        }
        document.getElementById('register-password').value = '';
        document.getElementById('register-password-confirm').value = '';
        this.updateCharCounters();
        this.onAuthenticated(data.user, data.token);
      } catch {
        this.showAuthError('Erro de conexão ao criar conta.');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    const handleLogout = async () => {
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      } catch {}
      this._pendingLobbyCloseOnJoin = false;
      this.currentUser = null;
      this.authToken = null;
      this.myRooms = [];
      this.room = null;
      this.lobbyViewMode = 'enter';
      this.remoteScreens.clear();
      this.spotlightPlayerId = null;
      document.getElementById('screen-spotlight-modal')?.classList.add('hidden');
      this.renderGroupScreensDock(true);
      this.socket.lastJoinPayload = null;
      localStorage.removeItem('sl_last_room');
      document.getElementById('header-room-title').textContent = 'Sem Sala';
      const badgeEl = document.getElementById('header-team-badge');
      if (badgeEl) {
        badgeEl.textContent = 'Treinador';
        badgeEl.classList.add('hidden');
      }
      document.getElementById('copy-room-link-btn')?.classList.add('hidden');
      this.switchAuthTab('login');
      this.updateAuthUi();
      document.getElementById('lobby-modal').classList.remove('hidden');
      this.showToast('Você saiu da sua conta.', 'info');
    };

    document.getElementById('logout-btn')?.addEventListener('click', handleLogout);
    document.getElementById('logout-btn-curr')?.addEventListener('click', handleLogout);
    document.getElementById('logout-btn-enter')?.addEventListener('click', handleLogout);

    document.getElementById('share-screen-btn')?.addEventListener('click', () => {
      this.shareScreenEnabled = !this.shareScreenEnabled;
      this._lastSentScreenFrame = '';
      this.updateScreenShareUi();
      if (!this.shareScreenEnabled && this.room) {
        this.socket.send({ type: 'SCREEN_SHARE_STOP' });
      } else if (this.shareScreenEnabled) {
        this.broadcastLocalScreenFrame(true);
      }
      this.showToast(
        this.shareScreenEnabled
          ? 'Transmissão da sua tela ativada para o grupo.'
          : 'Transmissão da sua tela pausada.',
        'info'
      );
      this.bridge.canvas?.focus();
    });

    const toggleDockVisibility = () => {
      this.showGroupScreens = !this.showGroupScreens;
      if (!this.showGroupScreens && this.isGridLayout) {
        this.isGridLayout = false;
      }
      this.renderGroupScreensDock(true);
      this.bridge.canvas?.focus();
    };

    document.getElementById('toggle-group-screens-btn')?.addEventListener('click', toggleDockVisibility);
    document.getElementById('hide-group-screens-btn')?.addEventListener('click', () => {
      this.showGroupScreens = false;
      this.isGridLayout = false;
      this.renderGroupScreensDock(true);
      this.bridge.canvas?.focus();
    });

    document.getElementById('toggle-grid-layout-btn')?.addEventListener('click', () => {
      this.isGridLayout = !this.isGridLayout;
      if (this.isGridLayout) {
        this.showGroupScreens = true;
      }
      this.renderGroupScreensDock(true);
      this.bridge.canvas?.focus();
    });

    document.getElementById('close-spotlight-btn')?.addEventListener('click', () => {
      this.spotlightPlayerId = null;
      document.getElementById('screen-spotlight-modal')?.classList.add('hidden');
    });
    document.getElementById('screen-spotlight-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'screen-spotlight-modal') {
        this.spotlightPlayerId = null;
        document.getElementById('screen-spotlight-modal')?.classList.add('hidden');
      }
    });

    const expandBtn = document.getElementById('toggle-expand-routes-btn');
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        this.expandAllRoutes = !this.expandAllRoutes;
        expandBtn.textContent = this.expandAllRoutes ? 'Mostrar Próxima Rota' : 'Ver Todas as Rotas (Expandido)';
        this.renderRouteMonitor();
      });
    }

    const ffToggleBtn = document.getElementById('ff-toggle-btn');
    const ffSpeedSelect = document.getElementById('ff-speed-select');

    ffToggleBtn.addEventListener('click', () => {
      if (this.bridge.fastForwardSpeed > 1) {
        this.bridge.setFastForward(1);
      } else {
        const chosen = Number(ffSpeedSelect.value) || 3;
        this.bridge.setFastForward(chosen);
      }
      this.bridge.canvas?.focus();
    });

    ffSpeedSelect.addEventListener('change', () => {
      const chosen = Number(ffSpeedSelect.value) || 3;
      this.bridge.preferredFastForwardSpeed = chosen;
      if (this.bridge.fastForwardSpeed > 1) {
        this.bridge.setFastForward(chosen);
      }
      this.bridge.canvas?.focus();
    });

    const controlsModal = document.getElementById('controls-modal');
    const ffBehaviorSelect = document.getElementById('ff-behavior-select');
    ffBehaviorSelect.value = this.bridge.fastForwardMode;

    const openControlsAction = () => {
      this.listeningButtonId = null;
      this.bridge.isRemapping = false;
      ffBehaviorSelect.value = this.bridge.fastForwardMode;
      this.renderKeymapModal();
      controlsModal.classList.remove('hidden');
    };

    document.getElementById('open-controls-btn').addEventListener('click', openControlsAction);

    const openControlsMenuBtn = document.getElementById('open-controls-menu-btn');
    if (openControlsMenuBtn) {
      openControlsMenuBtn.addEventListener('click', () => {
        document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
        openControlsAction();
      });
    }

    // Menu suspenso de ferramentas / save
    const toolsBtn = document.getElementById('tools-menu-btn');
    const toolsMenu = document.getElementById('tools-dropdown-menu');
    if (toolsBtn && toolsMenu) {
      toolsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toolsMenu.classList.toggle('hidden');
      });

      document.addEventListener('click', (e) => {
        if (!toolsMenu.contains(e.target) && e.target !== toolsBtn) {
          toolsMenu.classList.add('hidden');
        }
      });
    }

    const closeControlsModal = () => {
      this.listeningButtonId = null;
      this.bridge.isRemapping = false;
      controlsModal.classList.add('hidden');
      this.bridge.canvas?.focus();
    };

    document.getElementById('close-controls-btn').addEventListener('click', closeControlsModal);
    document.getElementById('done-controls-btn').addEventListener('click', closeControlsModal);

    ffBehaviorSelect.addEventListener('change', () => {
      this.bridge.setFastForwardMode(ffBehaviorSelect.value);
      this.showToast(
        ffBehaviorSelect.value === 'hold'
          ? 'Modo Segurar ativado: mantenha a tecla pressionada para acelerar.'
          : 'Modo Alternar ativado: pressione uma vez para ligar/desligar o Fast Forward.',
        'info'
      );
    });

    document.getElementById('reset-controls-btn').addEventListener('click', () => {
      this.listeningButtonId = null;
      this.bridge.isRemapping = false;
      this.bridge.resetKeymap();
      this.renderKeymapModal();
      this.showToast('Controles restaurados para o padrão!', 'info');
    });

    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.listeningButtonId) return;
        e.preventDefault();
        e.stopImmediatePropagation();

        if (e.code === 'Escape') {
          this.listeningButtonId = null;
          this.bridge.isRemapping = false;
          this.renderKeymapModal();
          return;
        }

        const targetBtn = this.listeningButtonId;
        this.bridge.setButtonMapping(targetBtn, e.code, e.key);
        this.listeningButtonId = null;
        this.bridge.isRemapping = false;
        this.renderKeymapModal();
      },
      true
    );

    document.querySelectorAll('[data-counter-for]').forEach((counterEl) => {
      const targetId = counterEl.dataset.counterFor;
      const inputEl = document.getElementById(targetId);
      if (!inputEl) return;
      inputEl.addEventListener('input', () => {
        const maxLen = inputEl.maxLength > 0 ? inputEl.maxLength : 0;
        if (maxLen > 0 && inputEl.value.length > maxLen) {
          inputEl.value = inputEl.value.slice(0, maxLen);
        }
        this.updateSingleCharCounter(inputEl, counterEl);
      });
    });

    for (const suffix of ['', '-curr']) {
      document.getElementById(`copy-seed-btn${suffix}`)?.addEventListener('click', async () => {
        const seedEl = document.getElementById(`rand-cfg-seed${suffix}`);
        const val = seedEl?.value?.trim() || '';
        if (!val) {
          this.showToast('Nenhuma seed preenchida para copiar.', 'warning');
          return;
        }
        await this.copyTextToClipboard(val, `Seed "${val}" copiada para a área de transferência!`);
      });

      document.getElementById(`rand-cfg-enabled${suffix}`)?.addEventListener('change', (e) => {
        const seedEl = document.getElementById(`rand-cfg-seed${suffix}`);
        if (e.target.checked && seedEl && !seedEl.value.trim()) {
          const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
          let seed = 'SEED-';
          for (let i = 0; i < 6; i++) seed += chars[Math.floor(Math.random() * chars.length)];
          seedEl.value = seed;
          this.updateCharCounters();
        }
        this.updateRandomizerOptionsUi();
        if (suffix === '-curr') this.updateCurrRomPatchStatus();
      });

      document.getElementById(`rand-cfg-seed${suffix}`)?.addEventListener('input', (e) => {
        const hasSeed = Boolean(e.target.value.trim());
        const enabledEl = document.getElementById(`rand-cfg-enabled${suffix}`);
        if (hasSeed && enabledEl && !enabledEl.checked) {
          enabledEl.checked = true;
          this.updateRandomizerOptionsUi();
        }
        if (suffix === '-curr') this.updateCurrRomPatchStatus();
      });

      if (suffix === '-curr') {
        for (const k of ['wild', 'starters', 'trainers', 'items', 'abilities', 'moves', 'fixImpossibleEvos']) {
          document.getElementById(`rand-cfg-${k}-curr`)?.addEventListener('change', () => {
            this.updateCurrRomPatchStatus();
          });
        }
      }
    }

    document.getElementById('copy-room-link-btn')?.addEventListener('click', async () => {
      const roomId = this.activeRoomCode || localStorage.getItem('sl_last_room') || this.room?.id || document.getElementById('input-room-id').value.trim();
      const format = this.room?.format || document.getElementById('input-format').value;
      const game = this.room?.gameVersion || document.getElementById('input-game-version').value;
      await this.copyRoomInviteLink(roomId, format, game);
    });

    document.getElementById('input-format')?.addEventListener('change', () => {
      this.updateTeamSelectVisibility();
    });

    document.getElementById('input-game-version')?.addEventListener('change', () => {
      if (!this.room) {
        const ver = document.getElementById('input-game-version')?.value || 'emerald';
        this.currentLevelCapInfo = getLevelCapInfo(ver, 0);
        this.updateLevelCapBanner();
      }
    });

    document.getElementById('current-room-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.currentUser || !this.room) return;

      const rules = {};
      for (const r of RULE_LABELS) {
        const el = document.getElementById(`rule-cfg-${r.key}-curr`);
        rules[r.key] = el ? el.checked : false;
      }

      const randomizer = this.getFormRandomizerConfig('-curr');
      if (randomizer.enabled && !randomizer.seed) {
        this.showToast('Informe ou gere uma Seed para ativar o Randomizer da sala.', 'warning');
        return;
      }

      const playerName = (document.getElementById('input-player-name-curr').value || this.currentUser.username || 'Treinador').trim().slice(0, 20);
      const passwordInput = document.getElementById('input-room-password-curr');
      const password = (passwordInput?.value || '').slice(0, 32);

      if (playerName.length < 2) {
        this.showToast('Seu nome na sala deve ter pelo menos 2 caracteres.', 'warning');
        return;
      }

      const isHost = Boolean(this.getMe()?.isHost);
      this.socket.send({
        type: 'UPDATE_ROOM_CONFIG',
        playerName,
        password: isHost ? password : '',
        rules,
        randomizer
      });
      if (passwordInput) passwordInput.value = '';
      localStorage.setItem('sl_player_name', playerName);
      for (const id of ['input-player-name', 'input-enter-player-name']) {
        const el = document.getElementById(id);
        if (el) el.value = playerName;
      }
      document.getElementById('lobby-modal').classList.add('hidden');
      this.showToast(
        isHost ? 'Configurações da sala atualizadas com sucesso!' : 'Seu nome na sala foi atualizado!',
        'info'
      );
    });

    document.getElementById('enter-room-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.currentUser) {
        this.updateAuthUi();
        this.showAuthError('Entre ou crie sua conta antes de acessar uma sala.');
        return;
      }

      const playerName = (document.getElementById('input-enter-player-name').value || this.currentUser.username || 'Treinador').trim().slice(0, 20);
      const roomId = (document.getElementById('input-enter-room-id').value || '').trim().slice(0, 32);
      const password = (document.getElementById('input-enter-room-password').value || '').slice(0, 32);
      const team = document.getElementById('input-enter-team')?.value || '';

      if (playerName.length < 2) {
        this.showToast('Seu nome na sala deve ter pelo menos 2 caracteres.', 'warning');
        return;
      }
      if (roomId.length < 3) {
        this.showToast('Informe um código de sala com pelo menos 3 caracteres.', 'warning');
        return;
      }

      this.activeRoomCode = roomId;
      localStorage.setItem('sl_player_name', playerName);
      for (const id of ['input-player-name', 'input-player-name-curr']) {
        const el = document.getElementById(id);
        if (el) el.value = playerName;
      }

      this._pendingLobbyCloseOnJoin = true;
      this.socket.send({
        type: 'JOIN_ROOM',
        intent: 'join',
        authToken: this.authToken,
        playerId: this.playerId,
        playerName,
        roomId,
        password,
        team: team || 'A'
      });
    });

    document.getElementById('create-room-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.currentUser) {
        this.updateAuthUi();
        this.showAuthError('Entre ou crie sua conta antes de criar uma sala.');
        return;
      }

      const rules = {};
      for (const r of RULE_LABELS) {
        const el = document.getElementById(`rule-cfg-${r.key}`);
        rules[r.key] = el ? el.checked : false;
      }

      const randomizer = this.getFormRandomizerConfig('');
      if (randomizer.enabled && !randomizer.seed) {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let autoSeed = 'SEED-';
        for (let i = 0; i < 6; i++) autoSeed += chars[Math.floor(Math.random() * chars.length)];
        randomizer.seed = autoSeed;
        const seedInput = document.getElementById('rand-cfg-seed');
        if (seedInput) seedInput.value = autoSeed;
      }

      const playerName = (document.getElementById('input-player-name').value || this.currentUser.username || 'Treinador').trim().slice(0, 20);
      const rawRoomId = (document.getElementById('input-room-id').value || '').trim().slice(0, 32);
      const password = (document.getElementById('input-room-password').value || '').slice(0, 32);
      if (playerName.length < 2) {
        this.showToast('Seu nome na sala deve ter pelo menos 2 caracteres.', 'warning');
        return;
      }
      if (rawRoomId.length > 0 && rawRoomId.length < 3) {
        this.showToast('O código da sala deve ter pelo menos 3 caracteres.', 'warning');
        return;
      }
      const roomId = rawRoomId || this.generateRoomCode();
      const format = document.getElementById('input-format').value;
      const gameVersion = document.getElementById('input-game-version').value;
      const rawTeam = document.getElementById('input-team').value;
      const team = isCompetitiveFormat(format) ? rawTeam : 'A';

      this.activeRoomCode = roomId;
      localStorage.setItem('sl_player_name', playerName);
      localStorage.setItem('sl_last_room', roomId);
      localStorage.setItem('sl_last_format', format);
      localStorage.setItem('sl_game_version', gameVersion);
      localStorage.setItem('sl_last_team', team);
      for (const id of ['input-enter-player-name', 'input-player-name-curr']) {
        const el = document.getElementById(id);
        if (el) el.value = playerName;
      }

      this._pendingLobbyCloseOnJoin = true;
      this.socket.send({
        type: 'JOIN_ROOM',
        intent: 'create',
        authToken: this.authToken,
        playerId: this.playerId,
        playerName,
        roomId,
        password,
        format,
        gameVersion,
        team,
        rules,
        randomizer,
        applyLobbyConfig: true
      });
    });

    const romInput = document.getElementById('rom-file-input');
    document.getElementById('select-rom-btn').addEventListener('click', () => romInput.click());
    document.getElementById('curr-select-rom-btn')?.addEventListener('click', () => romInput?.click());
    romInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        this._lastCleanRomBytes = rawBytes;
        this._lastCleanRomName = file.name;
        await this.loadRomWithRoomRandomizer(rawBytes, file.name);
      } finally {
        romInput.value = '';
      }
    });

    document.getElementById('reapply-randomizer-btn')?.addEventListener('click', async () => {
      if (!this._lastCleanRomBytes) {
        romInput?.click();
        return;
      }
      await this.loadRomWithRoomRandomizer(this._lastCleanRomBytes, this._lastCleanRomName || 'pokemon.gba', {
        preserveSave: true
      });
    });

    document.getElementById('close-rom-sync-btn')?.addEventListener('click', () => {
      this._romSyncDismissedKey = this._currentRomSyncKey || 'dismissed';
      document.getElementById('rom-sync-bar')?.classList.add('hidden');
      this.bridge.syncDisplayCanvasScale();
      requestAnimationFrame(() => this.bridge.syncDisplayCanvasScale());
      this.bridge.canvas?.focus();
    });

    document.getElementById('curr-apply-rom-patch-btn')?.addEventListener('click', async () => {
      if (!this.room) return;
      if (!this._lastCleanRomBytes) {
        romInput?.click();
        return;
      }

      const isHost = Boolean(this.getMe()?.isHost);
      let targetRand = this.room.randomizer ? { ...this.room.randomizer } : { ...DEFAULT_RANDOMIZER_CONFIG };

      if (isHost) {
        const formRand = this.getFormRandomizerConfig('-curr');
        if (formRand.enabled && !formRand.seed) {
          this.showToast('Informe ou gere uma Seed antes de aplicar o patch.', 'warning');
          return;
        }
        targetRand = formRand;
        if (this.getRandomizerSignature(formRand) !== this.getRandomizerSignature(this.room.randomizer)) {
          const rules = {};
          for (const r of RULE_LABELS) {
            const el = document.getElementById(`rule-cfg-${r.key}-curr`);
            rules[r.key] = el ? el.checked : false;
          }
          const playerName = (document.getElementById('input-player-name-curr')?.value || this.currentUser?.username || 'Treinador').trim().slice(0, 20);
          const passwordInput = document.getElementById('input-room-password-curr');
          const password = (passwordInput?.value || '').slice(0, 32);
          this.socket.send({
            type: 'UPDATE_ROOM_CONFIG',
            playerName: playerName.length >= 2 ? playerName : this.currentUser?.username || 'Treinador',
            password,
            rules,
            randomizer: formRand
          });
          if (passwordInput) passwordInput.value = '';
        }
      }

      await this.loadRomWithRoomRandomizer(this._lastCleanRomBytes, this._lastCleanRomName || 'pokemon.gba', {
        preserveSave: true,
        overrideRandomizer: targetRand
      });
    });

    document.getElementById('download-patched-rom-btn')?.addEventListener('click', () => {
      this.exportPatchedRom(this.room?.randomizer);
    });

    document.getElementById('curr-download-rom-btn')?.addEventListener('click', () => {
      const isHost = Boolean(this.getMe()?.isHost);
      const randConfig = isHost ? this.getFormRandomizerConfig('-curr') : this.room?.randomizer;
      this.exportPatchedRom(randConfig);
    });

    const savInput = document.getElementById('sav-file-input');
    document.getElementById('import-sav-btn').addEventListener('click', () => {
      document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
      if (this.bridge.mode !== 'WASM') {
        return this.showToast('Carregue primeiro uma ROM .gba no emulador para importar o .sav.', 'warning');
      }
      savInput.click();
    });
    savInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const ok = await this.bridge.importSaveFile(file);
      if (ok) {
        this.monitor.resetTracking();
        this.sentEncounterKeys.clear();
        this.pokeballsUnlocked = false;
        this.hasFishingRod = false;
      }
      this.showToast(
        ok ? 'Arquivo .sav carregado e emulador reiniciado!' : 'Não foi possível importar o arquivo .sav.',
        ok ? 'info' : 'danger'
      );
    });

    

    document.getElementById('export-sav-btn').addEventListener('click', () => {
      document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
      const ok = this.bridge.exportSaveFile();
      if (!ok) {
        this.showToast('Nenhum arquivo .sav encontrado ainda na memória do emulador.', 'warning');
      } else {
        this.showToast('Save (.sav) exportado com sucesso!', 'info');
      }
    });

    document.getElementById('quick-save-btn')?.addEventListener('click', () => {
      document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
      const ok = this.bridge.quickSave();
      this.showToast(ok ? 'Quick State salvo com sucesso!' : 'Falha ao salvar Quick State (carregue uma ROM .gba primeiro).', ok ? 'info' : 'warning');
    });

    document.getElementById('quick-load-btn')?.addEventListener('click', () => {
      document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
      const ok = this.bridge.quickLoad();
      this.showToast(ok ? 'Quick State carregado com sucesso!' : 'Nenhum Quick State encontrado.', ok ? 'info' : 'warning');
    });

    document.getElementById('audio-volume-slider')?.addEventListener('input', (e) => {
      this.bridge.setVolumePercent(e.target.value);
      this.updateAudioUi();
    });

    document.getElementById('audio-mute-quick-btn')?.addEventListener('click', () => {
      const muted = this.bridge.toggleMute();
      this.updateAudioUi();
      this.showToast(muted ? 'Áudio silenciado.' : `Áudio em ${this.bridge.getVolumePercent()}%.`, 'info');
      this.bridge.canvas?.focus();
    });

    document.getElementById('mute-audio-btn')?.addEventListener('click', () => {
      document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
      const muted = this.bridge.toggleMute();
      this.updateAudioUi();
      this.showToast(muted ? 'Áudio silenciado (Mute).' : `Áudio em ${this.bridge.getVolumePercent()}%.`, 'info');
    });

    try {
      localStorage.removeItem('sl_gba_pixel_filter');
      localStorage.removeItem('sl_gba_pixel_filter_v2');
      localStorage.removeItem('sl_gba_video_filter_v3');
    } catch {}

    document.querySelectorAll('[data-gba-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.bridge.sendButtonInput(btn.dataset.gbaBtn);
      });
    });

    document.getElementById('route-search').addEventListener('input', (e) => {
      const val = e.target.value.slice(0, 40);
      if (e.target.value !== val) e.target.value = val;
      this.routeSearch = val.toLowerCase();
      this.renderRouteMonitor();
    });

    document.querySelectorAll('[data-route-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-route-filter]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.routeFilter = btn.dataset.routeFilter;
        this.renderRouteMonitor();
      });
    });

    document.querySelectorAll('[data-right-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-right-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.activeRightTab = btn.dataset.rightTab;
        this.updateChatBarVisibility();
        this.renderRightPanel();
      });
    });

    document.getElementById('room-chat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.room) return;
      const input = document.getElementById('chat-input');
      if (!input) return;
      const text = input.value.trim().slice(0, 120);
      if (!text) return;
      this.socket.send({ type: 'ROOM_CHAT', text });
      input.value = '';
      this.updateCharCounters();
    });
  }

  getRoomInviteUrl(roomId, format, gameVersion) {
    const url = new URL(window.location.href);
    url.search = '';
    if (roomId) url.searchParams.set('room', roomId);
    if (format) url.searchParams.set('format', format);
    if (gameVersion) url.searchParams.set('game', gameVersion);
    return url.toString();
  }

  async copyTextToClipboard(text, successMsg, fallbackInput = null) {
    try {
      await navigator.clipboard.writeText(text);
      this.showToast(successMsg, 'info');
      return true;
    } catch {
      if (fallbackInput) {
        fallbackInput.select();
        document.execCommand('copy');
      } else {
        const tmp = document.createElement('textarea');
        tmp.value = text;
        tmp.style.position = 'fixed';
        tmp.style.opacity = '0';
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand('copy');
        tmp.remove();
      }
      this.showToast(successMsg, 'info');
      return true;
    }
  }

  async copyRoomInviteLink(roomId, format, gameVersion) {
    if (!roomId) {
      this.showToast('Entre ou defina um código de sala primeiro.', 'warning');
      return;
    }
    const inviteUrl = this.getRoomInviteUrl(roomId, format, gameVersion);
    await this.copyTextToClipboard(inviteUrl, 'Link da sala copiado para a área de transferência!');
  }

  updateFastForwardUi(speed) {
    const btn = document.getElementById('ff-toggle-btn');
    const hud = document.getElementById('ff-hud-badge');
    const select = document.getElementById('ff-speed-select');

    if (speed > 1 && select) {
      select.value = String(speed);
    }

    if (btn) {
      btn.textContent = speed > 1 ? `Fast Forward ${speed}x` : 'Fast Forward';
      btn.classList.toggle('active', speed > 1);
    }

    if (hud) {
      if (speed > 1) {
        hud.textContent = `Fast Forward ${speed}x`;
        hud.classList.remove('hidden');
      } else {
        hud.classList.add('hidden');
      }
    }
  }

  updateAudioUi() {
    const pct = this.bridge.getVolumePercent();
    const muted = pct === 0;
    const slider = document.getElementById('audio-volume-slider');
    const valEl = document.getElementById('audio-volume-value');
    const quickMuteBtn = document.getElementById('audio-mute-quick-btn');
    const menuMuteBtn = document.getElementById('mute-audio-btn');

    if (slider && Number(slider.value) !== pct) {
      slider.value = String(pct);
    }
    if (valEl) {
      valEl.textContent = `${pct}%`;
    }
    if (quickMuteBtn) {
      quickMuteBtn.textContent = muted ? 'Mudo' : 'Áudio';
      quickMuteBtn.classList.toggle('muted', muted);
    }
    if (menuMuteBtn) {
      menuMuteBtn.textContent = muted ? 'Ativar Áudio' : 'Silenciar Áudio';
    }
  }

  updateTeamSelectVisibility() {
    const formatSelect = document.getElementById('input-format');
    const teamField = document.getElementById('team-select-field');
    const teamSelect = document.getElementById('input-team');
    const teamCOption = document.getElementById('team-c-option');
    if (!formatSelect || !teamField || !teamSelect) return;

    const fmt = formatSelect.value;
    const isComp = isCompetitiveFormat(fmt);

    teamField.classList.toggle('hidden', !isComp);

    if (teamCOption) {
      const allowC = fmt === '2v2v2';
      teamCOption.hidden = !allowC;
      teamCOption.disabled = !allowC;
    }

    if (!isComp) {
      teamSelect.value = 'A';
    } else if (fmt !== '2v2v2' && teamSelect.value === 'C') {
      teamSelect.value = 'A';
    }
  }

  updateRandomizerOptionsUi() {
    const isHostOfActiveRoom = Boolean(this.room && this.getMe()?.isHost);
    for (const suffix of ['', '-curr']) {
      const enabled = Boolean(document.getElementById(`rand-cfg-enabled${suffix}`)?.checked);
      const box = document.getElementById(`rand-options-box${suffix}`);
      if (!box) continue;

      const allowEdit = suffix === '' ? true : isHostOfActiveRoom;
      box.classList.toggle('disabled', !enabled || !allowEdit);
      box.querySelectorAll('input, button').forEach((el) => {
        if (el.id === `copy-seed-btn${suffix}`) {
          el.disabled = false;
          return;
        }
        if (!allowEdit) {
          el.disabled = true;
          return;
        }
        if (el.id !== `rand-cfg-seed${suffix}`) {
          el.disabled = !enabled;
        } else {
          el.disabled = false;
        }
      });
    }
  }

  getRandomizerSignature(rand) {
    if (!rand || !rand.enabled || !String(rand.seed || '').trim()) {
      return 'OFF';
    }
    const seed = String(rand.seed).trim();
    return [
      'ON',
      seed,
      rand.wild ? 1 : 0,
      rand.starters ? 1 : 0,
      rand.trainers ? 1 : 0,
      rand.items ? 1 : 0,
      rand.abilities ? 1 : 0,
      rand.moves ? 1 : 0,
      rand.fixImpossibleEvos ? 1 : 0
    ].join('|');
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'SOUL-';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    code += '-';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  getFormRandomizerConfig(suffix = '') {
    return {
      enabled: Boolean(document.getElementById(`rand-cfg-enabled${suffix}`)?.checked),
      seed: (document.getElementById(`rand-cfg-seed${suffix}`)?.value || '').trim().slice(0, 24),
      wild: Boolean(document.getElementById(`rand-cfg-wild${suffix}`)?.checked),
      starters: Boolean(document.getElementById(`rand-cfg-starters${suffix}`)?.checked),
      trainers: Boolean(document.getElementById(`rand-cfg-trainers${suffix}`)?.checked),
      items: Boolean(document.getElementById(`rand-cfg-items${suffix}`)?.checked),
      abilities: Boolean(document.getElementById(`rand-cfg-abilities${suffix}`)?.checked),
      moves: Boolean(document.getElementById(`rand-cfg-moves${suffix}`)?.checked),
      fixImpossibleEvos: Boolean(document.getElementById(`rand-cfg-fixImpossibleEvos${suffix}`)?.checked)
    };
  }

  exportPatchedRom(randConfig) {
    if (!this._lastCleanRomBytes) {
      this.showToast('Nenhuma ROM .gba carregada para exportar.', 'warning');
      return;
    }
    const res = (randConfig && randConfig.enabled && String(randConfig.seed || '').trim())
      ? applyRomRandomizer(this._lastCleanRomBytes, randConfig)
      : { bytes: this._lastCleanRomBytes };
    const blob = new Blob([res.bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = (this._lastCleanRomName || 'pokemon.gba').replace(/\.[^/.]+$/, '');
    const seedTag = randConfig?.enabled && randConfig?.seed ? `_rand_${randConfig.seed}` : '_vanilla';
    a.download = `${baseName}${seedTag}.gba`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    this.showToast('ROM patchada exportada com sucesso!', 'info');
  }

  updateCurrRomPatchStatus() {
    const box = document.getElementById('curr-rom-patch-status');
    const textEl = document.getElementById('curr-rom-patch-text');
    const applyBtn = document.getElementById('curr-apply-rom-patch-btn');
    const selectBtn = document.getElementById('curr-select-rom-btn');
    const dlBtn = document.getElementById('curr-download-rom-btn');
    if (!box || !textEl) return;

    const isHost = Boolean(this.room && this.getMe()?.isHost);
    const targetRand = isHost ? this.getFormRandomizerConfig('-curr') : this.room?.randomizer;
    const targetSig = this.getRandomizerSignature(targetRand);
    const hasTargetRand = targetSig !== 'OFF';
    const hasCleanRom = Boolean(this._lastCleanRomBytes);

    box.classList.remove('active', 'warning');
    applyBtn?.classList.add('hidden');
    selectBtn?.classList.add('hidden');
    dlBtn?.classList.toggle('hidden', !hasCleanRom);

    if (!hasCleanRom) {
      if (hasTargetRand) {
        box.classList.add('warning');
        textEl.textContent = `Seed ${targetRand.seed} pronta. Carregue sua ROM .gba para aplicar o patch automaticamente.`;
      } else {
        textEl.textContent = 'Nenhuma ROM .gba carregada ainda.';
      }
      selectBtn?.classList.remove('hidden');
      return;
    }

    if (hasTargetRand && this._lastAppliedRandSig !== targetSig) {
      box.classList.add('warning');
      textEl.textContent = `Patch pendente para Seed "${targetRand.seed}". Aplique agora mantendo seu save (.sav) intacto.`;
      if (applyBtn) {
        applyBtn.textContent = 'Aplicar Patch (Manter Save)';
        applyBtn.classList.remove('hidden');
      }
      return;
    }

    if (!hasTargetRand && this.bridge.randomizedSeed) {
      box.classList.add('warning');
      textEl.textContent = `Randomizer desativado, mas a ROM atual ainda usa a Seed ${this.bridge.randomizedSeed}.`;
      if (applyBtn) {
        applyBtn.textContent = 'Restaurar ROM Original (Manter Save)';
        applyBtn.classList.remove('hidden');
      }
      return;
    }

    if (hasTargetRand && this._lastAppliedRandSig === targetSig) {
      box.classList.add('active');
      textEl.textContent = `ROM "${this._lastCleanRomName || 'ROM.gba'}" patchada com a Seed ${targetRand.seed}.`;
      return;
    }

    textEl.textContent = `ROM carregada: ${this._lastCleanRomName || 'ROM.gba'} (sem randomizer).`;
  }

  async loadRomWithRoomRandomizer(rawBytes, fileName, opts = {}) {
    this.monitor.resetTracking();
    this.sentEncounterKeys.clear();
    this.pokeballsUnlocked = false;
    this.hasFishingRod = false;
    this._romSyncDismissedKey = '';

    const randConfig = opts.overrideRandomizer
      ? { ...opts.overrideRandomizer }
      : (this.room?.randomizer ? { ...this.room.randomizer } : null);
    const targetSig = this.getRandomizerSignature(randConfig);

    const info = await this.bridge.loadRomFile(rawBytes, {
      fileName,
      preserveSave: Boolean(opts.preserveSave),
      transformBytes: (cleanBytes) => {
        if (randConfig && randConfig.enabled && String(randConfig.seed || '').trim()) {
          return applyRomRandomizer(cleanBytes, randConfig);
        }
        return { bytes: cleanBytes, applied: false, summary: [], warnings: [] };
      }
    });

    this._lastAppliedRandSig = targetSig;
    this._lastRandomizerSummary = Array.isArray(info.randomizerInfo?.summary) ? info.randomizerInfo.summary : [];
    this._lastRandomizerWarnings = Array.isArray(info.randomizerInfo?.warnings) ? info.randomizerInfo.warnings : [];

    const saveSuffix = info.savePreserved ? ' (save .sav preservado)' : '';
    if (info.randomizerInfo?.applied) {
      this.showToast(
        `Randomizer aplicado (Seed: ${info.randomizerInfo.seed}) — ${info.randomizerInfo.summary.join(', ')}${saveSuffix}.`,
        'info'
      );
    } else if (info.randomizerInfo?.warnings?.length) {
      this.showToast(info.randomizerInfo.warnings[0], 'warning');
    } else if (targetSig === 'OFF' && this.room) {
      this.showToast(`ROM carregada: ${info.romName}${saveSuffix}.`, 'info');
    }

    this.onRomReady(info);
    this.updateCurrRomPatchStatus();
    return info;
  }

  updateRomSyncBar() {
    const bar = document.getElementById('rom-sync-bar');
    const textEl = document.getElementById('rom-sync-text');
    const btn = document.getElementById('reapply-randomizer-btn');
    const downloadBtn = document.getElementById('download-patched-rom-btn');
    if (!bar || !textEl || !btn) return;

    const rand = this.room?.randomizer;
    const roomSig = this.getRandomizerSignature(rand);
    const hasRoomRand = roomSig !== 'OFF';
    const resyncScale = () => {
      this.bridge.syncDisplayCanvasScale();
      requestAnimationFrame(() => this.bridge.syncDisplayCanvasScale());
    };

    if (downloadBtn) {
      downloadBtn.classList.toggle('hidden', !this._lastCleanRomBytes);
    }

    if (!this.bridge.isReady()) {
      this._currentRomSyncKey = '';
      bar.classList.add('hidden');
      bar.classList.remove('warning', 'active');
      btn.classList.add('hidden');
      this.updateCurrRomPatchStatus();
      resyncScale();
      return;
    }

    if (this.bridge.mode === 'SANDBOX' && !this._lastCleanRomBytes) {
      if (!hasRoomRand) {
        this._currentRomSyncKey = '';
        bar.classList.add('hidden');
        btn.classList.add('hidden');
        this.updateCurrRomPatchStatus();
        resyncScale();
        return;
      }
      const key = `sandbox:${roomSig}`;
      this._currentRomSyncKey = key;
      bar.classList.remove('active');
      bar.classList.add('warning');
      bar.classList.toggle('hidden', this._romSyncDismissedKey === key);
      textEl.textContent = `Modo Sandbox ativo — carregue sua ROM .gba para aplicar o Randomizer (Seed: ${rand.seed}).`;
      btn.textContent = 'Carregar ROM .gba';
      btn.classList.remove('hidden');
      this.updateCurrRomPatchStatus();
      resyncScale();
      return;
    }

    if (hasRoomRand && this._lastAppliedRandSig !== roomSig) {
      const key = `mismatch:${roomSig}`;
      this._currentRomSyncKey = key;
      bar.classList.remove('active');
      bar.classList.add('warning');
      bar.classList.toggle('hidden', this._romSyncDismissedKey === key);
      textEl.textContent = `Randomizer da sala ativo (Seed: ${rand.seed}), mas a ROM carregada ainda não recebeu este patch.`;
      btn.textContent = 'Aplicar Patch (Manter Save)';
      btn.classList.remove('hidden');
      if (this._lastWarnedRandMismatchSig !== roomSig) {
        this._lastWarnedRandMismatchSig = roomSig;
        this.showToast('Randomizer atualizado na sala! Clique em "Aplicar Patch (Manter Save)" acima da tela do emulador.', 'warning');
      }
      this.updateCurrRomPatchStatus();
      resyncScale();
      return;
    }

    if (!hasRoomRand && this.bridge.randomizedSeed) {
      const key = `restore:${this.bridge.randomizedSeed}`;
      this._currentRomSyncKey = key;
      bar.classList.remove('active');
      bar.classList.add('warning');
      bar.classList.toggle('hidden', this._romSyncDismissedKey === key);
      textEl.textContent = `Randomizer desativado na sala, mas a ROM atual ainda usa a Seed ${this.bridge.randomizedSeed}.`;
      btn.textContent = 'Restaurar ROM Original';
      btn.classList.remove('hidden');
      if (this._lastWarnedRandMismatchSig !== 'RESTORE') {
        this._lastWarnedRandMismatchSig = 'RESTORE';
        this.showToast('Randomizer desativado na sala. Clique em "Restaurar ROM Original" acima da tela do emulador se quiser reverter.', 'info');
      }
      this.updateCurrRomPatchStatus();
      resyncScale();
      return;
    }

    this._lastWarnedRandMismatchSig = '';

    if (hasRoomRand && this._lastAppliedRandSig === roomSig) {
      btn.classList.add('hidden');
      if (this._lastRandomizerSummary.length > 0) {
        const key = `active:${roomSig}`;
        this._currentRomSyncKey = key;
        bar.classList.remove('warning');
        bar.classList.add('active');
        bar.classList.toggle('hidden', this._romSyncDismissedKey === key);
        textEl.textContent = `Randomizer Ativo (Seed: ${rand.seed}) — ${this._lastRandomizerSummary.join(', ')}`;
        this.updateCurrRomPatchStatus();
        resyncScale();
        return;
      }
      if (this._lastRandomizerWarnings.length > 0) {
        const key = `warn:${roomSig}`;
        this._currentRomSyncKey = key;
        bar.classList.remove('active');
        bar.classList.add('warning');
        bar.classList.toggle('hidden', this._romSyncDismissedKey === key);
        textEl.textContent = this._lastRandomizerWarnings[0];
        this.updateCurrRomPatchStatus();
        resyncScale();
        return;
      }
    }

    this._currentRomSyncKey = '';
    bar.classList.add('hidden');
    bar.classList.remove('warning', 'active');
    btn.classList.add('hidden');
    this.updateCurrRomPatchStatus();
    resyncScale();
  }

  updateChatBarVisibility() {
    const chatBar = document.getElementById('room-chat-bar');
    if (!chatBar) return;
    const show = Boolean(this.room && this.activeRightTab === 'audit');
    chatBar.classList.toggle('hidden', !show);
  }

  updateRomRandomizerBanner() {
    const banner = document.getElementById('rom-randomizer-banner');
    if (!banner) return;
    const rand = this.room?.randomizer;
    if (!rand || !rand.enabled || !rand.seed) {
      banner.classList.add('hidden');
      banner.textContent = '';
      return;
    }
    const parts = [];
    if (rand.wild) parts.push('Selvagens');
    if (rand.starters) parts.push('Iniciais');
    if (rand.trainers) parts.push('Treinadores');
    if (rand.items) parts.push('Itens');
    if (rand.abilities) parts.push('Habilidades');
    if (rand.moves) parts.push('Golpes');
    if (rand.fixImpossibleEvos) parts.push('Evoluções');
    banner.textContent = `Randomizer da Sala Ativo (Seed: ${rand.seed}) — Camadas: ${parts.join(', ') || 'Padrão'}. Sua ROM limpa será patchada localmente.`;
    banner.classList.remove('hidden');
  }

  updateLevelCapBanner(party = []) {
    const banner = document.getElementById('level-cap-banner');
    const valEl = document.getElementById('level-cap-value');
    const gymEl = document.getElementById('level-cap-gym-label');
    if (!banner || !valEl || !gymEl) return;

    const gameVer = this.room?.gameVersion || document.getElementById('input-game-version')?.value || 'emerald';
    const badges = Number.isFinite(Number(this.currentBadgesCount)) ? Number(this.currentBadgesCount) : 0;
    const capInfo = this.currentLevelCapInfo || getLevelCapInfo(gameVer, badges);

    valEl.textContent = `Lv. ${capInfo.cap}`;
    gymEl.textContent = `${capInfo.gym} · ${badges}/8 insígnias`;

    const anyAtOrOverCap = Array.isArray(party) && party.some((m) => m.level >= capInfo.cap);
    banner.classList.toggle('warning', anyAtOrOverCap);
  }

  updateSingleCharCounter(inputEl, counterEl) {
    if (!inputEl || !counterEl) return;
    const maxLen = inputEl.maxLength > 0 ? inputEl.maxLength : 0;
    const len = inputEl.value.length;
    counterEl.textContent = maxLen > 0 ? `${len}/${maxLen}` : String(len);
    counterEl.classList.toggle('at-limit', maxLen > 0 && len >= maxLen);
    counterEl.classList.toggle('near-limit', maxLen > 0 && len < maxLen && len >= Math.floor(maxLen * 0.85));
  }

  updateCharCounters() {
    document.querySelectorAll('[data-counter-for]').forEach((counterEl) => {
      const inputEl = document.getElementById(counterEl.dataset.counterFor);
      if (inputEl) {
        this.updateSingleCharCounter(inputEl, counterEl);
      }
    });
  }

  updateKeysHintDisplay() {
    const hintEl = document.getElementById('keys-hint-display');
    if (!hintEl) return;
    const km = this.bridge.keymap;

    hintEl.innerHTML = `
      <span class="key-tag" title="Direcionais do GBA"><kbd>${km.Up.label}${km.Down.label}${km.Left.label}${km.Right.label}</kbd> D-Pad</span>
      <button type="button" class="key-btn" data-gba-btn="A" title="Pressione [${km.A.label}] ou clique para acionar botão A"><kbd>${km.A.label}</kbd> A</button>
      <button type="button" class="key-btn" data-gba-btn="B" title="Pressione [${km.B.label}] ou clique para acionar botão B"><kbd>${km.B.label}</kbd> B</button>
      <button type="button" class="key-btn" data-gba-btn="L" title="Pressione [${km.L.label}] ou clique para acionar botão L"><kbd>${km.L.label}</kbd> L</button>
      <button type="button" class="key-btn" data-gba-btn="R" title="Pressione [${km.R.label}] ou clique para acionar botão R"><kbd>${km.R.label}</kbd> R</button>
      <button type="button" class="key-btn" data-gba-btn="Start" title="Pressione [${km.Start.label}] ou clique para acionar Start"><kbd>${km.Start.label}</kbd> Start</button>
      <button type="button" class="key-btn" data-gba-btn="Select" title="Pressione [${km.Select.label}] ou clique para acionar Select"><kbd>${km.Select.label}</kbd> Sel</button>
    `;

    hintEl.querySelectorAll('[data-gba-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.bridge.sendButtonInput(btn.dataset.gbaBtn);
      });
    });
  }

  renderKeymapModal() {
    const grid = document.getElementById('keymap-grid');
    if (!grid) return;

    const codeCounts = {};
    for (const item of GBA_BUTTON_LIST) {
      const c = this.bridge.keymap[item.id]?.code;
      if (c) codeCounts[c] = (codeCounts[c] || 0) + 1;
    }

    grid.innerHTML = GBA_BUTTON_LIST.map((item) => {
      const mapping = this.bridge.keymap[item.id];
      const isListening = this.listeningButtonId === item.id;
      const isConflict = !isListening && mapping?.code && codeCounts[mapping.code] > 1;
      const btnText = isListening ? 'Pressione...' : (mapping?.label || '-');

      return `
        <div class="keymap-item">
          <span class="keymap-btn-name">${item.name}</span>
          <button
            type="button"
            class="keymap-bind-btn ${isListening ? 'listening' : ''} ${isConflict ? 'conflict' : ''}"
            data-remap-btn="${item.id}"
            title="${isConflict ? 'Atencao: tecla duplicada em outro botao!' : 'Clique para alterar a tecla'}"
          >
            ${btnText}
          </button>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('[data-remap-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.listeningButtonId = btn.dataset.remapBtn;
        this.bridge.isRemapping = true;
        this.renderKeymapModal();
      });
    });
  }

  onRomReady(info) {
    document.getElementById('rom-overlay').classList.add('hidden');
    const romPill = document.getElementById('rom-status-pill');
    if (romPill) {
      romPill.textContent = `ROM: ${info.romName}`;
      romPill.title = `${info.romName} (${info.mode})`;
    }
    this.updateRomSyncBar();
    this.bridge.canvas?.focus();
    this.socket.send({
      type: 'ROM_LOADED',
      romHash: info.romHash,
      randomizedSeed: info.randomizerInfo?.applied ? info.randomizerInfo.seed : ''
    });
    this.broadcastLocalScreenFrame(true);
  }

  updateScreenShareUi() {
    const shareBtn = document.getElementById('share-screen-btn');
    if (shareBtn) {
      shareBtn.textContent = this.shareScreenEnabled ? 'Transmitir: ON' : 'Transmitir: OFF';
      shareBtn.classList.toggle('active', this.shareScreenEnabled);
    }
  }

  broadcastLocalScreenFrame(force = false) {
    if (!this.room || !this.shareScreenEnabled || !this.bridge.isReady() || !this.socket.connected) {
      return;
    }
    const hasOtherConnected = this.room.players.some((p) => p.id !== this.playerId && p.connected);
    if (!hasOtherConnected && !force) return;
    if (!force && this.socket.getBufferedAmount() > 131072) return;

    const frame = this.bridge.captureFrameDataUrl(480, 320, 0.85);
    if (!frame) return;

    const now = Date.now();
    if (!force && frame === this._lastSentScreenFrame && now - (this._lastSentScreenAt || 0) < 1500) {
      return;
    }

    this._lastSentScreenFrame = frame;
    this._lastSentScreenAt = now;
    this.socket.send({
      type: 'SCREEN_FRAME',
      frame
    });
  }

  isSafeImageFrame(frame) {
    return (
      typeof frame === 'string' &&
      frame.length <= 131072 &&
      (frame.startsWith('data:image/webp;base64,') || frame.startsWith('data:image/jpeg;base64,'))
    );
  }

  updateGroupScreensSummary() {
    const summaryEl = document.getElementById('group-screens-summary');
    if (!summaryEl || !this.room) return;
    const others = (this.room.players || []).filter((p) => p.id !== this.playerId);
    const connectedOthers = others.filter((p) => p.connected);
    const liveCount = others.filter((p) => p.connected && (this.remoteScreens.has(p.id) || p.sharingScreen)).length;
    summaryEl.textContent = `${connectedOthers.length} online · ${liveCount} transmitindo`;
  }

  handlePlayerScreen(msg) {
    if (!msg || !msg.playerId || msg.playerId === this.playerId) return;
    if (!this.isSafeImageFrame(msg.frame)) return;

    this.remoteScreens.set(msg.playerId, {
      frame: msg.frame,
      updatedAt: msg.timestamp || Date.now()
    });

    const img = document.querySelector(`img[data-screen-player-id="${CSS.escape(msg.playerId)}"]`);
    const emptyEl = document.querySelector(`[data-screen-empty-id="${CSS.escape(msg.playerId)}"]`);
    const subEl = document.querySelector(`[data-screen-sub-id="${CSS.escape(msg.playerId)}"]`);

    if (img) {
      img.src = msg.frame;
      img.classList.remove('hidden');
    }
    if (emptyEl) {
      emptyEl.classList.add('hidden');
    }
    if (subEl) {
      const player = this.room?.players?.find((p) => p.id === msg.playerId);
      const isComp = isCompetitiveFormat(this.room?.format);
      subEl.textContent = isComp
        ? `Time ${player?.team || msg.team || 'A'} · Ao vivo`
        : 'Ao vivo';
      subEl.classList.add('live');
    }

    this.updateGroupScreensSummary();

    if (this.spotlightPlayerId === msg.playerId) {
      this.updateSpotlightContent(msg.playerId);
    }
  }

  handlePlayerScreenOff(msg) {
    if (!msg || !msg.playerId) return;
    this.remoteScreens.delete(msg.playerId);

    const img = document.querySelector(`img[data-screen-player-id="${CSS.escape(msg.playerId)}"]`);
    const emptyEl = document.querySelector(`[data-screen-empty-id="${CSS.escape(msg.playerId)}"]`);
    const subEl = document.querySelector(`[data-screen-sub-id="${CSS.escape(msg.playerId)}"]`);

    if (img) {
      img.removeAttribute('src');
      img.classList.add('hidden');
    }
    if (emptyEl) {
      emptyEl.classList.remove('hidden');
    }
    if (subEl) {
      const player = this.room?.players?.find((p) => p.id === msg.playerId);
      const isComp = isCompetitiveFormat(this.room?.format);
      const statusText = player?.connected ? 'Sem vídeo' : 'Offline';
      subEl.textContent = isComp ? `Time ${player?.team || 'A'} · ${statusText}` : statusText;
      subEl.classList.remove('live');
    }

    this.updateGroupScreensSummary();

    if (this.spotlightPlayerId === msg.playerId) {
      this.updateSpotlightContent(msg.playerId);
    }
  }

  openSpotlight(playerId) {
    this.spotlightPlayerId = playerId;
    this.updateSpotlightContent(playerId);
    document.getElementById('screen-spotlight-modal')?.classList.remove('hidden');
  }

  updateSpotlightContent(playerId) {
    const player = this.room?.players?.find((p) => p.id === playerId);
    const titleEl = document.getElementById('spotlight-player-title');
    const metaEl = document.getElementById('spotlight-player-meta');
    const imgEl = document.getElementById('spotlight-screen-img');
    const emptyEl = document.getElementById('spotlight-empty-state');
    const partyEl = document.getElementById('spotlight-party-row');

    if (titleEl) {
      titleEl.textContent = player ? `${player.name}${player.isHost ? ' (Host)' : ''}` : 'Tela do Jogador';
    }
    const screenInfo = this.remoteScreens.get(playerId);
    if (metaEl) {
      const liveText = screenInfo ? 'Ao vivo' : player?.connected ? 'Sem transmissão' : 'Offline';
      const isComp = isCompetitiveFormat(this.room?.format);
      metaEl.textContent = player && isComp ? `Time ${player.team} · ${liveText}` : liveText;
    }

    if (imgEl && emptyEl) {
      if (screenInfo && this.isSafeImageFrame(screenInfo.frame)) {
        imgEl.src = screenInfo.frame;
        imgEl.classList.remove('hidden');
        emptyEl.classList.add('hidden');
      } else {
        imgEl.removeAttribute('src');
        imgEl.classList.add('hidden');
        emptyEl.classList.remove('hidden');
      }
    }

    if (partyEl) {
      partyEl.innerHTML = '';
      if (player && Array.isArray(player.party) && player.party.length > 0) {
        for (const p of player.party) {
          const chip = document.createElement('span');
          chip.className = `party-chip ${p.hp === 0 ? 'fainted' : ''}`;
          if (p.speciesId) {
            const spImg = document.createElement('img');
            spImg.src = getPokeSpriteUrl(p.speciesId);
            spImg.className = 'poke-sprite-mini';
            spImg.style.width = '20px';
            spImg.style.height = '20px';
            spImg.alt = '';
            chip.appendChild(spImg);
          }
          const label = document.createTextNode(`${p.nickname || p.speciesName} Lv.${Number(p.level)} (${Number(p.hp)}/${Number(p.maxHp)})`);
          chip.appendChild(label);
          partyEl.appendChild(chip);
        }
      }
    }
  }

  renderGroupScreensDock(forceRebuild = false) {
    const stageEl = document.getElementById('emulator-stage');
    const dockEl = document.getElementById('group-screens-dock');
    const listEl = document.getElementById('group-screens-list');
    const summaryEl = document.getElementById('group-screens-summary');
    const toggleBtn = document.getElementById('toggle-group-screens-btn');
    const gridBtn = document.getElementById('toggle-grid-layout-btn');

    if (!dockEl || !listEl || !stageEl) return;

    const others = (this.room?.players || []).filter((p) => p.id !== this.playerId);
    const connectedOthers = others.filter((p) => p.connected);

    if (toggleBtn) {
      toggleBtn.textContent = `Grupo (${connectedOthers.length})`;
      toggleBtn.classList.toggle('active', this.showGroupScreens && others.length > 0);
    }

    if (gridBtn) {
      gridBtn.textContent = this.isGridLayout ? 'Modo Tira' : 'Modo Grade';
    }

    if (!this.room || others.length === 0 || !this.showGroupScreens) {
      dockEl.classList.add('hidden');
      stageEl.classList.remove('grid-mode');
      if (!this.room) {
        listEl.innerHTML = '';
        this._lastGroupRosterSig = '';
      }
      this.bridge.syncDisplayCanvasScale();
      requestAnimationFrame(() => this.bridge.syncDisplayCanvasScale());
      return;
    }

    dockEl.classList.remove('hidden');
    stageEl.classList.toggle('grid-mode', this.isGridLayout);
    this.bridge.syncDisplayCanvasScale();
    requestAnimationFrame(() => this.bridge.syncDisplayCanvasScale());

    if (summaryEl) {
      const liveCount = others.filter((p) => p.connected && (this.remoteScreens.has(p.id) || p.sharingScreen)).length;
      summaryEl.textContent = `${connectedOthers.length} online · ${liveCount} transmitindo`;
    }

    const rosterSig = JSON.stringify(
      others.map((p) => ({
        id: p.id,
        name: p.name,
        team: p.team,
        isHost: p.isHost,
        connected: p.connected,
        romHash: Boolean(p.romHash)
      }))
    );

    if (!forceRebuild && rosterSig === this._lastGroupRosterSig) {
      return;
    }
    this._lastGroupRosterSig = rosterSig;

    listEl.innerHTML = '';
    for (const p of others) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'remote-screen-card';
      card.addEventListener('click', () => this.openSpotlight(p.id));

      const meta = document.createElement('div');
      meta.className = 'remote-screen-meta';

      const nameEl = document.createElement('span');
      nameEl.className = 'remote-screen-name';
      nameEl.textContent = `${p.name}${p.isHost ? ' [Host]' : ''}`;

      const screenInfo = this.remoteScreens.get(p.id);
      const subEl = document.createElement('span');
      subEl.className = `remote-screen-sub ${screenInfo ? 'live' : ''}`;
      subEl.dataset.screenSubId = p.id;
      const isComp = isCompetitiveFormat(this.room?.format);
      const teamPrefix = isComp ? `Time ${p.team} · ` : '';
      subEl.textContent = screenInfo
        ? `${teamPrefix}Ao vivo`
        : `${teamPrefix}${p.connected ? (p.romHash ? 'Sem vídeo' : 'Sem ROM') : 'Offline'}`;

      meta.appendChild(nameEl);
      meta.appendChild(subEl);

      const frameBox = document.createElement('div');
      frameBox.className = 'remote-screen-frame';

      const img = document.createElement('img');
      img.className = `remote-screen-img ${screenInfo ? '' : 'hidden'}`;
      img.alt = `Tela ao vivo de ${p.name}`;
      img.dataset.screenPlayerId = p.id;
      if (screenInfo && this.isSafeImageFrame(screenInfo.frame)) {
        img.src = screenInfo.frame;
      }

      const empty = document.createElement('div');
      empty.className = `remote-screen-empty ${screenInfo ? 'hidden' : ''}`;
      empty.dataset.screenEmptyId = p.id;
      empty.textContent = p.connected
        ? (p.romHash ? 'Aguardando transmissão...' : 'Aguardando carregar ROM...')
        : 'Jogador offline';

      frameBox.appendChild(img);
      frameBox.appendChild(empty);

      card.appendChild(meta);
      card.appendChild(frameBox);
      listEl.appendChild(card);
    }
  }

  updateConnBadge(ok) {
    const el = document.getElementById('conn-status');
    el.textContent = ok ? 'Online' : 'Reconectando...';
    el.className = `badge ${ok ? 'badge-success' : 'badge-danger'}`;
  }

  syncPartyIfChanged(party) {
    const compact = party.map((m) => ({
      pid: m.pid,
      speciesId: m.speciesId,
      speciesName: m.speciesName,
      nickname: m.nickname,
      level: m.level,
      hp: m.hp,
      maxHp: m.maxHp
    }));
    const sig = JSON.stringify(compact);
    if (sig !== this.lastPartySignature) {
      this.lastPartySignature = sig;
      this.socket.send({
        type: 'RAM_SYNC',
        party: compact
      });
    }
  }

  pollRam() {
    if (!this.room || !this.bridge.isReady()) return;
    if (this.bridge.detectedLayout?.version && this.bridge.detectedLayout.version !== this.monitor.gameVersion) {
      this.monitor.setGameVersion(this.bridge.detectedLayout.version);
    }
    const routes = getRoutesForGame(this.room.gameVersion);

    const me = this.getMe();
    const sendEncounterOnce = (routeId, mon) => {
      const key = `${this.room.id}:${me?.team || 'A'}:${routeId}`;
      if (this.sentEncounterKeys.has(key)) return;
      this.sentEncounterKeys.add(key);
      const routeObj = routes.find((r) => r.id === routeId);
      this.socket.send({
        type: 'ROUTE_ENCOUNTER',
        routeId,
        routeName: routeObj?.name || `Rota #${routeId}`,
        status: 'CAPTURED',
        pokemon: { ...mon, routeId }
      });
    };

    const normalizeStarterRoute = (mon) => {
      const starterSpecies = [252, 253, 254, 255, 256, 257, 258, 259, 260];
      if (this.room.gameVersion === 'emerald' && mon.routeId === 0 && starterSpecies.includes(mon.speciesId)) {
        mon.routeId = 16; // No Emerald, o inicial é obtido na Route 101 (id 16)
      }
      return mon.routeId;
    };

    const state = this.monitor.tick(this.room.rules, {
      onViolation: (detail) => {
        this.socket.send({ type: 'RULE_VIOLATION', detail });
      },
      onBadgeEarned: (badgesCount, capInfo) => {
        this.socket.send({
          type: 'MILESTONE_EVENT',
          kind: 'BADGE',
          key: `badge:${badgesCount}`,
          detail: `Conquistou a ${badgesCount}a insígnia — Novo Level Cap: Lv. ${capInfo.cap} (${capInfo.gym}).`
        });
        this.showToast(`Insígnia ${badgesCount}/8 conquistada! Novo Level Cap: Lv. ${capInfo.cap}.`, 'info');
      },
      onLevelCapLocked: (mon, capInfo) => {
        const label = mon.nickname || mon.speciesName;
        this.socket.send({
          type: 'MILESTONE_EVENT',
          kind: 'LEVEL_CAP',
          key: `caplock:${mon.pid}:${capInfo.cap}`,
          detail: `XP de ${label} travado na RAM no Level Cap (Lv. ${capInfo.cap}).`
        });
        this.showToast(`Level Cap (Lv. ${capInfo.cap}): XP de ${label} travado na RAM.`, 'warning');
      },
      onLevelCapExceeded: (mon, capInfo) => {
        const label = mon.nickname || mon.speciesName;
        this.socket.send({
          type: 'MILESTONE_EVENT',
          kind: 'LEVEL_CAP',
          key: `capwarn:${mon.pid}:${mon.level}:${capInfo.cap}`,
          detail: `${label} ultrapassou o Level Cap (${mon.level} > ${capInfo.cap}).`
        });
      },
      onItemGained: (evt) => {
        this.socket.send({
          type: 'ITEM_EVENT',
          itemName: evt.itemName,
          category: evt.category,
          quantity: evt.quantity,
          important: evt.important
        });
      },
      onPokemonEvolved: ({ fromSpeciesName, mon }) => {
        const label = mon.nickname || fromSpeciesName;
        this.socket.send({
          type: 'MILESTONE_EVENT',
          kind: 'EVOLUTION',
          key: `evo:${mon.pid}:${mon.speciesId}`,
          detail: `${label} evoluiu para ${mon.speciesName}!`
        });
      },
      onShinyFound: (mon) => {
        this.socket.send({
          type: 'MILESTONE_EVENT',
          kind: 'SHINY',
          key: `shiny:${mon.pid}`,
          detail: `Encontrou um ${mon.speciesName} SHINY!`
        });
      },
      onNewCapture: (mon) => {
        const targetRouteId = normalizeStarterRoute(mon);
        sendEncounterOnce(targetRouteId, mon);
      },
      onNicknameChanged: (mon) => {
        const targetRouteId = normalizeStarterRoute(mon);
        this.socket.send({
          type: 'NICKNAME_SET',
          routeId: targetRouteId,
          pid: mon.pid,
          nickname: mon.nickname
        });
      },
      onPokemonFainted: (mon) => {
        const targetRouteId = normalizeStarterRoute(mon);
        this.socket.send({
          type: 'POKEMON_FAINTED',
          routeId: targetRouteId,
          pid: mon.pid,
          speciesName: mon.speciesName,
          nickname: mon.nickname
        });
      },
      onPokemonReleased: (meta) => {
        const targetRouteId = normalizeStarterRoute(meta);
        this.socket.send({
          type: 'POKEMON_RELEASED',
          routeId: targetRouteId,
          speciesName: meta.speciesName,
          nickname: meta.nickname
        });
      }
    });

    if (state) {
      this.currentBadgesCount = state.badgesCount ?? 0;
      this.currentLevelCapInfo = state.levelCapInfo || getLevelCapInfo(this.room.gameVersion, this.currentBadgesCount);
      this.updateLevelCapBanner(state.party || []);

      if (
        this.lastSyncedBadgesCount !== this.currentBadgesCount ||
        this.lastSyncedCap !== this.currentLevelCapInfo.cap
      ) {
        this.lastSyncedBadgesCount = this.currentBadgesCount;
        this.lastSyncedCap = this.currentLevelCapInfo.cap;
        this.socket.send({
          type: 'PLAYER_PROGRESS',
          badgesCount: this.currentBadgesCount,
          currentLevelCap: this.currentLevelCapInfo.cap
        });
      }

      const unlockedNow = Boolean(state.pokeballsUnlocked);
      const rodNow = Boolean(state.hasFishingRod);
      if (unlockedNow !== this.pokeballsUnlocked || rodNow !== this.hasFishingRod) {
        this.pokeballsUnlocked = unlockedNow;
        this.hasFishingRod = rodNow;
        this.renderRouteMonitor();
      }
    }

    if (state && Array.isArray(state.party)) {
      this.syncPartyIfChanged(state.party);

      // Sincronização retroativa segura: inicia apenas quando o jogador tiver acesso à primeira Pokébola
      if (me && state.pokeballsUnlocked && state.party.length > 0) {
        const teamRoutes = this.room.teamRoutes?.[me.team] || {};
        for (const mon of state.party) {
          const routeId = normalizeStarterRoute(mon);
          const record = teamRoutes[routeId];
          if (!record || !record.members?.[me.id]) {
            sendEncounterOnce(routeId, mon);
          }
        }
      }
    }
  }

  handleRoomState(room, evt) {
    this.room = room;
    this.hasPendingInviteUrl = false;
    this.activeRoomCode = room.id;
    localStorage.setItem('sl_last_room', room.id);
    this.monitor.setGameVersion(room.gameVersion);

    const me = this.getMe();
    if (me && Number.isFinite(Number(me.badgesCount)) && !this.bridge.isReady()) {
      this.currentBadgesCount = Number(me.badgesCount);
      this.currentLevelCapInfo = getLevelCapInfo(room.gameVersion, this.currentBadgesCount);
    } else if (!this.bridge.isReady()) {
      this.currentBadgesCount = 0;
      this.currentLevelCapInfo = getLevelCapInfo(room.gameVersion, 0);
    }

    const shortFormatMap = {
      '2v2': '2v2',
      '2v2v2': '2v2v2',
      '3v3': '3v3',
      coop2: 'Coop 2J',
      coop3: 'Coop 3J',
      coop4: 'Coop 4J'
    };
    const shortFormat = shortFormatMap[room.format] || room.formatMeta.label;

    const roomTitleEl = document.getElementById('header-room-title');
    if (roomTitleEl) {
      roomTitleEl.textContent = `Sala: ${room.id}`;
      roomTitleEl.title = `Sala: ${room.id}`;
    }

    const formatBadgeEl = document.getElementById('header-format-badge');
    if (formatBadgeEl) {
      formatBadgeEl.textContent = `${shortFormat} • ${room.gameVersion.toUpperCase()}`;
      formatBadgeEl.title = `${room.formatMeta.label} • ${room.gameVersion.toUpperCase()}`;
    }

    document.getElementById('copy-room-link-btn')?.classList.remove('hidden');
    document.getElementById('close-lobby-btn')?.classList.remove('hidden');

    const isComp = isCompetitiveFormat(room.format);
    const teamsTabBtn = document.querySelector('[data-right-tab="teams"]');
    if (teamsTabBtn) {
      teamsTabBtn.textContent = isComp ? 'Times' : 'Jogadores';
    }
    document.getElementById('right-sidebar')?.setAttribute('aria-label', isComp ? 'Times e Regras' : 'Jogadores e Regras');

    const teamBadgeEl = document.getElementById('header-team-badge');
    if (me && teamBadgeEl) {
      const badgeLabel = isComp ? `Time ${me.team} (${me.name})` : me.name;
      teamBadgeEl.textContent = badgeLabel;
      teamBadgeEl.title = badgeLabel;
      teamBadgeEl.classList.remove('hidden');
    }

    try {
      const shareUrl = this.getRoomInviteUrl(room.id, room.format, room.gameVersion);
      if (window.location.href !== shareUrl) {
        window.history.replaceState(null, '', shareUrl);
      }
    } catch {}

    if (evt?.type === 'VIOLATION_ALERT') {
      this.showToast(`[Alerta] ${evt.player}: ${evt.detail}`, 'danger');
    } else if (evt?.type === 'MILESTONE_ALERT') {
      const variant = evt.kind === 'LEVEL_CAP' ? 'warning' : 'info';
      this.showToast(`${evt.player}: ${evt.detail}`, variant);
    } else if (evt?.type === 'ITEM_ALERT') {
      const qtyTxt = evt.quantity > 1 ? `${evt.quantity}x ` : '';
      this.showToast(`${evt.player} obteve ${qtyTxt}${evt.itemName}.`, 'info');
    } else if (evt?.type === 'CHAT_MESSAGE' && this.activeRightTab !== 'audit' && evt.player !== me?.name) {
      this.showToast(`${evt.player}: ${evt.text}`, 'info');
    }

    this.updateLevelCapBanner();
    this.updateRomRandomizerBanner();
    this.updateRomSyncBar();
    this.updateChatBarVisibility();
    this.renderRouteMonitor();
    this.renderRightPanel();
    this.renderGroupScreensDock();
    if (this.spotlightPlayerId) {
      this.updateSpotlightContent(this.spotlightPlayerId);
    }
    if (this._pendingLobbyCloseOnJoin) {
      this._pendingLobbyCloseOnJoin = false;
      document.getElementById('lobby-modal')?.classList.add('hidden');
      const enterPassEl = document.getElementById('input-enter-room-password');
      const createPassEl = document.getElementById('input-room-password');
      if (enterPassEl) enterPassEl.value = '';
      if (createPassEl) createPassEl.value = '';
      if (this.currentUser) {
        this.refreshMyRooms();
      }
    } else {
      const lobbyOpen = !document.getElementById('lobby-modal')?.classList.contains('hidden');
      if (lobbyOpen && this.lobbyViewMode === 'current') {
        this.populateCurrentRoomForm?.();
      }
    }
  }

  handleEnforceNickname(cmd) {
    const injected = this.monitor.injectSyncedNickname(cmd.routeId, cmd.pid, cmd.nickname);
    if (injected) {
      const party = this.monitor.readParty();
      if (Array.isArray(party)) {
        this.syncPartyIfChanged(party);
      }
    }
    this.showToast(`Apelido sincronizado com o Soul Link: "${cmd.nickname}"!`, 'info');
  }

  handleMandatoryRelease(cmd) {
    this.showToast(
      `[MORTE NO SOUL LINK (${cmd.routeName})]: ${cmd.victimName} de ${cmd.causedBy} morreu! Faca o RELEASE do Pokemon vinculado.`,
      'danger'
    );
  }

  renderRouteMonitor() {
    const container = document.getElementById('routes-list');
    if (!this.room) return;

    const me = this.getMe();
    const myTeam = me?.team || this.room.formatMeta.teams[0];
    const teamRoutes = this.room.teamRoutes[myTeam] || {};
    const allRoutes = getRoutesForGame(this.room.gameVersion);

    let availableCount = 0;
    let linkedCount = 0;
    let deadCount = 0;

    const isRouteDiscoverable = (route) => {
      if (!route || !route.encounters || route.encounters.length === 0) return false;
      if (route.requiresRod && !this.hasFishingRod) return false;
      return true;
    };

    const isRouteOpen = (route) => {
      if (!isRouteDiscoverable(route)) return false;
      const record = teamRoutes[route.id];
      const status = record?.linkStatus || 'AVAILABLE';
      return status === 'AVAILABLE' || status === 'PARTIAL';
    };

    const getNextCaptureRoute = () => {
      // 1. Se algum parceiro já capturou e falta EU capturar, prioriza essa rota
      const partialMissingMe = allRoutes.find(
        (r) => isRouteDiscoverable(r) && teamRoutes[r.id]?.linkStatus === 'PARTIAL' && (!me || !teamRoutes[r.id]?.members?.[me.id])
      );
      if (partialMissingMe) return partialMissingMe;

      // 2. Mantém a rota em andamento (PARTIAL) visível enquanto os dois ainda não capturaram;
      //    assim que ambos pegam (PARTIAL -> LINKED), avança automaticamente!
      const partialWaitingPartner = allRoutes.find(
        (r) => isRouteDiscoverable(r) && teamRoutes[r.id]?.linkStatus === 'PARTIAL'
      );
      if (partialWaitingPartner) return partialWaitingPartner;

      // 3. Avança para a próxima rota disponível após a última rota já fechada (LINKED / FAILED / DEAD / RELEASED)
      let lastCompletedIdx = -1;
      for (let i = 0; i < allRoutes.length; i++) {
        const st = teamRoutes[allRoutes[i].id]?.linkStatus || 'AVAILABLE';
        if (st !== 'AVAILABLE') {
          lastCompletedIdx = i;
        }
      }

      if (lastCompletedIdx >= 0) {
        const forward = allRoutes.slice(lastCompletedIdx + 1).find(isRouteOpen);
        if (forward) return forward;
      }

      return allRoutes.find(isRouteOpen) || allRoutes.find(isRouteDiscoverable) || allRoutes[0];
    };

    const filtered = allRoutes.filter((route) => {
      const record = teamRoutes[route.id];
      const status = record?.linkStatus || 'AVAILABLE';

      if (status === 'AVAILABLE') availableCount++;
      if (status === 'LINKED' || status === 'PARTIAL') linkedCount++;
      if (status === 'DEAD_PENDING_RELEASE' || status === 'RELEASED' || status === 'FAILED') deadCount++;

      if (this.routeSearch && !route.name.toLowerCase().includes(this.routeSearch)) {
        return false;
      }
      if (this.routeFilter === 'AVAILABLE') {
        return status === 'AVAILABLE' && (!route.requiresRod || this.hasFishingRod);
      }
      if (this.routeFilter === 'LINKED') return status === 'LINKED' || status === 'PARTIAL';
      if (this.routeFilter === 'DEAD') return status === 'DEAD_PENDING_RELEASE' || status === 'RELEASED' || status === 'FAILED';
      return true;
    });

    const shouldShowAll = this.expandAllRoutes || Boolean(this.routeSearch) || this.routeFilter !== 'AVAILABLE';
    const nextRouteObj = getNextCaptureRoute() || filtered[0];

    const expandBtn = document.getElementById('toggle-expand-routes-btn');
    if (expandBtn) {
      const showExpandToggle = this.routeFilter === 'AVAILABLE' && !this.routeSearch;
      expandBtn.parentElement?.classList.toggle('hidden', !showExpandToggle);
      expandBtn.textContent = this.expandAllRoutes ? 'Mostrar Próxima Rota' : 'Ver Todas as Rotas (Expandido)';
    }

    const waitingPokeballs = this.bridge.isReady() && !this.pokeballsUnlocked;
    const isComp = isCompetitiveFormat(this.room.format);
    const routePrefix = isComp ? `Time ${myTeam}: ` : '';
    const summaryEl = document.getElementById('route-stats-summary');
    if (summaryEl) {
      summaryEl.textContent = waitingPokeballs
        ? `${routePrefix}Aguardando 1ª Pokébola...`
        : `${routePrefix}${availableCount} livres • ${linkedCount} ativas • ${deadCount} mortas`;
      summaryEl.title = waitingPokeballs
        ? `${routePrefix}Aguardando 1ª Pokébola no jogo para iniciar encontros`
        : `${routePrefix}${availableCount} disponíveis • ${linkedCount} ativas • ${deadCount} perdidas/mortas`;
    }

    const listToRender = shouldShowAll ? filtered : (nextRouteObj ? [nextRouteObj] : []);

    container.innerHTML = listToRender
      .map((route) => {
        const record = teamRoutes[route.id];
        const status = record?.linkStatus || 'AVAILABLE';
        const statusMeta = {
          AVAILABLE: { label: 'Disponível', cls: 'status-open' },
          PARTIAL: { label: 'Aguardando Parceiro', cls: 'status-partial' },
          LINKED: { label: 'Soul Link Ativo', cls: 'status-linked' },
          FAILED: { label: 'Captura Falhou', cls: 'status-dead' },
          DEAD_PENDING_RELEASE: { label: 'MORTA (Release!)', cls: 'status-dead' },
          RELEASED: { label: 'Release Feito', cls: 'status-released' }
        }[status];

        const membersHtml = record && record.members && Object.keys(record.members).length > 0
          ? Object.values(record.members)
              .map((m) => {
                const pokeImg = m.pokemon?.speciesId ? `<img src="${getPokeSpriteUrl(m.pokemon.speciesId)}" class="poke-sprite-mini" alt="" />` : '';
                const pokeLabel = m.pokemon
                  ? `${pokeImg} ${escapeHtml(m.pokemon.nickname || m.pokemon.speciesName)} (${escapeHtml(m.pokemon.speciesName)})`
                  : 'Falhou';
                return `<div class="route-member-line"><span>${escapeHtml(m.playerName)}:</span> <strong>${pokeLabel}</strong></div>`;
              })
              .join('')
          : '<div class="route-member-empty muted">Nenhum encontro registrado nesta rota ainda.</div>';

        const syncedBadge =
          record?.syncedNickname && this.room.rules.syncNicknames
            ? `<div class="nick-pill">Apelido Sincronizado: <strong>${escapeHtml(record.syncedNickname)}</strong></div>`
            : '';

        const encountersHtml = route.encounters && route.encounters.length > 0
          ? `
            <div class="possible-encounters">
              <div class="encounters-title">Especies Possiveis (PokeAPI):</div>
              <div class="encounters-row">
                ${route.encounters
                  .map((specId) => {
                    const spName = SPECIES_NAMES[specId] || `#${specId}`;
                    return `
                      <div class="encounter-chip" title="${escapeHtml(spName)}">
                        <img src="${getPokeSpriteUrl(specId)}" alt="${escapeHtml(spName)}" loading="lazy" />
                        <span>${escapeHtml(spName)}</span>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `
          : '';

        const isCurrentBadge = (!shouldShowAll && nextRouteObj && route.id === nextRouteObj.id)
          ? `<span class="pill pill-accent" style="margin-bottom:6px; display:inline-block;">[Próxima Captura]</span>`
          : '';

        const markFailedBtn = (status === 'AVAILABLE' || status === 'PARTIAL')
          ? `<div style="margin-top:8px; display:flex; justify-content:flex-end;"><button type="button" class="btn-xs" data-mark-failed="${route.id}">Marcar Falha</button></div>`
          : '';

        return `
          <div class="route-card ${statusMeta.cls}">
            ${isCurrentBadge}
            <div class="route-card-header">
              <div>
                <span class="route-name">${escapeHtml(route.name)}</span>
                <span class="route-cat">${escapeHtml(route.category)}</span>
              </div>
              <span class="route-status-badge">${statusMeta.label}</span>
            </div>
            ${syncedBadge}
            <div class="route-members">${membersHtml}</div>
            ${encountersHtml}
            ${markFailedBtn}
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('[data-mark-failed]').forEach((btn) => {
      let armTimer = null;
      btn.addEventListener('click', () => {
        const routeId = Number(btn.dataset.markFailed);
        const routeObj = allRoutes.find((r) => r.id === routeId);
        if (btn.dataset.armed !== '1') {
          btn.dataset.armed = '1';
          btn.textContent = 'Confirmar Falha?';
          clearTimeout(armTimer);
          armTimer = setTimeout(() => {
            btn.dataset.armed = '0';
            btn.textContent = 'Marcar Falha';
          }, 4000);
          return;
        }
        clearTimeout(armTimer);
        this.socket.send({
          type: 'ROUTE_ENCOUNTER',
          routeId,
          routeName: routeObj?.name || `Rota #${routeId}`,
          status: 'FAILED'
        });
      });
    });

    if (listToRender.length === 0) {
      container.innerHTML = `<div class="muted" style="text-align:center; padding:20px;">Nenhuma rota correspondente encontrada.</div>`;
    }
  }

  renderRightPanel() {
    const container = document.getElementById('right-panel-content');
    if (!this.room) return;

    if (this.activeRightTab === 'teams') {
      const me = this.getMe();
      const isComp = isCompetitiveFormat(this.room.format);
      const teamsHtml = this.room.formatMeta.teams
        .map((teamId) => {
          const members = this.room.players.filter((p) => p.team === teamId);
          const teamRoutes = Object.values(this.room.teamRoutes[teamId] || {});
          const activeLinks = teamRoutes.filter((r) => r.linkStatus === 'LINKED' || r.linkStatus === 'PARTIAL');
          const pendingReleases = teamRoutes.filter((r) => r.linkStatus === 'DEAD_PENDING_RELEASE');
          const headerTitle = isComp
            ? `Time ${teamId} (${members.length}/${this.room.formatMeta.perTeam})`
            : `Grupo Cooperativo (${members.length}/${this.room.formatMeta.perTeam})`;
          const teamActionHtml = isComp
            ? (me?.team === teamId
                ? '<span class="pill pill-accent">Seu Time</span>'
                : `<button class="btn-xs" data-join-team="${teamId}">Entrar</button>`)
            : '';
          const emptyMsg = isComp
            ? 'Nenhuma dupla/trio neste time ainda.'
            : 'Nenhum jogador conectado ainda.';

          return `
            <div class="team-box">
              <div class="team-box-header">
                <h4>${headerTitle}</h4>
                ${teamActionHtml}
              </div>
              <div class="team-players">
                ${
                  members.length
                    ? members
                        .map((m) => {
                          const partyHtml = Array.isArray(m.party) && m.party.length
                            ? `<div class="party-mini-list">${m.party
                                .map((p) => {
                                  const img = p.speciesId ? `<img src="${getPokeSpriteUrl(p.speciesId)}" class="poke-sprite-mini" style="width:20px;height:20px;" alt="" />` : '';
                                  return `<span class="party-chip ${p.hp === 0 ? 'fainted' : ''}">${img}${escapeHtml(p.nickname || p.speciesName)} Lv.${Number(p.level)} (${Number(p.hp)}/${Number(p.maxHp)})</span>`;
                                })
                                .join('')}</div>`
                            : '';

                          return `
                            <div class="player-block">
                              <div class="player-row">
                                <span>${m.connected ? '[Online]' : '[Offline]'} ${escapeHtml(m.name)} ${m.isHost ? '[Host]' : ''}</span>
                                <span class="muted">${m.romHash ? 'ROM OK' : 'Sem ROM'}</span>
                              </div>
                              <div class="player-stats-line">
                                <span class="stat-chip">Insígnias: ${Number(m.badgesCount || 0)}/8</span>
                                <span class="stat-chip">Teto: Lv. ${Number(m.currentLevelCap || getLevelCapInfo(this.room.gameVersion, m.badgesCount || 0).cap)}</span>
                                <span class="stat-chip">Capturas: ${Number(m.capturesCount || 0)}</span>
                                <span class="stat-chip">Baixas: ${Number(m.deathsCount || 0)}</span>
                              </div>
                              ${partyHtml}
                            </div>`;
                        })
                        .join('')
                    : `<div class="muted">${emptyMsg}</div>`
                }
              </div>
              ${
                pendingReleases.length
                  ? `<div class="release-warning">Atenção: ${pendingReleases.length} rota(s) aguardando Release obrigatório!</div>`
                  : ''
              }
              <div class="team-links-preview">
                <div class="sub-label">Vínculos Ativos (${activeLinks.length})</div>
                ${
                  activeLinks.length
                    ? activeLinks
                        .map(
                          (lk) => `
                        <div class="link-chip">
                          <strong>${escapeHtml(lk.routeName)}</strong> ${lk.syncedNickname ? `• "${escapeHtml(lk.syncedNickname)}"` : ''}
                        </div>`
                        )
                        .join('')
                    : '<div class="muted">Nenhum vínculo formado ainda.</div>'
                }
              </div>
            </div>
          `;
        })
        .join('');

      container.innerHTML = teamsHtml;
      container.querySelectorAll('[data-join-team]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.socket.send({ type: 'SWITCH_TEAM', team: btn.dataset.joinTeam });
        });
      });
    } else if (this.activeRightTab === 'rules') {
      const me = this.getMe();
      const isHost = Boolean(me?.isHost);
      const rand = { ...DEFAULT_RANDOMIZER_CONFIG, ...(this.room.randomizer || {}) };
      const randLayers = [
        rand.wild ? 'Encontros Selvagens' : null,
        rand.starters ? 'Iniciais' : null,
        rand.trainers ? 'Treinadores e Líderes' : null,
        rand.items ? 'Itens no Chão' : null,
        rand.abilities ? 'Habilidades dos Pokémon' : null,
        rand.moves ? 'Golpes dos Pokémon' : null,
        rand.fixImpossibleEvos ? 'Evoluções por Troca por Nível' : null
      ].filter(Boolean);

      container.innerHTML = `
        <div class="rules-panel">
          <p class="muted">${
            isHost
              ? 'Como criador da sala, você pode ativar ou desativar regras em tempo real:'
              : 'Regras configuradas pelo criador da sala (somente leitura):'
          }</p>
          ${RULE_LABELS.map(
            (r) => `
            <label class="rule-toggle-card" style="display:flex; justify-content:space-between; align-items:center; background:var(--bg-app); border:1px solid var(--border); border-radius:6px; padding:6px 8px; margin-bottom:4px; gap:6px;">
              <div class="rule-info" style="display:flex; flex-direction:column; gap:2px;">
                <strong>${escapeHtml(r.title)}</strong>
                <span class="muted" style="margin-bottom:0;">${escapeHtml(r.desc)}</span>
              </div>
              <input type="checkbox" data-live-rule="${r.key}" ${this.room.rules[r.key] ? 'checked' : ''} ${
                isHost ? '' : 'disabled'
              } />
            </label>
          `
          ).join('')}

          <div class="team-box" style="margin-top:10px;">
            <div class="team-box-header" style="margin-bottom:6px;">
              <h4>Randomizer da Sala</h4>
              <span class="pill ${rand.enabled ? 'pill-accent' : ''}">${rand.enabled ? 'Ativo' : 'Desativado'}</span>
            </div>
            ${
              rand.enabled
                ? `<div class="muted" style="margin-bottom:6px;">Seed compartilhada: <strong style="color:var(--text-main);">${escapeHtml(rand.seed)}</strong></div>
                   <div class="muted" style="margin-bottom:0;">Opções: ${escapeHtml(randLayers.join(' · ') || 'Nenhuma selecionada')}</div>`
                : `<div class="muted" style="margin-bottom:0;">ROM padrão sem patch de Randomizer nesta sala.</div>`
            }
          </div>
          ${
            isHost
              ? `<div class="team-box danger-zone-box" style="margin-top:10px;">
                   <div class="team-box-header" style="margin-bottom:6px;">
                     <h4>Gerenciamento da Sala</h4>
                     <button type="button" id="rules-delete-room-btn" class="btn-xs btn-danger-xs">Apagar Sala</button>
                   </div>
                   <div class="muted" style="margin-bottom:0;">Remove esta sala e todo o registro de rotas e auditoria permanentemente.</div>
                 </div>`
              : ''
          }
        </div>
      `;

      if (isHost) {
        container.querySelectorAll('[data-live-rule]').forEach((chk) => {
          chk.addEventListener('change', () => {
            this.socket.send({
              type: 'UPDATE_RULES',
              rules: { [chk.dataset.liveRule]: chk.checked }
            });
          });
        });
        this.bindTwoStepDelete(
          document.getElementById('rules-delete-room-btn'),
          'Apagar Sala',
          'Confirmar Exclusão?',
          () => this.deleteRoom(this.room?.id)
        );
      }
    } else if (this.activeRightTab === 'audit') {
      container.innerHTML = `
        <div class="audit-feed">
          ${this.room.auditLog
            .map(
              (entry) => `
            <div class="audit-item audit-${entry.severity.toLowerCase()}">
              <span class="audit-time">${new Date(entry.timestamp).toLocaleTimeString()}</span>
              <span class="audit-msg">${escapeHtml(entry.message)}</span>
            </div>`
            )
            .join('')}
        </div>
      `;
    }
  }

  debugRam() {
    const diag = this.bridge.getDiagnostics();
    const party = this.monitor.readParty();
    const sb2Addr = this.monitor.readU32(this.monitor.offsets.saveBlock2Ptr);
    const optionsByte = sb2Addr ? this.monitor.readU8(sb2Addr + this.monitor.offsets.optionsOffset) : null;
    const summary = {
      ...diag,
      roomId: this.room?.id || null,
      roomGameVersion: this.room?.gameVersion || null,
      monitorVersion: this.monitor.gameVersion,
      partyCount: party.length,
      party,
      pokeballsUnlocked: this.monitor.hasUnlockedPokeballs,
      sb2Addr: sb2Addr ? `0x${sb2Addr.toString(16)}` : null,
      optionsByte: optionsByte !== null ? `0x${optionsByte.toString(16)}` : null,
      battleStyle: optionsByte !== null ? ((optionsByte & 0x02) ? 'SET' : 'SHIFT') : null
    };
    console.table(summary);
    return summary;
  }

  showToast(message, variant = 'info') {
    const stack = document.getElementById('toast-stack');
    const toast = document.createElement('div');
    toast.className = `toast toast-${variant}`;
    toast.textContent = message;
    stack.appendChild(toast);
    setTimeout(() => toast.remove(), 5500);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.app = new SoulLinkApp();
});
