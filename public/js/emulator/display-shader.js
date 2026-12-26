/**
 * Shaders de suavização de pixels selecionáveis (1x Pixel, Smooth 2x, Smooth 3x, Smooth 4x e LCD 2x)
 * para Game Boy Advance e Nintendo DS.
 * Mantém resolução/tamanho fixo da tela e ganho de brilho unitário (sem estourar luz).
 */

export const STORAGE_SHADER_KEY = 'sl_display_shader_v1';

export const SHADER_PRESETS = [
  {
    id: 'raw',
    label: '1x Pixel',
    name: 'Pixel 1x (Nativo)',
    scale: 1,
    smooth: false,
    filter: 'none',
    grid: false
  },
  {
    id: 'sharp2x',
    label: 'Smooth 2x',
    name: 'Smooth 2x',
    scale: 2,
    smooth: true,
    filter: 'url(#sl-shader-sharp2x)',
    grid: false
  },
  {
    id: 'sharp3x',
    label: 'Smooth 3x',
    name: 'Smooth 3x',
    scale: 3,
    smooth: true,
    filter: 'url(#sl-shader-sharp3x)',
    grid: false
  },
  {
    id: 'sharp4x',
    label: 'Smooth 4x',
    name: 'Smooth 4x',
    scale: 4,
    smooth: true,
    filter: 'url(#sl-shader-sharp4x)',
    grid: false
  },
  {
    id: 'lcd',
    label: 'LCD 2x',
    name: 'LCD Smooth (2x)',
    scale: 2,
    smooth: true,
    filter: 'url(#sl-shader-sharp2x)',
    grid: true
  }
];

const SHADER_MAP = new Map(SHADER_PRESETS.map((p) => [p.id, p]));

export function normalizeShaderId(id) {
  const key = String(id || '').trim();
  return SHADER_MAP.has(key) ? key : 'sharp2x';
}

export function getShaderPreset(id) {
  return SHADER_MAP.get(normalizeShaderId(id)) || SHADER_PRESETS[0];
}

export function loadSavedShaderId() {
  try {
    if (typeof localStorage === 'undefined') return 'sharp2x';
    return normalizeShaderId(localStorage.getItem(STORAGE_SHADER_KEY) || 'sharp2x');
  } catch {
    return 'sharp2x';
  }
}

export function saveShaderId(id) {
  const normalized = normalizeShaderId(id);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_SHADER_KEY, normalized);
    }
  } catch {}
  return normalized;
}

/**
 * Aplica o shader selecionado aos containers e canvases de GBA e Nintendo DS.
 */
export function applyDisplayShader(shaderId, { persist = true } = {}) {
  const preset = getShaderPreset(shaderId);
  if (persist) saveShaderId(preset.id);

  if (typeof document === 'undefined') return preset;

  document.body?.setAttribute('data-shader', preset.id);
  const gbaShell = document.getElementById('gba-shell');
  const ndsShell = document.getElementById('nds-shell');
  if (gbaShell) gbaShell.dataset.shader = preset.id;
  if (ndsShell) ndsShell.dataset.shader = preset.id;

  const viewports = document.querySelectorAll('.gba-viewport, .nds-viewport');
  for (const vp of viewports) {
    vp.dataset.shader = preset.id;
    vp.classList.toggle('shader-grid-on', preset.grid);
  }

  const canvases = document.querySelectorAll('#gba-screen, #nds-screen-top, #nds-screen-bottom');
  for (const cv of canvases) {
    cv.style.filter = preset.filter;
    cv.style.imageRendering = preset.smooth ? 'auto' : 'pixelated';
  }

  const select = document.getElementById('shader-select');
  if (select && select.value !== preset.id) {
    select.value = preset.id;
  }

  return preset;
}
