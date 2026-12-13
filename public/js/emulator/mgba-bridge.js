/**
 * Ponte direta com o core open-source mGBA WebAssembly (/vendor/mgba/mgba.js).
 * Inclui:
 *  - Suporte a Fast Forward (1x, 2x, 3x, 4x) via setFastForwardMultiplier ou aceleração de MainLoop
 *  - Mapeamento customizável de botões do GBA (Up, Down, Left, Right, A, B, L, R, Start, Select, FastForward)
 *  - Persistência de controles no localStorage
 *  - Isolamento de contexto WebGL/SDL2 no <canvas id="gba-screen">
 *  - Localização exata e validada por checksum da EWRAM / IWRAM no heap WebAssembly
 */

export const DEFAULT_KEYMAP = {
  Up: { code: 'ArrowUp', label: '↑' },
  Down: { code: 'ArrowDown', label: '↓' },
  Left: { code: 'ArrowLeft', label: '←' },
  Right: { code: 'ArrowRight', label: '→' },
  A: { code: 'KeyZ', label: 'Z' },
  B: { code: 'KeyX', label: 'X' },
  L: { code: 'KeyA', label: 'A' },
  R: { code: 'KeyS', label: 'S' },
  Start: { code: 'Enter', label: 'Enter' },
  Select: { code: 'Backspace', label: 'Backspace' },
  FastForward: { code: 'Tab', label: 'Tab' }
};

export const GBA_BUTTON_LIST = [
  { id: 'Up', name: 'D-Pad Cima' },
  { id: 'Down', name: 'D-Pad Baixo' },
  { id: 'Left', name: 'D-Pad Esquerda' },
  { id: 'Right', name: 'D-Pad Direita' },
  { id: 'A', name: 'Botão A' },
  { id: 'B', name: 'Botão B' },
  { id: 'L', name: 'Botão L' },
  { id: 'R', name: 'Botão R' },
  { id: 'Start', name: 'Start' },
  { id: 'Select', name: 'Select' },
  { id: 'FastForward', name: 'Fast Forward (Segurar/Alternar)' }
];

const STORAGE_KEYMAP_KEY = 'sl_gba_keymap_v1';
const STORAGE_FF_MODE_KEY = 'sl_gba_ff_mode_v1'; // 'toggle' | 'hold'

export function formatKeyLabel(code, key = '') {
  if (!code) return '-';
  const special = {
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Enter: 'Enter',
    Backspace: 'Backspace',
    Space: 'Espaço',
    Tab: 'Tab',
    ShiftLeft: 'Shift Esq',
    ShiftRight: 'Shift Dir',
    ControlLeft: 'Ctrl Esq',
    ControlRight: 'Ctrl Dir',
    AltLeft: 'Alt Esq',
    AltRight: 'Alt Dir',
    Escape: 'Esc'
  };
  if (special[code]) return special[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return key ? key.toUpperCase() : code;
}

const _TMP_DEC_WORDS = new Uint32Array(12);
const _SUBSTRUCTURE_ORDERS_G = [
  0, 0, 0, 0, 0, 0,
  1, 1, 2, 2, 3, 3,
  1, 1, 2, 2, 3, 3,
  1, 1, 2, 2, 3, 3
];

/**
 * Valida rapidamente se os 100 bytes em `heap[slotAddr..slotAddr+100]` correspondem a um
 * Pokémon legítimo da 3ª Geração (checksum oficial de 16 bits + espécie válida).
 */
function isValidGen3PokemonAt(heap, slotAddr) {
  if (slotAddr < 0 || slotAddr + 100 > heap.length) return false;

  const level = heap[slotAddr + 0x54];
  if (level < 1 || level > 100) return false;

  const maxHp = heap[slotAddr + 0x58] | (heap[slotAddr + 0x59] << 8);
  if (maxHp < 1 || maxHp > 999) return false;

  const hp = heap[slotAddr + 0x56] | (heap[slotAddr + 0x57] << 8);
  if (hp > maxHp) return false;

  const miscFlags = heap[slotAddr + 0x13];
  if ((miscFlags & 0x01) !== 0) return false; // Bad Egg

  const pid =
    (heap[slotAddr] |
      (heap[slotAddr + 1] << 8) |
      (heap[slotAddr + 2] << 16) |
      (heap[slotAddr + 3] << 24)) >>>
    0;
  const otId =
    (heap[slotAddr + 4] |
      (heap[slotAddr + 5] << 8) |
      (heap[slotAddr + 6] << 16) |
      (heap[slotAddr + 7] << 24)) >>>
    0;

  if (pid === 0 && otId === 0) return false;

  const storedChecksum = heap[slotAddr + 0x1c] | (heap[slotAddr + 0x1d] << 8);
  const key = (pid ^ otId) >>> 0;

  let computedChecksum = 0;
  for (let i = 0; i < 12; i++) {
    const off = slotAddr + 0x20 + i * 4;
    const encWord =
      (heap[off] | (heap[off + 1] << 8) | (heap[off + 2] << 16) | (heap[off + 3] << 24)) >>> 0;
    const decWord = (encWord ^ key) >>> 0;
    _TMP_DEC_WORDS[i] = decWord;
    computedChecksum = (computedChecksum + (decWord & 0xffff) + ((decWord >>> 16) & 0xffff)) & 0xffff;
  }

  if (computedChecksum !== storedChecksum) return false;

  const growthWordStart = _SUBSTRUCTURE_ORDERS_G[pid % 24] * 3;
  const rawSpecies = _TMP_DEC_WORDS[growthWordStart] & 0xffff;
  return (rawSpecies >= 1 && rawSpecies <= 251) || (rawSpecies >= 277 && rawSpecies <= 411);
}

export class MgbaBridge {
  constructor(canvasElement, options = {}) {
    this.canvas = canvasElement;
    this.module = null;
    this.mode = 'IDLE'; // 'IDLE' | 'WASM' | 'SANDBOX'
    this.romLoaded = false;
    this.romName = '';
    this.romTitle = '';
    this.romGameCode = '';
    this.romHash = '';
    this.virtualRam = new Uint8Array(0x04000000);
    this.sandboxParty = [];
    this.cachedEwramBase = null;
    this.cachedIwramBase = null;
    this.detectedLayout = null;
    this.lastScanAt = 0;
    this._loggedDetection = false;

    // Fast Forward state
    this.fastForwardSpeed = 1; // 1, 2, 3, 4
    this.preferredFastForwardSpeed = 3;
    this.fastForwardMode = localStorage.getItem(STORAGE_FF_MODE_KEY) || 'toggle'; // 'toggle' | 'hold'
    this._ffInterval = null;
    this._activePressedButtons = new Set();
    this.onFastForwardChange = options.onFastForwardChange || (() => {});
    this.onKeymapChange = options.onKeymapChange || (() => {});

    // Controles customizados
    this.keymap = this.loadKeymap();
    this.isRemapping = false;

    this._installGlobalKeyboardInterceptor();
  }

  loadKeymap() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYMAP_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        const merged = {};
        for (const key of Object.keys(DEFAULT_KEYMAP)) {
          merged[key] =
            saved[key] && saved[key].code
              ? { code: saved[key].code, label: saved[key].label || formatKeyLabel(saved[key].code) }
              : { ...DEFAULT_KEYMAP[key] };
        }
        return merged;
      }
    } catch {}
    return JSON.parse(JSON.stringify(DEFAULT_KEYMAP));
  }

  saveKeymap() {
    try {
      localStorage.setItem(STORAGE_KEYMAP_KEY, JSON.stringify(this.keymap));
    } catch {}
    this.onKeymapChange(this.keymap);
  }

  setButtonMapping(gbaButton, code, key = '') {
    if (!DEFAULT_KEYMAP[gbaButton]) return;
    this.keymap[gbaButton] = {
      code,
      label: formatKeyLabel(code, key)
    };
    this.saveKeymap();
  }

  resetKeymap() {
    this.keymap = JSON.parse(JSON.stringify(DEFAULT_KEYMAP));
    this.saveKeymap();
  }

  setFastForwardMode(mode) {
    this.fastForwardMode = mode === 'hold' ? 'hold' : 'toggle';
    try {
      localStorage.setItem(STORAGE_FF_MODE_KEY, this.fastForwardMode);
    } catch {}
  }

  _installGlobalKeyboardInterceptor() {
    const isTypingTarget = (target) => {
      if (!target) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    window.addEventListener(
      'keydown',
      (e) => {
        if (this.isRemapping || isTypingTarget(e.target)) return;
        const modalOpen = !document.getElementById('lobby-modal')?.classList.contains('hidden');
        const controlsModalOpen = !document.getElementById('controls-modal')?.classList.contains('hidden');
        if (modalOpen || controlsModalOpen) return;

        const matchedBtn = Object.keys(this.keymap).find((btn) => this.keymap[btn]?.code === e.code);
        if (!matchedBtn) return;

        e.preventDefault();
        e.stopImmediatePropagation();

        if (matchedBtn === 'FastForward') {
          if (e.repeat) return;
          if (this.fastForwardMode === 'hold') {
            this.setFastForward(this.preferredFastForwardSpeed);
          } else {
            this.toggleFastForward();
          }
          return;
        }

        if (!this._activePressedButtons.has(matchedBtn)) {
          this._activePressedButtons.add(matchedBtn);
          this.pressGbaButton(matchedBtn);
        }
      },
      true
    );

    window.addEventListener(
      'keyup',
      (e) => {
        if (this.isRemapping) return;
        const matchedBtn = Object.keys(this.keymap).find((btn) => this.keymap[btn]?.code === e.code);
        if (!matchedBtn) return;

        e.preventDefault();
        e.stopImmediatePropagation();

        if (matchedBtn === 'FastForward') {
          if (this.fastForwardMode === 'hold') {
            this.setFastForward(1);
          }
          return;
        }

        if (this._activePressedButtons.has(matchedBtn)) {
          this._activePressedButtons.delete(matchedBtn);
          this.releaseGbaButton(matchedBtn);
        }
      },
      true
    );

    window.addEventListener('blur', () => {
      for (const btn of Array.from(this._activePressedButtons)) {
        this.releaseGbaButton(btn);
      }
      this._activePressedButtons.clear();
      if (this.fastForwardMode === 'hold' && this.fastForwardSpeed > 1) {
        this.setFastForward(1);
      }
    });
  }

  pressGbaButton(gbaBtn) {
    if (this.mode === 'WASM' && this.module) {
      try {
        if (typeof this.module.buttonPress === 'function') {
          this.module.buttonPress(gbaBtn);
        }
      } catch {}
    }
  }

  releaseGbaButton(gbaBtn) {
    if (this.mode === 'WASM' && this.module) {
      try {
        if (typeof this.module.buttonUnpress === 'function') {
          this.module.buttonUnpress(gbaBtn);
        }
      } catch {}
    }
  }

  setFastForward(multiplier = 1) {
    const speed = Math.max(1, Math.min(6, Number(multiplier) || 1));
    if (speed > 1) {
      this.preferredFastForwardSpeed = speed;
    }
    this.fastForwardSpeed = speed;

    if (this._ffInterval) {
      clearInterval(this._ffInterval);
      this._ffInterval = null;
    }

    if (this.mode === 'WASM' && this.module) {
      try {
        if (typeof this.module.setFastForwardMultiplier === 'function') {
          this.module.setFastForwardMultiplier(speed);
        } else if (typeof this.module._setFastForwardMultiplier === 'function') {
          this.module._setFastForwardMultiplier(speed);
        }
      } catch (err) {
        console.warn('[mGBA Bridge] setFastForwardMultiplier falhou:', err);
      }

      const hasNativeFF =
        typeof this.module.setFastForwardMultiplier === 'function' ||
        typeof this.module._setFastForwardMultiplier === 'function';

      if (!hasNativeFF && speed > 1) {
        const extraTicks = speed - 1;
        this._ffInterval = setInterval(() => {
          if (this.mode !== 'WASM' || !this.module || this.fastForwardSpeed <= 1) return;
          try {
            const runner = this.module.Browser?.mainLoop?.func;
            if (typeof runner === 'function') {
              for (let i = 0; i < extraTicks; i++) {
                runner();
              }
            }
          } catch {}
        }, 16);
      }
    } else if (this.mode === 'SANDBOX') {
      this.renderSandboxScreen(
        speed > 1 ? `Fast Forward ATIVO (${speed}x) — Monitor de RAM & Soul Link` : 'Monitor de RAM & Soul Link Ativo'
      );
    }

    this.onFastForwardChange(this.fastForwardSpeed);
    return this.fastForwardSpeed;
  }

  toggleFastForward() {
    if (this.fastForwardSpeed > 1) {
      return this.setFastForward(1);
    }
    return this.setFastForward(this.preferredFastForwardSpeed || 3);
  }

  cycleFastForward() {
    const order = [1, 2, 3, 4, 5, 6];
    const idx = order.indexOf(this.fastForwardSpeed);
    const next = order[(idx + 1) % order.length];
    return this.setFastForward(next);
  }

  getCleanCanvas() {
    const current = document.getElementById('gba-screen') || this.canvas;
    if (!current || !current.parentNode) return this.canvas;

    const fresh = document.createElement('canvas');
    fresh.id = current.id || 'gba-screen';
    fresh.width = current.width || 240;
    fresh.height = current.height || 160;
    fresh.tabIndex = 0;

    current.parentNode.replaceChild(fresh, current);
    this.canvas = fresh;
    return fresh;
  }

  stopMainLoopSafely() {
    if (this._ffInterval) {
      clearInterval(this._ffInterval);
      this._ffInterval = null;
    }
    try {
      this.module?.pauseGame?.();
    } catch {}
    try {
      this.module?.pauseMainLoop?.();
    } catch {}
    try {
      this.module?.Browser?.mainLoop?.pause?.();
    } catch {}
  }

  async computeSha1(arrayBuffer) {
    const hashBuffer = await crypto.subtle.digest('SHA-1', arrayBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async ensureMgbaFactory() {
    if (typeof window.mGBA === 'function') {
      return window.mGBA;
    }
    try {
      const mod = await import('/vendor/mgba/mgba.js');
      const factory = mod.default || window.mGBA;
      if (typeof factory === 'function') {
        window.mGBA = factory;
        return factory;
      }
    } catch (err) {
      console.warn('[mGBA Bridge] Importação dinâmica de /vendor/mgba/mgba.js indisponível:', err);
    }
    return null;
  }

  async _ensureMgbaDataAvailable() {
    try {
      const resp = await fetch('/vendor/mgba/mgba.data', { cache: 'no-store' });
      if (!resp.ok) {
        console.warn('[mGBA Bridge] mgba.data retornou status', resp.status);
      }
    } catch (err) {
      console.warn('[mGBA Bridge] Falha ao checar mgba.data:', err);
    }
  }

  async loadRomFile(file) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    this.romName = file.name;
    this.romHash = await this.computeSha1(buffer);
    this.romTitle = bytes.length >= 0xAC
      ? String.fromCharCode(...bytes.slice(0xA0, 0xAC)).replace(/\0+$/, '').trim()
      : '';
    this.romGameCode = bytes.length >= 0xB0
      ? String.fromCharCode(...bytes.slice(0xAC, 0xB0)).replace(/\0+$/, '').trim()
      : '';
    this.cachedEwramBase = null;
    this.cachedIwramBase = null;
    this.detectedLayout = null;
    this._loggedDetection = false;

    await this._ensureMgbaDataAvailable();
    const mGBAFactory = await this.ensureMgbaFactory();

    if (typeof mGBAFactory === 'function') {
      try {
        this.stopMainLoopSafely();
        this.module = null;

        const cleanCanvas = this.getCleanCanvas();

        this.module = await mGBAFactory({
          canvas: cleanCanvas,
          locateFile: (path) => `/vendor/mgba/${path}`
        });

        if (typeof this.module.FSInit === 'function') {
          await this.module.FSInit();
        }

        for (const dir of ['/roms', '/data', '/data/games', '/data/saves']) {
          try {
            if (typeof this.module.FS.mkdirTree === 'function') {
              this.module.FS.mkdirTree(dir);
            } else {
              this.module.FS.mkdir(dir);
            }
          } catch {}
        }

        const extMatch = file.name.match(/\.(gba|gbc|gb)$/i);
        const ext = extMatch ? extMatch[1].toLowerCase() : 'gba';
        const romPath = `/data/games/active_rom.${ext}`;

        try {
          this.module.FS.unlink(romPath);
        } catch {}

        this.module.FS.writeFile(romPath, bytes);

        const loaded = this.module.loadGame(romPath);
        if (loaded === false || loaded === 0) {
          throw new Error(`loadGame('${romPath}') retornou falso.`);
        }

        if (typeof this.module.resumeGame === 'function') {
          this.module.resumeGame();
        }

        if (typeof this.module.setVolume === 'function') {
          this.module.setVolume(0.6);
        }

        this.mode = 'WASM';
        this.romLoaded = true;
        this.hideSandboxOverlay();
        this.canvas.focus();

        if (this.fastForwardSpeed > 1) {
          this.setFastForward(this.fastForwardSpeed);
        }

        return { mode: 'WASM', romName: this.romName, romHash: this.romHash };
      } catch (err) {
        console.warn('[mGBA Bridge] Falha ao iniciar core WASM, usando fallback Sandbox:', err);
        this.stopMainLoopSafely();
      }
    }

    this.mode = 'SANDBOX';
    this.romLoaded = true;
    this.renderSandboxScreen();
    return { mode: 'SANDBOX', romName: this.romName, romHash: this.romHash };
  }

  activateSandboxDemo(romLabel = 'Pokemon_Emerald.gba') {
    this.stopMainLoopSafely();
    this.romName = romLabel;
    this.romHash = 'demo-emerald-sha1-9f84c2a1b7e0';
    this.mode = 'SANDBOX';
    this.romLoaded = true;
    this.renderSandboxScreen();
    return { mode: 'SANDBOX', romName: this.romName, romHash: this.romHash };
  }

  isReady() {
    return this.romLoaded;
  }

  async importSaveFile(file) {
    if (this.mode !== 'WASM' || !this.module || !this.module.FS) return false;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);

      for (const dir of ['/data', '/data/games', '/data/saves', '/roms']) {
        try {
          this.module.FS.mkdir(dir);
        } catch {}
      }

      this.module.FS.writeFile('/data/saves/active_rom.sav', bytes);
      if (typeof this.module.loadSave === 'function') {
        this.module.loadSave('/data/saves/active_rom.sav');
      } else {
        this.module.loadGame('/data/games/active_rom.gba');
      }
      this.cachedEwramBase = null;
      this.cachedIwramBase = null;
      this.detectedLayout = null;
      return true;
    } catch (err) {
      console.warn('[mGBA Bridge] Erro ao importar .sav:', err);
      return false;
    }
  }

  exportSaveFile() {
    if (this.mode === 'WASM' && this.module && this.module.FS) {
      try {
        const savName = (this.romName || 'pokemon_emerald.gba').replace(/\.(gba|gbc|gb)$/i, '.sav');
        const candidates = ['/data/saves/active_rom.sav', `/data/saves/${savName}`, `/roms/${savName}`];
        for (const p of candidates) {
          try {
            const data = this.module.FS.readFile(p);
            if (data && data.length > 0) {
              const blob = new Blob([data], { type: 'application/octet-stream' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = savName;
              a.click();
              URL.revokeObjectURL(url);
              return true;
            }
          } catch {}
        }
      } catch (err) {
        console.warn('[mGBA Bridge] Erro ao exportar .sav:', err);
      }
    }
    return false;
  }

  quickSave() {
    if (this.mode === 'WASM' && this.module) {
      try {
        if (typeof this.module.saveState === 'function') {
          const stateData = this.module.saveState();
          if (stateData) {
            localStorage.setItem('sl_quick_state', JSON.stringify(Array.from(stateData)));
            return true;
          }
        }
      } catch {}
    }
    return false;
  }

  quickLoad() {
    if (this.mode === 'WASM' && this.module) {
      try {
        const raw = localStorage.getItem('sl_quick_state');
        if (raw) {
          const arr = new Uint8Array(JSON.parse(raw));
          if (typeof this.module.loadState === 'function') {
            this.module.loadState(arr);
            return true;
          }
        }
      } catch {}
    }
    return false;
  }

  toggleMute() {
    this._isMuted = !this._isMuted;
    if (this.mode === 'WASM' && this.module) {
      try {
        if (typeof this.module.setVolume === 'function') {
          this.module.setVolume(this._isMuted ? 0 : 0.6);
        }
      } catch {}
    }
    return this._isMuted;
  }

  sendButtonInput(gbaBtn) {
    this.canvas.focus();
    if (!gbaBtn) return;

    if (this.mode === 'WASM' && typeof this.module?.buttonPress === 'function') {
      this.module.buttonPress(gbaBtn);
      setTimeout(() => {
        this.module?.buttonUnpress?.(gbaBtn);
      }, 90);
      return;
    }

    const mapped = this.keymap[gbaBtn];
    if (mapped) {
      const down = new KeyboardEvent('keydown', { code: mapped.code, bubbles: true });
      const up = new KeyboardEvent('keyup', { code: mapped.code, bubbles: true });
      this.canvas.dispatchEvent(down);
      setTimeout(() => this.canvas.dispatchEvent(up), 90);
    }
  }

  getHeapU8() {
    if (!this.module) return null;
    if (this.module.HEAPU8) return this.module.HEAPU8;
    if (this.module.wasmMemory && this.module.wasmMemory.buffer) {
      return new Uint8Array(this.module.wasmMemory.buffer);
    }
    return null;
  }

  /**
   * Verifica se `cachedEwramBase` ainda aponta para a EWRAM real do mGBA.
   * O Emscripten pode realocar o ArrayBuffer / mover buffers internos ao carregar um save ou iniciar o jogo.
   */
  isCachedEwramValid(heap) {
    if (this.cachedEwramBase === null || !this.detectedLayout) return false;
    const { countOff, partyOff } = this.detectedLayout;
    if (this.cachedEwramBase + partyOff + 100 > heap.length) return false;

    const count = heap[this.cachedEwramBase + countOff];
    if (count < 1 || count > 6) return false;
    return isValidGen3PokemonAt(heap, this.cachedEwramBase + partyOff);
  }

  _readHeapU32(heap, addr) {
    if (addr < 0 || addr + 4 > heap.length) return 0;
    return (heap[addr] | (heap[addr + 1] << 8) | (heap[addr + 2] << 16) | (heap[addr + 3] << 24)) >>> 0;
  }

  isValidIwramAt(heap, base, preferredVersion = null, requireTwoDistinct = false) {
    if (base === null || base < 0 || base + 0x8000 > heap.length) return false;
    const candidates =
      preferredVersion === 'firered'
        ? [{ version: 'firered', offs: [0x005008, 0x00500C, 0x005010] }]
        : preferredVersion === 'emerald'
          ? [{ version: 'emerald', offs: [0x005D8C, 0x005D90, 0x005D94] }]
          : [
              { version: 'emerald', offs: [0x005D8C, 0x005D90, 0x005D94] },
              { version: 'firered', offs: [0x005008, 0x00500C, 0x005010] }
            ];

    const isEwramPtr = (p) => p >= 0x02000000 && p <= 0x0203F000 && (p & 0x3) === 0;

    for (const c of candidates) {
      const [o1, o2, o3] = c.offs;
      const p1 = this._readHeapU32(heap, base + o1);
      const p2 = this._readHeapU32(heap, base + o2);
      const p3 = this._readHeapU32(heap, base + o3);
      if (isEwramPtr(p1) && isEwramPtr(p2) && isEwramPtr(p3) && p1 !== p2 && p2 !== p3 && p1 !== p3) {
        return true;
      }
      if (requireTwoDistinct && isEwramPtr(p1) && isEwramPtr(p2) && p1 !== p2) {
        return true;
      }
    }
    return false;
  }

  _getCandidateLayouts() {
    const code = this.romGameCode || '';
    if (code.startsWith('BPE')) {
      return [{ version: 'emerald', countOff: 0x0244E9, partyOff: 0x0244EC }];
    }
    if (code.startsWith('BPR') || code.startsWith('BPG')) {
      return [{ version: 'firered', countOff: 0x024029, partyOff: 0x024284 }];
    }
    return [
      { version: 'emerald', countOff: 0x0244E9, partyOff: 0x0244EC },
      { version: 'firered', countOff: 0x024029, partyOff: 0x024284 }
    ];
  }

  _scanEwramStandard(heap, step, requireAdjIwram = false) {
    const layouts = this._getCandidateLayouts();
    const maxBase = heap.length - 0x48000;
    for (const layout of layouts) {
      const { countOff, partyOff } = layout;
      for (let base = 0; base < maxBase; base += step) {
        const count = heap[base + countOff];
        if (count < 1 || count > 6) continue;
        if (!isValidGen3PokemonAt(heap, base + partyOff)) continue;
        if (count >= 2 && !isValidGen3PokemonAt(heap, base + partyOff + 100)) continue;
        if (requireAdjIwram && !this.isValidIwramAt(heap, base + 0x40000, layout.version, true)) {
          continue;
        }
        return { base, layout };
      }
    }
    return null;
  }

  _scanEwramDynamic(heap, base) {
    // Procura gPlayerParty em qualquer endereço de EWRAM (suporte a ROM hacks / revisões alternativas)
    for (let off = 0x020000; off <= 0x03D000; off += 4) {
      const slot = base + off;
      const level = heap[slot + 0x54];
      if (level < 1 || level > 100) continue;
      const maxHp = heap[slot + 0x58] | (heap[slot + 0x59] << 8);
      if (maxHp < 1 || maxHp > 999) continue;
      const hp = heap[slot + 0x56] | (heap[slot + 0x57] << 8);
      if (hp > maxHp) continue;

      let countOff = null;
      for (const delta of [3, 4, 2, 1]) {
        const c = heap[slot - delta];
        if (c >= 1 && c <= 6) {
          countOff = off - delta;
          break;
        }
      }
      if (countOff === null) continue;
      if (!isValidGen3PokemonAt(heap, slot)) continue;

      const count = heap[base + countOff];
      if (count >= 2 && !isValidGen3PokemonAt(heap, slot + 100)) continue;

      return {
        base,
        layout: {
          version: this.romGameCode?.startsWith('BPR') || this.romGameCode?.startsWith('BPG') ? 'firered' : 'emerald',
          countOff,
          partyOff: off,
          dynamic: true
        }
      };
    }
    return null;
  }

  scanHeapRegions() {
    const heap = this.getHeapU8();
    if (!heap) return;

    const ewramOk = this.isCachedEwramValid(heap);
    const iwramOk = this.isValidIwramAt(heap, this.cachedIwramBase, this.detectedLayout?.version, true);

    if (ewramOk && iwramOk) {
      return;
    }

    const now = Date.now();
    if (now - this.lastScanAt < 1500) return;
    this.lastScanAt = now;

    // mGBA WASM aloca EWRAM (256KB) e IWRAM (32KB) no início do heap (< 16MB)
    const lowLimit = Math.min(heap.length - 0x48000, 0x01000000);
    const layouts = this._getCandidateLayouts();
    const prefVer = this.detectedLayout?.version || null;

    let found = null;
    let fallbackFound = null;
    let foundIwram = null;

    // Varredura única de baixa latência (<1-2ms) nas páginas de 4096 bytes dos primeiros 16MB
    if (!ewramOk) {
      this.cachedEwramBase = null;
      this.detectedLayout = null;

      for (let base = 0; base < lowLimit; base += 4096) {
        if (foundIwram === null && base >= 0x40000 && this.isValidIwramAt(heap, base, prefVer, false)) {
          foundIwram = base;
        }

        for (let l = 0; l < layouts.length; l++) {
          const layout = layouts[l];
          const count = heap[base + layout.countOff];
          if (count < 1 || count > 6) continue;
          if (!isValidGen3PokemonAt(heap, base + layout.partyOff)) continue;
          if (count >= 2 && !isValidGen3PokemonAt(heap, base + layout.partyOff + 100)) continue;

          if (this.isValidIwramAt(heap, base + 0x40000, layout.version, true)) {
            found = { base, layout };
            break;
          }
          if (!fallbackFound) {
            fallbackFound = { base, layout };
          }
        }
        if (found) break;
      }

      if (!found && fallbackFound) {
        found = fallbackFound;
      }

      // Fallback dinâmico para ROM hacks: se localizamos a IWRAM pelos 3 ponteiros, checamos a EWRAM adjacente
      if (!found && foundIwram !== null) {
        const candidateEwram = foundIwram - 0x40000;
        if (candidateEwram >= 0 && candidateEwram < lowLimit) {
          found = this._scanEwramDynamic(heap, candidateEwram);
          if (found) {
            this.cachedIwramBase = foundIwram;
          }
        }
      }

      // Varredura dinâmica fatiada (no máximo 2 páginas por tick nos primeiros 2MB — <0.5ms, sem travar FPS)
      if (!found) {
        const dynLimit = Math.min(heap.length - 0x48000, 0x00200000);
        let cursor = this._dynamicScanCursor || 0;
        for (let checked = 0; checked < 2 && cursor < dynLimit; checked++, cursor += 4096) {
          found = this._scanEwramDynamic(heap, cursor);
          if (found) break;
        }
        this._dynamicScanCursor = cursor >= dynLimit ? 0 : cursor;
      }

      if (found) {
        this.cachedEwramBase = found.base;
        this.detectedLayout = found.layout;
      }
    } else if (!iwramOk) {
      for (let base = 0; base < lowLimit; base += 4096) {
        if (this.isValidIwramAt(heap, base, prefVer, false)) {
          foundIwram = base;
          break;
        }
      }
    }

    if (!this.isValidIwramAt(heap, this.cachedIwramBase, this.detectedLayout?.version, true)) {
      this.cachedIwramBase = null;
      const ver = this.detectedLayout?.version || null;

      // No mGBA, IWRAM fica imediatamente após EWRAM (ewramBase + 0x40000)
      if (this.cachedEwramBase !== null) {
        const adjacentIwram = this.cachedEwramBase + 0x40000;
        if (this.isValidIwramAt(heap, adjacentIwram, ver, true)) {
          this.cachedIwramBase = adjacentIwram;
        }
      }

      if (this.cachedIwramBase === null && foundIwram !== null) {
        this.cachedIwramBase = foundIwram;
      }
    }

    if (!this._loggedDetection && (this.cachedEwramBase !== null || this.cachedIwramBase !== null)) {
      this._loggedDetection = true;
      console.info('[mGBA Bridge] Regiões de RAM localizadas:', {
        romTitle: this.romTitle,
        romGameCode: this.romGameCode,
        ewramBase: this.cachedEwramBase,
        iwramBase: this.cachedIwramBase,
        layout: this.detectedLayout
      });
    }
  }

  getDiagnostics() {
    const heap = this.getHeapU8();
    return {
      mode: this.mode,
      romLoaded: this.romLoaded,
      romName: this.romName,
      romTitle: this.romTitle,
      romGameCode: this.romGameCode,
      hasModule: !!this.module,
      hasHEAPU8: !!this.module?.HEAPU8,
      heapLength: heap ? heap.length : 0,
      cachedEwramBase: this.cachedEwramBase,
      cachedIwramBase: this.cachedIwramBase,
      detectedLayout: this.detectedLayout
    };
  }

  resolveWasmPointer(gbaAddress) {
    const heap = this.getHeapU8();
    if (!heap) return 0;
    const region = (gbaAddress >>> 24) & 0xFF;
    const offset = gbaAddress & 0x00FFFFFF;

    if (region === 0x02) {
      if (typeof this.module._getEwramPtr === 'function') {
        return this.module._getEwramPtr() + offset;
      }
      if (!this.isCachedEwramValid(heap)) this.scanHeapRegions();
      if (this.cachedEwramBase !== null) return this.cachedEwramBase + offset;
    }

    if (region === 0x03) {
      if (typeof this.module._getIwramPtr === 'function') {
        return this.module._getIwramPtr() + offset;
      }
      if (!this.isValidIwramAt(heap, this.cachedIwramBase, this.detectedLayout?.version, true)) {
        this.scanHeapRegions();
      }
      if (this.cachedIwramBase !== null) return this.cachedIwramBase + offset;
    }

    return 0;
  }

  readBytes(gbaAddress, length) {
    const heap = this.getHeapU8();
    if (this.mode === 'WASM') {
      if (!heap) return null;
      const ptr = this.resolveWasmPointer(gbaAddress);
      if (ptr > 0 && ptr + length <= heap.length) {
        return heap.slice(ptr, ptr + length);
      }
      return null;
    }
    const offset = gbaAddress & 0x00FFFFFF;
    return this.virtualRam.slice(offset, offset + length);
  }

  writeBytes(gbaAddress, data) {
    const heap = this.getHeapU8();
    if (this.mode === 'WASM') {
      if (!heap) return false;
      const ptr = this.resolveWasmPointer(gbaAddress);
      if (ptr > 0 && ptr + data.length <= heap.length) {
        heap.set(data, ptr);
        return true;
      }
      return false;
    }
    const offset = gbaAddress & 0x00FFFFFF;
    this.virtualRam.set(data, offset);
    return true;
  }

  renderSandboxScreen(statusLine = 'Monitor de RAM & Soul Link Ativo') {
    const wrapper = this.canvas?.parentElement;
    if (!wrapper) return;

    let overlay = document.getElementById('sandbox-screen-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'sandbox-screen-overlay';
      overlay.className = 'sandbox-screen-overlay';
      wrapper.appendChild(overlay);
    }

    const ffTag = this.fastForwardSpeed > 1 ? ` • ⚡ ${this.fastForwardSpeed}x` : '';

    overlay.innerHTML = `
      <div class="sandbox-frame">
        <div class="sandbox-title">EMERALD SOUL LINK ENGINE</div>
        <div class="sandbox-rom">ROM: ${this._escapeHtml(this.romName || 'Nenhuma ROM')}</div>
        <div class="sandbox-mode">MODO: ${this._escapeHtml(this.mode)}${this._escapeHtml(ffTag)}</div>
        <div class="sandbox-status">${this._escapeHtml(statusLine)}</div>
      </div>
    `;
    overlay.classList.remove('hidden');
  }

  hideSandboxOverlay() {
    const overlay = document.getElementById('sandbox-screen-overlay');
    if (overlay) {
      overlay.classList.add('hidden');
    }
  }

  _escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
