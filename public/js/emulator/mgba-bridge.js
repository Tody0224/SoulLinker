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

function isValidGen3SaveBlockDataAt(heap, ewramBase, sb1, sb2, storage) {
  if (!heap || ewramBase < 0 || ewramBase + 0x40000 > heap.length) return false;
  const sb1Local = ewramBase + (sb1 & 0x03ffff);
  const sb2Local = ewramBase + (sb2 & 0x03ffff);
  const storageLocal = ewramBase + (storage & 0x03ffff);
  if (sb1Local + 0x10 > heap.length || sb2Local + 0x20 > heap.length || storageLocal + 4 > heap.length) {
    return false;
  }

  const gender = heap[sb2Local + 0x08];
  const mins = heap[sb2Local + 0x10];
  const secs = heap[sb2Local + 0x11];
  const frames = heap[sb2Local + 0x12];
  const btnMode = heap[sb2Local + 0x13];
  const opt14 = heap[sb2Local + 0x14];
  const opt15 = heap[sb2Local + 0x15];
  const currentBox = readU32LE(heap, storageLocal);
  const posX = heap[sb1Local] | (heap[sb1Local + 1] << 8);
  const posY = heap[sb1Local + 2] | (heap[sb1Local + 3] << 8);

  if (
    gender > 1 ||
    mins > 59 ||
    secs > 59 ||
    frames > 59 ||
    btnMode > 2 ||
    (opt14 & 0x07) > 2 ||
    (opt14 >>> 3) > 19 ||
    (opt15 & 0xf0) !== 0 ||
    currentBox > 13 ||
    posX >= 512 ||
    posY >= 512
  ) {
    return false;
  }

  return true;
}

function isValidSaveBlockPtrTriple(sb1, sb2, storage) {
  const isPtr = (p) => p >= 0x02000000 && p <= 0x0203f800 && (p & 3) === 0;
  if (!isPtr(sb1) || !isPtr(sb2) || !isPtr(storage)) return false;
  if (sb1 === sb2 || sb1 === storage || sb2 === storage) return false;
  if (Math.abs(sb1 - sb2) < 0x0e00 || Math.abs(sb1 - storage) < 0x0e00 || Math.abs(sb2 - storage) < 0x0e00) {
    return false;
  }
  return true;
}

function romHeaderMatchesAt(heap, romPtr, romBytes) {
  if (!romBytes || romBytes.length < 0xb0 || romPtr < 0 || romPtr + 0xb0 > heap.length) return false;
  for (let k = 0xa0; k < 0xb0; k++) {
    if (heap[romPtr + k] !== romBytes[k]) return false;
  }
  for (let k = 0x04; k < 0x14; k++) {
    if (heap[romPtr + k] !== romBytes[k]) return false;
  }
  return true;
}

function hasLiveSaveBlockSignal(heap, ewramBase, sb2, layout) {
  const sb2Local = ewramBase + (sb2 & 0x03ffff);
  if (heap[sb2Local + 0x14] !== 0) return true; // SetDefaultOptions() grava 0x01 (MID) ou 0x02 (FAST)
  if (heap[sb2Local] !== 0 && heap[sb2Local] !== 0xff) return true; // playerName preenchido
  if (readU32LE(heap, sb2Local + 0x0a) !== 0) return true; // trainerId preenchido
  if (layout && heap[ewramBase + layout.countOff] >= 1 && heap[ewramBase + layout.countOff] <= 6) {
    if (isValidGen3PokemonAt(heap, ewramBase + layout.partyOff)) return true;
  }
  return false;
}

/**
 * Localiza a base da IWRAM (32 KB) no heap WebAssembly a partir de uma EWRAM já conhecida,
 * checando primeiro o ponteiro direto `struct GBAMemory` do mGBA (`wram, iwram`), depois regiões
 * adjacentes e por fim páginas alinhadas e varredura rápida em Uint32Array.
 */
export function scanIwramInHeap(heap, ewramBase, layout, { deep = true } = {}) {
  if (!heap || ewramBase === null || !layout || heap.length < 0x8000) return null;

  const maxBase = heap.length - 0x8000;
  const { sb1PtrOff, sb2PtrOff, storagePtrOff, partyOff } = layout;
  const partyOtId = readU32LE(heap, ewramBase + partyOff + 0x04);

  const checkIwramBase = (base) => {
    if (base < 0 || base > maxBase || base === ewramBase) return 0;
    const sb1 = readU32LE(heap, base + sb1PtrOff);
    const sb2 = readU32LE(heap, base + sb2PtrOff);
    const storage = readU32LE(heap, base + storagePtrOff);
    if (!isValidSaveBlockPtrTriple(sb1, sb2, storage)) return 0;
    if (!isValidGen3SaveBlockDataAt(heap, ewramBase, sb1, sb2, storage)) return 0;
    const sb2Local = ewramBase + (sb2 & 0x03ffff);
    const trainerId = readU32LE(heap, sb2Local + 0x0a);
    if (partyOtId !== 0 && trainerId === partyOtId) return 2; // match exato
    return 1; // match estrutural válido
  };

  let fallbackCandidate = null;

  // 1) Checa regiões imediatamente adjacentes à EWRAM (alocação consecutiva do mGBA)
  for (const adj of [ewramBase + 0x40000, ewramBase - 0x8000]) {
    const score = checkIwramBase(adj);
    if (score === 2) return adj;
    if (score === 1 && fallbackCandidate === null) fallbackCandidate = adj;
  }

  // 2) Páginas alinhadas 64KB / 4KB (< 0.2ms mesmo em heap de 256MB)
  for (const stride of [65536, 4096]) {
    for (let base = 0; base <= maxBase; base += stride) {
      if (stride === 4096 && (base & 0xffff) === 0) continue;
      const score = checkIwramBase(base);
      if (score === 2) return base;
      if (score === 1 && fallbackCandidate === null) fallbackCandidate = base;
    }
    if (fallbackCandidate !== null) return fallbackCandidate;
  }

  // 3) Checa `struct GBAMemory` no heap WASM (uint32_t* wram seguido de uint32_t* iwram)
  if ((heap.byteOffset & 3) === 0 && (ewramBase & 3) === 0) {
    const u32 = new Uint32Array(heap.buffer, heap.byteOffset, heap.byteLength >>> 2);
    const limit = u32.length - 1;
    for (let i = 0; i < limit; i++) {
      if (u32[i] === ewramBase) {
        const cand = u32[i + 1];
        if ((cand & 3) === 0) {
          const score = checkIwramBase(cand);
          if (score === 2) return cand;
          if (score === 1 && fallbackCandidate === null) fallbackCandidate = cand;
        }
      }
    }
    if (fallbackCandidate !== null) return fallbackCandidate;
  }

  // 4) Varredura profunda opcional para offsets arbitrários
  if (deep) {
    for (const stride of [16, 8]) {
      for (let base = 0; base <= maxBase; base += stride) {
        if (stride === 16 && (base & 0xfff) === 0) continue;
        if (stride === 8 && (base & 0xf) === 0) continue;
        const score = checkIwramBase(base);
        if (score === 2) return base;
        if (score === 1 && fallbackCandidate === null) fallbackCandidate = base;
      }
      if (fallbackCandidate !== null) return fallbackCandidate;
    }
  }

  return fallbackCandidate;
}

/**
 * Localiza simultaneamente IWRAM + EWRAM mesmo com 0 Pokémon na equipe (tela título,
 * Novo Jogo, introdução do Prof. Birch/Oak e menu Options antes de escolher o inicial).
 * Usa a assinatura única do trio consecutivo (gSaveBlock1Ptr, gSaveBlock2Ptr, gPokemonStoragePtr)
 * em IWRAM e resolve a EWRAM via `struct GBAMemory` do mGBA ou páginas válidas de SaveBlock2.
 */
export function scanSaveBlockPairInHeap(heap, preferredVersion = null, romBytes = null, { deep = false } = {}) {
  if (!heap || heap.length < 0x48000 || (heap.byteOffset & 3) !== 0) return null;

  const layouts = preferredVersion
    ? [
        ...GEN3_EWRAM_LAYOUTS.filter((l) => l.version === preferredVersion),
        ...GEN3_EWRAM_LAYOUTS.filter((l) => l.version !== preferredVersion)
      ]
    : GEN3_EWRAM_LAYOUTS;

  const u32 = new Uint32Array(heap.buffer, heap.byteOffset, heap.byteLength >>> 2);
  const maxIwramBase = heap.length - 0x8000;
  const maxEwramBase = heap.length - 0x40000;

  const resolveEwramForIwram = (iwramBase, sb1, sb2, storage, layout) => {
    // 1) Tenta ponteiro direto em `struct GBAMemory` (`[wram, iwram, rom]`)
    const limit = u32.length - 2;
    for (let i = 1; i < limit; i++) {
      if (u32[i] !== iwramBase) continue;
      const wramCand = u32[i - 1];
      if (wramCand > 0 && wramCand <= maxEwramBase && wramCand !== iwramBase && (wramCand & 3) === 0) {
        const romCand = u32[i + 1];
        const exactRomMatch = romHeaderMatchesAt(heap, romCand, romBytes);
        if (isValidGen3SaveBlockDataAt(heap, wramCand, sb1, sb2, storage)) {
          if (exactRomMatch || hasLiveSaveBlockSignal(heap, wramCand, sb2, layout)) {
            return wramCand;
          }
        }
      }
    }

    // 2) Tenta regiões adjacentes típicas do mGBA
    for (const adj of [iwramBase - 0x40000, iwramBase + 0x8000]) {
      if (
        adj >= 0 &&
        adj <= maxEwramBase &&
        isValidGen3SaveBlockDataAt(heap, adj, sb1, sb2, storage) &&
        hasLiveSaveBlockSignal(heap, adj, sb2, layout)
      ) {
        return adj;
      }
    }

    // 3) Varre páginas 64KB / 4KB procurando a EWRAM correspondente
    for (const stride of [65536, 4096]) {
      for (let eBase = 0; eBase <= maxEwramBase; eBase += stride) {
        if (stride === 4096 && (eBase & 0xffff) === 0) continue;
        if (eBase === iwramBase) continue;
        if (
          isValidGen3SaveBlockDataAt(heap, eBase, sb1, sb2, storage) &&
          hasLiveSaveBlockSignal(heap, eBase, sb2, layout) &&
          !romHeaderMatchesAt(heap, eBase, romBytes)
        ) {
          return eBase;
        }
      }
    }
    return null;
  };

  // Fase 1: Páginas alinhadas 64KB / 4KB (< 0.2ms)
  for (const stride of [65536, 4096]) {
    for (const layout of layouts) {
      const ptrWordOff = layout.sb1PtrOff >>> 2;
      for (let base = 0; base <= maxIwramBase; base += stride) {
        if (stride === 4096 && (base & 0xffff) === 0) continue;
        const idx = (base >>> 2) + ptrWordOff;
        const sb1 = u32[idx];
        if (sb1 < 0x02000000 || sb1 > 0x0203f800 || (sb1 & 3) !== 0) continue;
        const sb2 = u32[idx + 1];
        const storage = u32[idx + 2];
        if (!isValidSaveBlockPtrTriple(sb1, sb2, storage)) continue;

        const ewramBase = resolveEwramForIwram(base, sb1, sb2, storage, layout);
        if (ewramBase !== null) {
          return { ewramBase, iwramBase: base, layout };
        }
      }
    }
  }

  // Fase 2 (deep): Varredura rápida em Uint32Array para IWRAM não alinhada a 4KB
  if (deep) {
    const wordLimit = u32.length - 3;
    for (let idx = 0; idx < wordLimit; idx++) {
      const sb1 = u32[idx];
      if (sb1 < 0x02020000 || sb1 > 0x0203e800 || (sb1 & 3) !== 0) continue;
      const sb2 = u32[idx + 1];
      if (sb2 < 0x02000000 || sb2 > 0x0203f800 || (sb2 & 3) !== 0 || sb2 === sb1) continue;
      const storage = u32[idx + 2];
      if (!isValidSaveBlockPtrTriple(sb1, sb2, storage)) continue;

      const bytePos = idx * 4;
      for (const layout of layouts) {
        const candIwram = bytePos - layout.sb1PtrOff;
        if (candIwram < 0 || candIwram > maxIwramBase || (candIwram & 3) !== 0) continue;
        const ewramBase = resolveEwramForIwram(candIwram, sb1, sb2, storage, layout);
        if (ewramBase !== null) {
          return { ewramBase, iwramBase: candIwram, layout };
        }
      }
    }
  }

  return null;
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
    this._cleanRomBytes = null;
    this.linkCableActive = false;
    this.linkActivePlayer = 1;
    this.cachedEwramBase = null;
    this.cachedIwramBase = null;
    this.detectedLayout = null;
    this.preferredGameVersion = options.preferredGameVersion || null;
    this.lastScanAt = -Infinity;
    this._ewramDeepCursor = 0;
    this._iwramDeepCursor = 0;

    const storage = typeof localStorage !== 'undefined' ? localStorage : null;

    // Fast Forward state
    this.fastForwardSpeed = 1; // 1, 2, 3, 4
    this.preferredFastForwardSpeed = 3;
    this.fastForwardMode = storage?.getItem(STORAGE_FF_MODE_KEY) || 'toggle'; // 'toggle' | 'hold'
    this._ffInterval = null;
    this._activePressedButtons = new Set();
    this.onFastForwardChange = options.onFastForwardChange || (() => {});
    this.onKeymapChange = options.onKeymapChange || (() => {});
    this.onVolumeChange = options.onVolumeChange || (() => {});
    this.onInputOverride = options.onInputOverride || null;

    // Volume state (0.0 .. 1.0)
    const savedVol = parseFloat(storage?.getItem(STORAGE_VOLUME_KEY));
    this.volume = Number.isFinite(savedVol) ? Math.max(0, Math.min(1, savedVol)) : 0.6;
    this.muted = storage?.getItem(STORAGE_MUTED_KEY) === '1';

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
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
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
      if (this.linkCableActive && this.linkActivePlayer !== 1) {
        this.sendRemoteButtonToPlayer(1, gbaBtn, 'down');
        return;
      }
      try {
        if (typeof this.module.buttonPress === 'function') {
          this.module.buttonPress(gbaBtn);
        }
      } catch {}
    }
  }

  releaseGbaButton(gbaBtn) {
    if (this.mode === 'WASM' && this.module) {
      if (this.linkCableActive && this.linkActivePlayer !== 1) {
        this.sendRemoteButtonToPlayer(1, gbaBtn, 'up');
        return;
      }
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
    const rawBuffer = await file.arrayBuffer();
    const cleanBytes = new Uint8Array(rawBuffer);
    const bytes = romBytesOverride instanceof Uint8Array ? romBytesOverride : cleanBytes;
    this.romName = file.name;
    this._lastRomFile = file;
    this._cleanRomBytes = cleanBytes;
    this._lastRomBytes = bytes;
    this.linkCableActive = false;
    this.linkActivePlayer = 1;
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

  getCleanRomBytes() {
    if (this._cleanRomBytes instanceof Uint8Array && this._cleanRomBytes.length > 0) {
      return this._cleanRomBytes;
    }
    return this._lastRomBytes instanceof Uint8Array ? this._lastRomBytes : null;
  }

  isLinkCableSupported() {
    return (
      this.mode === 'WASM' &&
      Boolean(this.module) &&
      typeof this.module.linkLocalStartSession === 'function' &&
      typeof this.module.linkLocalStopSession === 'function' &&
      typeof this.module.linkLocalSetActivePlayer === 'function'
    );
  }

  getLinkCableStatus() {
    if (!this.isLinkCableSupported() || typeof this.module.linkLocalGetStatus !== 'function') {
      return { running: Boolean(this.linkCableActive), activePlayer: this.linkActivePlayer || 1 };
    }
    try {
      const status = this.module.linkLocalGetStatus();
      return {
        running: Boolean(status?.running),
        activePlayer: status?.activePlayer === 2 ? 2 : 1
      };
    } catch {
      return { running: Boolean(this.linkCableActive), activePlayer: this.linkActivePlayer || 1 };
    }
  }

  startLinkCableSession({ romBytesOverride = null } = {}) {
    if (!this.isLinkCableSupported() || !this.module.FS) {
      return { started: false, reason: 'UNSUPPORTED' };
    }
    const romBytes = romBytesOverride instanceof Uint8Array ? romBytesOverride : this._lastRomBytes;
    if (!romBytes || romBytes.length < 0x100) {
      return { started: false, reason: 'NO_ROM' };
    }

    try {
      const fsApi = this.module.FS;
      for (const dir of ['/roms', '/data', '/data/games', '/data/saves']) {
        try {
          if (typeof fsApi.mkdirTree === 'function') fsApi.mkdirTree(dir);
          else fsApi.mkdir(dir);
        } catch {}
      }

      const extMatch = (this.romName || '').match(/\.(gba|gbc|gb)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'gba';
      const p1RomPath = `/data/games/link_p1.${ext}`;
      const p2RomPath = `/data/games/link_p2.${ext}`;
      const p1SavePath = '/data/saves/link_p1.sav';
      const p2SavePath = '/data/saves/link_p2.sav';

      try { fsApi.unlink(p1RomPath); } catch {}
      try { fsApi.unlink(p2RomPath); } catch {}
      fsApi.writeFile(p1RomPath, romBytes);
      fsApi.writeFile(p2RomPath, romBytes);

      // Reaproveita o save atual no slot P1 se ainda não existir link_p1.sav
      let hasP1Save = false;
      try {
        hasP1Save = Boolean(fsApi.stat(p1SavePath));
      } catch {}
      if (!hasP1Save) {
        try {
          const curSave = fsApi.readFile('/data/saves/active_rom.sav');
          if (curSave && curSave.length > 0) {
            fsApi.writeFile(p1SavePath, curSave);
          }
        } catch {}
      }

      const started = this.module.linkLocalStartSession({
        player1: { romPath: p1RomPath, savePath: p1SavePath },
        player2: { romPath: p2RomPath, savePath: p2SavePath }
      });

      if (!started) {
        return { started: false, reason: 'ENGINE_REJECTED' };
      }

      this.linkCableActive = true;
      this.linkActivePlayer = 1;
      this.cachedEwramBase = null;
      this.cachedIwramBase = null;
      this.detectedLayout = null;
      if (typeof this.module.setVolume === 'function') {
        this.module.setVolume(this.getEffectiveVolume());
      }
      return { started: true, activePlayer: 1, p1SavePath, p2SavePath };
    } catch (err) {
      console.warn('[mGBA Link Cable] Erro ao iniciar sessão local:', err);
      return { started: false, reason: err?.message || 'ERROR' };
    }
  }

  setLinkActivePlayer(playerNum) {
    const target = playerNum === 2 ? 2 : 1;
    if (!this.linkCableActive || !this.isLinkCableSupported()) return false;
    try {
      this.module.linkLocalSetActivePlayer(target);
      this.linkActivePlayer = target;
      this.cachedEwramBase = null;
      this.cachedIwramBase = null;
      this.detectedLayout = null;
      return true;
    } catch (err) {
      console.warn('[mGBA Link Cable] Erro ao alternar jogador:', err);
      return false;
    }
  }

  stopLinkCableSession({ reloadSinglePlayer = true } = {}) {
    if (this.isLinkCableSupported()) {
      try {
        this.module.linkLocalStopSession();
      } catch (err) {
        console.warn('[mGBA Link Cable] Erro ao encerrar sessão:', err);
      }
    }
    this.linkCableActive = false;
    this.linkActivePlayer = 1;
    this.cachedEwramBase = null;
    this.cachedIwramBase = null;
    this.detectedLayout = null;
    if (reloadSinglePlayer && this._lastRomFile && this._lastRomBytes && this.module?.FS) {
      try {
        const extMatch = (this.romName || '').match(/\.(gba|gbc|gb)$/i);
        const ext = extMatch ? extMatch[1].toLowerCase() : 'gba';
        const romPath = `/data/games/active_rom.${ext}`;
        this.module.loadGame(romPath);
        if (typeof this.module.resumeGame === 'function') {
          this.module.resumeGame();
        }
      } catch {}
    }
    return true;
  }

  sendRemoteButtonToPlayer(playerNum, gbaBtn, state) {
    if (!gbaBtn || this.mode !== 'WASM' || !this.module) return false;
    const target = playerNum === 2 ? 2 : 1;
    const prev = this.linkActivePlayer || 1;
    const needSwitch = this.linkCableActive && target !== prev && typeof this.module.linkLocalSetActivePlayer === 'function';
    try {
      if (needSwitch) this.module.linkLocalSetActivePlayer(target);
      if (state === 'down' && typeof this.module.buttonPress === 'function') {
        this.module.buttonPress(gbaBtn);
      } else if (state === 'up' && typeof this.module.buttonUnpress === 'function') {
        this.module.buttonUnpress(gbaBtn);
      }
      return true;
    } catch {
      return false;
    } finally {
      if (needSwitch) {
        try { this.module.linkLocalSetActivePlayer(prev); } catch {}
      }
    }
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
   * Verifica se `cachedEwramBase` ainda aponta para a EWRAM real do mGBA,
   * aceitando tanto uma equipe ativa (1..6 Pokémon) quanto ponteiros SaveBlock válidos
   * em IWRAM (permite manter a detecção ativa no Novo Jogo / introdução com 0 Pokémon).
   */
  isCachedEwramValid(heap) {
    if (this.cachedEwramBase === null || !this.detectedLayout) return false;
    const { countOff, partyOff, sb1PtrOff, sb2PtrOff, storagePtrOff } = this.detectedLayout;
    if (this.cachedEwramBase + 0x40000 > heap.length) return false;

    const count = heap[this.cachedEwramBase + countOff];
    if (count >= 1 && count <= 6 && isValidGen3PokemonAt(heap, this.cachedEwramBase + partyOff)) {
      return true;
    }

    if (this.cachedIwramBase !== null && this.cachedIwramBase + 0x8000 <= heap.length) {
      const sb1 = readU32LE(heap, this.cachedIwramBase + sb1PtrOff);
      const sb2 = readU32LE(heap, this.cachedIwramBase + sb2PtrOff);
      const storage = readU32LE(heap, this.cachedIwramBase + storagePtrOff);
      if (
        isValidSaveBlockPtrTriple(sb1, sb2, storage) &&
        isValidGen3SaveBlockDataAt(heap, this.cachedEwramBase, sb1, sb2, storage)
      ) {
        return true;
      }
    }

    return false;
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

    const t0 = performance.now();
    let base = this._iwramDeepCursor;
    if (base > maxBase) base = 0;

    let steps = 0;
    let fallback = null;
    while (base <= maxBase) {
      if ((base & 0xfff) !== 0) {
        const sb1 = readU32LE(heap, base + sb1PtrOff);
        const sb2 = readU32LE(heap, base + sb2PtrOff);
        const storage = readU32LE(heap, base + storagePtrOff);
        if (
          isValidSaveBlockPtrTriple(sb1, sb2, storage) &&
          isValidGen3SaveBlockDataAt(heap, ewramBase, sb1, sb2, storage)
        ) {
          const sb2Local = ewramBase + (sb2 & 0x03ffff);
          const trainerId = readU32LE(heap, sb2Local + 0x0a);
          if (partyOtId === 0 || trainerId === partyOtId) {
            this._iwramDeepCursor = 0;
            return base;
          }
          if (fallback === null) fallback = base;
        }
      }
      base += 8;
      steps++;
      if ((steps & 4095) === 0 && performance.now() - t0 >= budgetMs) {
        this._iwramDeepCursor = base;
        return fallback;
      }
    }

    this._iwramDeepCursor = 0;
    return fallback;
  }

  scanHeapRegions() {
    const heap = this.getHeapU8();
    if (!heap) return;

    if (this.isCachedEwramValid(heap) && this.cachedIwramBase !== null) {
      return;
    }

    const now = performance.now();
    if (now - this.lastScanAt < 500) return;
    this.lastScanAt = now;

    if (!this.isCachedEwramValid(heap)) {
      this.cachedEwramBase = null;
      this.cachedIwramBase = null;
      this.detectedLayout = null;

      // 1) Varredura rápida alinhada 64KB/4KB por equipe (1..6 Pokémon)
      let found = scanEwramInHeap(heap, this.preferredGameVersion, { deep: false });
      if (found) {
        this.cachedEwramBase = found.base;
        this.detectedLayout = found.layout;
        this._iwramDeepCursor = 0;
      } else {
        // 2) Detecção instantânea por SaveBlockPtrs (funciona no Novo Jogo / Intro com 0 Pokémon!)
        const pair = scanSaveBlockPairInHeap(heap, this.preferredGameVersion, this._lastRomBytes, {
          deep: true
        });
        if (pair) {
          this.cachedEwramBase = pair.ewramBase;
          this.cachedIwramBase = pair.iwramBase;
          this.detectedLayout = pair.layout;
          return;
        }

        // 3) Fallback incremental para EWRAM não alinhada com equipe ativa
        found = this._scanEwramChunkBudgeted(heap, 2.5);
        if (found) {
          this.cachedEwramBase = found.base;
          this.detectedLayout = found.layout;
          this._iwramDeepCursor = 0;
        }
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
    if (this.linkCableActive && this.isLinkCableSupported()) {
      try {
        this.module.linkLocalStopSession();
      } catch {}
    }
    this.linkCableActive = false;
    this.linkActivePlayer = 1;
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
