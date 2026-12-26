/**
 * Ponte direta com o core open-source DeSmuME WebAssembly (/vendor/nds/desmume-core.js + desmond.wasm).
 * Recursos:
 *  - Renderização dupla 256x192 (tela superior + tela inferior touch) com pixel-perfect crisp rendering
 *  - Stylus via mouse e toque na tela inferior com conversão exata para coordenadas 0..255 / 0..191
 *  - Áudio estéreo via AudioWorklet + GainNode compartilhando o controle de volume/mute do Soulinker
 *  - Mapeamento customizável de 12 botões do Nintendo DS (D-Pad, A, B, X, Y, L, R, Start, Select)
 *  - Persistência automática de save (.sav) em IndexedDB + Importar/Exportar .sav
 *  - Detecção de cabeçalho de ROMs Pokémon Gen 5 (Black, White, Black 2, White 2)
 */

import { formatKeyLabel } from './mgba-bridge.js';

export const NDS_SCREEN_WIDTH = 256;
export const NDS_SCREEN_HEIGHT = 192;
const NDS_FB_BYTES = NDS_SCREEN_WIDTH * NDS_SCREEN_HEIGHT * 4; // 196608
const NDS_SAMPLE_RATE = 47860;

export const DEFAULT_NDS_KEYMAP = {
  Up: { code: 'ArrowUp', label: '↑' },
  Down: { code: 'ArrowDown', label: '↓' },
  Left: { code: 'ArrowLeft', label: '←' },
  Right: { code: 'ArrowRight', label: '→' },
  A: { code: 'KeyZ', label: 'Z' },
  B: { code: 'KeyX', label: 'X' },
  X: { code: 'KeyC', label: 'C' },
  Y: { code: 'KeyV', label: 'V' },
  L: { code: 'KeyQ', label: 'Q' },
  R: { code: 'KeyW', label: 'W' },
  Start: { code: 'Enter', label: 'Enter' },
  Select: { code: 'Backspace', label: 'Backspace' }
};

export const NDS_BUTTON_LIST = [
  { id: 'Up', name: 'D-Pad Cima' },
  { id: 'Down', name: 'D-Pad Baixo' },
  { id: 'Left', name: 'D-Pad Esquerda' },
  { id: 'Right', name: 'D-Pad Direita' },
  { id: 'A', name: 'Botão A' },
  { id: 'B', name: 'Botão B' },
  { id: 'X', name: 'Botão X' },
  { id: 'Y', name: 'Botão Y' },
  { id: 'L', name: 'Botão L' },
  { id: 'R', name: 'Botão R' },
  { id: 'Start', name: 'Start' },
  { id: 'Select', name: 'Select' }
];

// Bits oficiais do desmond.wasm (_runFrame keyMask)
export const NDS_KEY_BITS = {
  Right: 0,
  Left: 1,
  Down: 2,
  Up: 3,
  Select: 4,
  Start: 5,
  B: 6,
  A: 7,
  Y: 8,
  X: 9,
  L: 10,
  R: 11
};

const STORAGE_NDS_KEYMAP_KEY = 'sl_nds_keymap_v3';
const STORAGE_VOLUME_KEY = 'sl_gba_volume_v1';
const STORAGE_MUTED_KEY = 'sl_gba_muted_v1';
const IDB_NAME = 'soulinker_nds_saves';
const IDB_STORE = 'saves';

// Prefixos de 3 letras do GameCode no cabeçalho NDS (0x0C..0x0F)
const NDS_GAME_CODE_MAP = {
  IRB: { gameVersion: 'bw', gameName: 'Pokémon Black' },
  IRA: { gameVersion: 'bw', gameName: 'Pokémon White' },
  IRE: { gameVersion: 'b2w2', gameName: 'Pokémon Black 2' },
  IRD: { gameVersion: 'b2w2', gameName: 'Pokémon White 2' },
  ADA: { gameVersion: 'bw', gameName: 'Pokémon Diamond' },
  APA: { gameVersion: 'bw', gameName: 'Pokémon Pearl' },
  CPU: { gameVersion: 'bw', gameName: 'Pokémon Platinum' },
  IPK: { gameVersion: 'bw', gameName: 'Pokémon HeartGold' },
  IPG: { gameVersion: 'bw', gameName: 'Pokémon SoulSilver' }
};

/**
 * Lê o cabeçalho padrão de uma ROM Nintendo DS (.nds).
 * Offset 0x00..0x0B: título interno (ASCII 12 bytes)
 * Offset 0x0C..0x0F: código do jogo (4 bytes, ex: IRBO, IRAO, IREO, IRDO)
 */
export function parseNdsRomHeader(bytes) {
  if (!bytes || bytes.length < 0x160) {
    return {
      valid: false,
      title: '',
      gameCode: '',
      gameVersion: 'bw',
      gameName: 'Nintendo DS'
    };
  }

  let title = '';
  for (let i = 0; i < 12; i++) {
    const ch = bytes[i];
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) title += String.fromCharCode(ch);
  }
  title = title.trim();

  let gameCode = '';
  for (let i = 0x0c; i < 0x10; i++) {
    const ch = bytes[i];
    if (ch >= 32 && ch <= 126) gameCode += String.fromCharCode(ch);
  }
  gameCode = gameCode.trim().toUpperCase();

  const prefix3 = gameCode.slice(0, 3);
  const matched = NDS_GAME_CODE_MAP[prefix3];
  const gameVersion = matched ? matched.gameVersion : (title.includes('2') ? 'b2w2' : 'bw');
  const gameName = matched ? matched.gameName : (title || 'Nintendo DS');

  return {
    valid: gameCode.length === 4 || title.length > 0,
    title,
    gameCode,
    gameVersion,
    gameName
  };
}

function readU32LE(bytes, offset) {
  if (!bytes || offset + 4 > bytes.length) return 0;
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

/**
 * Calcula o menor limite seguro de uma ROM .nds a partir do cabeçalho (e FAT opcional),
 * preservando ARM9/ARM7, overlays, FNT, FAT, banner DSi, região TWL (Black 2 / White 2)
 * e todos os arquivos referenciados no NitroFS.
 */
export function computeTrimmedNdsSizeFromHeader(headerBytes, totalSize, fatBytes = null) {
  const safeTotal = Math.max(0, Number(totalSize) || 0);
  if (!headerBytes || headerBytes.length < 0x160 || safeTotal <= 0x4000) {
    return safeTotal;
  }

  let maxEnd = 0x4000;
  const bump = (off, len = 0) => {
    const end = off + len;
    if (off > 0 && Number.isFinite(end) && end > maxEnd && end <= safeTotal) {
      maxEnd = end;
    }
  };

  // Campos padrão NTR (ARM9, ARM7, FNT, FAT, Overlays, Banner, TotalUsedRomSize)
  bump(readU32LE(headerBytes, 0x20), readU32LE(headerBytes, 0x2c));
  bump(readU32LE(headerBytes, 0x30), readU32LE(headerBytes, 0x3c));
  bump(readU32LE(headerBytes, 0x40), readU32LE(headerBytes, 0x44));
  bump(readU32LE(headerBytes, 0x48), readU32LE(headerBytes, 0x4c));
  bump(readU32LE(headerBytes, 0x50), readU32LE(headerBytes, 0x54));
  bump(readU32LE(headerBytes, 0x58), readU32LE(headerBytes, 0x5c));
  const bannerOff = readU32LE(headerBytes, 0x68);
  if (bannerOff > 0) bump(bannerOff, 0x23c0);
  bump(readU32LE(headerBytes, 0x80), 0);

  // Campos TWL/DSi-enhanced (ex.: Pokémon Black 2 / White 2)
  const unitCode = headerBytes[0x12] || 0;
  if ((unitCode & 0x02) !== 0 && headerBytes.length >= 0x220) {
    bump(readU32LE(headerBytes, 0x1c0), readU32LE(headerBytes, 0x1cc));
    bump(readU32LE(headerBytes, 0x1d0), readU32LE(headerBytes, 0x1dc));
    bump(readU32LE(headerBytes, 0x210), 0);
  }

  // Varre todos os registros da FAT para garantir que nenhum arquivo NitroFS seja cortado
  if (fatBytes && fatBytes.length >= 8) {
    const entries = Math.floor(fatBytes.length / 8);
    for (let i = 0; i < entries; i++) {
      const startAddr = readU32LE(fatBytes, i * 8);
      const endAddr = readU32LE(fatBytes, i * 8 + 4);
      if (endAddr >= startAddr && endAddr <= safeTotal && endAddr > maxEnd) {
        maxEnd = endAddr;
      }
    }
  }

  return Math.min(safeTotal, Math.ceil(maxEnd / 4096) * 4096);
}

/**
 * Remove apenas padding vazio (0xFF/0x00) no final da ROM .nds usando leitura em blocos
 * via File.slice(), evitando alocar 512 MB na memória JavaScript de celulares.
 * Se houver qualquer byte real após minSafeEnd, preserva o arquivo inteiro até esse byte.
 */
export async function computeTrimmedNdsSize(file) {
  if (!file || typeof file.slice !== 'function' || file.size <= 0x4000) {
    return file?.size || 0;
  }

  const headerBuf = await file.slice(0, Math.min(file.size, 0x1000)).arrayBuffer();
  const headerBytes = new Uint8Array(headerBuf);
  const parsed = parseNdsRomHeader(headerBytes);
  if (!parsed.valid) return file.size;

  let fatBytes = null;
  const fatOff = readU32LE(headerBytes, 0x48);
  const fatSize = readU32LE(headerBytes, 0x4c);
  if (fatOff > 0 && fatSize > 0 && fatSize <= 4 * 1024 * 1024 && fatOff + fatSize <= file.size) {
    fatBytes = new Uint8Array(await file.slice(fatOff, fatOff + fatSize).arrayBuffer());
  }

  const minSafeEnd = computeTrimmedNdsSizeFromHeader(headerBytes, file.size, fatBytes);
  if (minSafeEnd >= file.size - 1024 * 1024) {
    return file.size;
  }

  // Varre de trás para frente em blocos de 4 MiB e para no último byte não-padding
  const SCAN_CHUNK = 4 * 1024 * 1024;
  let pos = file.size;
  while (pos > minSafeEnd) {
    const start = Math.max(minSafeEnd, pos - SCAN_CHUNK);
    const chunk = new Uint8Array(await file.slice(start, pos).arrayBuffer());
    for (let i = chunk.length - 1; i >= 0; i--) {
      const b = chunk[i];
      if (b !== 0xff && b !== 0x00) {
        const lastRealEnd = start + i + 1;
        return Math.min(file.size, Math.ceil(lastRealEnd / 4096) * 4096);
      }
    }
    pos = start;
  }

  return minSafeEnd;
}

/**
 * Converte coordenadas de ponteiro (mouse/toque) na viewport do canvas inferior
 * para coordenadas inteiras nativas do touchscreen do Nintendo DS (0..255 x 0..191).
 */
export function mapPointerToNdsTouch(clientX, clientY, rect) {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0, pctX: 0, pctY: 0 };
  }
  const normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const normY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  return {
    x: Math.min(NDS_SCREEN_WIDTH - 1, Math.floor(normX * NDS_SCREEN_WIDTH)),
    y: Math.min(NDS_SCREEN_HEIGHT - 1, Math.floor(normY * NDS_SCREEN_HEIGHT)),
    pctX: normX * 100,
    pctY: normY * 100
  };
}

export function buildKeyMaskFromSet(pressedSet) {
  let mask = 0;
  if (!pressedSet) return mask;
  for (const btn of pressedSet) {
    const bit = NDS_KEY_BITS[btn];
    if (bit !== undefined) {
      mask |= 1 << bit;
    }
  }
  return mask;
}

/**
 * Copia/reamostra blocos estéreo Int16 (L, R, L, R...) do DeSmuME para o buffer de envio do worklet.
 * Em Fast-Forward (ff > 1), usa média em janela (box filter) para evitar chiado/aliasing e garante alinhamento L/R.
 */
export function processNdsAudioFrames(src, dst, samples, ff = 1) {
  const safeFf = Math.max(1, Math.min(4, Math.round(Number(ff) || 1)));
  if (!src || !dst || !samples || samples <= 0) return 0;

  const maxSrcFrames = src.length >> 1;
  const availFrames = Math.min(Math.floor(samples), maxSrcFrames);
  if (availFrames <= 0) return 0;

  const maxDstFrames = dst.length >> 1;
  if (safeFf === 1) {
    const outFrames = Math.min(availFrames, maxDstFrames);
    dst.set(src.subarray(0, outFrames * 2));
    return outFrames;
  }

  const outFrames = Math.min(Math.floor(availFrames / safeFf), maxDstFrames);
  if (outFrames <= 0) return 0;

  for (let i = 0; i < outFrames; i++) {
    let sumL = 0;
    let sumR = 0;
    const baseFrame = i * safeFf;
    for (let k = 0; k < safeFf; k++) {
      const sIdx = (baseFrame + k) * 2;
      sumL += src[sIdx];
      sumR += src[sIdx + 1];
    }
    dst[i * 2] = (sumL / safeFf) | 0;
    dst[i * 2 + 1] = (sumR / safeFf) | 0;
  }
  return outFrames;
}

function openSaveDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetSave(key) {
  try {
    const db = await openSaveDb();
    if (!db) return null;
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        db.close();
        const val = req.result;
        resolve(val ? new Uint8Array(val) : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

async function idbPutSave(key, bytes) {
  try {
    const db = await openSaveDb();
    if (!db) return false;
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(new Uint8Array(bytes), key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    });
  } catch {
    return false;
  }
}

async function idbDeleteSave(key) {
  try {
    const db = await openSaveDb();
    if (!db) return false;
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    });
  } catch {
    return false;
  }
}

async function idbClearAllSaves() {
  try {
    const db = await openSaveDb();
    if (!db) return false;
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    });
  } catch {
    return false;
  }
}

let coreScriptPromise = null;
function ensureNdsCoreScriptLoaded() {
  if (typeof window.createSoulinkerNdsCore === 'function') {
    return Promise.resolve(window.createSoulinkerNdsCore);
  }
  if (coreScriptPromise) return coreScriptPromise;

  coreScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/nds/desmume-core.js?v=2';
    script.async = true;
    script.onload = () => {
      if (typeof window.createSoulinkerNdsCore === 'function') {
        resolve(window.createSoulinkerNdsCore);
      } else {
        coreScriptPromise = null;
        reject(new Error('Núcleo Nintendo DS não inicializou corretamente.'));
      }
    };
    script.onerror = () => {
      coreScriptPromise = null;
      reject(new Error('Não foi possível carregar o núcleo Nintendo DS (/vendor/nds/desmume-core.js).'));
    };
    document.head.appendChild(script);
  });

  return coreScriptPromise;
}

export class NdsBridge {
  constructor(topCanvas, bottomCanvas, options = {}) {
    this.topCanvas = topCanvas;
    this.bottomCanvas = bottomCanvas;
    this.canvas = topCanvas; // Compatibilidade com foco/API do MgbaBridge
    this.topCtx = topCanvas?.getContext('2d', { alpha: false, desynchronized: true }) || topCanvas?.getContext('2d', { alpha: false }) || null;
    this.bottomCtx = bottomCanvas?.getContext('2d', { alpha: false, desynchronized: true }) || bottomCanvas?.getContext('2d', { alpha: false }) || null;

    this.module = null;
    this.mode = 'IDLE'; // 'IDLE' | 'WASM'
    this.romLoaded = false;
    this.romName = '';
    this.romHash = '';
    this.romHeader = null;
    this._lastRomFile = null;
    this._lastRomSize = 0;
    this._lastLoadOptions = {};
    this._romBufferPtr = -1;
    this._romBufferLen = 0;

    this.paused = false;
    this.keyboardActive = false;
    this.isRemapping = false;
    this._activePressedButtons = new Set();
    this._touched = false;
    this._touchX = 0;
    this._touchY = 0;
    this._activePointerId = null;

    this._rafId = null;
    this._lastFrameTime = 0;
    this._frameAccumulator = 0;
    this._prevSaveFlag = 0;
    this._frameCounter = 0;
    this._emaRenderMs = 10;
    this._halfRenderMode = false;
    this._renderToggle = 0;

    // Framebuffer & áudio views (buffer fixo evita alocação/GC 60x por segundo)
    this._topImageData = null;
    this._bottomImageData = null;
    this._audioInt16View = null;
    this._tmpAudioBuffer = new Int16Array(8192);
    this._heapBufferRef = null;

    // Web Audio
    this.audioCtx = null;
    this.workletNode = null;
    this.gainNode = null;

    // Callbacks
    this.onFastForwardChange = options.onFastForwardChange || (() => {});
    this.onVolumeChange = options.onVolumeChange || (() => {});
    this.onKeymapChange = options.onKeymapChange || (() => {});
    this.onPauseChange = options.onPauseChange || (() => {});
    this.onTouchRipple = options.onTouchRipple || (() => {});
    this.onStatusChange = options.onStatusChange || (() => {});
    this.onInputOverride = options.onInputOverride || null;
    this.onTouchOverride = options.onTouchOverride || null;

    // Velocidade / Fast-Forward (1x = normal, 2x/3x/4x = turbo com skip de render intermediário)
    this.fastForwardSpeed = 1;
    this.preferredFastForwardSpeed = 3;

    // Volume compartilhado com o controle global
    const savedVol = parseFloat(localStorage.getItem(STORAGE_VOLUME_KEY));
    this.volume = Number.isFinite(savedVol) ? Math.max(0, Math.min(1, savedVol)) : 0.6;
    this.muted = localStorage.getItem(STORAGE_MUTED_KEY) === '1';

    this.keymap = this.loadKeymap();

    this._boundKeyDown = (e) => this._handleKeyDown(e);
    this._boundKeyUp = (e) => this._handleKeyUp(e);
    this._boundBlur = () => this._handleWindowBlur();
    this._boundVisibility = () => this._handleVisibilityChange();

    this._boundPointerDown = (e) => this._handlePointerDown(e);
    this._boundPointerMove = (e) => this._handlePointerMove(e);
    this._boundPointerUp = (e) => this._handlePointerUp(e);

    this._installListeners();
  }

  isReady() {
    return this.mode === 'WASM' && this.romLoaded && Boolean(this.module);
  }

  getEffectiveVolume() {
    return this.muted ? 0 : this.volume;
  }

  _applyGainVolume() {
    if (this.gainNode && this.audioCtx) {
      const target = this.paused ? 0 : this.getEffectiveVolume();
      try {
        this.gainNode.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.015);
      } catch {
        this.gainNode.gain.value = target;
      }
    }
  }

  setVolume(level, { silent = false } = {}) {
    const clamped = Math.max(0, Math.min(1, Number(level)));
    if (!Number.isFinite(clamped)) return this.getEffectiveVolume();
    this.volume = clamped;
    this.muted = clamped === 0;
    try {
      localStorage.setItem(STORAGE_VOLUME_KEY, String(this.volume));
      localStorage.setItem(STORAGE_MUTED_KEY, this.muted ? '1' : '0');
    } catch {}
    this._applyGainVolume();
    if (!silent) this.onVolumeChange(this.volume, this.muted);
    return this.getEffectiveVolume();
  }

  toggleMute({ silent = false } = {}) {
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
    this._applyGainVolume();
    if (!silent) this.onVolumeChange(this.volume, this.muted);
    return this.getEffectiveVolume();
  }

  loadKeymap() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_NDS_KEYMAP_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        const merged = {};
        for (const key of Object.keys(DEFAULT_NDS_KEYMAP)) {
          merged[key] =
            saved[key] && saved[key].code
              ? { code: saved[key].code, label: saved[key].label || formatKeyLabel(saved[key].code) }
              : { ...DEFAULT_NDS_KEYMAP[key] };
        }
        return merged;
      }
    } catch {}
    return JSON.parse(JSON.stringify(DEFAULT_NDS_KEYMAP));
  }

  saveKeymap() {
    try {
      localStorage.setItem(STORAGE_NDS_KEYMAP_KEY, JSON.stringify(this.keymap));
    } catch {}
    this.onKeymapChange(this.keymap);
  }

  setButtonMapping(btnId, code, key = '') {
    if (!DEFAULT_NDS_KEYMAP[btnId]) return;
    this.keymap[btnId] = {
      code,
      label: formatKeyLabel(code, key)
    };
    this.saveKeymap();
  }

  resetKeymap() {
    this.keymap = JSON.parse(JSON.stringify(DEFAULT_NDS_KEYMAP));
    this.saveKeymap();
  }

  _installListeners() {
    window.addEventListener('keydown', this._boundKeyDown, true);
    window.addEventListener('keyup', this._boundKeyUp, true);
    window.addEventListener('blur', this._boundBlur);
    document.addEventListener('visibilitychange', this._boundVisibility);

    if (this.bottomCanvas) {
      this.bottomCanvas.addEventListener('pointerdown', this._boundPointerDown);
      this.bottomCanvas.addEventListener('pointermove', this._boundPointerMove);
      this.bottomCanvas.addEventListener('pointerup', this._boundPointerUp);
      this.bottomCanvas.addEventListener('pointercancel', this._boundPointerUp);
    }
  }

  _isTypingTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  _handleKeyDown(e) {
    if (!this.keyboardActive || this.isRemapping || this._isTypingTarget(e.target)) return;
    const modalOpen = !document.getElementById('lobby-modal')?.classList.contains('hidden');
    const controlsModalOpen = !document.getElementById('controls-modal')?.classList.contains('hidden');
    if (modalOpen || controlsModalOpen) return;

    const matchedBtn = Object.keys(this.keymap).find((btn) => this.keymap[btn]?.code === e.code);
    if (!matchedBtn) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    if (typeof this.onInputOverride === 'function') {
      if (!this._activePressedButtons.has(matchedBtn)) {
        this._activePressedButtons.add(matchedBtn);
        this.onInputOverride(matchedBtn, 'down');
      }
      return;
    }
    this._activePressedButtons.add(matchedBtn);
    this._resumeAudioIfNeeded();
  }

  _handleKeyUp(e) {
    if (!this.keyboardActive || this.isRemapping) return;
    const matchedBtn = Object.keys(this.keymap).find((btn) => this.keymap[btn]?.code === e.code);
    if (!matchedBtn) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    if (typeof this.onInputOverride === 'function') {
      if (this._activePressedButtons.has(matchedBtn)) {
        this._activePressedButtons.delete(matchedBtn);
        this.onInputOverride(matchedBtn, 'up');
      }
      return;
    }
    this._activePressedButtons.delete(matchedBtn);
  }

  pressButton(btnId, { bypassOverride = false } = {}) {
    if (NDS_KEY_BITS[btnId] === undefined) return;
    if (!bypassOverride && typeof this.onInputOverride === 'function') {
      this._activePressedButtons.add(btnId);
      this.onInputOverride(btnId, 'down');
      return;
    }
    this._activePressedButtons.add(btnId);
    this._resumeAudioIfNeeded();
  }

  releaseButton(btnId, { bypassOverride = false } = {}) {
    if (!bypassOverride && typeof this.onInputOverride === 'function') {
      this._activePressedButtons.delete(btnId);
      this.onInputOverride(btnId, 'up');
      return;
    }
    this._activePressedButtons.delete(btnId);
  }

  setRemoteTouch(action, x, y) {
    if (!this.isReady() || this.paused) return;
    const clampedX = Math.max(0, Math.min(NDS_SCREEN_WIDTH - 1, Math.round(Number(x) || 0)));
    const clampedY = Math.max(0, Math.min(NDS_SCREEN_HEIGHT - 1, Math.round(Number(y) || 0)));
    if (action === 'up') {
      this._touched = false;
      return;
    }
    this._touched = true;
    this._touchX = clampedX;
    this._touchY = clampedY;
    if (action === 'down') {
      this.onTouchRipple((clampedX / NDS_SCREEN_WIDTH) * 100, (clampedY / NDS_SCREEN_HEIGHT) * 100);
    }
  }

  getRamHeapInfo() {
    if (!this.isReady() || !this.module?.HEAPU8) return null;
    return {
      heap: this.module.HEAPU8,
      romStart: this._romBufferPtr,
      romEnd: this._romBufferPtr >= 0 ? this._romBufferPtr + this._romBufferLen : -1
    };
  }

  _handleWindowBlur() {
    if (typeof this.onInputOverride === 'function') {
      for (const btn of Array.from(this._activePressedButtons)) {
        this.onInputOverride(btn, 'up');
      }
    }
    if (this._touched && typeof this.onTouchOverride === 'function') {
      this.onTouchOverride('up', this._touchX, this._touchY);
    }
    this._activePressedButtons.clear();
    this._touched = false;
    this._activePointerId = null;
  }

  _handleVisibilityChange() {
    if (document.hidden) {
      this._activePressedButtons.clear();
      this._touched = false;
      this.workletNode?.port.postMessage('clear');
    } else {
      this._lastFrameTime = performance.now();
      this._frameAccumulator = 0;
    }
  }

  _handlePointerDown(e) {
    const hasTouchOverride = typeof this.onTouchOverride === 'function';
    if (!hasTouchOverride && (!this.isReady() || this.paused)) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    this._activePointerId = e.pointerId;
    try {
      this.bottomCanvas.setPointerCapture(e.pointerId);
    } catch {}
    const pos = mapPointerToNdsTouch(e.clientX, e.clientY, this.bottomCanvas.getBoundingClientRect());
    this._touched = true;
    this._touchX = pos.x;
    this._touchY = pos.y;
    this.onTouchRipple(pos.pctX, pos.pctY);
    if (hasTouchOverride) {
      this.onTouchOverride('down', pos.x, pos.y);
      return;
    }
    this._resumeAudioIfNeeded();
  }

  _handlePointerMove(e) {
    if (!this._touched || this._activePointerId !== e.pointerId) return;
    const pos = mapPointerToNdsTouch(e.clientX, e.clientY, this.bottomCanvas.getBoundingClientRect());
    this._touchX = pos.x;
    this._touchY = pos.y;
    if (typeof this.onTouchOverride === 'function') {
      this.onTouchOverride('move', pos.x, pos.y);
    }
  }

  _handlePointerUp(e) {
    if (this._activePointerId !== null && e.pointerId !== this._activePointerId) return;
    const wasTouched = this._touched;
    this._touched = false;
    if (this._activePointerId !== null) {
      try {
        this.bottomCanvas.releasePointerCapture(this._activePointerId);
      } catch {}
    }
    this._activePointerId = null;
    if (wasTouched && typeof this.onTouchOverride === 'function') {
      this.onTouchOverride('up', this._touchX, this._touchY);
    }
  }

  async _initAudio() {
    if (this.audioCtx) {
      this._applyGainVolume();
      this._resumeAudioIfNeeded();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.audioCtx = new AudioCtx({ sampleRate: NDS_SAMPLE_RATE });
    } catch {
      this.audioCtx = new AudioCtx();
    }

    this.gainNode = this.audioCtx.createGain();
    this.gainNode.gain.value = this.getEffectiveVolume();
    this.gainNode.connect(this.audioCtx.destination);

    if (this.audioCtx.audioWorklet) {
      try {
        await this.audioCtx.audioWorklet.addModule('/js/emulator/nds-audio-worklet.js');
        this.workletNode = new AudioWorkletNode(this.audioCtx, 'nds-audio-processor', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2]
        });
        this.workletNode.connect(this.gainNode);
      } catch (err) {
        console.warn('[NDS Audio] AudioWorklet indisponível:', err?.message || err);
        this.workletNode = null;
      }
    }

    this._resumeAudioIfNeeded();
  }

  _resumeAudioIfNeeded() {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
  }

  async _ensureWasmModule() {
    if (this.module) return this.module;

    this.onStatusChange('Preparando jogo...');
    const createCore = await ensureNdsCoreScriptLoaded();

    this.module = await new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Tempo limite esgotado ao iniciar o núcleo Nintendo DS.'));
        }
      }, 25000);

      try {
        const mod = createCore({
          onWasmReady: (readyMod) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            try {
              readyMod._setSampleRate(NDS_SAMPLE_RATE);
            } catch {}
            resolve(readyMod);
          },
          onAbort: (reason) => {
            this._lastAbortReason = String(reason || 'ABORT');
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              reject(new Error(String(reason || 'Núcleo Nintendo DS abortado.')));
            }
          }
        });
        // Caso o runtime já tenha finalizado sincronamente
        if (mod && mod.HEAPU8 && typeof mod._loadROM === 'function' && !settled) {
          settled = true;
          clearTimeout(timeout);
          try {
            mod._setSampleRate(NDS_SAMPLE_RATE);
          } catch {}
          resolve(mod);
        }
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
      }
    });

    return this.module;
  }

  _refreshHeapViews() {
    const mod = this.module;
    if (!mod || !mod.HEAPU8) return;
    if (this._heapBufferRef === mod.HEAPU8.buffer && this._topImageData && this._bottomImageData) {
      return;
    }
    this._heapBufferRef = mod.HEAPU8.buffer;
    const fbPtr = mod._getSymbol(4);
    this._topImageData = new ImageData(
      new Uint8ClampedArray(mod.HEAPU8.buffer, fbPtr, NDS_FB_BYTES),
      NDS_SCREEN_WIDTH,
      NDS_SCREEN_HEIGHT
    );
    this._bottomImageData = new ImageData(
      new Uint8ClampedArray(mod.HEAPU8.buffer, fbPtr + NDS_FB_BYTES, NDS_FB_BYTES),
      NDS_SCREEN_WIDTH,
      NDS_SCREEN_HEIGHT
    );
    const audioPtr = mod._getSymbol(6);
    this._audioInt16View = new Int16Array(mod.HEAPU8.buffer, audioPtr, 32768);
  }

  async _computeRomHash(bytes) {
    const sample = bytes.length > 1048576 ? bytes.subarray(0, 1048576) : bytes;
    const digest = await crypto.subtle.digest('SHA-256', sample);
    return Array.from(new Uint8Array(digest))
      .slice(0, 8)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  async loadRomFile(file, overrideSaveBytes = null, overrideRomBytes = null, options = {}) {
    if (!file) throw new Error('Nenhum arquivo .nds selecionado.');

    const fileSize = overrideRomBytes instanceof Uint8Array ? overrideRomBytes.length : file.size;
    if (fileSize < 0x1000) {
      throw new Error('Arquivo muito pequeno para ser uma ROM de Nintendo DS válida.');
    }

    // Lê apenas o 1º MB para validar cabeçalho e calcular hash antes de alocar a ROM inteira
    const sampleBytes =
      overrideRomBytes instanceof Uint8Array
        ? overrideRomBytes.subarray(0, Math.min(overrideRomBytes.length, 1048576))
        : new Uint8Array(await file.slice(0, Math.min(file.size, 1048576)).arrayBuffer());

    const header = parseNdsRomHeader(sampleBytes);
    const romHash = await this._computeRomHash(sampleBytes);

    await this._initAudio();
    const mod = await this._ensureWasmModule();

    this.stopLoop();
    this.onStatusChange('Abrindo jogo...');

    const sizeMb = Math.round(fileSize / (1024 * 1024));
    let romLen = fileSize;
    this._lastAbortReason = '';

    try {
      let romPtr = 0;
      if (overrideRomBytes instanceof Uint8Array) {
        romLen = overrideRomBytes.length;
        romPtr = mod._prepareRomBuffer(romLen);
        if (!romPtr) {
          throw new RangeError('OUT_OF_MEMORY_ROM_BUFFER');
        }
        this._refreshHeapViews();
        mod.HEAPU8.set(overrideRomBytes, romPtr);
      } else {
        // Detecta o tamanho útil real e remove apenas padding vazio (0xFF/0x00) no final
        const trimmedLen = await computeTrimmedNdsSize(file);
        romLen = trimmedLen;
        if (trimmedLen < fileSize) {
          const trimMb = Math.round(trimmedLen / (1024 * 1024));
          this.onStatusChange(`Preparando arquivo (${trimMb} MB)...`);
          void sizeMb;
        }

        romPtr = mod._prepareRomBuffer(romLen);
        if (!romPtr) {
          throw new RangeError('OUT_OF_MEMORY_ROM_BUFFER');
        }
        this._refreshHeapViews();

        // Copia em chunks de 16 MiB direto para o heap WASM — pico JS ~16 MiB em vez de 512 MB
        const CHUNK_SIZE = 16 * 1024 * 1024;
        for (let offset = 0; offset < romLen; offset += CHUNK_SIZE) {
          const end = Math.min(romLen, offset + CHUNK_SIZE);
          const chunk = new Uint8Array(await file.slice(offset, end).arrayBuffer());
          mod.HEAPU8.set(chunk, romPtr + offset);
          if (romLen >= 64 * 1024 * 1024) {
            const pct = Math.min(100, Math.round((end / romLen) * 100));
            this.onStatusChange(`Abrindo jogo (${pct}%)...`);
          }
        }
      }

      // Permite aplicar patches (ex.: Randomizer, Batalhas em Dupla) diretamente no heap WASM
      this._romBufferPtr = romPtr;
      this._romBufferLen = romLen;
      if (typeof options?.onRomBufferReady === 'function') {
        options.onRomBufferReady(mod.HEAPU8.subarray(romPtr, romPtr + romLen));
      }
    } catch (err) {
      const msg = String(err?.message || err || '');
      const romMb = Math.round(romLen / (1024 * 1024));
      const heapMb = mod?.HEAPU8 ? Math.round(mod.HEAPU8.byteLength / (1024 * 1024)) : 0;
      console.error('[NDS Load Error]', {
        fileSize,
        romLen,
        heapMb,
        abortReason: this._lastAbortReason,
        msg
      });
      if (err instanceof RangeError || /memory|enlarge|alloc|abort|oom/i.test(msg)) {
        throw new Error(
          `Não foi possível abrir este jogo (${romMb} MB). Feche outras abas e tente novamente.`
        );
      }
      throw err;
    }

    const savBytes = overrideSaveBytes || (await idbGetSave(romHash));
    if (savBytes && savBytes.length > 0) {
      try {
        const savPtr = mod._savGetPointer(savBytes.length);
        mod.HEAPU8.set(savBytes, savPtr);
        mod._savUpdateChangeFlag();
      } catch (err) {
        console.warn('[NDS Save] Falha ao restaurar save salvo:', err?.message || err);
      }
    } else {
      try {
        const prevSize = mod._savGetSize?.() || 0;
        if (prevSize > 0) {
          const savPtr = mod._savGetPointer(prevSize);
          mod.HEAPU8.fill(0xff, savPtr, savPtr + prevSize);
          mod._savUpdateChangeFlag();
        }
      } catch {}
    }

    const ok = mod._loadROM(romLen);
    if (ok !== 1) {
      throw new Error('Não foi possível abrir este arquivo .nds.');
    }

    this.mode = 'WASM';
    this.romLoaded = true;
    this.romName = file.name;
    this.romHash = romHash;
    this.romHeader = header;
    this._lastRomFile = file;
    this._lastRomSize = romLen;
    this._lastLoadOptions = options || {};
    this.paused = false;
    this._prevSaveFlag = 0;
    this._heapBufferRef = null;
    this._refreshHeapViews();

    this.onPauseChange(false);
    this.onStatusChange('');
    this.startLoop();

    return {
      mode: 'WASM',
      console: 'nds',
      romName: file.name,
      romHash,
      romHeader: header
    };
  }

  async reloadWithCurrentRom(options = {}) {
    if (!this._lastRomFile) {
      throw new Error('Nenhuma ROM .nds carregada para reaplicar o Randomizer.');
    }
    const existingSave = this.exportSaveBytes?.() || null;
    return this.loadRomFile(this._lastRomFile, existingSave, null, options);
  }

  _resetAudioPipeline({ drainCore = true } = {}) {
    // Drena amostras antigas presas no buffer interno de SPU do DeSmuME
    if (drainCore && this.isReady() && typeof this.module._fillAudioBuffer === 'function') {
      try {
        for (let i = 0; i < 4; i++) {
          const drained = this.module._fillAudioBuffer(4096);
          if (!drained || drained <= 0) break;
        }
      } catch {}
    }
    // Reseta o ring buffer do AudioWorklet (elimina latência acumulada / dessincronia pós Fast-Forward)
    this.workletNode?.port.postMessage('clear');
    this._lastFrameTime = performance.now();
    this._frameAccumulator = 0;
    this._resumeAudioIfNeeded();
  }

  setFastForward(speed) {
    const prevSpeed = this.fastForwardSpeed || 1;
    const num = Math.max(1, Math.min(4, Math.round(Number(speed) || 1)));
    this.fastForwardSpeed = num;
    if (num > 1) {
      this.preferredFastForwardSpeed = num;
    }
    if (prevSpeed !== num) {
      // Limpa imediatamente o pipeline de áudio ao entrar/sair do Fast-Forward ou trocar multiplicador
      this._resetAudioPipeline({ drainCore: true });
      if (this.gainNode && this.audioCtx && !this.paused) {
        try {
          const now = this.audioCtx.currentTime;
          const target = this.getEffectiveVolume();
          this.gainNode.gain.cancelScheduledValues(now);
          this.gainNode.gain.setValueAtTime(0, now);
          this.gainNode.gain.setTargetAtTime(target, now + 0.01, 0.018);
        } catch {
          this._applyGainVolume();
        }
      } else {
        this._applyGainVolume();
      }
    } else {
      this._applyGainVolume();
    }
    this.onFastForwardChange(this.fastForwardSpeed);
    return this.fastForwardSpeed;
  }

  startLoop() {
    this.stopLoop();
    this._lastFrameTime = performance.now();
    this._frameAccumulator = 0;
    this._emaRenderMs = 10;
    this._halfRenderMode = false;
    this._renderToggle = 0;
    const FRAME_MS = 1000 / 59.8261;

    const tick = (now) => {
      this._rafId = requestAnimationFrame(tick);
      if (!this.isReady() || this.paused || document.hidden) {
        this._lastFrameTime = now;
        return;
      }

      const elapsed = Math.min(50, Math.max(0, now - this._lastFrameTime));
      this._lastFrameTime = now;
      this._frameAccumulator += elapsed;

      const ff = this.fastForwardSpeed || 1;
      if (ff === 1 && this._frameAccumulator < FRAME_MS * 0.8) {
        return;
      }

      try {
        const keyMask = buildKeyMaskFromSet(this._activePressedButtons);
        const touchFlag = this._touched ? 1 : 0;
        let didRender = false;

        if (ff > 1) {
          // Fast-Forward: roda (ff - 1) frames só de lógica e renderiza apenas o último
          for (let i = 0; i < ff - 1; i++) {
            this.module._runFrame(0, keyMask, touchFlag, this._touchX, this._touchY);
          }
          this.module._runFrame(1, keyMask, touchFlag, this._touchX, this._touchY);
          didRender = true;
          this._frameAccumulator = 0;
          this._frameCounter += ff;
        } else {
          // Nunca roda 2 frames no mesmo tick (evita espiral de travamento no celular).
          // Se o tempo médio de render passar de 15.5ms, alterna 1 frame sem rasterizar / 1 frame completo.
          this._renderToggle ^= 1;
          const shouldRender = !this._halfRenderMode || this._renderToggle === 1;

          const t0 = performance.now();
          this.module._runFrame(shouldRender ? 1 : 0, keyMask, touchFlag, this._touchX, this._touchY);
          const runMs = performance.now() - t0;

          if (shouldRender) {
            this._emaRenderMs = this._emaRenderMs * 0.82 + runMs * 0.18;
            if (!this._halfRenderMode && this._emaRenderMs > 15.5) {
              this._halfRenderMode = true;
            } else if (this._halfRenderMode && this._emaRenderMs < 11.5) {
              this._halfRenderMode = false;
            }
          }

          didRender = shouldRender;
          this._frameAccumulator = Math.max(0, Math.min(this._frameAccumulator - FRAME_MS, FRAME_MS));
          this._frameCounter++;
        }

        if (didRender) {
          this._refreshHeapViews();
          if (this.topCtx && this._topImageData) {
            this.topCtx.putImageData(this._topImageData, 0, 0);
          }
          if (this.bottomCtx && this._bottomImageData) {
            this.bottomCtx.putImageData(this._bottomImageData, 0, 0);
          }
        }

        // Mantém áudio ativo em 1x e em Fast-Forward usando buffer reutilizável (zero GC por frame)
        const samples = this.module._fillAudioBuffer(4096);
        if (!this._audioInt16View || this._heapBufferRef !== this.module.HEAPU8?.buffer) {
          this._refreshHeapViews();
        }
        if (samples > 0 && this.workletNode && this._audioInt16View && !this.muted && this.volume > 0) {
          const outFrames = processNdsAudioFrames(this._audioInt16View, this._tmpAudioBuffer, samples, ff);
          if (outFrames > 0) {
            this.workletNode.port.postMessage(this._tmpAudioBuffer.subarray(0, outFrames * 2));
          }
        }
        // Se o buffer interno de SPU encheu completamente, drena o excedente para não acumular atraso permanente
        if (samples >= 4096) {
          for (let i = 0; i < 3; i++) {
            const extra = this.module._fillAudioBuffer(4096);
            if (!extra || extra <= 0) break;
          }
        }

        // Auto-save silencioso quando o jogo grava no cartucho
        if ((this._frameCounter & 15) === 0) {
          const flag = this.module._savUpdateChangeFlag();
          if (flag === 0 && this._prevSaveFlag === 1) {
            this._persistCurrentSave();
          }
          this._prevSaveFlag = flag;
        }
      } catch (err) {
        console.warn('[NDS Frame] Erro no loop:', err?.message || err);
      }
    };

    this._rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  togglePause() {
    if (!this.isReady()) return false;
    this.paused = !this.paused;
    if (this.paused) {
      this._activePressedButtons.clear();
      this._touched = false;
      this.workletNode?.port.postMessage('clear');
    } else {
      this._resetAudioPipeline({ drainCore: true });
    }
    this._applyGainVolume();
    this.onPauseChange(this.paused);
    return this.paused;
  }

  _extractSaveBytes() {
    if (!this.isReady()) return null;
    try {
      const size = this.module._savGetSize();
      if (!size || size <= 0) return null;
      const ptr = this.module._savGetPointer(0);
      return this.module.HEAPU8.slice(ptr, ptr + size);
    } catch {
      return null;
    }
  }

  _persistCurrentSave() {
    const bytes = this._extractSaveBytes();
    if (bytes && bytes.length > 0 && this.romHash) {
      idbPutSave(this.romHash, bytes);
    }
  }

  async importSaveFile(file) {
    if (!this.isReady() || !this._lastRomFile || !file) return false;
    try {
      const buf = await file.arrayBuffer();
      const savBytes = new Uint8Array(buf);
      if (savBytes.length === 0) return false;

      if (this.romHash) {
        await idbPutSave(this.romHash, savBytes);
      }

      // Recarrega a ROM atual direto do File handle (sem duplicar 512MB em RAM)
      await this.loadRomFile(this._lastRomFile, savBytes);
      return true;
    } catch (err) {
      console.warn('[NDS Import Save] Falhou:', err?.message || err);
      return false;
    }
  }

  exportSaveFile() {
    const bytes = this._extractSaveBytes();
    if (!bytes || bytes.length === 0) return false;

    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = (this.romName || 'soulinker-nds').replace(/\.nds$/i, '');
    a.download = `${baseName}.sav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  async eraseSaveData({ reloadRom = true, loadOptions = null } = {}) {
    this.stopLoop();
    this._activePressedButtons.clear();
    this._touched = false;
    this.workletNode?.port.postMessage('clear');

    if (this.romHash) {
      await idbDeleteSave(this.romHash);
    } else {
      await idbClearAllSaves();
    }

    if (this.module) {
      try {
        const prevSize = this.module._savGetSize?.() || 0;
        if (prevSize > 0) {
          const savPtr = this.module._savGetPointer(prevSize);
          this.module.HEAPU8.fill(0xff, savPtr, savPtr + prevSize);
          this.module._savUpdateChangeFlag?.();
        }
      } catch {}
    }

    if (reloadRom && this._lastRomFile) {
      await this.loadRomFile(this._lastRomFile, null, null, loadOptions || this._lastLoadOptions || {});
      return { erased: true, reloaded: true };
    }
    return { erased: true, reloaded: false };
  }

  stopSafely() {
    this._persistCurrentSave();
    this.stopLoop();
    this._activePressedButtons.clear();
    this._touched = false;
    this.workletNode?.port.postMessage('clear');
  }

  releaseSession() {
    this.stopSafely();
    this.romLoaded = false;
    this.paused = false;
    this.fastForwardSpeed = 1;
    this.onFastForwardChange(1);
    this.romName = null;
    this.romHash = null;
    this.romHeader = null;
    this._lastRomFile = null;
    this._lastRomSize = 0;
    this._topImageData = null;
    this._bottomImageData = null;
    this._audioInt16View = null;
    this.onPauseChange(false);
    this.onStatusChange('');

    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.workletNode = null;
      this.gainNode = null;
    }

    if (this.topCtx) this.topCtx.clearRect(0, 0, NDS_SCREEN_WIDTH, NDS_SCREEN_HEIGHT);
    if (this.bottomCtx) this.bottomCtx.clearRect(0, 0, NDS_SCREEN_WIDTH, NDS_SCREEN_HEIGHT);
  }

  dispose() {
    this.releaseSession();
    window.removeEventListener('keydown', this._boundKeyDown, true);
    window.removeEventListener('keyup', this._boundKeyUp, true);
    window.removeEventListener('blur', this._boundBlur);
    document.removeEventListener('visibilitychange', this._boundVisibility);

    if (this.bottomCanvas) {
      this.bottomCanvas.removeEventListener('pointerdown', this._boundPointerDown);
      this.bottomCanvas.removeEventListener('pointermove', this._boundPointerMove);
      this.bottomCanvas.removeEventListener('pointerup', this._boundPointerUp);
      this.bottomCanvas.removeEventListener('pointercancel', this._boundPointerUp);
    }
  }
}
