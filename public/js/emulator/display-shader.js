/**
 * Shaders de nitidez selecionáveis (Pixel 1x, Sharp 2x, Sharp 3x, Sharp 4x e LCD Grid)
 * para Game Boy Advance e Nintendo DS.
 * Funciona 100% offline via filtros SVG acelerados por GPU + escalonamento pixel-perfect.
 */

export const STORAGE_SHADER_KEY = 'sl_display_shader_v1';

export const SHADER_PRESETS = [
  {
    id: 'raw',
    label: '1x',
    name: 'Pixel 1x (Nativo)',
    scale: 1,
    filter: 'none',
    grid: false
  },
  {
    id: 'sharp2x',
    label: 'Sharp 2x',
    name: 'Sharp 2x',
    scale: 2,
    filter: 'url(#sl-shader-sharp2x)',
    grid: false
  },
  {
    id: 'sharp3x',
    label: 'Sharp 3x',
    name: 'Sharp 3x',
    scale: 3,
    filter: 'url(#sl-shader-sharp3x)',
    grid: false
  },
  {
    id: 'sharp4x',
    label: 'Sharp 4x',
    name: 'Sharp 4x',
    scale: 4,
    filter: 'url(#sl-shader-sharp4x)',
    grid: false
  },
  {
    id: 'lcd',
    label: 'LCD 2x',
    name: 'LCD Grid (Sharp 2x)',
    scale: 2,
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
  }

  const select = document.getElementById('shader-select');
  if (select && select.value !== preset.id) {
    select.value = preset.id;
  }

  return preset;
}
