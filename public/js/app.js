import { getRoutesForGame, getSpeciesName } from './data/routes-gen3.js';
import {
  buildGen5SpriteSvg,
  getGen5Routes,
  getGen5SpeciesList,
  getGen5SpeciesName,
  isNdsGameVersion
} from './data/routes-gen5.js';
import { GBA_BUTTON_LIST, MgbaBridge } from './emulator/mgba-bridge.js';
import { NDS_BUTTON_LIST, NdsBridge } from './emulator/nds-bridge.js';
import { Gen3MemoryMonitor } from './emulator/gen3-memory.js';
import { Gen3RomCatalog, buildFallbackSpriteSvg } from './emulator/gen3-rom-parser.js';
import { CoopOverworldOverlay } from './emulator/coop-overlay.js';
import { TouchGamepadController } from './emulator/touch-gamepad.js';
import { applyDisplayShader } from './emulator/display-shader.js';
import {
  buildRandomizedGen5Routes,
  normalizeRandomizerConfig,
  randomizeGbaRom,
  randomizeNdsRom
} from './emulator/rom-randomizer.js';
import { SoulLinkSocketClient } from './net/socket-client.js';

const COOP_FORMATS = new Set(['coop2_story', 'coop2', 'coop3', 'coop4']);
const STORAGE_NDS_LAYOUT_KEY = 'sl_nds_layout_v1';
const STORAGE_TOUCH_PAD_HIDDEN_KEY = 'sl_touch_pad_hidden_v1';
const STORAGE_MY_ROOMS_KEY = 'sl_my_rooms_v1';

const CONSOLE_CARTRIDGES = {
  gba: [
    { value: 'emerald', label: 'Pokémon Emerald (Hoenn)' },
    { value: 'firered', label: 'Pokémon FireRed / LeafGreen (Kanto)' }
  ],
  nds: [
    { value: 'bw', label: 'Pokémon Black / White (Unova)' },
    { value: 'b2w2', label: 'Pokémon Black 2 / White 2 (Unova)' }
  ]
};

const GAME_VERSION_LABELS = {
  emerald: 'Emerald',
  firered: 'FireRed',
  bw: 'Black / White',
  b2w2: 'Black 2 / White 2'
};

function isCoopFormatId(fmt) {
  return COOP_FORMATS.has(fmt);
}

const RULE_LABELS = [
  { key: 'forceSetMode', title: 'Modo SET Obrigatório', desc: 'Mantém o estilo de batalha em SET automaticamente.' },
  { key: 'noItemsInBattle', title: 'Sem Itens da Mochila em Batalha', desc: 'Monitora itens da mochila em combate (Pokébolas e held items liberados).' },
  { key: 'permadeathSyncRelease', title: 'Morte = Release no Soul Link', desc: 'HP zerado exige Release de todos os Pokémon vinculados naquela rota.' },
  { key: 'autoRelease', defaultValue: false, title: 'Release Automático (Você e Dupla)', desc: 'Quando um Pokémon morre, libera automaticamente o seu e o vinculado da dupla.' },
  { key: 'resetSaveOnDefeat', defaultValue: false, title: 'Derrota = Reset Automático do Save', desc: 'Se todos os Pokémon da equipe desmaiarem em batalha, apaga o save e reinicia o jogo automaticamente.' },
  { key: 'syncNicknames', title: 'Apelidos Sincronizados', desc: 'Replica automaticamente o apelido entre parceiros vinculados.', coopDesc: 'Replica automaticamente o apelido entre os jogadores da sala.' },
  { key: 'firstEncounterOnly', title: '1º Encontro por Rota', desc: 'Falhar na captura bloqueia a rota para o time inteiro.', coopDesc: 'Falhar na captura bloqueia a rota para toda a dupla.' },
  { key: 'dupesClause', title: 'Dupes Clause (Sem Repetidos)', desc: 'Sinaliza espécies repetidas dentro do mesmo time.', coopDesc: 'Sinaliza espécies repetidas dentro da sala.' }
];

function escapeHtml(text) {
  return String(text ?? '')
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

    this.room = null;
    this.lastRoomId = null;
    this.routeFilter = 'ALL';
    this.routeSearch = '';
    this.expandAllRoutes = false;
    this.currentRouteId = null;
    this.activeRightTab = 'teams';
    this.lastPartySignature = '';
    this.lastPoseSignature = '';
    this.lastPoseSentAt = 0;
    this.listeningButtonId = null;

    this.romCatalog = null;
    this.romLoaded = false;
    this.ndsRomLoaded = false;
    this.activeConsole = 'gba'; // 'gba' | 'nds'
    this.activeShaderId = 'raw';
    this.colorCorrectionEnabled = false;
    this.ndsLayout = localStorage.getItem(STORAGE_NDS_LAYOUT_KEY) === 'side-by-side' ? 'side-by-side' : 'vertical';
    this.touchPadHidden = localStorage.getItem(STORAGE_TOUCH_PAD_HIDDEN_KEY) === '1';
    this.localPose = null;
    this.partnerStates = new Map();
    this.routeMethodTabs = new Map();
    this._gen5RandRoutesCache = { key: '', routes: null };
    this._confirmCallback = null;
    this._isResettingSaveOnDefeat = false;
    this._lastRandomizerSig = '';

    // Fallback offline silencioso caso algum sprite /api/sprite/:id não possa ser carregado
    document.addEventListener(
      'error',
      (e) => {
        const img = e.target;
        if (img && img.tagName === 'IMG' && img.dataset?.fallback) {
          const fb = img.dataset.fallback;
          delete img.dataset.fallback;
          if (img.src !== fb) img.src = fb;
        }
      },
      true
    );

    const params = new URLSearchParams(window.location.search);
    this.autoStart = params.get('autostart') === '1';

    const savedName = localStorage.getItem('sl_player_name');
    const savedRoom = localStorage.getItem('sl_last_room');
    const savedFormat = localStorage.getItem('sl_last_format');
    const savedGameVersion = localStorage.getItem('sl_game_version');
    const savedConsole = localStorage.getItem('sl_last_console') || (isNdsGameVersion(savedGameVersion) ? 'nds' : 'gba');
    const savedTeam = localStorage.getItem('sl_last_team');

    this.lobbyMode = 'create';
    this.pendingLobbySubmit = false;
    this.pendingEnterRoomCode = '';
    this.lastRoomJoinPassword = '';
    this.myRooms = this.loadCachedMyRooms();

    if (savedName) {
      const joinNameEl = document.getElementById('input-player-name');
      const createNameEl = document.getElementById('create-player-name');
      if (joinNameEl) joinNameEl.value = savedName;
      if (createNameEl) createNameEl.value = savedName;
    }
    if (savedRoom && !/^[0-9a-f]{16}$/i.test(savedRoom)) {
      const roomInput = document.getElementById('input-room-id');
      if (roomInput) roomInput.value = savedRoom;
    }
    if (savedFormat && document.querySelector(`#input-format option[value="${savedFormat}"]`)) {
      document.getElementById('input-format').value = savedFormat;
    }
    this.setLobbyConsole(savedConsole, savedGameVersion);
    if (savedTeam) {
      const teamEl = document.getElementById('input-team');
      if (teamEl) teamEl.value = savedTeam;
    }
    this.setLobbyMode('create');
    this.renderMyRoomsList();

    this.canvas = document.getElementById('gba-screen');
    this.overlayCanvas = document.getElementById('coop-overlay');
    this.coopOverlay = new CoopOverworldOverlay(this.overlayCanvas);
    this.coopOverlay.start();

    this.bridge = new MgbaBridge(this.canvas, {
      onFastForwardChange: (speed) => this.updateFastForwardUi(speed),
      onVolumeChange: (volume, muted) => this.updateVolumeUi(volume, muted),
      onKeymapChange: () => {}
    });
    this.monitor = new Gen3MemoryMonitor(this.bridge, 'emerald');

    this.ndsBridge = new NdsBridge(
      document.getElementById('nds-screen-top'),
      document.getElementById('nds-screen-bottom'),
      {
        onFastForwardChange: (speed) => this.updateFastForwardUi(speed),
        onVolumeChange: (volume, muted) => this.updateVolumeUi(volume, muted),
        onKeymapChange: () => {},
        onPauseChange: (paused) => this.updateNdsPauseUi(paused),
        onTouchRipple: (pctX, pctY) => this.triggerNdsTouchRipple(pctX, pctY),
        onStatusChange: (text) => this.updateNdsLoadingStatus(text)
      }
    );

    this.socket = new SoulLinkSocketClient({
      onConnectionChange: (ok) => {
        this.updateConnBadge(ok);
        if (ok) {
          this.requestMyRooms();
        }
        if (ok && !this.room) {
          const r = localStorage.getItem('sl_last_room') || (this.autoStart ? 'emerald-coop' : '');
          const n = localStorage.getItem('sl_player_name') || 'Treinador';
          const f = localStorage.getItem('sl_last_format') || 'coop2_story';
          const g = localStorage.getItem('sl_game_version') || 'emerald';
          const c = localStorage.getItem('sl_last_console') || (isNdsGameVersion(g) ? 'nds' : 'gba');
          const t = localStorage.getItem('sl_last_team') || 'A';
          if (r) {
            const joinPayload = {
              type: 'JOIN_ROOM',
              playerId: this.playerId,
              playerName: n,
              roomId: r,
              console: c,
              format: f,
              gameVersion: g,
              rules: {}
            };
            if (!isCoopFormatId(f)) {
              joinPayload.team = t;
            }
            this.socket.send(joinPayload);
            document.getElementById('lobby-modal').classList.add('hidden');
          }
        }
      },
      onRoomState: (room, evt) => this.handleRoomState(room, evt),
      onPartnerPos: (msg) => this.handlePartnerPos(msg),
      onPartnerLeft: (msg) => this.handlePartnerLeft(msg),
      onEnforceNickname: (cmd) => this.handleEnforceNickname(cmd),
      onMandatoryRelease: (cmd) => this.handleMandatoryRelease(cmd),
      onMyRoomsList: (roomsList) => this.handleMyRoomsList(roomsList),
      onRoomDeleted: (msg) => this.handleRoomDeleted(msg),
      onError: (msg, code) => {
        if (code === 'BAD_PASSWORD' && this.pendingEnterRoomCode) {
          const codeToFill = this.pendingEnterRoomCode;
          this.pendingEnterRoomCode = '';
          this.pendingLobbySubmit = false;
          this.setLobbyMode('join');
          const roomInput = document.getElementById('input-room-id');
          if (roomInput) roomInput.value = codeToFill;
          this.setLobbyError(msg);
          document.getElementById('lobby-modal')?.classList.remove('hidden');
          return;
        }
        this.pendingEnterRoomCode = '';
        if (this.pendingLobbySubmit || code === 'ROOM_NOT_FOUND' || code === 'BAD_PASSWORD' || code === 'ROOM_CODE_REQUIRED' || code === 'NOT_HOST') {
          this.pendingLobbySubmit = false;
          if (code === 'ROOM_NOT_FOUND') {
            this.requestMyRooms();
          }
          this.setLobbyError(msg);
          document.getElementById('lobby-modal')?.classList.remove('hidden');
          return;
        }
        this.showToast(msg, 'danger');
      }
    });

    this.touchGamepad = new TouchGamepadController(document.getElementById('touch-gamepad'), {
      onPress: (btnId) => this.getActiveBridge()?.pressButton(btnId),
      onRelease: (btnId) => this.getActiveBridge()?.releaseButton(btnId)
    });

    this.bindUiEvents();
    this.applyNdsLayout(this.ndsLayout);
    this.applyShader(this.activeShaderId, { persist: false });
    this.applyTouchPadVisibility(this.touchPadHidden, { save: false });
    this.applyConsoleMode('gba');
    this.updateLobbyFormatVisibility();
    this.updateRoutePanelVisibility(false);
    this.updateFastForwardUi(1);
    this.updateVolumeUi(this.bridge.volume, this.bridge.muted);
    this.cachedBadges = 0;
    this.lastSoloPosePollAt = 0;
    this._routeNameMapCache = new Map();
    this._gen5SpeciesListCache = null;
    this.socket.connect();

    this._pollRamTimer = setInterval(() => this.pollRam(), 750);
    this._pollPoseTimer = setInterval(() => this.pollCoopPose(), 100);

    window.addEventListener('pagehide', () => this.dispose());
  }

  dispose() {
    if (this._pollRamTimer) {
      clearInterval(this._pollRamTimer);
      this._pollRamTimer = null;
    }
    if (this._pollPoseTimer) {
      clearInterval(this._pollPoseTimer);
      this._pollPoseTimer = null;
    }
    this.touchGamepad?.dispose();
    this.coopOverlay?.stop();
    this.bridge?.stopMainLoopSafely();
    this.ndsBridge?.dispose();
    this.romCatalog?.dispose();
    this.partnerStates.clear();
  }

  isMobileViewport() {
    return window.matchMedia('(max-width: 900px), (hover: none) and (pointer: coarse)').matches;
  }

  syncMobileBackdrop() {
    const body = document.body;
    const anyOpen =
      body.classList.contains('mobile-chrome-open') ||
      body.classList.contains('mobile-left-open') ||
      body.classList.contains('mobile-right-open');

    const backdrop = document.getElementById('mobile-drawer-backdrop');
    if (backdrop) {
      backdrop.classList.toggle('hidden', !anyOpen);
      backdrop.setAttribute('aria-hidden', anyOpen ? 'false' : 'true');
    }

    const fab = document.getElementById('mobile-menu-fab');
    if (fab) {
      fab.setAttribute('aria-expanded', body.classList.contains('mobile-chrome-open') ? 'true' : 'false');
    }
  }

  closeAllMobileOverlays() {
    document.body.classList.remove('mobile-chrome-open', 'mobile-left-open', 'mobile-right-open');
    document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
    this.syncMobileBackdrop();
  }

  toggleMobileChrome(force) {
    const body = document.body;
    const shouldOpen = typeof force === 'boolean' ? force : !body.classList.contains('mobile-chrome-open');
    if (shouldOpen) {
      body.classList.remove('mobile-left-open', 'mobile-right-open');
      body.classList.add('mobile-chrome-open');
      this.touchGamepad?.releaseAll();
    } else {
      body.classList.remove('mobile-chrome-open');
      document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
    }
    this.syncMobileBackdrop();
  }

  openMobileDrawer(side) {
    const body = document.body;
    const targetClass = side === 'left' ? 'mobile-left-open' : 'mobile-right-open';
    const otherClass = side === 'left' ? 'mobile-right-open' : 'mobile-left-open';
    const isAlreadyOpen = body.classList.contains(targetClass);

    body.classList.remove('mobile-chrome-open', otherClass);
    document.getElementById('tools-dropdown-menu')?.classList.add('hidden');

    if (isAlreadyOpen) {
      body.classList.remove(targetClass);
    } else {
      body.classList.add(targetClass);
      this.touchGamepad?.releaseAll();
    }
    this.syncMobileBackdrop();
  }

  applyTouchPadVisibility(hidden, { save = true } = {}) {
    this.touchPadHidden = Boolean(hidden);
    document.body.classList.toggle('touch-pad-hidden', this.touchPadHidden);
    if (this.touchPadHidden) {
      this.touchGamepad?.releaseAll();
    }
    if (save) {
      try {
        localStorage.setItem(STORAGE_TOUCH_PAD_HIDDEN_KEY, this.touchPadHidden ? '1' : '0');
      } catch {}
    }
    const btn = document.getElementById('toggle-touch-pad-btn');
    if (btn) {
      btn.textContent = this.touchPadHidden ? 'Pad: Off' : 'Pad: On';
      btn.classList.toggle('active', !this.touchPadHidden);
    }
  }

  isNdsMode() {
    return this.activeConsole === 'nds';
  }

  getActiveBridge() {
    return this.isNdsMode() ? this.ndsBridge : this.bridge;
  }

  getActiveButtonList() {
    return this.isNdsMode() ? NDS_BUTTON_LIST : GBA_BUTTON_LIST;
  }

  setLobbyConsole(consoleType, preferredGame = null) {
    const normalized = consoleType === 'nds' ? 'nds' : 'gba';
    const hiddenInput = document.getElementById('input-console');
    if (hiddenInput) hiddenInput.value = normalized;

    document.querySelectorAll('#lobby-console-switch .console-seg-btn').forEach((btn) => {
      const active = btn.dataset.console === normalized;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });

    const gameSelect = document.getElementById('input-game-version');
    if (gameSelect) {
      const options = CONSOLE_CARTRIDGES[normalized];
      gameSelect.innerHTML = options
        .map((opt) => `<option value="${opt.value}">${escapeHtml(opt.label)}</option>`)
        .join('');
      const hasPreferred = preferredGame && options.some((opt) => opt.value === preferredGame);
      gameSelect.value = hasPreferred ? preferredGame : options[0].value;
    }
  }

  applyConsoleMode(consoleType) {
    const isNds = consoleType === 'nds';
    const nextConsole = isNds ? 'nds' : 'gba';
    const prevConsole = this.activeConsole;
    this.activeConsole = nextConsole;

    if (prevConsole !== nextConsole) {
      if (isNds && this.romLoaded) {
        this.bridge?.releaseSession();
        this.romCatalog?.dispose();
        this.romCatalog = null;
        this.monitor?.setRomCatalog(null);
        this.romLoaded = false;
        document.getElementById('rom-overlay')?.classList.remove('hidden');
        document.getElementById('power-led')?.classList.remove('active');
      } else if (!isNds && this.ndsRomLoaded) {
        this.ndsBridge?.releaseSession();
        this.ndsRomLoaded = false;
        document.getElementById('nds-rom-overlay')?.classList.remove('hidden');
        document.getElementById('nds-power-led')?.classList.remove('active');
      }
    }

    if (this.bridge) {
      this.bridge.keyboardActive = !isNds;
      if (isNds && this.bridge.fastForwardSpeed > 1) {
        this.bridge.setFastForward(1);
      }
    }
    if (this.ndsBridge) {
      this.ndsBridge.keyboardActive = isNds;
      if (!isNds && this.ndsBridge.fastForwardSpeed > 1) {
        this.ndsBridge.setFastForward(1);
      }
    }

    document.getElementById('gba-shell')?.classList.toggle('hidden', isNds);
    document.getElementById('nds-shell')?.classList.toggle('hidden', !isNds);
    document.getElementById('touch-gamepad')?.setAttribute('data-console', isNds ? 'nds' : 'gba');
    this.touchGamepad?.releaseAll();

    document.getElementById('ff-control-group')?.classList.remove('hidden');
    document.getElementById('toggle-coop-overlay-btn')?.classList.toggle('hidden', isNds);
    document.getElementById('nds-layout-btn')?.classList.toggle('hidden', !isNds);
    document.getElementById('nds-pause-btn')?.classList.toggle('hidden', !isNds);

    const searchInput = document.getElementById('route-search');
    if (searchInput) {
      searchInput.placeholder = isNds
        ? 'Filtrar rota de Unova (ex: Route 1, Nuvema)...'
        : 'Filtrar rota (ex: Route 101, Petalburg)...';
    }

    const expandBtn = document.getElementById('toggle-expand-routes-btn');
    if (expandBtn) {
      expandBtn.classList.toggle('hidden', isNds);
    }

    const statusPill = document.getElementById('rom-status-pill');
    if (statusPill) {
      if (isNds) {
        statusPill.textContent = this.ndsRomLoaded
          ? (this.ndsBridge?.romHeader?.gameName || this.ndsBridge?.romName?.replace(/\.nds$/i, '') || 'Nintendo DS')
          : 'Nenhum jogo';
      } else if (!this.romLoaded) {
        statusPill.textContent = 'Nenhum jogo';
      }
    }

    if (isNds) {
      const sourceCaption = document.getElementById('rom-source-caption');
      if (sourceCaption) {
        sourceCaption.textContent = '';
        sourceCaption.classList.add('hidden');
      }
    }
    this.applyShader(this.activeShaderId, { persist: false });
  }

  applyNdsLayout(layout) {
    const normalized = layout === 'side-by-side' ? 'side-by-side' : 'vertical';
    this.ndsLayout = normalized;
    try {
      localStorage.setItem(STORAGE_NDS_LAYOUT_KEY, normalized);
    } catch {}
    const shell = document.getElementById('nds-shell');
    if (shell) shell.dataset.layout = normalized;
    const btn = document.getElementById('nds-layout-btn');
    if (btn) {
      btn.textContent = normalized === 'side-by-side' ? 'Layout: Lado a Lado' : 'Layout: Vertical';
    }
  }

  applyShader() {
    const preset = applyDisplayShader('raw', {
      consoleMode: this.activeConsole
    });
    this.activeShaderId = 'raw';
    this.colorCorrectionEnabled = false;
    return preset;
  }

  updateRandomizerUiNotes() {
    const rand = this.room?.randomizer;
    const parts = [];
    if (rand?.wildEncounters !== false) parts.push('Selvagens');
    if (rand?.trainers !== false) parts.push('Treinadores');
    if (!this.isNdsMode() && rand?.starters !== false) parts.push('Iniciais');
    if (rand?.banLegendaries) parts.push('Sem lendários');
    const text = rand?.enabled
      ? `Randomizer ativo${rand.seed ? ` · Seed: ${rand.seed}` : ''}${parts.length ? ` · ${parts.join(' · ')}` : ''}`
      : '';
    for (const id of ['gba-randomizer-note', 'nds-randomizer-note']) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (text) {
        el.textContent = text;
        el.classList.remove('hidden');
      } else {
        el.textContent = '';
        el.classList.add('hidden');
      }
    }
  }

  updateNdsPauseUi(paused) {
    const btn = document.getElementById('nds-pause-btn');
    if (!btn) return;
    btn.textContent = paused ? 'Retomar' : 'Pausar';
    btn.classList.toggle('active', paused);
  }

  updateNdsLoadingStatus(text) {
    const el = document.getElementById('nds-loading-status');
    if (!el) return;
    if (text) {
      el.textContent = text;
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  triggerNdsTouchRipple(pctX, pctY) {
    const ripple = document.getElementById('nds-touch-ripple');
    if (!ripple) return;
    ripple.style.left = `${pctX.toFixed(1)}%`;
    ripple.style.top = `${pctY.toFixed(1)}%`;
    ripple.classList.remove('active');
    void ripple.offsetWidth;
    ripple.classList.add('active');
  }

  isRoomCoop() {
    return Boolean(this.room?.isCoop || this.room?.formatMeta?.isCoop || isCoopFormatId(this.room?.format));
  }

  getActiveRouteBag() {
    if (!this.room) return {};
    if (this.isRoomCoop()) {
      return this.room.routes || {};
    }
    const me = this.getMe();
    const myTeam = me?.team || this.room.formatMeta?.teams?.[0] || 'A';
    return this.room.teamRoutes?.[myTeam] || {};
  }

  updateLobbyFormatVisibility() {
    const formatSelect = document.getElementById('input-format');
    const teamField = document.getElementById('lobby-team-field');
    const cartridgeField = document.getElementById('lobby-cartridge-field');
    if (!formatSelect || !teamField) return;

    const isCoop = isCoopFormatId(formatSelect.value);
    teamField.classList.toggle('hidden', isCoop);
    if (cartridgeField) {
      cartridgeField.classList.toggle('full-span', isCoop);
    }
  }

  setLobbyError(message = '') {
    const banner = document.getElementById('lobby-error-banner');
    if (!banner) return;
    const text = String(message || '').trim();
    if (!text) {
      banner.textContent = '';
      banner.classList.add('hidden');
    } else {
      banner.textContent = text;
      banner.classList.remove('hidden');
    }
  }

  setLobbyMode(mode) {
    const hasRoom = Boolean(this.room);
    const next = mode === 'edit' && !hasRoom
      ? 'create'
      : (['create', 'join', 'my-rooms', 'edit'].includes(mode) ? mode : 'create');
    this.lobbyMode = next;
    this.setLobbyError('');

    const titles = {
      create: 'Criar Nova Sala',
      join: 'Entrar em Sala',
      'my-rooms': 'Minhas Salas',
      edit: 'Editar Sala Atual'
    };
    const titleEl = document.getElementById('lobby-modal-title');
    if (titleEl) titleEl.textContent = titles[next];

    document.querySelectorAll('#lobby-mode-tabs .lobby-mode-btn').forEach((btn) => {
      const btnMode = btn.dataset.lobbyMode;
      const isEdit = btnMode === 'edit';
      btn.disabled = isEdit && !hasRoom;
      btn.title = isEdit && !hasRoom ? 'Entre ou crie uma sala primeiro' : '';
      const active = btnMode === next;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    document.querySelectorAll('#lobby-modal .lobby-view').forEach((view) => {
      view.classList.toggle('hidden', view.dataset.lobbyView !== next);
    });

    if (next === 'edit' && hasRoom) {
      this.populateEditRoomForm();
    } else if (next === 'my-rooms') {
      this.renderMyRoomsList();
      this.requestMyRooms();
    } else if (next === 'create') {
      this.updateLobbyFormatVisibility();
    }
  }

  loadCachedMyRooms() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_MY_ROOMS_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((r) => r && typeof r === 'object' && typeof r.roomCode === 'string' && r.roomCode.trim())
        .map((r) => ({
          id: String(r.id || ''),
          roomCode: String(r.roomCode).trim(),
          console: r.console === 'nds' ? 'nds' : 'gba',
          gameVersion: String(r.gameVersion || 'emerald'),
          format: String(r.format || 'coop2_story'),
          formatLabel: String(r.formatLabel || ''),
          isCoop: Boolean(r.isCoop),
          hasPassword: Boolean(r.hasPassword),
          randomizerEnabled: Boolean(r.randomizerEnabled),
          randomizerSeed: String(r.randomizerSeed || ''),
          playersCount: Number(r.playersCount) || 1,
          connectedCount: Number(r.connectedCount) || 0,
          maxPlayers: Number(r.maxPlayers) || 2,
          lastActivityAt: Number(r.lastActivityAt) || Date.now()
        }));
    } catch {
      return [];
    }
  }

  saveCachedMyRooms() {
    try {
      localStorage.setItem(STORAGE_MY_ROOMS_KEY, JSON.stringify(this.myRooms.slice(0, 50)));
    } catch {}
  }

  requestMyRooms() {
    if (this.socket?.connected) {
      this.socket.send({
        type: 'LIST_MY_ROOMS',
        playerId: this.playerId
      });
    }
  }

  handleMyRoomsList(serverRooms) {
    this.myRooms = Array.isArray(serverRooms) ? serverRooms : [];
    this.saveCachedMyRooms();
    this.renderMyRoomsList();
  }

  handleRoomDeleted(msg) {
    const deletedId = String(msg?.roomId || '');
    const deletedCode = String(msg?.roomCode || '');
    this.myRooms = this.myRooms.filter((r) => r.id !== deletedId && r.roomCode !== deletedCode);
    this.saveCachedMyRooms();

    const wasCurrent = Boolean(
      this.room && ((deletedId && this.room.id === deletedId) || (deletedCode && this.room.roomCode === deletedCode))
    );

    if (wasCurrent) {
      this.room = null;
      this.lastRoomId = null;
      this.socket.lastJoinPayload = null;
      this.lastRoomJoinPassword = '';
      this.pendingLobbySubmit = false;
      this.pendingEnterRoomCode = '';
      this.partnerStates.clear();
      this.coopOverlay?.clearPartners();

      const savedLastRoom = localStorage.getItem('sl_last_room');
      if (savedLastRoom && (savedLastRoom === deletedCode || savedLastRoom === deletedId)) {
        localStorage.removeItem('sl_last_room');
      }

      const headerTitle = document.getElementById('header-room-title');
      if (headerTitle) headerTitle.textContent = 'Sem Sala';
      const headerFormat = document.getElementById('header-format-badge');
      if (headerFormat) headerFormat.textContent = 'História Co-op em Dupla';
      document.getElementById('header-team-badge')?.classList.add('hidden');
      document.getElementById('header-team-sep')?.classList.add('hidden');
      const rightContent = document.getElementById('right-panel-content');
      if (rightContent) rightContent.innerHTML = '';
      this.updateRoutePanelVisibility(false);
      this.updateRandomizerUiNotes();

      document.getElementById('close-lobby-btn')?.classList.add('hidden');
      const editTabBtn = document.querySelector('#lobby-mode-tabs .lobby-mode-btn[data-lobby-mode="edit"]');
      if (editTabBtn) {
        editTabBtn.disabled = true;
        editTabBtn.title = 'Entre ou crie uma sala primeiro';
      }

      this.setLobbyMode(this.myRooms.length > 0 ? 'my-rooms' : 'create');
      document.getElementById('lobby-modal')?.classList.remove('hidden');
    } else {
      this.renderMyRoomsList();
    }

    this.showToast(`Sala ${deletedCode || ''} apagada.`.trim(), 'info');
  }

  enterMyRoom(roomCode) {
    const cleanCode = String(roomCode || '').trim().toUpperCase();
    if (!cleanCode) return;
    if (!this.socket?.connected) {
      this.setLobbyError('Aguarde a conexão para entrar na sala.');
      return;
    }

    const playerName =
      (document.getElementById('input-player-name')?.value ||
        document.getElementById('create-player-name')?.value ||
        localStorage.getItem('sl_player_name') ||
        'Treinador').trim() || 'Treinador';

    localStorage.setItem('sl_player_name', playerName);
    if (!/^[0-9a-f]{16}$/i.test(cleanCode)) {
      localStorage.setItem('sl_last_room', cleanCode);
    }

    this.setLobbyError('');
    this.pendingEnterRoomCode = cleanCode;
    this.pendingLobbySubmit = true;
    this.socket.send({
      type: 'JOIN_ROOM',
      mode: 'join',
      playerId: this.playerId,
      playerName,
      roomId: cleanCode,
      password: ''
    });
  }

  deleteMyRoom(roomId, roomCode) {
    if (!roomId && !roomCode) return;
    if (!this.socket?.connected) {
      this.setLobbyError('Aguarde a conexão para apagar a sala.');
      return;
    }

    this.setLobbyError('');
    this.socket.send({
      type: 'DELETE_ROOM',
      playerId: this.playerId,
      roomId: roomId || roomCode,
      roomCode: roomCode || ''
    });
  }

  renderMyRoomsList() {
    const listEl = document.getElementById('my-rooms-list');
    const emptyEl = document.getElementById('my-rooms-empty');
    const badgeEl = document.getElementById('my-rooms-count-badge');

    const count = Array.isArray(this.myRooms) ? this.myRooms.length : 0;
    if (badgeEl) {
      badgeEl.textContent = String(count);
      badgeEl.classList.toggle('hidden', count === 0);
    }

    if (!listEl || !emptyEl) return;
    emptyEl.classList.toggle('hidden', count > 0);
    if (count === 0) {
      listEl.innerHTML = '';
      return;
    }

    listEl.innerHTML = this.myRooms
      .map((r) => {
        const isCurrent = Boolean(
          this.room && ((r.id && this.room.id === r.id) || (r.roomCode && this.room.roomCode === r.roomCode))
        );
        const consoleLabel = r.console === 'nds' ? 'DS' : 'GBA';
        const gameLabel = GAME_VERSION_LABELS[r.gameVersion] || r.gameVersion || '';
        const formatLabel = r.formatLabel || r.format || '';
        const playersCount = Number(r.playersCount) || 0;
        const maxPlayers = Number(r.maxPlayers) || 2;
        const playersText = `${playersCount}/${maxPlayers} jogadores`;

        return `
          <div class="my-room-card ${isCurrent ? 'is-current' : ''}">
            <div class="my-room-info">
              <div class="my-room-top">
                <span class="my-room-code">${escapeHtml(r.roomCode)}</span>
                <span class="my-room-tag">${escapeHtml(consoleLabel)} · ${escapeHtml(gameLabel)}</span>
                ${r.hasPassword ? '<span class="my-room-tag is-locked">Com senha</span>' : ''}
                ${r.randomizerEnabled ? '<span class="my-room-tag">Randomizer</span>' : ''}
                ${isCurrent ? '<span class="my-room-tag is-current">Atual</span>' : ''}
              </div>
              <div class="my-room-meta">${escapeHtml(formatLabel)} · ${escapeHtml(playersText)}</div>
            </div>
            <div class="my-room-actions">
              <button
                type="button"
                class="btn-xs"
                data-enter-room-code="${escapeHtml(r.roomCode)}"
                aria-label="Entrar na sala ${escapeHtml(r.roomCode)}"
                ${isCurrent ? 'disabled' : ''}
              >${isCurrent ? 'Na Sala' : 'Entrar'}</button>
              <button
                type="button"
                class="btn-danger-xs"
                data-delete-room-id="${escapeHtml(r.id)}"
                data-delete-room-code="${escapeHtml(r.roomCode)}"
                aria-label="Apagar sala ${escapeHtml(r.roomCode)}"
              >Apagar</button>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-enter-room-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!btn.disabled) {
          this.enterMyRoom(btn.dataset.enterRoomCode);
        }
      });
    });

    listEl.querySelectorAll('[data-delete-room-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.disabled = true;
        this.deleteMyRoom(btn.dataset.deleteRoomId, btn.dataset.deleteRoomCode);
      });
    });
  }

  populateEditRoomForm() {
    if (!this.room) return;
    const room = this.room;
    const me = this.getMe();
    const isHost = Boolean(me?.isHost);
    const roomConsole = room.console || (isNdsGameVersion(room.gameVersion) ? 'nds' : 'gba');
    const consoleLabel = roomConsole === 'nds' ? 'Nintendo DS' : 'Game Boy Advance';
    const gameLabel = GAME_VERSION_LABELS[room.gameVersion] || room.gameVersion;
    const fixedCode = room.roomCode || room.displayName || '';

    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    setText('edit-room-code', fixedCode || '—');
    setText('edit-room-console', consoleLabel);
    setText('edit-room-cartridge', gameLabel);
    setText('edit-room-format', room.formatMeta?.label || room.format);
    setText('edit-password-status', room.hasPassword ? 'Protegida por senha' : 'Sala aberta');

    const pwInput = document.getElementById('edit-room-password');
    const removePw = document.getElementById('edit-remove-password');
    if (pwInput) {
      pwInput.value = '';
      pwInput.disabled = !isHost;
    }
    if (removePw) {
      removePw.checked = false;
      removePw.disabled = !isHost || !room.hasPassword;
    }

    for (const r of RULE_LABELS) {
      const el = document.getElementById(`edit-rule-cfg-${r.key}`);
      if (el) {
        el.checked = Boolean(room.rules?.[r.key]);
        el.disabled = !isHost;
      }
    }

    const rand = normalizeRandomizerConfig(room.randomizer);
    const randParts = [];
    if (rand.wildEncounters) randParts.push('Selvagens');
    if (rand.trainers) randParts.push('Treinadores');
    if (rand.starters) randParts.push('Iniciais');
    const randSummary = rand.enabled
      ? `Ativo · Seed ${rand.seed || 'AUTO'}${randParts.length ? ` · ${randParts.join(', ')}` : ''}${rand.banLegendaries ? ' · Sem lendários' : ''}${rand.powerScaled ? ' · Força equilibrada' : ''}`
      : 'Desativado';
    setText('edit-room-randomizer', randSummary);

    const setRandChk = (id, val) => {
      const el = document.getElementById(id);
      if (el) {
        el.checked = Boolean(val);
        el.disabled = !isHost;
      }
    };
    setRandChk('edit-rand-cfg-enabled', rand.enabled);
    setRandChk('edit-rand-cfg-wildEncounters', rand.wildEncounters);
    setRandChk('edit-rand-cfg-trainers', rand.trainers);
    setRandChk('edit-rand-cfg-starters', rand.starters);
    setRandChk('edit-rand-cfg-powerScaled', rand.powerScaled);
    setRandChk('edit-rand-cfg-banLegendaries', rand.banLegendaries);
    const editSeedEl = document.getElementById('edit-rand-cfg-seed');
    if (editSeedEl) {
      editSeedEl.value = rand.seed || '';
      editSeedEl.disabled = !isHost;
    }

    document.getElementById('edit-readonly-note')?.classList.toggle('hidden', isHost);
    const saveBtn = document.getElementById('edit-save-btn');
    if (saveBtn) saveBtn.disabled = !isHost;
  }

  updateRoutePanelVisibility(show, expandSidebar = false) {
    const ids = ['routes-panel-header', 'routes-panel-controls', 'routes-list'];
    for (const id of ids) {
      document.getElementById(id)?.classList.toggle('hidden', !show);
    }
    document.getElementById('toggle-left-btn')?.classList.toggle('hidden', !show);

    const workspace = document.getElementById('workspace');
    if (!workspace) return;
    if (!show) {
      workspace.classList.add('left-collapsed');
      document.body.classList.remove('mobile-left-open');
      this.syncMobileBackdrop();
    } else if (expandSidebar && !this.isMobileViewport()) {
      workspace.classList.remove('left-collapsed');
    }
  }

  getMe() {
    if (!this.room) return null;
    return this.room.players.find((p) => p.id === this.playerId) || null;
  }

  getActiveGameVersion() {
    if (this.isNdsMode()) {
      return this.ndsBridge?.romHeader?.gameVersion || this.room?.gameVersion || 'bw';
    }
    if (this.romCatalog?.header?.gameVersion) return this.romCatalog.header.gameVersion;
    if (this.bridge.detectedLayout?.version) return this.bridge.detectedLayout.version;
    return this.room?.gameVersion || 'emerald';
  }

  getActiveRoutesList(gameVersion = this.getActiveGameVersion()) {
    if (!isNdsGameVersion(gameVersion)) {
      return getRoutesForGame(gameVersion);
    }
    const baseRoutes = getGen5Routes(gameVersion);
    const rand = this.room?.randomizer;
    if (!rand?.enabled || !rand.wildEncounters) {
      return baseRoutes;
    }
    const cacheKey = `${gameVersion}:${rand.seed || ''}:${rand.powerScaled ? 1 : 0}:${rand.banLegendaries ? 1 : 0}`;
    if (this._gen5RandRoutesCache.key === cacheKey && this._gen5RandRoutesCache.routes) {
      return this._gen5RandRoutesCache.routes;
    }
    const randomized = buildRandomizedGen5Routes(baseRoutes, rand);
    this._gen5RandRoutesCache = { key: cacheKey, routes: randomized };
    return randomized;
  }

  getActiveSpeciesName(speciesId) {
    return this.isNdsMode() ? getGen5SpeciesName(speciesId) : getSpeciesName(speciesId);
  }

  isWildRandomizerActive() {
    const r = this.room?.randomizer;
    return Boolean(r?.enabled && r.wildEncounters !== false);
  }

  isStarterRandomizerActive() {
    const r = this.room?.randomizer;
    return Boolean(r?.enabled && r.starters !== false);
  }

  isRouteEncounterCompleted(record, me = null) {
    if (!record) return false;
    if (me && record.members && record.members[me.id]) return true;
    const status = record.linkStatus || 'AVAILABLE';
    return status === 'LINKED' || status === 'FAILED' || status === 'DEAD_PENDING_RELEASE' || status === 'RELEASED';
  }

  shouldHideRouteSpoilers(route, record = null, me = null) {
    const isStarterOnly = route?.category === 'Inicial';
    const randActive = isStarterOnly ? this.isStarterRandomizerActive() : this.isWildRandomizerActive();
    if (!randActive) return false;
    return !this.isRouteEncounterCompleted(record, me);
  }

  shouldHideStarterSpoilers(route, record = null, me = null) {
    if (!this.isStarterRandomizerActive()) return false;
    return !this.isRouteEncounterCompleted(record, me);
  }

  getSpriteFallbackUrl(speciesId, label = '') {
    if (!speciesId) return '';
    if (this.isNdsMode()) {
      return buildGen5SpriteSvg(speciesId, label || getGen5SpeciesName(speciesId));
    }
    return buildFallbackSpriteSvg(speciesId, label || getSpeciesName(speciesId));
  }

  getSpriteUrl(speciesId, label = '') {
    const id = Number(speciesId);
    if (!Number.isInteger(id) || id <= 0) return '';
    const hasProxyId = id >= 1 && id <= 649;
    if (this.isNdsMode()) {
      return hasProxyId ? `/api/sprite/${id}` : buildGen5SpriteSvg(id, label || getGen5SpeciesName(id));
    }
    if (this.romCatalog) {
      const romSprite = this.romCatalog.getSpriteDataUrl(id);
      if (romSprite && !romSprite.startsWith('data:image/svg+xml')) {
        return romSprite;
      }
    }
    return hasProxyId ? `/api/sprite/${id}` : buildFallbackSpriteSvg(id, label || getSpeciesName(id));
  }

  renderSpriteImg(speciesId, label = '', className = '', alt = '') {
    const url = this.getSpriteUrl(speciesId, label);
    if (!url) return '';
    const fallback = this.getSpriteFallbackUrl(speciesId, label);
    const fbAttr = fallback && fallback !== url ? ` data-fallback="${fallback}"` : '';
    return `<img src="${url}"${fbAttr} class="${className}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" />`;
  }

  getRouteNameMap(gameVersion) {
    const key = gameVersion || 'emerald';
    if (!this._routeNameMapCache.has(key)) {
      const map = new Map();
      for (const r of this.getActiveRoutesList(key)) {
        map.set(r.id, r.name);
      }
      this._routeNameMapCache.set(key, map);
    }
    return this._routeNameMapCache.get(key);
  }

  getRouteNameById(routeId) {
    if (routeId === null || routeId === undefined) return 'Mapa desconhecido';
    const map = this.getRouteNameMap(this.getActiveGameVersion());
    return map.get(Number(routeId)) || `Rota #${routeId}`;
  }

  bindUiEvents() {
    document.getElementById('toggle-left-btn').addEventListener('click', () => {
      if (this.isNdsMode() ? !this.ndsRomLoaded : !this.romLoaded) return;
      if (this.isMobileViewport()) {
        this.openMobileDrawer('left');
      } else {
        document.getElementById('workspace').classList.toggle('left-collapsed');
      }
    });
    document.getElementById('toggle-right-btn').addEventListener('click', () => {
      if (this.isMobileViewport()) {
        this.openMobileDrawer('right');
      } else {
        document.getElementById('workspace').classList.toggle('right-collapsed');
      }
    });

    document.getElementById('mobile-menu-fab')?.addEventListener('click', () => {
      this.toggleMobileChrome();
    });
    document.getElementById('mobile-hide-chrome-btn')?.addEventListener('click', () => {
      this.closeAllMobileOverlays();
    });
    document.getElementById('close-left-drawer-btn')?.addEventListener('click', () => {
      this.closeAllMobileOverlays();
    });
    document.getElementById('close-right-drawer-btn')?.addEventListener('click', () => {
      this.closeAllMobileOverlays();
    });
    document.getElementById('mobile-drawer-backdrop')?.addEventListener('click', () => {
      this.closeAllMobileOverlays();
    });
    document.getElementById('toggle-touch-pad-btn')?.addEventListener('click', () => {
      this.applyTouchPadVisibility(!this.touchPadHidden);
    });
    window.addEventListener('resize', () => {
      if (!this.isMobileViewport()) {
        this.closeAllMobileOverlays();
      }
    });

    document.querySelectorAll('#lobby-console-switch .console-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setLobbyConsole(btn.dataset.console);
      });
    });

    document.getElementById('input-format').addEventListener('change', () => {
      this.updateLobbyFormatVisibility();
    });

    document.querySelectorAll('#lobby-mode-tabs .lobby-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!btn.disabled) {
          this.setLobbyMode(btn.dataset.lobbyMode);
        }
      });
    });

    const syncPlayerNameInputs = (sourceId, targetId) => {
      const src = document.getElementById(sourceId);
      const dst = document.getElementById(targetId);
      if (src && dst) {
        src.addEventListener('input', () => {
          dst.value = src.value;
        });
      }
    };
    syncPlayerNameInputs('create-player-name', 'input-player-name');
    syncPlayerNameInputs('input-player-name', 'create-player-name');

    document.getElementById('edit-remove-password')?.addEventListener('change', (e) => {
      const pwInput = document.getElementById('edit-room-password');
      if (pwInput) {
        pwInput.disabled = e.target.checked || !this.getMe()?.isHost;
        if (e.target.checked) pwInput.value = '';
      }
    });

    const closeLobbyBtn = document.getElementById('close-lobby-btn');
    if (closeLobbyBtn) closeLobbyBtn.classList.add('hidden');

    document.getElementById('open-lobby-btn').addEventListener('click', () => {
      this.closeAllMobileOverlays();
      this.touchGamepad?.releaseAll();
      this.setLobbyError('');
      this.requestMyRooms();
      if (this.room) {
        if (closeLobbyBtn) closeLobbyBtn.classList.remove('hidden');
        this.setLobbyMode('edit');
      } else {
        if (closeLobbyBtn) closeLobbyBtn.classList.add('hidden');
        this.setLobbyMode('create');
      }
      document.getElementById('lobby-modal').classList.remove('hidden');
    });

    document.getElementById('close-lobby-btn').addEventListener('click', () => {
      if (this.room) document.getElementById('lobby-modal').classList.add('hidden');
    });

    const expandBtn = document.getElementById('toggle-expand-routes-btn');
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        this.expandAllRoutes = !this.expandAllRoutes;
        expandBtn.textContent = this.expandAllRoutes ? 'Focar na Rota Atual' : 'Ver Todas as Rotas';
        this.renderRouteMonitor();
      });
    }

    const coopToggleBtn = document.getElementById('toggle-coop-overlay-btn');
    if (coopToggleBtn) {
      coopToggleBtn.addEventListener('click', () => {
        this.coopOverlay.setEnabled(!this.coopOverlay.enabled);
        coopToggleBtn.classList.toggle('active', this.coopOverlay.enabled);
        coopToggleBtn.textContent = this.coopOverlay.enabled ? 'Parceiro: Visível' : 'Parceiro: Oculto';
        this.bridge.canvas?.focus();
      });
    }

    const volumeMuteBtn = document.getElementById('volume-mute-btn');
    const volumeSlider = document.getElementById('volume-slider');
    if (volumeMuteBtn) {
      volumeMuteBtn.addEventListener('click', () => {
        this.bridge.toggleMute();
        this.ndsBridge.muted = this.bridge.muted;
        this.ndsBridge.volume = this.bridge.volume;
        this.ndsBridge._applyGainVolume();
        this.getActiveBridge()?.canvas?.focus();
      });
    }
    if (volumeSlider) {
      volumeSlider.addEventListener('input', (e) => {
        const pct = Number(e.target.value);
        if (Number.isFinite(pct)) {
          this.bridge.setVolume(pct / 100);
          this.ndsBridge.setVolume(pct / 100, { silent: true });
        }
      });
      volumeSlider.addEventListener('change', () => {
        this.getActiveBridge()?.canvas?.focus();
      });
    }

    const ndsLayoutBtn = document.getElementById('nds-layout-btn');
    if (ndsLayoutBtn) {
      ndsLayoutBtn.addEventListener('click', () => {
        const next = this.ndsLayout === 'side-by-side' ? 'vertical' : 'side-by-side';
        this.applyNdsLayout(next);
        this.ndsBridge.canvas?.focus();
      });
    }

    const ndsPauseBtn = document.getElementById('nds-pause-btn');
    if (ndsPauseBtn) {
      ndsPauseBtn.addEventListener('click', () => {
        if (!this.ndsBridge.isReady()) {
          return this.showToast('Carregue primeiro uma ROM .nds para pausar ou retomar.', 'warning');
        }
        this.ndsBridge.togglePause();
        this.ndsBridge.canvas?.focus();
      });
    }

    const ffToggleBtn = document.getElementById('ff-toggle-btn');
    const ffSpeedSelect = document.getElementById('ff-speed-select');

    ffToggleBtn.addEventListener('click', () => {
      const activeBridge = this.getActiveBridge();
      if (!activeBridge) return;
      if (activeBridge.fastForwardSpeed > 1) {
        activeBridge.setFastForward(1);
      } else {
        const chosen = Number(ffSpeedSelect.value) || 3;
        activeBridge.setFastForward(chosen);
      }
      activeBridge.canvas?.focus();
    });

    ffSpeedSelect.addEventListener('change', () => {
      const activeBridge = this.getActiveBridge();
      if (!activeBridge) return;
      const chosen = Number(ffSpeedSelect.value) || 3;
      activeBridge.preferredFastForwardSpeed = chosen;
      if (activeBridge.fastForwardSpeed > 1) {
        activeBridge.setFastForward(chosen);
      }
      activeBridge.canvas?.focus();
    });

    const controlsModal = document.getElementById('controls-modal');
    const ffBehaviorSelect = document.getElementById('ff-behavior-select');
    ffBehaviorSelect.value = this.bridge.fastForwardMode;

    document.getElementById('open-controls-btn').addEventListener('click', () => {
      this.closeAllMobileOverlays();
      this.touchGamepad?.releaseAll();
      this.listeningButtonId = null;
      this.bridge.isRemapping = false;
      this.ndsBridge.isRemapping = false;
      const isNds = this.isNdsMode();
      const titleEl = document.getElementById('controls-modal-title');
      if (titleEl) {
        titleEl.textContent = isNds ? 'Configurar Controles Nintendo DS' : 'Configurar Controles GBA';
      }
      document.getElementById('ff-mode-row')?.classList.toggle('hidden', isNds);
      ffBehaviorSelect.value = this.bridge.fastForwardMode;
      this.renderKeymapModal();
      controlsModal.classList.remove('hidden');
    });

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
      this.ndsBridge.isRemapping = false;
      controlsModal.classList.add('hidden');
      this.getActiveBridge()?.canvas?.focus();
    };

    document.getElementById('close-controls-btn').addEventListener('click', closeControlsModal);
    document.getElementById('done-controls-btn').addEventListener('click', closeControlsModal);

    ffBehaviorSelect.addEventListener('change', () => {
      this.bridge.setFastForwardMode(ffBehaviorSelect.value);
      this.showToast(
        ffBehaviorSelect.value === 'hold'
          ? 'Modo Segurar ativado: mantenha a tecla pressionada para acelerar.'
          : 'Modo Alternar ativado: pressione uma vez para ligar ou desligar o Fast Forward.',
        'info'
      );
    });

    document.getElementById('reset-controls-btn').addEventListener('click', () => {
      this.listeningButtonId = null;
      this.bridge.isRemapping = false;
      this.ndsBridge.isRemapping = false;
      this.getActiveBridge().resetKeymap();
      this.renderKeymapModal();
      this.showToast('Controles restaurados para o padrão.', 'info');
    });

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.code === 'Escape' && !document.getElementById('confirm-modal')?.classList.contains('hidden')) {
          e.preventDefault();
          this.closeConfirmModal();
          return;
        }
        if (!this.listeningButtonId) return;
        e.preventDefault();
        e.stopImmediatePropagation();

        if (e.code === 'Escape') {
          this.listeningButtonId = null;
          this.bridge.isRemapping = false;
          this.ndsBridge.isRemapping = false;
          this.renderKeymapModal();
          return;
        }

        const targetBtn = this.listeningButtonId;
        this.getActiveBridge().setButtonMapping(targetBtn, e.code, e.key);
        this.listeningButtonId = null;
        this.bridge.isRemapping = false;
        this.ndsBridge.isRemapping = false;
        this.renderKeymapModal();
      },
      true
    );

    document.getElementById('copy-code-btn').addEventListener('click', async () => {
      const valueToCopy = (this.room?.roomCode || this.room?.displayName || '').trim();
      if (!valueToCopy) {
        return this.showToast('Crie uma sala primeiro para gerar o código fixo.', 'warning');
      }
      try {
        await navigator.clipboard.writeText(valueToCopy);
        this.showToast(`Código copiado: ${valueToCopy}`, 'info');
      } catch {
        this.showToast(`Código da sala: ${valueToCopy}`, 'info');
      }
    });

    // 1. CRIAR SALA (define console GBA/DS, cartucho, modo, regras e randomizer)
    document.getElementById('create-room-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.setLobbyError('');

      const rules = {};
      for (const r of RULE_LABELS) {
        const el = document.getElementById(`rule-cfg-${r.key}`);
        rules[r.key] = el ? el.checked : r.defaultValue !== false;
      }

      const randomizer = normalizeRandomizerConfig({
        enabled: document.getElementById('rand-cfg-enabled')?.checked,
        seed: document.getElementById('rand-cfg-seed')?.value || '',
        wildEncounters: document.getElementById('rand-cfg-wildEncounters')?.checked !== false,
        trainers: document.getElementById('rand-cfg-trainers')?.checked !== false,
        starters: document.getElementById('rand-cfg-starters')?.checked !== false,
        powerScaled: document.getElementById('rand-cfg-powerScaled')?.checked !== false,
        banLegendaries: document.getElementById('rand-cfg-banLegendaries')?.checked !== false
      });

      const playerName = (document.getElementById('create-player-name')?.value || 'Treinador').trim() || 'Treinador';
      const password = document.getElementById('create-room-password')?.value || '';
      const consoleType = document.getElementById('input-console')?.value === 'nds' ? 'nds' : 'gba';
      const format = document.getElementById('input-format').value;
      const gameVersion = document.getElementById('input-game-version').value;
      const isCoop = isCoopFormatId(format);
      const team = document.getElementById('input-team').value;

      localStorage.setItem('sl_player_name', playerName);
      localStorage.setItem('sl_last_console', consoleType);
      localStorage.setItem('sl_last_format', format);
      localStorage.setItem('sl_game_version', gameVersion);
      if (!isCoop) {
        localStorage.setItem('sl_last_team', team);
      }

      const createPayload = {
        type: 'JOIN_ROOM',
        mode: 'create',
        playerId: this.playerId,
        playerName,
        roomId: '',
        password,
        console: consoleType,
        format,
        gameVersion,
        rules,
        randomizer
      };
      if (!isCoop) {
        createPayload.team = team;
      }

      this.lastRoomJoinPassword = password;
      this.pendingLobbySubmit = true;
      const createPwEl = document.getElementById('create-room-password');
      if (createPwEl) createPwEl.value = '';
      this.socket.send(createPayload);
    });

    // 2. ENTRAR EM SALA (somente nome, código fixo e senha)
    document.getElementById('join-room-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.setLobbyError('');

      const playerName = (document.getElementById('input-player-name')?.value || 'Treinador').trim() || 'Treinador';
      const rawRoomId = document.getElementById('input-room-id').value.trim().toUpperCase();
      const password = document.getElementById('input-room-password').value;

      if (!rawRoomId) {
        this.setLobbyError('Informe o código fixo da sala para entrar.');
        return;
      }

      localStorage.setItem('sl_player_name', playerName);
      if (!/^[0-9a-f]{16}$/i.test(rawRoomId)) {
        localStorage.setItem('sl_last_room', rawRoomId);
      }

      this.lastRoomJoinPassword = password;
      this.pendingLobbySubmit = true;
      this.socket.send({
        type: 'JOIN_ROOM',
        mode: 'join',
        playerId: this.playerId,
        playerName,
        roomId: rawRoomId,
        password
      });
    });

    // 3. EDITAR SALA (console/código/cartucho fixos; host edita senha, regras e randomizer)
    document.getElementById('edit-room-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.room) return;
      if (!this.getMe()?.isHost) {
        this.setLobbyError('Apenas o host pode alterar as configurações da sala.');
        return;
      }
      this.setLobbyError('');

      const rules = {};
      for (const r of RULE_LABELS) {
        const el = document.getElementById(`edit-rule-cfg-${r.key}`);
        rules[r.key] = el ? el.checked : Boolean(this.room.rules?.[r.key]);
      }

      const randomizer = normalizeRandomizerConfig({
        enabled: document.getElementById('edit-rand-cfg-enabled')?.checked,
        seed: document.getElementById('edit-rand-cfg-seed')?.value || '',
        wildEncounters: document.getElementById('edit-rand-cfg-wildEncounters')?.checked !== false,
        trainers: document.getElementById('edit-rand-cfg-trainers')?.checked !== false,
        starters: document.getElementById('edit-rand-cfg-starters')?.checked !== false,
        powerScaled: document.getElementById('edit-rand-cfg-powerScaled')?.checked !== false,
        banLegendaries: document.getElementById('edit-rand-cfg-banLegendaries')?.checked !== false
      });

      const removePassword = Boolean(document.getElementById('edit-remove-password')?.checked);
      const newPassword = removePassword ? '' : (document.getElementById('edit-room-password')?.value || '').trim();

      this.pendingLobbySubmit = true;
      this.socket.send({
        type: 'UPDATE_ROOM',
        rules,
        randomizer,
        newPassword,
        removePassword
      });
    });

    const romInput = document.getElementById('rom-file-input');
    document.getElementById('select-rom-btn').addEventListener('click', () => romInput.click());
    romInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        this.monitor.resetTracking();
        let overrideBytes = null;
        let randResult = null;
        const randCfg = normalizeRandomizerConfig(this.room?.randomizer);
        if (randCfg.enabled && (randCfg.wildEncounters || randCfg.trainers || randCfg.starters)) {
          const rawBytes = new Uint8Array(await file.arrayBuffer());
          randResult = randomizeGbaRom(rawBytes, randCfg);
          if (randResult.applied) {
            overrideBytes = randResult.romBytes;
          } else {
            console.warn('[GBA Randomizer] Não aplicado:', randResult.reason || 'motivo desconhecido', {
              gameName: randResult.gameName,
              routesPatched: randResult.routesPatched,
              slotsPatched: randResult.slotsPatched,
              trainersPatched: randResult.trainersPatched,
              startersPatched: randResult.startersPatched
            });
          }
        }
        const info = await this.bridge.loadRomFile(file, overrideBytes);
        info.randomizerResult = randResult;
        this.onRomReady(info);
      } catch (err) {
        this.showToast(
          err?.message || 'Não foi possível iniciar o emulador com esta ROM .gba.',
          'danger'
        );
      } finally {
        e.target.value = '';
      }
    });

    const ndsRomInput = document.getElementById('nds-rom-file-input');
    const selectNdsRomBtn = document.getElementById('select-nds-rom-btn');
    if (selectNdsRomBtn && ndsRomInput) {
      selectNdsRomBtn.addEventListener('click', () => ndsRomInput.click());
      ndsRomInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        selectNdsRomBtn.disabled = true;
        try {
          let randResult = null;
          const randCfg = normalizeRandomizerConfig(this.room?.randomizer);
          const shouldRandomize = Boolean(randCfg.enabled && (randCfg.wildEncounters || randCfg.trainers));
          const info = await this.ndsBridge.loadRomFile(file, null, null, {
            onRomBufferReady: shouldRandomize
              ? (romView) => {
                  randResult = randomizeNdsRom(romView, randCfg, { inPlace: true });
                  if (randResult) randResult.romBytes = null;
                }
              : undefined
          });
          info.randomizerResult = randResult;
          this.onNdsRomReady(info);
        } catch (err) {
          this.updateNdsLoadingStatus('');
          this.showToast(
            err?.message || 'Não foi possível iniciar o emulador com esta ROM .nds.',
            'danger'
          );
        } finally {
          selectNdsRomBtn.disabled = false;
          e.target.value = '';
        }
      });
    }

    const savInput = document.getElementById('sav-file-input');
    const ndsSavInput = document.getElementById('nds-sav-file-input');
    document.getElementById('import-sav-btn').addEventListener('click', () => {
      document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
      if (this.isNdsMode()) {
        if (!this.ndsBridge.isReady()) {
          return this.showToast('Abra um jogo .nds primeiro.', 'warning');
        }
        ndsSavInput?.click();
        return;
      }
      if (this.bridge.mode !== 'WASM') {
        return this.showToast('Abra um jogo .gba primeiro.', 'warning');
      }
      savInput.click();
    });
    savInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const ok = await this.bridge.importSaveFile(file);
      if (ok) this.monitor.resetTracking();
      this.showToast(
        ok ? 'Save carregado.' : 'Não foi possível carregar este save.',
        ok ? 'info' : 'danger'
      );
      e.target.value = '';
    });

    if (ndsSavInput) {
      ndsSavInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const ok = await this.ndsBridge.importSaveFile(file);
        this.showToast(
          ok ? 'Save carregado.' : 'Não foi possível carregar este save.',
          ok ? 'info' : 'danger'
        );
        e.target.value = '';
      });
    }

    document.getElementById('export-sav-btn').addEventListener('click', () => {
      document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
      const ok = this.getActiveBridge().exportSaveFile();
      if (!ok) {
        this.showToast('Nenhum save disponível ainda.', 'warning');
      } else {
        this.showToast('Save exportado.', 'info');
      }
    });

    const confirmModal = document.getElementById('confirm-modal');
    const closeConfirmBtn = document.getElementById('close-confirm-btn');
    const cancelConfirmBtn = document.getElementById('confirm-cancel-btn');
    const acceptConfirmBtn = document.getElementById('confirm-accept-btn');

    closeConfirmBtn?.addEventListener('click', () => this.closeConfirmModal());
    cancelConfirmBtn?.addEventListener('click', () => this.closeConfirmModal());
    confirmModal?.addEventListener('click', (e) => {
      if (e.target === confirmModal) this.closeConfirmModal();
    });
    acceptConfirmBtn?.addEventListener('click', async () => {
      const cb = this._confirmCallback;
      this.closeConfirmModal();
      if (typeof cb === 'function') {
        await cb();
      }
    });

    document.getElementById('erase-save-btn')?.addEventListener('click', () => {
      document.getElementById('tools-dropdown-menu')?.classList.add('hidden');
      const sysLabel = this.isNdsMode() ? 'Nintendo DS' : 'GBA';
      this.openConfirmModal({
        title: `Apagar save da ROM (${sysLabel})?`,
        message:
          'Isso vai apagar permanentemente os dados de save desta ROM salvos no navegador e reiniciar o jogo do zero. Essa ação não pode ser desfeita.',
        confirmLabel: 'Apagar Save',
        onConfirm: async () => {
          await this.eraseCurrentRomSave({ reason: 'manual' });
        }
      });
    });

    document.getElementById('route-search').addEventListener('input', (e) => {
      this.routeSearch = e.target.value.toLowerCase();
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
        this.renderRightPanel();
      });
    });
  }

  updateFastForwardUi(speed) {
    const btn = document.getElementById('ff-toggle-btn');
    const hud = document.getElementById('ff-hud-badge');
    const select = document.getElementById('ff-speed-select');

    if (speed > 1 && select) {
      select.value = String(speed);
    }

    if (btn) {
      btn.textContent = speed > 1 ? `FF: ${speed}x` : 'FF: 1x';
      btn.classList.toggle('active', speed > 1);
    }

    if (hud) {
      if (speed > 1) {
        hud.textContent = `FF ${speed}x`;
        hud.classList.remove('hidden');
      } else {
        hud.classList.add('hidden');
      }
    }
  }

  updateVolumeUi(volume, muted) {
    const effective = muted ? 0 : Math.max(0, Math.min(1, Number(volume) || 0));
    const pct = Math.round(effective * 100);

    const slider = document.getElementById('volume-slider');
    const label = document.getElementById('volume-value');
    const muteBtn = document.getElementById('volume-mute-btn');
    const iconOn = document.getElementById('volume-icon-on');
    const iconOff = document.getElementById('volume-icon-off');

    if (slider) {
      slider.value = String(pct);
      slider.style.background = `linear-gradient(90deg, var(--emerald) ${pct}%, rgba(139, 132, 232, 0.28) ${pct}%)`;
    }
    if (label) label.textContent = `${pct}%`;
    if (muteBtn) muteBtn.classList.toggle('muted', pct === 0);
    if (iconOn) iconOn.classList.toggle('hidden', pct === 0);
    if (iconOff) iconOff.classList.toggle('hidden', pct > 0);
  }

  renderKeymapModal() {
    const grid = document.getElementById('keymap-grid');
    if (!grid) return;

    const activeBridge = this.getActiveBridge();
    const buttonList = this.getActiveButtonList();

    const codeCounts = {};
    for (const item of buttonList) {
      const c = activeBridge.keymap[item.id]?.code;
      if (c) codeCounts[c] = (codeCounts[c] || 0) + 1;
    }

    grid.innerHTML = buttonList.map((item) => {
      const mapping = activeBridge.keymap[item.id];
      const isListening = this.listeningButtonId === item.id;
      const isConflict = !isListening && mapping?.code && codeCounts[mapping.code] > 1;
      const btnText = isListening ? 'Pressione...' : (mapping?.label || '-');

      return `
        <div class="keymap-item">
          <span class="keymap-btn-name">${escapeHtml(item.name)}</span>
          <button
            type="button"
            class="keymap-bind-btn ${isListening ? 'listening' : ''} ${isConflict ? 'conflict' : ''}"
            data-remap-btn="${item.id}"
            title="${isConflict ? 'Atenção: tecla duplicada em outro botão.' : 'Clique para alterar a tecla'}"
          >
            ${escapeHtml(btnText)}
          </button>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('[data-remap-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.listeningButtonId = btn.dataset.remapBtn;
        activeBridge.isRemapping = true;
        this.renderKeymapModal();
      });
    });
  }

  onNdsRomReady(info) {
    this.ndsRomLoaded = true;
    document.getElementById('nds-rom-overlay')?.classList.add('hidden');
    this.updateRoutePanelVisibility(true, true);

    const powerLed = document.getElementById('nds-power-led');
    if (powerLed) powerLed.classList.add('active');

    const romTitle = info.romHeader?.gameName || info.romName.replace(/\.nds$/i, '');
    const statusPill = document.getElementById('rom-status-pill');
    const sourceCaption = document.getElementById('rom-source-caption');
    if (statusPill) statusPill.textContent = romTitle;
    if (sourceCaption) {
      if (info.randomizerResult?.applied) {
        sourceCaption.textContent = `Randomizer · ${info.randomizerResult.seed}`;
        sourceCaption.classList.remove('hidden');
      } else if (this.room?.randomizer?.enabled) {
        sourceCaption.textContent = `Seed · ${this.room.randomizer.seed}`;
        sourceCaption.classList.remove('hidden');
      } else {
        sourceCaption.textContent = '';
        sourceCaption.classList.add('hidden');
      }
    }

    if (info.randomizerResult?.applied) {
      const ndsParts = [];
      if (info.randomizerResult.routesPatched > 0) ndsParts.push(`${info.randomizerResult.routesPatched} rotas`);
      if (info.randomizerResult.trainersPatched > 0) ndsParts.push(`${info.randomizerResult.trainersPatched} treinadores`);
      this.showToast(
        `Randomizer ativo — ${ndsParts.join(' e ')} alterados.`,
        'info'
      );
    } else if (this.room?.randomizer?.enabled) {
      this.showToast(
        `${romTitle} pronto para jogar.`,
        'info'
      );
    } else {
      this.showToast(`${romTitle} pronto para jogar.`, 'info');
    }
    this.applyShader(this.activeShaderId, { persist: false });
    this.ndsBridge.canvas?.focus();

    this.socket.send({
      type: 'ROM_LOADED',
      romHash: info.romHash,
      romTitle
    });

    this.renderRouteMonitor();
    this.renderRightPanel();
  }

  onRomReady(info) {
    this.romLoaded = true;
    document.getElementById('rom-overlay').classList.add('hidden');
    this.updateRoutePanelVisibility(true, true);

    const powerLed = document.getElementById('power-led');
    if (powerLed) powerLed.classList.toggle('active', info.mode === 'WASM');

    const statusPill = document.getElementById('rom-status-pill');
    const sourceCaption = document.getElementById('rom-source-caption');
    let romTitle = info.romName.replace(/\.gba$/i, '');

    if (this.romCatalog) {
      this.romCatalog.dispose();
      this.romCatalog = null;
    }

    if (info.romBytes && info.romBytes.length >= 192) {
      try {
        this.romCatalog = new Gen3RomCatalog(info.romBytes);
        if (info.randomizerResult?.starterIds?.length === 3) {
          this.romCatalog.setStarterOverrides(info.randomizerResult.starterIds);
        }
        this.monitor.setRomCatalog(this.romCatalog);
        const summary = this.romCatalog.getSummary();
        romTitle = summary.gameName || romTitle;
        this.monitor.setGameVersion(summary.gameVersion);
        this.coopOverlay.setGameVersion(summary.gameVersion);

        if (statusPill) statusPill.textContent = romTitle;
        if (sourceCaption) {
          sourceCaption.textContent = '';
          sourceCaption.classList.add('hidden');
        }
      } catch {
        this.romCatalog = null;
        this.monitor.setRomCatalog(null);
        if (statusPill) statusPill.textContent = romTitle;
        if (sourceCaption) {
          sourceCaption.textContent = '';
          sourceCaption.classList.add('hidden');
        }
      }
    } else {
      this.romCatalog = null;
      this.monitor.setRomCatalog(null);
      if (statusPill) statusPill.textContent = romTitle;
      if (sourceCaption) {
        sourceCaption.textContent = '';
        sourceCaption.classList.add('hidden');
      }
    }

    if (info.randomizerResult?.applied) {
      if (sourceCaption) {
        sourceCaption.textContent = `Randomizer · ${info.randomizerResult.seed}`;
        sourceCaption.classList.remove('hidden');
      }
      const gbaParts = [];
      if (info.randomizerResult.routesPatched > 0) gbaParts.push(`${info.randomizerResult.routesPatched} rotas`);
      if (info.randomizerResult.trainersPatched > 0) gbaParts.push(`${info.randomizerResult.trainersPatched} treinadores`);
      if (info.randomizerResult.startersPatched > 0) gbaParts.push('3 iniciais');
      const missingParts = [];
      if (this.room?.randomizer?.wildEncounters !== false && info.randomizerResult.routesPatched === 0) missingParts.push('selvagens');
      if (this.room?.randomizer?.trainers !== false && info.randomizerResult.trainersPatched === 0) missingParts.push('treinadores');
      if (this.room?.randomizer?.starters !== false && info.randomizerResult.startersPatched === 0) missingParts.push('iniciais');
      const missingNote = missingParts.length ? ` (${missingParts.join(', ')} não encontrados nesta versão)` : '';
      this.showToast(
        `Randomizer ativo — ${gbaParts.join(', ')} alterados${missingNote}.`,
        missingParts.length ? 'warning' : 'info'
      );
    } else if (this.room?.randomizer?.enabled && info.randomizerResult && !info.randomizerResult.applied) {
      if (sourceCaption) {
        sourceCaption.textContent = '';
        sourceCaption.classList.add('hidden');
      }
      this.showToast(
        `Aviso: não foi possível randomizar esta ROM GBA (${info.randomizerResult.reason || 'versão incompatível'}).`,
        'warning'
      );
    } else {
      this.showToast(`${romTitle} pronto para jogar.`, 'info');
    }
    this.applyShader(this.activeShaderId, { persist: false });
    this.bridge.canvas?.focus();
    this.socket.send({
      type: 'ROM_LOADED',
      romHash: info.romHash,
      romTitle
    });

    this.renderRouteMonitor();
    this.renderRightPanel();
  }

  updateConnBadge(ok) {
    const el = document.getElementById('conn-status');
    if (!el) return;
    el.className = `conn-indicator ${ok ? 'conn-online' : 'conn-offline'}`;
    const label = el.querySelector('.conn-label');
    if (label) label.textContent = ok ? 'Online' : 'Reconectando...';
  }

  syncPartyIfChanged(party) {
    const compact = party.map((m) => ({
      pid: m.pid,
      speciesId: m.speciesId,
      speciesName: m.speciesName,
      nickname: m.nickname,
      routeId: m.routeId,
      level: m.level,
      hp: m.hp,
      maxHp: m.maxHp
    }));
    const badges = this.monitor.readBadgeCount();
    const sig = JSON.stringify({ compact, badges });
    if (sig !== this.lastPartySignature) {
      this.lastPartySignature = sig;
      this.socket.send({
        type: 'RAM_SYNC',
        party: compact,
        badges
      });
    }
  }

  pollCoopPose() {
    if (this.isNdsMode() || !this.romLoaded || !this.room || !this.bridge.isReady() || document.hidden) return;
    // Em WASM, aguarda pollRam localizar a IWRAM antes de ler pose para evitar scans extras
    if (this.bridge.mode === 'WASM' && this.bridge.cachedIwramBase === null) return;

    const hasOtherPlayers = (this.room.players?.length || 0) > 1;
    const now = Date.now();
    // Quando jogando sozinho na sala, reduz leitura de posição para 2Hz (economia total de CPU)
    if (!hasOtherPlayers && now - this.lastSoloPosePollAt < 500) return;
    this.lastSoloPosePollAt = now;

    const pose = this.monitor.readPlayerPose();
    if (!pose) return;

    this.localPose = pose;
    this.coopOverlay.setLocalPose(pose);

    if (pose.routeId !== null && pose.routeId !== undefined && pose.routeId !== this.currentRouteId) {
      this.currentRouteId = pose.routeId;
      this.renderRouteMonitor();
    }

    if (hasOtherPlayers) {
      const badges = this.cachedBadges || 0;
      const sig = `${pose.mapGroup}:${pose.mapNum}:${pose.x}:${pose.y}:${pose.facing}:${pose.moving ? 1 : 0}:${pose.inBattle ? 1 : 0}:${pose.gender}:${badges}`;
      if (sig !== this.lastPoseSignature || now - this.lastPoseSentAt > 2500) {
        this.lastPoseSignature = sig;
        this.lastPoseSentAt = now;
        this.socket.send({
          type: 'PLAYER_POS',
          pose,
          badges
        });
      }
    }

    if (this.partnerStates.size > 0) {
      this.updateCoopHudStatus();
    }
  }

  handlePartnerPos(msg) {
    if (!msg?.playerId || !msg.pose) return;
    const prev = this.partnerStates.get(msg.playerId);
    const routeOrBattleChanged =
      !prev ||
      prev.pose.routeId !== msg.pose.routeId ||
      prev.pose.mapGroup !== msg.pose.mapGroup ||
      prev.pose.mapNum !== msg.pose.mapNum ||
      prev.pose.inBattle !== msg.pose.inBattle;

    this.partnerStates.set(msg.playerId, {
      id: msg.playerId,
      name: msg.playerName || 'Parceiro',
      pose: msg.pose,
      badges: msg.badges ?? 0,
      updatedAt: Date.now()
    });

    this.coopOverlay.upsertPartnerPose(msg.playerId, msg.playerName, msg.pose);
    this.updateCoopHudStatus();

    if (routeOrBattleChanged && this.activeRightTab === 'teams') {
      this.renderRightPanel();
    }
  }

  handlePartnerLeft(msg) {
    if (!msg?.playerId) return;
    this.partnerStates.delete(msg.playerId);
    this.coopOverlay.removePartner(msg.playerId);
    this.updateCoopHudStatus();
    if (this.activeRightTab === 'teams') {
      this.renderRightPanel();
    }
  }

  updateCoopHudStatus() {
    const hud = document.getElementById('coop-hud-status');
    if (!hud) return;

    const now = Date.now();
    let activeSameMap = null;
    let activeElsewhere = null;

    for (const [id, p] of this.partnerStates.entries()) {
      if (now - p.updatedAt > 15000) {
        this.partnerStates.delete(id);
        continue;
      }
      const sameMap =
        this.localPose &&
        this.localPose.mapGroup === p.pose.mapGroup &&
        this.localPose.mapNum === p.pose.mapNum;
      if (sameMap) {
        activeSameMap = p;
        break;
      }
      if (!activeElsewhere) activeElsewhere = p;
    }

    if (activeSameMap) {
      hud.textContent = activeSameMap.pose.inBattle
        ? `${activeSameMap.name} em batalha aqui`
        : `${activeSameMap.name} no mesmo mapa`;
      hud.classList.remove('hidden');
    } else if (activeElsewhere) {
      const routeName = this.getRouteNameById(activeElsewhere.pose.routeId);
      hud.textContent = `${activeElsewhere.name} · ${routeName}`;
      hud.classList.remove('hidden');
    } else {
      hud.classList.add('hidden');
    }
  }

  pollRam() {
    if (this.isNdsMode() || !this.romLoaded || !this.room || !this.bridge.isReady() || document.hidden) return;
    if (this.bridge.detectedLayout?.version && this.bridge.detectedLayout.version !== this.monitor.gameVersion) {
      this.monitor.setGameVersion(this.bridge.detectedLayout.version);
      this.coopOverlay.setGameVersion(this.bridge.detectedLayout.version);
    }
    const routeNameMap = this.getRouteNameMap(this.getActiveGameVersion());

    const state = this.monitor.tick(this.room.rules, {
      onViolation: (detail) => {
        this.socket.send({ type: 'RULE_VIOLATION', detail });
      },
      onNewCapture: (mon) => {
        this.socket.send({
          type: 'ROUTE_ENCOUNTER',
          routeId: mon.routeId,
          routeName: routeNameMap.get(mon.routeId) || `Rota #${mon.routeId}`,
          status: 'CAPTURED',
          pokemon: mon
        });
      },
      onNicknameChanged: (mon) => {
        this.socket.send({
          type: 'NICKNAME_SET',
          routeId: mon.routeId,
          pid: mon.pid,
          nickname: mon.nickname
        });
      },
      onPokemonFainted: (mon) => {
        this.socket.send({
          type: 'POKEMON_FAINTED',
          routeId: mon.routeId,
          pid: mon.pid,
          speciesName: mon.speciesName,
          nickname: mon.nickname
        });
      },
      onPokemonReleased: (meta) => {
        this.socket.send({
          type: 'POKEMON_RELEASED',
          routeId: meta.routeId,
          speciesName: meta.speciesName,
          nickname: meta.nickname
        });
      },
      onBattleDefeat: (info) => {
        const routeName = routeNameMap.get(info.currentRouteId) || '';
        this.socket.send({
          type: 'BATTLE_DEFEAT',
          routeName
        });
        if (this.room?.rules?.resetSaveOnDefeat) {
          this.handleAutomaticBattleDefeatReset();
        }
      }
    });

    if (state) {
      if (state.currentRouteId !== null && state.currentRouteId !== undefined && state.currentRouteId !== this.currentRouteId) {
        this.currentRouteId = state.currentRouteId;
        this.renderRouteMonitor();
      }
      if (this.bridge.mode === 'WASM') {
        this.cachedBadges = this.monitor.readBadgeCount();
        this.syncPartyIfChanged(state.party);
      }
    }
  }

  handleRoomState(room, evt) {
    const roomChanged = this.lastRoomId !== room.id;
    this.room = room;
    this.lastRoomId = room.id;

    const roomConsole = room.console || (isNdsGameVersion(room.gameVersion) ? 'nds' : 'gba');
    const consoleChanged = this.activeConsole !== roomConsole;
    this.applyConsoleMode(roomConsole);

    if (roomConsole === 'gba') {
      this.bridge.preferredGameVersion = room.gameVersion;
      const targetVersion = this.romCatalog?.header?.gameVersion || this.bridge.detectedLayout?.version || room.gameVersion;
      this.monitor.setGameVersion(targetVersion);
      this.coopOverlay.setGameVersion(targetVersion);
    }

    const me = this.getMe();
    if (roomChanged || consoleChanged) {
      this.lastPartySignature = '';
      this.lastPoseSignature = '';
      this.partnerStates.clear();
      this.coopOverlay.clearPartners();
      this.monitor.resetTracking();
      if (roomConsole === 'nds') {
        this.updateRoutePanelVisibility(this.ndsRomLoaded, this.ndsRomLoaded);
        if (this.ndsBridge.isReady() && me && !me.romHash) {
          this.socket.send({
            type: 'ROM_LOADED',
            romHash: this.ndsBridge.romHash || 'loaded',
            romTitle: this.ndsBridge.romHeader?.gameName || this.ndsBridge.romName
          });
        }
      } else {
        this.updateRoutePanelVisibility(this.romLoaded, this.romLoaded);
        if (this.bridge.isReady() && me && !me.romHash) {
          this.socket.send({
            type: 'ROM_LOADED',
            romHash: this.bridge.romHash || 'loaded',
            romTitle: this.romCatalog?.header?.gameName || this.bridge.romName
          });
        }
      }
    }

    const isCoop = this.isRoomCoop();
    const consoleLabel = roomConsole === 'nds' ? 'DS' : 'GBA';
    const gameLabel = GAME_VERSION_LABELS[room.gameVersion] || room.gameVersion;
    const fixedCode = room.roomCode || room.displayName || room.id;
    if (fixedCode && !/^[0-9a-f]{16}$/i.test(fixedCode)) {
      localStorage.setItem('sl_last_room', fixedCode);
      this.socket.lastJoinPayload = {
        type: 'JOIN_ROOM',
        mode: 'join',
        playerId: this.playerId,
        playerName: me?.name || localStorage.getItem('sl_player_name') || 'Treinador',
        roomId: fixedCode,
        password: this.lastRoomJoinPassword || ''
      };
    }

    if (this.pendingLobbySubmit) {
      this.pendingLobbySubmit = false;
      this.pendingEnterRoomCode = '';
      this.setLobbyError('');
      document.getElementById('lobby-modal')?.classList.add('hidden');
      if (evt?.kind === 'ROOM_UPDATED') {
        this.showToast('Alterações da sala salvas.', 'info');
      }
    }

    document.getElementById('close-lobby-btn')?.classList.remove('hidden');
    const editTabBtn = document.querySelector('#lobby-mode-tabs .lobby-mode-btn[data-lobby-mode="edit"]');
    if (editTabBtn) {
      editTabBtn.disabled = false;
      editTabBtn.title = '';
    }
    if (this.lobbyMode === 'edit' && !document.getElementById('lobby-modal')?.classList.contains('hidden')) {
      this.populateEditRoomForm();
    } else if (this.lobbyMode === 'my-rooms') {
      this.renderMyRoomsList();
    }

    document.getElementById('header-room-title').textContent = fixedCode;
    document.getElementById('header-format-badge').textContent = `${room.formatMeta.label} (${consoleLabel} · ${gameLabel})`;
    this.updateRandomizerUiNotes();

    const teamBadge = document.getElementById('header-team-badge');
    const teamSep = document.getElementById('header-team-sep');
    if (isCoop || !me || !me.team) {
      teamBadge?.classList.add('hidden');
      teamSep?.classList.add('hidden');
    } else {
      teamBadge.textContent = `Time ${me.team} · ${me.name}`;
      teamBadge.classList.remove('hidden');
      teamSep?.classList.remove('hidden');
    }

    const rightGroupTab = document.getElementById('right-tab-group-btn');
    if (rightGroupTab) {
      rightGroupTab.textContent = isCoop ? 'Co-op' : 'Times';
    }

    const nextRandSig = JSON.stringify(normalizeRandomizerConfig(room.randomizer));
    const randChanged = Boolean(this._lastRandomizerSig && this._lastRandomizerSig !== nextRandSig && !roomChanged);
    this._lastRandomizerSig = nextRandSig;
    if (randChanged) {
      this._gen5RandRoutesCache = { key: '', routes: null };
      if ((evt?.kind === 'RANDOMIZER_UPDATED' || evt?.kind === 'ROOM_UPDATED') && (this.romLoaded || this.ndsRomLoaded)) {
        this.showToast('Randomizer atualizado. Recarregue a ROM para aplicar a nova configuração.', 'info');
      }
    }

    if (evt?.type === 'VIOLATION_ALERT') {
      this.showToast(`Alerta · ${evt.player}: ${evt.detail}`, 'danger');
    } else if (evt?.type === 'BATTLE_DEFEAT_ALERT' && evt.playerId !== this.playerId) {
      this.showToast(
        `${evt.playerName} perdeu a batalha!${evt.resetSave ? ' Save resetado automaticamente.' : ''}`,
        'danger'
      );
    }

    this.renderRouteMonitor();
    this.renderRightPanel();
  }

  openConfirmModal({ title, message, confirmLabel = 'Confirmar', onConfirm }) {
    const modal = document.getElementById('confirm-modal');
    if (!modal) return;
    const titleEl = document.getElementById('confirm-modal-title');
    const msgEl = document.getElementById('confirm-modal-message');
    const acceptEl = document.getElementById('confirm-accept-btn');
    if (titleEl) titleEl.textContent = title || 'Confirmar ação?';
    if (msgEl) msgEl.textContent = message || '';
    if (acceptEl) acceptEl.textContent = confirmLabel;
    this._confirmCallback = onConfirm || null;
    modal.classList.remove('hidden');
  }

  closeConfirmModal() {
    this._confirmCallback = null;
    document.getElementById('confirm-modal')?.classList.add('hidden');
    this.getActiveBridge()?.canvas?.focus();
  }

  async eraseCurrentRomSave({ reason = 'manual' } = {}) {
    try {
      if (this.isNdsMode()) {
        const randCfg = normalizeRandomizerConfig(this.room?.randomizer);
        const shouldRandomize = Boolean(randCfg.enabled && (randCfg.wildEncounters || randCfg.trainers));
        const res = await this.ndsBridge.eraseSaveData({
          reloadRom: Boolean(this.ndsBridge._lastRomFile),
          loadOptions: shouldRandomize
            ? {
                onRomBufferReady: (romView) => {
                  randomizeNdsRom(romView, randCfg, { inPlace: true });
                }
              }
            : {}
        });
        const msg =
          reason === 'defeat'
            ? 'Derrota em batalha! Save apagado e jogo reiniciado automaticamente.'
            : res.reloaded
              ? 'Save da ROM apagado e jogo reiniciado do zero.'
              : 'Dados de save do Nintendo DS apagados.';
        this.showToast(msg, reason === 'defeat' ? 'danger' : 'info');
        return true;
      }

      this.monitor.resetTracking();
      this.lastPartySignature = '';
      let nextRomBytes = null;
      if (this.bridge._lastRomFile) {
        const randCfg = normalizeRandomizerConfig(this.room?.randomizer);
        const rawBytes = new Uint8Array(await this.bridge._lastRomFile.arrayBuffer());
        if (randCfg.enabled && (randCfg.wildEncounters || randCfg.trainers || randCfg.starters)) {
          const randRes = randomizeGbaRom(rawBytes, randCfg);
          nextRomBytes = randRes.applied ? randRes.romBytes : rawBytes;
        } else {
          nextRomBytes = rawBytes;
        }
      }

      const res = await this.bridge.eraseSaveData({
        reloadRom: Boolean(this.bridge._lastRomFile),
        romBytesOverride: nextRomBytes
      });
      this.monitor.resetTracking();
      const msg =
        reason === 'defeat'
          ? 'Derrota em batalha! Save apagado e jogo reiniciado automaticamente.'
          : res.reloaded
            ? 'Save da ROM apagado e jogo reiniciado do zero.'
            : 'Dados de save do GBA apagados.';
      this.showToast(msg, reason === 'defeat' ? 'danger' : 'info');
      return true;
    } catch (err) {
      this.showToast(err?.message || 'Não foi possível apagar o save da ROM.', 'danger');
      return false;
    }
  }

  async handleAutomaticBattleDefeatReset() {
    if (this._isResettingSaveOnDefeat) return;
    this._isResettingSaveOnDefeat = true;
    try {
      await this.eraseCurrentRomSave({ reason: 'defeat' });
    } finally {
      setTimeout(() => {
        this._isResettingSaveOnDefeat = false;
      }, 2500);
    }
  }

  handleEnforceNickname(cmd) {
    this.monitor.injectSyncedNickname(cmd.routeId, cmd.pid, cmd.nickname);
    this.showToast(`Apelido sincronizado com o Soul Link: "${cmd.nickname}".`, 'info');
  }

  handleMandatoryRelease(cmd) {
    if (cmd.autoRelease) {
      if (!this.isNdsMode() && this.bridge.isReady()) {
        const me = this.getMe();
        const targetPid = cmd.originPlayerId && me?.id === cmd.originPlayerId ? cmd.pid : null;
        const result = this.monitor.releasePokemon(cmd.routeId, targetPid);
        if (result.released) {
          const where = result.location === 'PC' ? 'Box' : 'Equipe';
          this.showToast(
            `Release automático (${cmd.routeName}): ${result.pokemon.nickname || result.pokemon.speciesName} foi liberado (${where}).`,
            'danger'
          );
          return;
        }
        if (result.reason === 'LAST_PARTY_MON') {
          this.showToast(
            `Release automático (${cmd.routeName}): ${result.pokemon.nickname || result.pokemon.speciesName} é o único Pokémon da equipe. Capture ou retire outro para liberá-lo manualmente.`,
            'danger'
          );
          return;
        }
      }

      this.showToast(
        `Release automático (${cmd.routeName}): ${cmd.victimName} de ${cmd.causedBy} foi nocauteado. Vínculo liberado automaticamente para você e a dupla.`,
        'danger'
      );
      return;
    }

    this.showToast(
      `Morte no Soul Link (${cmd.routeName}): ${cmd.victimName} de ${cmd.causedBy} foi nocauteado. Faça o Release do Pokémon vinculado.`,
      'danger'
    );
  }

  getRouteEncounterData(route) {
    if (!this.isNdsMode() && this.romCatalog) {
      return this.romCatalog.getRouteEncounters(route.id);
    }

    const starters =
      Array.isArray(route.starters) && route.starters.length > 0
        ? route.starters.map((id) => ({
            speciesId: id,
            name: this.getActiveSpeciesName(id),
            minLevel: 5,
            maxLevel: 5,
            chance: null
          }))
        : [];

    if (route.encounters && route.encounters.length > 0) {
      const equalPct = Math.round(100 / route.encounters.length);
      return {
        source: route.category === 'Inicial' ? 'STARTER' : 'FALLBACK',
        methods: {
          land: route.encounters.map((id) => ({
            speciesId: id,
            name: this.getActiveSpeciesName(id),
            minLevel: route.category === 'Inicial' ? 5 : null,
            maxLevel: route.category === 'Inicial' ? 5 : null,
            chance: route.category === 'Inicial' ? null : equalPct
          })),
          water: [],
          rockSmash: [],
          fishingOld: [],
          fishingGood: [],
          fishingSuper: []
        },
        starters
      };
    }

    return {
      source: 'NONE',
      methods: { land: [], water: [], rockSmash: [], fishingOld: [], fishingGood: [], fishingSuper: [] },
      starters
    };
  }

  renderEncounterRow(entry) {
    const spName = escapeHtml(entry.name || this.getActiveSpeciesName(entry.speciesId));
    const spriteImg = this.renderSpriteImg(entry.speciesId, entry.name, 'encounter-sprite', spName);
    let levelText = '';
    if (entry.minLevel && entry.maxLevel) {
      levelText = entry.minLevel === entry.maxLevel ? `Lv.${entry.minLevel}` : `Lv.${entry.minLevel}–${entry.maxLevel}`;
    }
    const chanceVal = typeof entry.chance === 'number' ? entry.chance : null;
    const barScale = chanceVal !== null ? Math.max(0.06, Math.min(1, chanceVal / 100)) : 1;

    return `
      <div class="encounter-row">
        ${spriteImg}
        <div class="encounter-main">
          <div class="encounter-name-line">
            <span class="encounter-species">${spName}</span>
            ${levelText ? `<span class="encounter-level">${levelText}</span>` : ''}
          </div>
          ${
            chanceVal !== null
              ? `<div class="encounter-bar-track"><div class="encounter-bar-fill" style="transform:scaleX(${barScale.toFixed(2)})"></div></div>`
              : ''
          }
        </div>
        <span class="encounter-chance">${chanceVal !== null ? `${chanceVal}%` : 'Inicial'}</span>
      </div>
    `;
  }

  renderRouteEncountersSection(route, record = null, me = null) {
    const data = this.getRouteEncounterData(route);
    const { methods, source } = data;
    const starters = Array.isArray(data.starters) ? data.starters : [];
    const hasFishing =
      methods.fishingOld.length > 0 || methods.fishingGood.length > 0 || methods.fishingSuper.length > 0;

    const availableTabs = [];
    if (methods.land.length > 0) availableTabs.push({ key: 'land', label: source === 'STARTER' ? 'Iniciais' : 'Grama' });
    if (methods.water.length > 0) availableTabs.push({ key: 'water', label: 'Água' });
    if (hasFishing) availableTabs.push({ key: 'fishing', label: 'Pesca' });
    if (methods.rockSmash.length > 0) availableTabs.push({ key: 'rockSmash', label: 'Rock Smash' });

    if (availableTabs.length === 0 && starters.length === 0) return '';

    const hideStarters = this.shouldHideStarterSpoilers(route, record, me);
    const hideWild = source === 'STARTER' ? hideStarters : this.shouldHideRouteSpoilers(route, record, me);

    const startersHtml =
      starters.length > 0
        ? hideStarters
          ? `
      <div class="rom-encounters-section">
        <div class="encounters-header-row">
          <span class="encounters-title">Iniciais</span>
          <span class="encounters-origin">Randomizer</span>
        </div>
        <div class="encounters-spoiler-note">Oculto até você escolher o inicial nesta rota.</div>
      </div>
    `
          : `
      <div class="rom-encounters-section">
        <div class="encounters-header-row">
          <span class="encounters-title">Iniciais</span>
          <span class="encounters-origin">Escolha inicial</span>
        </div>
        <div class="encounter-list">${starters.map((e) => this.renderEncounterRow(e)).join('')}</div>
      </div>
    `
        : '';

    if (availableTabs.length === 0) return startersHtml;

    if (hideWild) {
      const labelTitle = source === 'STARTER' ? 'Iniciais' : 'Espécies da Rota';
      const noteText =
        source === 'STARTER'
          ? 'Oculto até você escolher o inicial nesta rota.'
          : 'Oculto até o encontro desta rota ser concluído.';
      return `
        ${startersHtml}
        <div class="rom-encounters-section">
          <div class="encounters-header-row">
            <span class="encounters-title">${labelTitle}</span>
            <span class="encounters-origin">Randomizer</span>
          </div>
          <div class="encounters-spoiler-note">${noteText}</div>
        </div>
      `;
    }

    const storedTab = this.routeMethodTabs.get(route.id);
    const activeTab = availableTabs.some((t) => t.key === storedTab) ? storedTab : availableTabs[0].key;

    let rowsHtml = '';
    if (activeTab === 'fishing') {
      const rodSections = [
        { label: 'Old Rod', list: methods.fishingOld },
        { label: 'Good Rod', list: methods.fishingGood },
        { label: 'Super Rod', list: methods.fishingSuper }
      ].filter((s) => s.list.length > 0);

      rowsHtml = rodSections
        .map(
          (sec) => `
            <div class="encounter-subhead">${sec.label}</div>
            ${sec.list.map((e) => this.renderEncounterRow(e)).join('')}
          `
        )
        .join('');
    } else {
      rowsHtml = (methods[activeTab] || []).map((e) => this.renderEncounterRow(e)).join('');
    }

    const originText = source === 'ROM' ? 'Extraído da ROM' : source === 'STARTER' ? 'Escolha inicial' : 'Base local';

    const tabsHtml =
      availableTabs.length > 1
        ? `<div class="method-tabs" role="tablist">
            ${availableTabs
              .map(
                (tab) => `
                  <button
                    type="button"
                    class="method-tab-btn ${tab.key === activeTab ? 'active' : ''}"
                    data-route-method="${route.id}:${tab.key}"
                  >${tab.label}</button>
                `
              )
              .join('')}
          </div>`
        : '';

    return `
      ${startersHtml}
      <div class="rom-encounters-section">
        <div class="encounters-header-row">
          <span class="encounters-title">Espécies da Rota</span>
          <span class="encounters-origin">${originText}</span>
        </div>
        ${tabsHtml}
        <div class="encounter-list">${rowsHtml}</div>
      </div>
    `;
  }

  renderDsRouteEncountersStrip(route, canSelect = false, record = null, me = null) {
    if (!route?.encounters || route.encounters.length === 0) return '';
    const isStarter = route.category === 'Inicial';
    if (this.shouldHideRouteSpoilers(route, record, me)) {
      const note = isStarter
        ? 'Oculto até você registrar o inicial.'
        : 'Oculto até o encontro desta rota ser concluído.';
      return `
        <div class="ds-encounters-strip ds-encounters-hidden">
          <div class="ds-encounters-label">${isStarter ? 'Iniciais' : 'Espécies da rota'}</div>
          <div class="encounters-spoiler-note">${note}</div>
        </div>
      `;
    }

    const chips = route.encounters
      .map((id) => {
        const name = getGen5SpeciesName(id);
        const spriteImg = this.renderSpriteImg(id, name, 'ds-enc-sprite', '');
        if (canSelect) {
          return `
            <button
              type="button"
              class="ds-enc-chip"
              data-ds-pick="${route.id}:${id}"
              title="Selecionar ${escapeHtml(name)} para captura"
            >
              ${spriteImg}
              <span>${escapeHtml(name)}</span>
            </button>
          `;
        }
        return `
          <span class="ds-enc-chip ds-enc-chip-static">
            ${spriteImg}
            <span>${escapeHtml(name)}</span>
          </span>
        `;
      })
      .join('');

    return `
      <div class="ds-encounters-strip" aria-label="Espécies de ${escapeHtml(route.name)}">
        <div class="ds-encounters-label">${isStarter ? 'Iniciais' : 'Espécies da rota'}</div>
        <div class="ds-encounters-chips">${chips}</div>
      </div>
    `;
  }

  renderDsRouteActions(route, record, me) {
    if (!this.isNdsMode() || !me) return '';
    const status = record?.linkStatus || 'AVAILABLE';
    const myEntry = record?.members?.[me.id] || null;

    if (!myEntry && (status === 'AVAILABLE' || status === 'PARTIAL')) {
      if (!this._gen5SpeciesListCache) {
        this._gen5SpeciesListCache = getGen5SpeciesList();
      }
      const hideSpoilers = this.shouldHideRouteSpoilers(route, record, me);
      let optionsHtml = '';
      if (hideSpoilers) {
        optionsHtml = `<option value="" selected>Selecione o Pokémon capturado...</option><optgroup label="Espécies">${this._gen5SpeciesListCache
          .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
          .join('')}</optgroup>`;
      } else {
        const routeSpecies = (route.encounters || []).map((id) => ({
          id,
          name: getGen5SpeciesName(id)
        }));
        const routeIds = new Set(routeSpecies.map((s) => s.id));
        const otherSpecies = this._gen5SpeciesListCache.filter((s) => !routeIds.has(s.id));

        const routeOpts = routeSpecies.length
          ? `<optgroup label="Nativos desta rota">${routeSpecies
              .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
              .join('')}</optgroup>`
          : '';
        const otherOpts = `<optgroup label="Outras espécies">${otherSpecies
          .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
          .join('')}</optgroup>`;
        optionsHtml = `${routeOpts}${otherOpts}`;
      }

      return `
        <div class="ds-route-actions" data-ds-route="${route.id}">
          <input
            type="search"
            class="ds-species-search"
            placeholder="Buscar espécie (ex: Zorua, Axew)..."
            data-ds-species-search="${route.id}"
            aria-label="Filtrar espécie para ${escapeHtml(route.name)}"
          />
          <div class="ds-capture-row">
            <select data-ds-species="${route.id}" aria-label="Espécie capturada em ${escapeHtml(route.name)}">
              ${optionsHtml}
            </select>
            <input type="text" maxlength="12" placeholder="Apelido" data-ds-nick="${route.id}" aria-label="Apelido opcional" />
          </div>
          <div class="ds-action-buttons">
            <button type="button" class="btn-xs btn-xs-emerald" data-ds-capture="${route.id}">Capturar</button>
            <button type="button" class="btn-xs btn-xs-danger" data-ds-fail="${route.id}">Falhou</button>
          </div>
        </div>
      `;
    }

    if (myEntry?.status === 'CAPTURED' && (status === 'LINKED' || status === 'PARTIAL')) {
      const currentNick = record?.syncedNickname || myEntry.pokemon?.nickname || myEntry.pokemon?.speciesName || '';
      return `
        <div class="ds-route-actions">
          <div class="ds-rename-row">
            <input
              type="text"
              maxlength="12"
              value="${escapeHtml(currentNick)}"
              placeholder="Apelido"
              data-ds-rename-input="${route.id}"
              aria-label="Apelido sincronizado em ${escapeHtml(route.name)}"
            />
            <button type="button" class="btn-xs" data-ds-rename="${route.id}">Apelido</button>
          </div>
          <div class="ds-action-buttons">
            <button type="button" class="btn-xs btn-xs-danger" data-ds-faint="${route.id}">Marcar Morte</button>
          </div>
        </div>
      `;
    }

    if (status === 'DEAD_PENDING_RELEASE' && myEntry?.status === 'CAPTURED' && !myEntry.released) {
      return `
        <div class="ds-route-actions">
          <div class="ds-action-buttons">
            <button type="button" class="btn-xs btn-xs-danger" data-ds-release="${route.id}">Confirmar Release</button>
          </div>
        </div>
      `;
    }

    return '';
  }

  renderRouteMonitor() {
    const container = document.getElementById('routes-list');
    const isNds = this.isNdsMode();
    if (!this.room || (isNds ? !this.ndsRomLoaded : !this.romLoaded)) return;

    const isCoop = this.isRoomCoop();
    const me = this.getMe();
    const myTeam = !isCoop ? (me?.team || this.room.formatMeta?.teams?.[0] || 'A') : null;
    const teamRoutes = this.getActiveRouteBag();
    const allRoutes = this.getActiveRoutesList(this.getActiveGameVersion());

    let availableCount = 0;
    let linkedCount = 0;
    let deadCount = 0;

    const leadMon = !isNds ? (me?.party?.[0] || this.monitor.readParty()?.[0]) : null;
    const resolvedRouteId =
      this.currentRouteId !== null && this.currentRouteId !== undefined
        ? this.currentRouteId
        : leadMon?.routeId !== undefined
          ? leadMon.routeId
          : (allRoutes[0]?.id ?? 16);
    const currentRouteObj = allRoutes.find((r) => r.id === resolvedRouteId) || allRoutes[0];

    const filtered = allRoutes.filter((route) => {
      const record = teamRoutes[route.id];
      const status = record?.linkStatus || 'AVAILABLE';

      if (status === 'AVAILABLE') availableCount++;
      if (status === 'LINKED' || status === 'PARTIAL') linkedCount++;
      if (status === 'DEAD_PENDING_RELEASE' || status === 'RELEASED' || status === 'FAILED') deadCount++;

      if (this.routeSearch && !route.name.toLowerCase().includes(this.routeSearch)) {
        return false;
      }
      if (this.routeFilter === 'AVAILABLE') return status === 'AVAILABLE';
      if (this.routeFilter === 'LINKED') return status === 'LINKED' || status === 'PARTIAL';
      if (this.routeFilter === 'DEAD') return status === 'DEAD_PENDING_RELEASE' || status === 'RELEASED' || status === 'FAILED';
      return true;
    });

    const summaryPrefix = !isCoop && myTeam ? `Time ${myTeam} · ` : '';
    document.getElementById('route-stats-summary').textContent =
      `${summaryPrefix}${availableCount} livres · ${linkedCount} ativas · ${deadCount} mortas`;

    let listToRender;
    if (isNds || this.expandAllRoutes || this.routeSearch || this.routeFilter !== 'ALL') {
      listToRender = filtered;
    } else {
      const recordedRoutes = allRoutes.filter((r) => {
        const rec = teamRoutes[r.id];
        return r.id !== currentRouteObj.id && rec && rec.linkStatus !== 'AVAILABLE';
      });
      listToRender = [currentRouteObj, ...recordedRoutes];
    }

    container.innerHTML = listToRender
      .map((route) => {
        const record = teamRoutes[route.id];
        const status = record?.linkStatus || 'AVAILABLE';
        const statusMeta = {
          AVAILABLE: { label: 'Livre', cls: 'status-open' },
          PARTIAL: { label: 'Aguardando dupla', cls: 'status-partial' },
          LINKED: { label: 'Vinculada', cls: 'status-linked' },
          FAILED: { label: 'Falhou', cls: 'status-dead' },
          DEAD_PENDING_RELEASE: { label: 'Morta (Release)', cls: 'status-dead' },
          RELEASED: { label: 'Release feito', cls: 'status-released' }
        }[status];

        const membersHtml =
          record && record.members && Object.keys(record.members).length > 0
            ? Object.values(record.members)
                .map((m) => {
                  const pokeImg = m.pokemon?.speciesId
                    ? this.renderSpriteImg(m.pokemon.speciesId, m.pokemon.speciesName, 'poke-sprite-mini', '')
                    : '';
                  const pokeLabel = m.pokemon
                    ? `${pokeImg}<span>${escapeHtml(m.pokemon.nickname || m.pokemon.speciesName)} (${escapeHtml(m.pokemon.speciesName)})</span>`
                    : '<span>Falhou</span>';
                  return `<div class="route-member-line"><span>${escapeHtml(m.playerName)}</span><span class="route-member-poke">${pokeLabel}</span></div>`;
                })
                .join('')
            : '<div class="route-member-empty">Nenhum encontro registrado nesta rota.</div>';

        const syncedRow =
          record?.syncedNickname && this.room.rules.syncNicknames
            ? `<div class="synced-nick-row">Apelido sincronizado: <strong>${escapeHtml(record.syncedNickname)}</strong></div>`
            : '';

        const isCurrent = !isNds && !this.expandAllRoutes && route.id === currentRouteObj.id;
        const canSelectDsSpecies = isNds && me && !record?.members?.[me.id] && (status === 'AVAILABLE' || status === 'PARTIAL');
        const encountersHtml = isNds
          ? this.renderDsRouteEncountersStrip(route, canSelectDsSpecies, record, me)
          : this.renderRouteEncountersSection(route, record, me);
        const dsActionsHtml = isNds ? this.renderDsRouteActions(route, record, me) : '';

        return `
          <article class="route-card ${statusMeta.cls} ${isCurrent ? 'is-current' : ''}" data-route-card="${route.id}">
            ${isCurrent ? '<div class="route-eyebrow">Localização Atual</div>' : ''}
            <div class="route-card-header">
              <div class="route-title-col">
                <span class="route-name">${escapeHtml(route.name)}</span>
                <span class="route-cat">${escapeHtml(route.category)}</span>
              </div>
              <span class="route-status-label">
                <span class="route-status-dot" aria-hidden="true"></span>
                ${statusMeta.label}
              </span>
            </div>
            ${syncedRow}
            <div class="route-members">${membersHtml}</div>
            ${dsActionsHtml}
            ${encountersHtml}
          </article>
        `;
      })
      .join('');

    container.querySelectorAll('[data-route-method]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [rIdStr, methodKey] = btn.dataset.routeMethod.split(':');
        this.routeMethodTabs.set(Number(rIdStr), methodKey);
        this.renderRouteMonitor();
      });
    });

    if (isNds) {
      const routeById = new Map(allRoutes.map((r) => [r.id, r]));
      if (!this._gen5SpeciesListCache) {
        this._gen5SpeciesListCache = getGen5SpeciesList();
      }

      container.querySelectorAll('[data-ds-pick]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const [rIdStr, spIdStr] = chip.dataset.dsPick.split(':');
          const select = container.querySelector(`[data-ds-species="${rIdStr}"]`);
          const search = container.querySelector(`[data-ds-species-search="${rIdStr}"]`);
          if (search && search.value) {
            search.value = '';
            search.dispatchEvent(new Event('input'));
          }
          if (select) {
            select.value = spIdStr;
            select.focus();
          }
        });
      });

      container.querySelectorAll('[data-ds-species-search]').forEach((input) => {
        input.addEventListener('input', () => {
          const rId = Number(input.dataset.dsSpeciesSearch);
          const route = routeById.get(rId);
          const select = container.querySelector(`[data-ds-species="${rId}"]`);
          if (!select) return;
          const q = input.value.trim().toLowerCase();
          const routeIds = new Set(route?.encounters || []);

          if (!q) {
            if (this.shouldHideRouteSpoilers(route, teamRoutes[rId], me)) {
              select.innerHTML = `<option value="" selected>Selecione o Pokémon capturado...</option><optgroup label="Espécies">${this._gen5SpeciesListCache
                .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
                .join('')}</optgroup>`;
              return;
            }
            const routeSpecies = (route?.encounters || []).map((id) => ({ id, name: getGen5SpeciesName(id) }));
            const otherSpecies = this._gen5SpeciesListCache.filter((s) => !routeIds.has(s.id));
            const routeOpts = routeSpecies.length
              ? `<optgroup label="Nativos desta rota">${routeSpecies
                  .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
                  .join('')}</optgroup>`
              : '';
            const otherOpts = `<optgroup label="Outras espécies">${otherSpecies
              .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
              .join('')}</optgroup>`;
            select.innerHTML = `${routeOpts}${otherOpts}`;
            return;
          }

          const matches = this._gen5SpeciesListCache.filter((s) => s.name.toLowerCase().includes(q));
          if (matches.length === 0) {
            select.innerHTML = `<option value="">Nenhuma espécie encontrada</option>`;
          } else {
            select.innerHTML = matches
              .map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`)
              .join('');
          }
        });
      });

      container.querySelectorAll('[data-ds-capture]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rId = Number(btn.dataset.dsCapture);
          const route = routeById.get(rId);
          const speciesSelect = container.querySelector(`[data-ds-species="${rId}"]`);
          const nickInput = container.querySelector(`[data-ds-nick="${rId}"]`);
          const rawSpeciesId = speciesSelect?.value || '';
          const speciesId = Number(rawSpeciesId);
          if (!rawSpeciesId || !Number.isInteger(speciesId) || speciesId <= 0) {
            this.showToast('Selecione a espécie capturada antes de registrar.', 'info');
            speciesSelect?.focus();
            return;
          }
          const speciesName = getGen5SpeciesName(speciesId);
          const nickname = (nickInput?.value || '').trim() || speciesName;

          this.socket.send({
            type: 'ROUTE_ENCOUNTER',
            routeId: rId,
            routeName: route?.name || `Rota #${rId}`,
            status: 'CAPTURED',
            pokemon: {
              pid: Date.now() & 0x7fffffff,
              speciesId,
              speciesName,
              nickname,
              routeId: rId,
              level: 5,
              hp: 20,
              maxHp: 20
            }
          });
        });
      });

      container.querySelectorAll('[data-ds-fail]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rId = Number(btn.dataset.dsFail);
          const route = routeById.get(rId);
          this.socket.send({
            type: 'ROUTE_ENCOUNTER',
            routeId: rId,
            routeName: route?.name || `Rota #${rId}`,
            status: 'FAILED',
            pokemon: null
          });
        });
      });

      container.querySelectorAll('[data-ds-rename]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rId = Number(btn.dataset.dsRename);
          const input = container.querySelector(`[data-ds-rename-input="${rId}"]`);
          const nickname = (input?.value || '').trim();
          if (!nickname) return;
          this.socket.send({
            type: 'NICKNAME_SET',
            routeId: rId,
            nickname
          });
        });
      });

      container.querySelectorAll('[data-ds-faint]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rId = Number(btn.dataset.dsFaint);
          const rec = teamRoutes[rId];
          const myMon = rec?.members?.[me?.id]?.pokemon;
          if (!myMon) return;
          this.socket.send({
            type: 'POKEMON_FAINTED',
            routeId: rId,
            pid: myMon.pid,
            speciesName: myMon.speciesName,
            nickname: myMon.nickname
          });
        });
      });

      container.querySelectorAll('[data-ds-release]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rId = Number(btn.dataset.dsRelease);
          const rec = teamRoutes[rId];
          const myMon = rec?.members?.[me?.id]?.pokemon;
          if (!myMon) return;
          this.socket.send({
            type: 'POKEMON_RELEASED',
            routeId: rId,
            speciesName: myMon.speciesName,
            nickname: myMon.nickname
          });
        });
      });
    }

    if (listToRender.length === 0) {
      container.innerHTML = `<div class="muted" style="text-align:center; padding:22px 12px;">Nenhuma rota corresponde a esse filtro.</div>`;
    }
  }

  renderRightPanel() {
    const container = document.getElementById('right-panel-content');
    if (!this.room) return;

    const isCoop = this.isRoomCoop();

    if (this.activeRightTab === 'teams') {
      const me = this.getMe();
      const isNds = this.isNdsMode();

      const renderPlayerCard = (m, routesObj) => {
        const isMe = m.id === this.playerId;
        const livePartner = !isMe ? this.partnerStates.get(m.id) : null;
        const effectivePose = isMe ? this.localPose : (livePartner?.pose || m.pose);
        const sameMapAsMe =
          !isMe &&
          this.localPose &&
          effectivePose &&
          this.localPose.mapGroup === effectivePose.mapGroup &&
          this.localPose.mapNum === effectivePose.mapNum;

        const badgeCount = livePartner?.badges ?? m.badges ?? 0;
        let presenceHtml = '';
        if (effectivePose) {
          const locName = escapeHtml(this.getRouteNameById(effectivePose.routeId));
          const stateClass = effectivePose.inBattle
            ? 'presence-battle'
            : sameMapAsMe
              ? 'presence-same-map'
              : '';
          const statePrefix = effectivePose.inBattle
            ? 'Em batalha'
            : sameMapAsMe
              ? 'Mesmo mapa'
              : 'Explorando';
          presenceHtml = `
            <div class="player-presence-line">
              <span class="${stateClass}">${statePrefix} · ${locName}</span>
              ${m.romTitle ? `<span class="mono" style="font-size:10px; color:var(--text-muted);">${escapeHtml(m.romTitle.replace(/^Pokémon\s+/i, ''))}</span>` : ''}
            </div>
          `;
        } else if (m.romTitle) {
          presenceHtml = `
            <div class="player-presence-line">
              <span>Cartucho: ${escapeHtml(m.romTitle)}</span>
            </div>
          `;
        }

        let partyHtml = '';
        if (isNds) {
          const dsCaptures = Object.values(routesObj || {})
            .filter((r) => {
              const entry = r?.members?.[m.id];
              return entry?.status === 'CAPTURED' && entry.pokemon && !entry.released && r.linkStatus !== 'RELEASED';
            })
            .slice(0, 6);

          partyHtml = dsCaptures.length
            ? `<div class="party-grid">${dsCaptures
                .map((r) => {
                  const p = r.members[m.id].pokemon;
                  const isDead = r.linkStatus === 'DEAD_PENDING_RELEASE' || p.hp === 0;
                  const spriteImg = this.renderSpriteImg(p.speciesId, p.speciesName, 'poke-sprite-mini', '');
                  return `
                    <div class="party-mon-card ${isDead ? 'fainted' : ''}">
                      ${spriteImg}
                      <div class="party-mon-info">
                        <div class="party-mon-top">
                          <span class="party-mon-name">${escapeHtml(p.nickname || p.speciesName)}</span>
                          <span class="party-mon-meta">${escapeHtml(p.speciesName)}</span>
                        </div>
                        <div class="party-mon-route">${escapeHtml(r.routeName)}</div>
                      </div>
                    </div>
                  `;
                })
                .join('')}</div>`
            : `<div class="muted">${this.ndsRomLoaded ? 'Registre capturas no painel de rotas de Unova.' : 'Carregue uma ROM .nds para iniciar a jornada.'}</div>`;
        } else {
          partyHtml =
            Array.isArray(m.party) && m.party.length
              ? `<div class="party-grid">${m.party
                  .map((p) => {
                    const ratio = p.maxHp > 0 ? Math.max(0, Math.min(1, p.hp / p.maxHp)) : 0;
                    const hpCls = ratio > 0.5 ? 'hp-high' : ratio > 0.2 ? 'hp-mid' : 'hp-low';
                    const spriteImg = this.renderSpriteImg(p.speciesId, p.speciesName, 'poke-sprite-mini', '');
                    return `
                      <div class="party-mon-card ${p.hp === 0 ? 'fainted' : ''}">
                        ${spriteImg}
                        <div class="party-mon-info">
                          <div class="party-mon-top">
                            <span class="party-mon-name">${escapeHtml(p.nickname || p.speciesName)}</span>
                            <span class="party-mon-meta">Lv.${p.level} · ${p.hp}/${p.maxHp}</span>
                          </div>
                          <div class="hp-track">
                            <div class="hp-fill ${hpCls}" style="transform:scaleX(${ratio.toFixed(3)})"></div>
                          </div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}</div>`
              : `<div class="muted">Aguardando equipe do cartucho...</div>`;
        }

        const badgeControlHtml =
          isNds && isMe
            ? `<span class="badge-stepper">
                <button type="button" class="badge-step-btn" data-ds-badge-delta="-1" aria-label="Remover insígnia" ${badgeCount <= 0 ? 'disabled' : ''}>−</button>
                <span class="player-badges-meta">${badgeCount}/8 Insígnias</span>
                <button type="button" class="badge-step-btn" data-ds-badge-delta="1" aria-label="Adicionar insígnia" ${badgeCount >= 8 ? 'disabled' : ''}>+</button>
              </span>`
            : `<span class="player-badges-meta">${badgeCount}/8 Insígnias</span>`;

        return `
          <div class="player-card ${sameMapAsMe ? 'is-partner-nearby' : ''}">
            <div class="player-card-top">
              <span class="player-identity">
                <span class="status-dot-sm ${m.connected ? 'online' : 'offline'}" aria-hidden="true"></span>
                <span>${escapeHtml(m.name)}</span>
                ${m.isHost ? '<span class="player-role">Host</span>' : ''}
              </span>
              ${badgeControlHtml}
            </div>
            ${presenceHtml}
            ${partyHtml}
          </div>
        `;
      };

      const renderGroupBox = ({ title, members, maxCount, routesObj, switchTeamId = null, emptyMsg }) => {
        const routeList = Object.values(routesObj || {});
        const activeLinks = routeList.filter((r) => r.linkStatus === 'LINKED' || r.linkStatus === 'PARTIAL');
        const pendingReleases = routeList.filter((r) => r.linkStatus === 'DEAD_PENDING_RELEASE');

        return `
          <section class="team-box">
            <div class="team-box-header">
              <h4>
                ${escapeHtml(title)}
                <span class="team-count">(${members.length}/${maxCount})</span>
              </h4>
              ${switchTeamId ? `<button class="btn-xs" type="button" data-join-team="${switchTeamId}">Entrar</button>` : ''}
            </div>

            ${members.length ? members.map((m) => renderPlayerCard(m, routesObj)).join('') : `<div class="muted">${escapeHtml(emptyMsg)}</div>`}

            ${
              pendingReleases.length
                ? `<div class="release-warning">Atenção: ${pendingReleases.length} rota(s) aguardando Release obrigatório.</div>`
                : ''
            }

            <div class="team-links-preview">
              <div class="sub-label">Vínculos Ativos (${activeLinks.length})</div>
              ${
                activeLinks.length
                  ? activeLinks
                      .map(
                        (lk) => `
                          <div class="link-row">
                            <strong>${escapeHtml(lk.routeName)}</strong>${lk.syncedNickname ? ` · "${escapeHtml(lk.syncedNickname)}"` : ''}
                          </div>
                        `
                      )
                      .join('')
                  : '<div class="muted">Nenhum vínculo formado ainda.</div>'
              }
            </div>
          </section>
        `;
      };

      if (isCoop) {
        const maxPlayers = this.room.formatMeta?.maxPlayers || 2;
        const coopTitle = maxPlayers === 2 ? 'Dupla Co-op' : 'Grupo Co-op';
        container.innerHTML = renderGroupBox({
          title: coopTitle,
          members: this.room.players,
          maxCount: maxPlayers,
          routesObj: this.room.routes || {},
          emptyMsg: 'Aguardando jogadores na sala.'
        });
      } else {
        const teamsHtml = (this.room.formatMeta?.teams || [])
          .map((teamId) => {
            const members = this.room.players.filter((p) => p.team === teamId);
            const canSwitch = me && me.team !== teamId && (this.room.formatMeta?.teams?.length || 0) > 1;
            return renderGroupBox({
              title: `Time ${teamId}`,
              members,
              maxCount: this.room.formatMeta.perTeam,
              routesObj: this.room.teamRoutes?.[teamId] || {},
              switchTeamId: canSwitch ? teamId : null,
              emptyMsg: 'Aguardando jogadores neste time.'
            });
          })
          .join('');

        container.innerHTML = teamsHtml;
        container.querySelectorAll('[data-join-team]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.socket.send({ type: 'SWITCH_TEAM', team: btn.dataset.joinTeam });
          });
        });
      }

      if (isNds && me) {
        container.querySelectorAll('[data-ds-badge-delta]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const delta = Number(btn.dataset.dsBadgeDelta) || 0;
            const current = Number(me.badges) || 0;
            const next = Math.max(0, Math.min(8, current + delta));
            if (next !== current) {
              this.socket.send({ type: 'UPDATE_BADGES', badges: next });
            }
          });
        });
      }
    } else if (this.activeRightTab === 'rules') {
      const me = this.getMe();
      const isHost = Boolean(me?.isHost);
      const rand = normalizeRandomizerConfig(this.room.randomizer);

      container.innerHTML = `
        <div class="rules-panel">
          <p class="muted" style="margin-bottom:10px;">${
            isHost
              ? 'Como host da sala, você pode ajustar as regras em tempo real:'
              : 'Regras definidas pelo host da sala (somente leitura):'
          }</p>
          ${RULE_LABELS.map(
            (r) => `
              <label class="rule-toggle-card">
                <div class="rule-info">
                  <strong>${r.title}</strong>
                  <span class="muted">${isCoop && r.coopDesc ? r.coopDesc : r.desc}</span>
                </div>
                <input type="checkbox" data-live-rule="${r.key}" ${this.room.rules[r.key] ? 'checked' : ''} ${
                  isHost ? '' : 'disabled'
                } />
              </label>
            `
          ).join('')}

          <div class="randomizer-live-card">
            <div class="randomizer-live-head">
              <strong>Randomizer (${this.isNdsMode() ? 'Nintendo DS' : 'GBA'})</strong>
              <span class="randomizer-seed-tag">${rand.enabled ? escapeHtml(rand.seed || 'AUTO') : 'Desativado'}</span>
            </div>
            <div class="randomizer-live-grid">
              <label class="randomizer-live-toggle">
                <span>Ativar Randomizer</span>
                <input type="checkbox" data-live-rand="enabled" ${rand.enabled ? 'checked' : ''} ${isHost ? '' : 'disabled'} />
              </label>
              <label class="randomizer-live-toggle">
                <span>Encontros selvagens</span>
                <input type="checkbox" data-live-rand="wildEncounters" ${rand.wildEncounters ? 'checked' : ''} ${isHost ? '' : 'disabled'} />
              </label>
              <label class="randomizer-live-toggle">
                <span>Treinadores (NPCs)</span>
                <input type="checkbox" data-live-rand="trainers" ${rand.trainers ? 'checked' : ''} ${isHost ? '' : 'disabled'} />
              </label>
              <label class="randomizer-live-toggle">
                <span>Iniciais</span>
                <input type="checkbox" data-live-rand="starters" ${rand.starters ? 'checked' : ''} ${isHost ? '' : 'disabled'} />
              </label>
              <label class="randomizer-live-toggle">
                <span>Equilibrar força</span>
                <input type="checkbox" data-live-rand="powerScaled" ${rand.powerScaled ? 'checked' : ''} ${isHost ? '' : 'disabled'} />
              </label>
              <label class="randomizer-live-toggle">
                <span>Sem lendários</span>
                <input type="checkbox" data-live-rand="banLegendaries" ${rand.banLegendaries ? 'checked' : ''} ${isHost ? '' : 'disabled'} />
              </label>
            </div>
            <div class="randomizer-live-seed-row">
              <input id="live-rand-seed-input" type="text" value="${escapeHtml(rand.seed || '')}" placeholder="Seed (auto se vazio)" maxlength="24" autocomplete="off" ${isHost ? '' : 'disabled'} aria-label="Seed do Randomizer" />
              ${isHost ? '<button type="button" id="live-rand-seed-btn" class="btn-xs">Aplicar</button>' : ''}
            </div>
            <p class="randomizer-live-note">Recarregue a ROM após alterar para aplicar a nova configuração.</p>
          </div>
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

        const sendLiveRandomizer = (patch = {}) => {
          const cur = normalizeRandomizerConfig(this.room?.randomizer);
          this.socket.send({
            type: 'UPDATE_RANDOMIZER',
            randomizer: { ...cur, ...patch }
          });
        };

        container.querySelectorAll('[data-live-rand]').forEach((chk) => {
          chk.addEventListener('change', () => {
            sendLiveRandomizer({ [chk.dataset.liveRand]: chk.checked });
          });
        });

        const seedInput = container.querySelector('#live-rand-seed-input');
        const seedBtn = container.querySelector('#live-rand-seed-btn');
        const applySeed = () => {
          if (!seedInput) return;
          sendLiveRandomizer({ seed: seedInput.value.trim() });
        };
        seedBtn?.addEventListener('click', applySeed);
        seedInput?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            applySeed();
          }
        });
      }
    } else if (this.activeRightTab === 'audit') {
      container.innerHTML = `
        <div class="audit-feed">
          ${this.room.auditLog
            .map(
              (entry) => `
                <div class="audit-item audit-${escapeHtml(entry.severity.toLowerCase())}">
                  <span class="audit-time">${new Date(entry.timestamp).toLocaleTimeString('pt-BR')}</span>
                  <span class="audit-msg">${escapeHtml(entry.message)}</span>
                </div>
              `
            )
            .join('')}
        </div>
      `;
    }
  }

  showToast(message, variant = 'info') {
    const stack = document.getElementById('toast-stack');
    const toast = document.createElement('div');
    toast.className = `toast toast-${variant}`;
    toast.textContent = message;
    stack.appendChild(toast);
    setTimeout(() => toast.remove(), 5200);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.app = new SoulLinkApp();
});
