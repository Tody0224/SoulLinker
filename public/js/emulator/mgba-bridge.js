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

const STORAGE_KEYMAP_KEY = 'sl_gba_keymap_v3';
const STORAGE_FF_MODE_KEY = 'sl_gba_ff_mode_v1'; // 'toggle' | 'hold'
const STORAGE_VOLUME_KEY = 'sl_gba_volume_v1';
const STORAGE_MUTED_KEY = 'sl_gba_muted_v1';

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

/**
 * Valida rapidamente se os 100 bytes em `heap[slotAddr..slotAddr+100]` correspondem a um
 * Pokémon legítimo da 3ª Geração (checksum oficial de 16 bits dos 48 bytes criptografados).
 */
export function isValidGen3PokemonAt(heap, slotAddr) {
  if (slotAddr < 0 || slotAddr + 100 > heap.length) return false;

  // Pre-filtros baratos em bytes nao criptografados antes de calcular o checksum de 48 bytes
  const miscFlags = heap[slotAddr + 0x13];
  if ((miscFlags & 0x03) !== 0x02) return false; // hasSpecies = 1, isBadEgg = 0

  const lang = heap[slotAddr + 0x12];
  if (lang < 1 || lang > 7) return false;

  // Bytes 0x1E..0x1F (campo unused) sao sempre 0x0000 na Gen 3
  if (heap[slotAddr + 0x1e] !== 0 || heap[slotAddr + 0x1f] !== 0) return false;

  const level = heap[slotAddr + 0x54];
  if (level < 1 || level > 100) return false;

  const hp = heap[slotAddr + 0x56] | (heap[slotAddr + 0x57] << 8);
  const maxHp = heap[slotAddr + 0x58] | (heap[slotAddr + 0x59] << 8);
  if (maxHp < 1 || maxHp > 999 || hp > maxHp) return false;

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
  for (let i = 0; i < 48; i += 4) {
    const off = slotAddr + 0x20 + i;
    const encWord =
      (heap[off] | (heap[off + 1] << 8) | (heap[off + 2] << 16) | (heap[off + 3] << 24)) >>> 0;
    const decWord = (encWord ^ key) >>> 0;
    computedChecksum = (computedChecksum + (decWord & 0xffff) + ((decWord >>> 16) & 0xffff)) & 0xffff;
  }

  return computedChecksum === storedChecksum;
}

export const GEN3_EWRAM_LAYOUTS = [
  { version: 'emerald', countOff: 0x0244E9, partyOff: 0x0244EC, sb1PtrOff: 0x005D8C, sb2PtrOff: 0x005D90, storagePtrOff: 0x005D94 },
  { version: 'firered', countOff: 0x024029, partyOff: 0x024284, sb1PtrOff: 0x005008, sb2PtrOff: 0x00500C, storagePtrOff: 0x005010 }
];

function readU32LE(heap, off) {
  return (heap[off] | (heap[off + 1] << 8) | (heap[off + 2] << 16) | (heap[off + 3] << 24)) >>> 0;
}

/**
 * Localiza a base da EWRAM (256 KB) no heap WebAssembly em passos progressivos.
 * No mGBA WASM (Emscripten), buffers grandes via mmap sao alinhados em 64 KB (65536 bytes),
 * tornando a varredura praticamente instantanea (< 1 ms).
 */
export function scanEwramInHeap(heap, preferredVersion = null, { deep = true } = {}) {
  if (!heap || heap.length < 0x40000) return null;
  const maxBase = heap.length - 0x40000;

  const layouts = preferredVersion
    ? [
        ...GEN3_EWRAM_LAYOUTS.filter((l) => l.version === preferredVersion),
        ...GEN3_EWRAM_LAYOUTS.filter((l) => l.version !== preferredVersion)
      ]
    : GEN3_EWRAM_LAYOUTS;

  const strides = deep ? [65536, 4096, 16, 8] : [65536, 4096];

  for (const stride of strides) {
    for (const layout of layouts) {
      const { countOff, partyOff } = layout;

      for (let base = 0; base <= maxBase; base += stride) {
        if (stride === 4096 && (base & 0xffff) === 0) continue;
        if (stride === 16 && (base & 0xfff) === 0) continue;
        if (stride === 8 && (base & 0xf) === 0) continue;

        const count = heap[base + countOff];
        if (count < 1 || count > 6) continue;

        const slot0 = base + partyOff;
        if ((heap[slot0 + 0x13] & 0x03) !== 0x02) continue;

        if (!isValidGen3PokemonAt(heap, slot0)) continue;

        if (count >= 2 && !isValidGen3PokemonAt(heap, slot0 + 100)) continue;

        if (count < 6) {
          const emptySlot = slot0 + count * 100;
          if (readU32LE(heap, emptySlot) !== 0) continue;
        }

        return { base, layout };
      }
    }
  }

  return null;
}

/**
 * Localiza a base da IWRAM (32 KB) no heap WebAssembly validando o trio consecutivo
 * de ponteiros (gSaveBlock1Ptr, gSaveBlock2Ptr, gPokemonStoragePtr) e conferindo
 * os dados apontados dentro da EWRAM ja localizada.
 */
export function scanIwramInHeap(heap, ewramBase, layout, { deep = true } = {}) {
  if (!heap || ewramBase === null || !layout || heap.length < 0x8000) return null;

  const maxBase = heap.length - 0x8000;
  const { sb1PtrOff, sb2PtrOff, storagePtrOff, partyOff } = layout;
  const partyOtId = readU32LE(heap, ewramBase + partyOff + 0x04);

  const isEwramPtr = (p) => p >= 0x02000000 && p <= 0x0203f800 && (p & 0x3) === 0;
  const strides = deep ? [65536, 4096, 16, 8] : [65536, 4096];

  let fallbackCandidate = null;

  for (const stride of strides) {
    for (let base = 0; base <= maxBase; base += stride) {
      if (stride === 4096 && (base & 0xffff) === 0) continue;
      if (stride === 16 && (base & 0xfff) === 0) continue;
      if (stride === 8 && (base & 0xf) === 0) continue;

      const sb1 = readU32LE(heap, base + sb1PtrOff);
      if (!isEwramPtr(sb1)) continue;

      const sb2 = readU32LE(heap, base + sb2PtrOff);
      if (!isEwramPtr(sb2) || sb2 === sb1) continue;

      const storage = readU32LE(heap, base + storagePtrOff);
      if (!isEwramPtr(storage) || storage === sb1 || storage === sb2) continue;

      const sb2Local = ewramBase + (sb2 & 0x03ffff);
      const storageLocal = ewramBase + (storage & 0x03ffff);
      if (sb2Local + 0x20 > heap.length || storageLocal + 4 > heap.length) continue;

      const gender = heap[sb2Local + 0x08];
      const currentBox = readU32LE(heap, storageLocal);
      if (gender > 1 || currentBox > 13) continue;

      const trainerId = readU32LE(heap, sb2Local + 0x0a);
      if (partyOtId !== 0 && trainerId === partyOtId) {
        return base;
      }

      if (fallbackCandidate === null) {
        fallbackCandidate = base;
      }
    }
    if (fallbackCandidate !== null) return fallbackCandidate;
  }

  return fallbackCandidate;
}

export class MgbaBridge {
  constructor(canvasElement, options = {}) {
    this.canvas = canvasElement;
    this.module = null;
    this.wasmMemory = null;
    this._heapU8 = null;
    this.mode = 'IDLE'; // 'IDLE' | 'WASM'
    this.romLoaded = false;
    this.romName = '';
    this.romHash = '';
    this._lastRomFile = null;
    this._lastRomBytes = null;
    this.cachedEwramBase = null;
    this.cachedIwramBase = null;
    this.detectedLayout = null;
    this.preferredGameVersion = null;
    this.lastScanAt = 0;
    this._ewramDeepCursor = 0;
    this._iwramDeepCursor = 0;

    // Fast Forward state
    this.fastForwardSpeed = 1; // 1, 2, 3, 4
    this.preferredFastForwardSpeed = 3;
    this.fastForwardMode = localStorage.getItem(STORAGE_FF_MODE_KEY) || 'toggle'; // 'toggle' | 'hold'
    this._ffInterval = null;
    this._activePressedButtons = new Set();
    this.onFastForwardChange = options.onFastForwardChange || (() => {});
    this.onKeymapChange = options.onKeymapChange || (() => {});
    this.onVolumeChange = options.onVolumeChange || (() => {});
    this.onInputOverride = options.onInputOverride || null;

    // Volume state (0.0 .. 1.0)
    const savedVol = parseFloat(localStorage.getItem(STORAGE_VOLUME_KEY));
    this.volume = Number.isFinite(savedVol) ? Math.max(0, Math.min(1, savedVol)) : 0.6;
    this.muted = localStorage.getItem(STORAGE_MUTED_KEY) === '1';

    // Controles customizados
    this.keymap = this.loadKeymap();
    this.isRemapping = false;
    this.keyboardActive = true;

    this._installGlobalKeyboardInterceptor();
  }

  getEffectiveVolume() {
    return this.muted ? 0 : this.volume;
  }

  _applyModuleVolume() {
    if (this.mode === 'WASM' && this.module) {
      try {
        if (typeof this.module.setVolume === 'function') {
          this.module.setVolume(this.getEffectiveVolume());
        }
      } catch {}
    }
  }

  setVolume(level) {
    const clamped = Math.max(0, Math.min(1, Number(level)));
    if (!Number.isFinite(clamped)) return this.getEffectiveVolume();
    this.volume = clamped;
    this.muted = clamped === 0;
    try {
      localStorage.setItem(STORAGE_VOLUME_KEY, String(this.volume));
      localStorage.setItem(STORAGE_MUTED_KEY, this.muted ? '1' : '0');
    } catch {}
    this._applyModuleVolume();
    this.onVolumeChange(this.volume, this.muted);
    return this.getEffectiveVolume();
  }

  toggleMute() {
    if (this.muted) {
      this.muted = false;
      if (this.volume <= 0) this.volume = 0.6;
    } else {
      this.muted = true;
    }
    try {
      localStorage.setItem(STORAGE_VOLUME_KEY, String(this.volume));
      localStorage.setItem(STORAGE_MUTED_KEY, this.muted ? '1' : '0');
    } catch {}
    this._applyModuleVolume();
    this.onVolumeChange(this.volume, this.muted);
    return this.getEffectiveVolume();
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
        if (!this.keyboardActive || this.isRemapping || isTypingTarget(e.target)) return;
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
          if (typeof this.onInputOverride === 'function') {
            this.onInputOverride(matchedBtn, 'down');
          } else {
            this.pressGbaButton(matchedBtn);
          }
        }
      },
      true
    );

    window.addEventListener(
      'keyup',
      (e) => {
        if (!this.keyboardActive || this.isRemapping) return;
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
          if (typeof this.onInputOverride === 'function') {
            this.onInputOverride(matchedBtn, 'up');
          } else {
            this.releaseGbaButton(matchedBtn);
          }
        }
      },
      true
    );

    window.addEventListener('blur', () => {
      for (const btn of Array.from(this._activePressedButtons)) {
        if (typeof this.onInputOverride === 'function') {
          this.onInputOverride(btn, 'up');
        } else {
          this.releaseGbaButton(btn);
        }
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

  pressButton(btnId, { bypassOverride = false } = {}) {
    if (!bypassOverride && typeof this.onInputOverride === 'function') {
      this.onInputOverride(btnId, 'down');
      return;
    }
    this.pressGbaButton(btnId);
  }

  releaseButton(btnId, { bypassOverride = false } = {}) {
    if (!bypassOverride && typeof this.onInputOverride === 'function') {
      this.onInputOverride(btnId, 'up');
      return;
    }
    this.releaseGbaButton(btnId);
  }

  pause() {
    if (this.mode !== 'WASM' || !this.module) return;
    for (const btn of Array.from(this._activePressedButtons)) {
      this.releaseGbaButton(btn);
    }
    this._activePressedButtons.clear();
    try {
      this.module.pauseGame?.();
    } catch {}
    this.isPaused = true;
  }

  resume() {
    if (this.mode !== 'WASM' || !this.module) return;
    try {
      this.module.resumeGame?.();
    } catch {}
    this.isPaused = false;
  }

  setFastForward(multiplier = 1) {
    const speed = Math.max(1, Math.min(4, Number(multiplier) || 1));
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
    const order = [1, 2, 3, 4];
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

    // Garante preserveDrawingBuffer para os shaders WebGL (xBR / HQx / Bilinear Afiada / Cor GBA) lerem cada frame
    const origGetContext = fresh.getContext.bind(fresh);
    fresh.getContext = (type, attrs) => {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
        return origGetContext(type, { ...(attrs || {}), preserveDrawingBuffer: true });
      }
      return origGetContext(type, attrs);
    };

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

  async loadRomFile(file, romBytesOverride = null) {
    const buffer = romBytesOverride ? null : await file.arrayBuffer();
    const bytes = romBytesOverride instanceof Uint8Array ? romBytesOverride : new Uint8Array(buffer);
    this.romName = file.name;
    this._lastRomFile = file;
    this._lastRomBytes = bytes;
    this.romHash = await this.computeSha1(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    this.cachedEwramBase = null;
    this.cachedIwramBase = null;
    this.detectedLayout = null;

    await this._ensureMgbaDataAvailable();
    const mGBAFactory = await this.ensureMgbaFactory();

    if (typeof mGBAFactory === 'function') {
      try {
        this.stopMainLoopSafely();
        this.module = null;
        this.wasmMemory = null;
        this._heapU8 = null;

        const cleanCanvas = this.getCleanCanvas();
        let capturedMemory = null;

        this.module = await mGBAFactory({
          canvas: cleanCanvas,
          locateFile: (path) => `/vendor/mgba/${path}`,
          instantiateWasm: (imports, successCallback) => {
            for (const ns of Object.values(imports || {})) {
              if (ns && typeof ns === 'object') {
                for (const val of Object.values(ns)) {
                  if (val instanceof WebAssembly.Memory) {
                    capturedMemory = val;
                  }
                }
              }
            }

            (async () => {
              try {
                const resp = await fetch('/vendor/mgba/mgba.wasm');
                if (!resp.ok) {
                  throw new Error(`HTTP ${resp.status} ao baixar mgba.wasm`);
                }
                let result;
                if (typeof WebAssembly.instantiateStreaming === 'function') {
                  try {
                    result = await WebAssembly.instantiateStreaming(resp.clone(), imports);
                  } catch {
                    const buf = await resp.arrayBuffer();
                    result = await WebAssembly.instantiate(buf, imports);
                  }
                } else {
                  const buf = await resp.arrayBuffer();
                  result = await WebAssembly.instantiate(buf, imports);
                }

                if (!capturedMemory && result.instance?.exports) {
                  for (const exp of Object.values(result.instance.exports)) {
                    if (exp instanceof WebAssembly.Memory) {
                      capturedMemory = exp;
                    }
                  }
                }
                this.wasmMemory = capturedMemory;
                if (this.wasmMemory?.buffer) {
                  this._heapU8 = new Uint8Array(this.wasmMemory.buffer);
                }
                successCallback(result.instance, result.module);
              } catch (err) {
                console.error('[mGBA Bridge] Erro ao instanciar mgba.wasm:', err);
              }
            })();

            return {};
          }
        });

        if (capturedMemory && !this.wasmMemory) {
          this.wasmMemory = capturedMemory;
          this._heapU8 = new Uint8Array(capturedMemory.buffer);
        }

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
          throw new Error('Arquivo incompatível.');
        }

        if (typeof this.module.resumeGame === 'function') {
          this.module.resumeGame();
        }

        if (typeof this.module.setVolume === 'function') {
          this.module.setVolume(this.getEffectiveVolume());
        }

        this.mode = 'WASM';
        this.romLoaded = true;
        this.canvas.focus();

        if (this.fastForwardSpeed > 1) {
          this.setFastForward(this.fastForwardSpeed);
        }

        return { mode: 'WASM', romName: this.romName, romHash: this.romHash, romBytes: bytes };
      } catch (err) {
        this.stopMainLoopSafely();
        this.mode = 'IDLE';
        this.romLoaded = false;
        console.error('[GBA Load Error]', err);
        throw new Error('Não foi possível abrir este arquivo .gba.');
      }
    }

    this.mode = 'IDLE';
    this.romLoaded = false;
    throw new Error('Não foi possível iniciar o jogo neste navegador.');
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

  async eraseSaveData({ reloadRom = true, romBytesOverride = null } = {}) {
    if (this.mode === 'WASM' && this.module && this.module.FS) {
      this.stopMainLoopSafely();
      const fsApi = this.module.FS;
      const unlinkSafe = (p) => {
        if (!p) return;
        try {
          fsApi.unlink(p);
        } catch {}
      };

      unlinkSafe(this.module.saveName);
      unlinkSafe(this.module.autoSaveStateName);
      unlinkSafe('/data/saves/active_rom.sav');
      if (this.romName) {
        const savName = this.romName.replace(/\.(gba|gbc|gb)$/i, '.sav');
        unlinkSafe(`/data/saves/${savName}`);
        unlinkSafe(`/roms/${savName}`);
      }

      for (const dir of ['/data/saves', '/autosave', '/data/states']) {
        try {
          const entries = fsApi.readdir(dir) || [];
          for (const entry of entries) {
            if (entry === '.' || entry === '..') continue;
            unlinkSafe(`${dir}/${entry}`);
          }
        } catch {}
      }

      if (typeof this.module.FSSync === 'function') {
        try {
          await this.module.FSSync();
        } catch (err) {
          console.warn('[mGBA Bridge] Falha ao sincronizar limpeza do save:', err);
        }
      }
    } else if (typeof indexedDB !== 'undefined') {
      const deleteDb = (name) =>
        new Promise((resolve) => {
          let done = false;
          const finish = () => {
            if (!done) {
              done = true;
              resolve();
            }
          };
          try {
            const req = indexedDB.deleteDatabase(name);
            req.onsuccess = finish;
            req.onerror = finish;
            req.onblocked = finish;
          } catch {
            finish();
          }
          setTimeout(finish, 1200);
        });
      await Promise.all([deleteDb('/data'), deleteDb('/autosave')]);
    }

    this.cachedEwramBase = null;
    this.cachedIwramBase = null;
    this.detectedLayout = null;

    if (reloadRom && this._lastRomFile) {
      await this.loadRomFile(this._lastRomFile, romBytesOverride || this._lastRomBytes);
      return { erased: true, reloaded: true };
    }
    return { erased: true, reloaded: false };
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
    if (this.wasmMemory && this.wasmMemory.buffer) {
      if (!this._heapU8 || this._heapU8.buffer !== this.wasmMemory.buffer) {
        this._heapU8 = new Uint8Array(this.wasmMemory.buffer);
      }
      return this._heapU8;
    }
    if (!this.module) return null;
    if (this.module.HEAPU8) return this.module.HEAPU8;
    if (this.module.wasmMemory && this.module.wasmMemory.buffer) {
      return new Uint8Array(this.module.wasmMemory.buffer);
    }
    return null;
  }

  /**
   * Verifica se `cachedEwramBase` ainda aponta para a EWRAM real do mGBA.
   */
  isCachedEwramValid(heap) {
    if (this.cachedEwramBase === null || !this.detectedLayout) return false;
    const { countOff, partyOff } = this.detectedLayout;
    if (this.cachedEwramBase + partyOff + 100 > heap.length) return false;

    const count = heap[this.cachedEwramBase + countOff];
    if (count < 1 || count > 6) return false;
    return isValidGen3PokemonAt(heap, this.cachedEwramBase + partyOff);
  }

  /**
   * Varredura incremental com orçamento máximo de 2.5ms por ciclo para nunca travar
   * o frame de 16.6ms (60fps) nem causar engasgos de áudio no mGBA WASM.
   */
  _scanEwramChunkBudgeted(heap, budgetMs = 2.5) {
    if (!heap || heap.length < 0x40000) return null;
    const maxBase = heap.length - 0x40000;
    const layouts = this.preferredGameVersion
      ? [
          ...GEN3_EWRAM_LAYOUTS.filter((l) => l.version === this.preferredGameVersion),
          ...GEN3_EWRAM_LAYOUTS.filter((l) => l.version !== this.preferredGameVersion)
        ]
      : GEN3_EWRAM_LAYOUTS;

    const t0 = performance.now();
    let base = this._ewramDeepCursor;
    if (base > maxBase) base = 0;

    let steps = 0;
    while (base <= maxBase) {
      if ((base & 0xfff) !== 0) {
        for (let li = 0; li < layouts.length; li++) {
          const layout = layouts[li];
          const count = heap[base + layout.countOff];
          if (count < 1 || count > 6) continue;
          const slot0 = base + layout.partyOff;
          if ((heap[slot0 + 0x13] & 0x03) !== 0x02) continue;
          if (!isValidGen3PokemonAt(heap, slot0)) continue;
          if (count >= 2 && !isValidGen3PokemonAt(heap, slot0 + 100)) continue;
          if (count < 6 && readU32LE(heap, slot0 + count * 100) !== 0) continue;
          this._ewramDeepCursor = 0;
          return { base, layout };
        }
      }
      base += 8;
      steps++;
      if ((steps & 4095) === 0 && performance.now() - t0 >= budgetMs) {
        this._ewramDeepCursor = base;
        return null;
      }
    }

    this._ewramDeepCursor = 0;
    return null;
  }

  _scanIwramChunkBudgeted(heap, ewramBase, layout, budgetMs = 2.5) {
    if (!heap || ewramBase === null || !layout || heap.length < 0x8000) return null;
    const maxBase = heap.length - 0x8000;
    const { sb1PtrOff, sb2PtrOff, storagePtrOff, partyOff } = layout;
    const partyOtId = readU32LE(heap, ewramBase + partyOff + 0x04);
    const isEwramPtr = (p) => p >= 0x02000000 && p <= 0x0203f800 && (p & 0x3) === 0;

    const t0 = performance.now();
    let base = this._iwramDeepCursor;
    if (base > maxBase) base = 0;

    let steps = 0;
    while (base <= maxBase) {
      if ((base & 0xfff) !== 0) {
        const sb1 = readU32LE(heap, base + sb1PtrOff);
        if (isEwramPtr(sb1)) {
          const sb2 = readU32LE(heap, base + sb2PtrOff);
          if (isEwramPtr(sb2) && sb2 !== sb1) {
            const storage = readU32LE(heap, base + storagePtrOff);
            if (isEwramPtr(storage) && storage !== sb1 && storage !== sb2) {
              const sb2Local = ewramBase + (sb2 & 0x03ffff);
              const storageLocal = ewramBase + (storage & 0x03ffff);
              if (sb2Local + 0x20 <= heap.length && storageLocal + 4 <= heap.length) {
                const gender = heap[sb2Local + 0x08];
                const currentBox = readU32LE(heap, storageLocal);
                if (gender <= 1 && currentBox <= 13) {
                  const trainerId = readU32LE(heap, sb2Local + 0x0a);
                  if (partyOtId === 0 || trainerId === partyOtId) {
                    this._iwramDeepCursor = 0;
                    return base;
                  }
                }
              }
            }
          }
        }
      }
      base += 8;
      steps++;
      if ((steps & 4095) === 0 && performance.now() - t0 >= budgetMs) {
        this._iwramDeepCursor = base;
        return null;
      }
    }

    this._iwramDeepCursor = 0;
    return null;
  }

  scanHeapRegions() {
    const heap = this.getHeapU8();
    if (!heap) return;

    if (this.isCachedEwramValid(heap) && this.cachedIwramBase !== null) {
      return;
    }

    const now = performance.now();
    if (now - this.lastScanAt < 1200) return;
    this.lastScanAt = now;

    if (!this.isCachedEwramValid(heap)) {
      this.cachedEwramBase = null;
      this.cachedIwramBase = null;
      this.detectedLayout = null;

      // 1) Varredura alinhada 64KB/4KB (< 0.3ms)
      let found = scanEwramInHeap(heap, this.preferredGameVersion, { deep: false });
      // 2) Se não estiver alinhada a 4KB, avança fatia de no máximo 2.5ms sem engasgar o emulador
      if (!found) {
        found = this._scanEwramChunkBudgeted(heap, 2.5);
      }
      if (found) {
        this.cachedEwramBase = found.base;
        this.detectedLayout = found.layout;
        this._iwramDeepCursor = 0;
      }
    }

    if (this.cachedEwramBase !== null && this.cachedIwramBase === null && this.detectedLayout) {
      let foundIwram = scanIwramInHeap(heap, this.cachedEwramBase, this.detectedLayout, { deep: false });
      if (foundIwram === null) {
        foundIwram = this._scanIwramChunkBudgeted(heap, this.cachedEwramBase, this.detectedLayout, 2.5);
      }
      if (foundIwram !== null) {
        this.cachedIwramBase = foundIwram;
      }
    }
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
      if (this.cachedEwramBase === null || !this.isCachedEwramValid(heap)) {
        this.scanHeapRegions();
      }
      if (this.cachedEwramBase !== null) return this.cachedEwramBase + offset;
    }

    if (region === 0x03) {
      if (typeof this.module._getIwramPtr === 'function') {
        return this.module._getIwramPtr() + offset;
      }
      if (this.cachedIwramBase === null) this.scanHeapRegions();
      if (this.cachedIwramBase !== null) return this.cachedIwramBase + offset;
    }

    return 0;
  }

  readBytes(gbaAddress, length) {
    const heap = this.getHeapU8();
    if (this.mode === 'WASM' && heap) {
      const ptr = this.resolveWasmPointer(gbaAddress);
      if (ptr > 0 && ptr + length <= heap.length) {
        // Zero-copy view: evita milhares de alocações/GC por segundo durante a emulação
        return heap.subarray(ptr, ptr + length);
      }
    }
    return null;
  }

  writeBytes(gbaAddress, data) {
    const heap = this.getHeapU8();
    if (this.mode === 'WASM' && heap) {
      const ptr = this.resolveWasmPointer(gbaAddress);
      if (ptr > 0 && ptr + data.length <= heap.length) {
        heap.set(data, ptr);
      }
    }
  }

  releaseSession() {
    this.stopMainLoopSafely();
    this.mode = 'IDLE';
    this.module = null;
    this.wasmMemory = null;
    this._heapU8 = null;
    this.cachedEwramBase = null;
    this.cachedIwramBase = null;
    this.detectedLayout = null;
    this.romHash = null;
    this.romName = null;
  }

  dispose() {
    this.releaseSession();
  }
}
