/**
 * Shaders WebGL em tempo real (100% offline, GPU) para Game Boy Advance e Nintendo DS:
 * - Pixel 1x (nativo, nearest-neighbor)
 * - Bilinear Afiada (sharp-bilinear, zero blur / zero serrilhado)
 * - xBR (suavização direcional de diagonais e cantos)
 * - HQx (interpolação adaptativa por luminância YUV preservando contornos)
 * - LCD Grid (Bilinear Afiada + grade LCD sutil)
 * - Correção de Cor GBA/DS independente (corrige saturação e brilho lavados da tela original)
 */

export const STORAGE_SHADER_KEY = 'sl_display_shader_v1';
export const STORAGE_COLOR_CORRECTION_KEY = 'sl_color_correction_v1';

export const SHADER_PRESETS = [
  {
    id: 'raw',
    label: 'Pixel 1x',
    name: 'Pixel 1x (Nativo)',
    scale: 1,
    mode: 0,
    smooth: false,
    filter: 'none',
    grid: false
  },
  {
    id: 'sharp2x',
    label: 'Bilinear Afiada',
    name: 'Bilinear Afiada',
    scale: 2,
    mode: 1,
    smooth: true,
    filter: 'none',
    grid: false
  },
  {
    id: 'sharp3x',
    label: 'xBR',
    name: 'xBR (Contornos Limpos)',
    scale: 3,
    mode: 2,
    smooth: true,
    filter: 'none',
    grid: false
  },
  {
    id: 'sharp4x',
    label: 'HQx',
    name: 'HQx (Suavização Inteligente)',
    scale: 4,
    mode: 3,
    smooth: true,
    filter: 'none',
    grid: false
  },
  {
    id: 'lcd',
    label: 'LCD Grid',
    name: 'LCD Grid (Bilinear Afiada)',
    scale: 2,
    mode: 4,
    smooth: true,
    filter: 'none',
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

export function loadSavedColorCorrection() {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(STORAGE_COLOR_CORRECTION_KEY);
    if (raw === null) return true;
    return raw === '1' || raw === 'true';
  } catch {
    return true;
  }
}

export function saveColorCorrection(enabled) {
  const flag = Boolean(enabled);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_COLOR_CORRECTION_KEY, flag ? '1' : '0');
    }
  } catch {}
  return flag;
}

/**
 * Fórmula pura de correção de cor GBA (pokefan531 / AGB-001) para referência e testes unitários.
 * Compensa o brilho lavado e a saturação da tela original sem luz traseira, mantendo branco puro em 1.0.
 */
export function applyGbaColorCorrectionCpu(r, g, b, strength = 1.0) {
  const s = Math.max(0, Math.min(1, Number(strength) || 0));
  if (s === 0) return [r, g, b];

  const srcGamma = 2.2 + 0.55 * s; // 2.75 em força 1.0 (GBA AGB-001)
  const invDstGamma = 1 / 2.2;

  const lr = Math.pow(Math.max(0, Math.min(1, r)), srcGamma);
  const lg = Math.pow(Math.max(0, Math.min(1, g)), srcGamma);
  const lb = Math.pow(Math.max(0, Math.min(1, b)), srcGamma);

  // Matriz AGB-001 (cada linha soma 1.00 — branco permanece 100% neutro)
  const cr = 0.88 * lr + 0.10 * lg + 0.02 * lb;
  const cg = 0.06 * lr + 0.82 * lg + 0.12 * lb;
  const cb = 0.04 * lr + 0.14 * lg + 0.82 * lb;

  let sr = Math.pow(Math.max(0, cr), invDstGamma);
  let sg = Math.pow(Math.max(0, cg), invDstGamma);
  let sb = Math.pow(Math.max(0, cb), invDstGamma);

  // Pequeno reforço de saturação para compensar a mistura de canal
  const luma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
  const satBoost = 1 + 0.16 * s;
  sr = Math.max(0, Math.min(1, luma + (sr - luma) * satBoost));
  sg = Math.max(0, Math.min(1, luma + (sg - luma) * satBoost));
  sb = Math.max(0, Math.min(1, luma + (sb - luma) * satBoost));

  return [
    r + (sr - r) * s,
    g + (sg - g) * s,
    b + (sb - b) * s
  ];
}

export const VERTEX_SHADER_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  vUv.y = 1.0 - vUv.y;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER_SRC = `
precision mediump float;

uniform sampler2D uTex;
uniform vec2 uTexSize;
uniform vec2 uOutSize;
uniform int uMode;              // 0=raw, 1=sharp-bilinear, 2=xbr, 3=hqx, 4=lcd+sharp-bilinear
uniform float uColorCorrection; // 0.0..1.0 (1.0=GBA, 0.45=NDS)

varying vec2 vUv;

vec3 fetchPx(vec2 coord) {
  vec2 uv = (clamp(coord, vec2(0.0), uTexSize - vec2(1.0)) + 0.5) / uTexSize;
  return texture2D(uTex, uv).rgb;
}

float lumaY(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

float colorDist(vec3 a, vec3 b) {
  vec3 d = a - b;
  float y = 0.299 * d.r + 0.587 * d.g + 0.114 * d.b;
  float u = -0.14713 * d.r - 0.28886 * d.g + 0.436 * d.b;
  float v = 0.615 * d.r - 0.51499 * d.g - 0.10001 * d.b;
  return sqrt(y * y * 48.0 + u * u * 7.0 + v * v * 6.0);
}

// 1. Sharp Bilinear (Bilinear afiada — preserva o pixel sólido e suaviza só a borda sub-pixel)
vec3 sampleSharpBilinear(vec2 uv) {
  vec2 scale = max(vec2(1.0), floor(uOutSize / max(uTexSize, vec2(1.0))));
  vec2 texel = uv * uTexSize;
  vec2 texelFloor = floor(texel);
  vec2 f = fract(texel) - 0.5;
  vec2 region = 0.5 - 0.5 / scale;
  vec2 centerDist = f - clamp(f, -region, region);
  vec2 fScaled = centerDist * scale + 0.5;
  vec2 sharpUv = (texelFloor + fScaled) / uTexSize;
  return texture2D(uTex, clamp(sharpUv, vec2(0.5) / uTexSize, (uTexSize - 0.5) / uTexSize)).rgb;
}

// 2. xBR simplificado (suavização direcional de diagonais e cantos com bordas nítidas)
vec3 sampleXbr(vec2 uv) {
  vec2 pos = uv * uTexSize - 0.5;
  vec2 fp = fract(pos);
  vec2 base = floor(pos);

  vec3 E = fetchPx(base + vec2(0.0, 0.0));
  vec3 B = fetchPx(base + vec2(0.0, -1.0));
  vec3 H = fetchPx(base + vec2(0.0, 1.0));
  vec3 D = fetchPx(base + vec2(-1.0, 0.0));
  vec3 F = fetchPx(base + vec2(1.0, 0.0));
  vec3 A = fetchPx(base + vec2(-1.0, -1.0));
  vec3 C = fetchPx(base + vec2(1.0, -1.0));
  vec3 G = fetchPx(base + vec2(-1.0, 1.0));
  vec3 I = fetchPx(base + vec2(1.0, 1.0));

  // Seleciona o quadrante ativo e espelha para aplicar uma regra diagonal unificada
  float sx = fp.x >= 0.5 ? 1.0 : -1.0;
  float sy = fp.y >= 0.5 ? 1.0 : -1.0;
  vec2 q = vec2(fp.x >= 0.5 ? fp.x - 0.5 : 0.5 - fp.x, fp.y >= 0.5 ? fp.y - 0.5 : 0.5 - fp.y);

  vec3 nH = sy > 0.0 ? H : B;
  vec3 nF = sx > 0.0 ? F : D;
  vec3 nB = sy > 0.0 ? B : H;
  vec3 nD = sx > 0.0 ? D : F;
  vec3 nI = fetchPx(base + vec2(sx, sy));
  vec3 nC = fetchPx(base + vec2(sx, -sy));
  vec3 nG = fetchPx(base + vec2(-sx, sy));

  // Pesos de borda inspirados no algoritmo Hyllian 2xBR (evita borrão em linhas retas e texto)
  float dFE = colorDist(nF, E);
  float dHE = colorDist(nH, E);
  float dFH = colorDist(nF, nH);

  float red = colorDist(E, nC) + colorDist(E, nG) + colorDist(nI, nF) + colorDist(nI, nH) + 4.0 * dFH;
  float blue = colorDist(nH, nD) + colorDist(nF, nB) + colorDist(nG, nI) + colorDist(nC, nI) + 4.0 * colorDist(E, nI);

  // Só suaviza o canto quando há evidência clara de diagonal (evita deixar a imagem nublada!)
  bool edge = (red < blue) && (dFH < 0.85) && (dFE > 0.08) && (dHE > 0.08);
  vec3 blendColor = (dFE <= dHE) ? nF : nH;

  if (edge) {
    float diag = q.x + q.y;
    float amt = smoothstep(0.42, 0.58, diag);
    return mix(E, blendColor, amt);
  }

  // Fallback nítido para áreas retas/texto (sem borramento)
  return sampleSharpBilinear(uv);
}

// 3. HQx adaptativo (interpolação guiada por diferença YUV preservando contornos)
vec3 sampleHqx(vec2 uv) {
  vec2 pos = uv * uTexSize - 0.5;
  vec2 fp = fract(pos);
  vec2 base = floor(pos);

  vec3 E = fetchPx(base);
  vec3 B = fetchPx(base + vec2(0.0, -1.0));
  vec3 H = fetchPx(base + vec2(0.0, 1.0));
  vec3 D = fetchPx(base + vec2(-1.0, 0.0));
  vec3 F = fetchPx(base + vec2(1.0, 0.0));

  float sx = fp.x >= 0.5 ? 1.0 : -1.0;
  float sy = fp.y >= 0.5 ? 1.0 : -1.0;
  vec2 q = vec2(fp.x >= 0.5 ? fp.x - 0.5 : 0.5 - fp.x, fp.y >= 0.5 ? fp.y - 0.5 : 0.5 - fp.y);

  vec3 nH = sy > 0.0 ? H : B;
  vec3 nF = sx > 0.0 ? F : D;
  vec3 nI = fetchPx(base + vec2(sx, sy));

  const float thresh = 0.28;
  bool diffH = colorDist(E, nH) > thresh;
  bool diffF = colorDist(E, nF) > thresh;
  bool sameHF = colorDist(nH, nF) <= thresh;
  bool diffI = colorDist(E, nI) > thresh;

  if (sameHF && diffH && diffF) {
    // Canto diagonal detectado (estilo HQ2x/HQ4x): suaviza o triângulo do canto com mistura limpa
    vec3 corner = (nH + nF) * 0.5;
    float w = smoothstep(0.45, 0.65, q.x + q.y);
    return mix(E, corner, w * 0.88);
  }

  if (!diffH && !diffF && diffI) {
    // Preserva ponta de pixel isolada (olhos, detalhes pequenos, fonte)
    return E;
  }

  // Interpolação suave apenas entre pixels semelhantes (evita vazar cor em contornos)
  float wF = exp(-colorDist(E, nF) * 5.2) * max(0.0, q.x);
  float wH = exp(-colorDist(E, nH) * 5.2) * max(0.0, q.y);
  float wI = exp(-colorDist(E, nI) * 5.2) * max(0.0, q.x * q.y);
  float wE = 1.0;
  return (E * wE + nF * wF + nH * wH + nI * wI) / (wE + wF + wH + wI);
}

// Correção de cor autêntica GBA AGB-001 (pokefan531 / Libretro gba-color)
vec3 applyColorCorrection(vec3 color, float s) {
  if (s <= 0.001) return color;
  float srcGamma = 2.2 + 0.55 * s;
  float invDstGamma = 1.0 / 2.2;

  vec3 lin = pow(max(color, vec3(0.0)), vec3(srcGamma));
  vec3 matCol = vec3(
    dot(lin, vec3(0.88, 0.10, 0.02)),
    dot(lin, vec3(0.06, 0.82, 0.12)),
    dot(lin, vec3(0.04, 0.14, 0.82))
  );

  vec3 srgb = pow(max(matCol, vec3(0.0)), vec3(invDstGamma));
  float lum = lumaY(srgb);
  float satBoost = 1.0 + 0.16 * s;
  vec3 rich = clamp(mix(vec3(lum), srgb, satBoost), 0.0, 1.0);
  return mix(color, rich, s);
}

void main() {
  vec3 col;
  if (uMode == 0) {
    col = fetchPx(floor(vUv * uTexSize));
  } else if (uMode == 1 || uMode == 4) {
    col = sampleSharpBilinear(vUv);
  } else if (uMode == 2) {
    col = sampleXbr(vUv);
  } else {
    col = sampleHqx(vUv);
  }

  col = applyColorCorrection(col, uColorCorrection);

  if (uMode == 4) {
    // Grade LCD sutil sincronizada aos pixels nativos (nunca escurece demais)
    vec2 cell = fract(vUv * uTexSize);
    float gx = smoothstep(0.0, 0.10, cell.x) * smoothstep(1.0, 0.90, cell.x);
    float gy = smoothstep(0.0, 0.10, cell.y) * smoothstep(1.0, 0.90, cell.y);
    float gridMask = 0.88 + 0.12 * (gx * gy);
    col *= gridMask;
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

function createShaderProgram(gl, vsSrc, fsSrc) {
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) || 'Shader compile error';
      gl.deleteShader(sh);
      throw new Error(log);
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Program link error';
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

class SingleCanvasShaderPass {
  constructor(targetId) {
    this.targetId = targetId;
    this.overlay = null;
    this.gl = null;
    this.program = null;
    this.texture = null;
    this.uniforms = null;
    this.failed = false;
  }

  ensureOverlay(srcCanvas) {
    if (this.failed || !srcCanvas?.parentElement) return false;
    const parent = srcCanvas.parentElement;

    if (!this.overlay || this.overlay.parentElement !== parent) {
      if (this.overlay) {
        this.overlay.remove();
      }
      const cv = document.createElement('canvas');
      cv.className = 'shader-overlay-canvas';
      cv.dataset.shaderTarget = this.targetId;
      cv.setAttribute('aria-hidden', 'true');
      parent.insertBefore(cv, srcCanvas.nextSibling);
      this.overlay = cv;
      this.initGl(cv);
    }

    return Boolean(this.gl && this.program && this.texture);
  }

  initGl(canvas) {
    try {
      const gl = canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance'
      });
      if (!gl) {
        this.failed = true;
        return;
      }

      const program = createShaderProgram(gl, VERTEX_SHADER_SRC, FRAGMENT_SHADER_SRC);
      const quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

      const posLoc = gl.getAttribLocation(program, 'aPos');
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      this.gl = gl;
      this.program = program;
      this.texture = texture;
      this.quad = quad;
      this.uniforms = {
        uTex: gl.getUniformLocation(program, 'uTex'),
        uTexSize: gl.getUniformLocation(program, 'uTexSize'),
        uOutSize: gl.getUniformLocation(program, 'uOutSize'),
        uMode: gl.getUniformLocation(program, 'uMode'),
        uColorCorrection: gl.getUniformLocation(program, 'uColorCorrection')
      };
    } catch {
      this.failed = true;
      this.gl = null;
    }
  }

  hide() {
    if (this.overlay) {
      this.overlay.classList.remove('is-active');
    }
  }

  render(mode, colorStrength) {
    const srcCanvas = document.getElementById(this.targetId);
    if (!srcCanvas || srcCanvas.offsetParent === null || srcCanvas.width === 0 || srcCanvas.height === 0) {
      this.hide();
      return false;
    }

    if (mode === 0 && colorStrength <= 0.001) {
      this.hide();
      return true;
    }

    if (!this.ensureOverlay(srcCanvas)) {
      this.hide();
      return false;
    }

    // Cache de tamanho evita forced reflow (getBoundingClientRect) a cada frame no celular
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!this._cachedRect || now - (this._rectStamp || 0) > 600) {
      this._cachedRect = srcCanvas.getBoundingClientRect();
      this._rectStamp = now;
    }
    const rect = this._cachedRect;
    if (rect.width < 4 || rect.height < 4) {
      this.hide();
      return false;
    }

    const isMobileNds =
      typeof window !== 'undefined' &&
      window.innerWidth <= 900 &&
      (this.targetId === 'nds-screen-top' || this.targetId === 'nds-screen-bottom');
    const dpr = isMobileNds ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    const outW = Math.max(1, Math.round(rect.width * dpr));
    const outH = Math.max(1, Math.round(rect.height * dpr));
    if (this.overlay.width !== outW || this.overlay.height !== outH) {
      this.overlay.width = outW;
      this.overlay.height = outH;
    }

    const gl = this.gl;
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);
    } catch {
      this.hide();
      return false;
    }

    gl.uniform1i(this.uniforms.uTex, 0);
    gl.uniform2f(this.uniforms.uTexSize, srcCanvas.width, srcCanvas.height);
    gl.uniform2f(this.uniforms.uOutSize, outW, outH);
    gl.uniform1i(this.uniforms.uMode, mode);
    gl.uniform1f(this.uniforms.uColorCorrection, colorStrength);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.overlay.classList.add('is-active');
    return true;
  }

  invalidateRect() {
    this._cachedRect = null;
    this._rectStamp = 0;
  }

  dispose() {
    if (this.gl) {
      if (this.texture) this.gl.deleteTexture(this.texture);
      if (this.quad) this.gl.deleteBuffer(this.quad);
      if (this.program) this.gl.deleteProgram(this.program);
      this.gl = null;
    }
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }
  }
}

class ShaderPipelineManager {
  constructor() {
    this.passes = {
      gba: new SingleCanvasShaderPass('gba-screen'),
      ndsTop: new SingleCanvasShaderPass('nds-screen-top'),
      ndsBottom: new SingleCanvasShaderPass('nds-screen-bottom')
    };
    this.rafId = 0;
    this.mode = 1;
    this.colorStrength = 1.0;
    this.activeConsole = 'gba';
    this.running = false;
    if (typeof window !== 'undefined') {
      this._boundInvalidate = () => {
        this.passes.gba.invalidateRect();
        this.passes.ndsTop.invalidateRect();
        this.passes.ndsBottom.invalidateRect();
        if (this.mode !== 0 || this.colorStrength > 0.001) {
          this.renderFrame();
        }
      };
      window.addEventListener('resize', this._boundInvalidate, { passive: true });
      window.addEventListener('orientationchange', this._boundInvalidate, { passive: true });
    }
  }

  update({ mode, colorCorrection, consoleMode }) {
    this.mode = mode;
    this.activeConsole = consoleMode === 'nds' ? 'nds' : 'gba';
    this.colorStrength = colorCorrection ? (this.activeConsole === 'nds' ? 0.45 : 1.0) : 0.0;

    this.passes.gba.invalidateRect();
    this.passes.ndsTop.invalidateRect();
    this.passes.ndsBottom.invalidateRect();

    // Nintendo DS roda 100% nativo em 2D (sem shader WebGL e sem correção de cor) para máximo FPS
    if (this.activeConsole === 'nds') {
      this.stop();
      this.passes.ndsTop.dispose();
      this.passes.ndsBottom.dispose();
      this.passes.gba.hide();
      return;
    }

    const needsShader = this.mode !== 0 || this.colorStrength > 0.001;
    if (!needsShader) {
      this.stop();
      this.hideAll();
      return;
    }

    if (!this.running) {
      this.start();
    } else {
      this.renderFrame();
    }
  }

  hideAll() {
    this.passes.gba.hide();
    this.passes.ndsTop.hide();
    this.passes.ndsBottom.hide();
  }

  renderFrame() {
    if (this.activeConsole === 'nds') {
      this.passes.gba.hide();
      this.passes.ndsTop.hide();
      this.passes.ndsBottom.hide();
      return;
    }
    this.passes.ndsTop.hide();
    this.passes.ndsBottom.hide();
    this.passes.gba.render(this.mode, this.colorStrength);
  }

  notifyFrame() {
    if (this.activeConsole === 'nds') return;
    if (this.mode === 0 && this.colorStrength <= 0.001) return;
    this.renderFrame();
  }

  start() {
    if (this.running || typeof requestAnimationFrame === 'undefined') return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.renderFrame();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.rafId && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  dispose() {
    this.stop();
    if (typeof window !== 'undefined' && this._boundInvalidate) {
      window.removeEventListener('resize', this._boundInvalidate);
      window.removeEventListener('orientationchange', this._boundInvalidate);
    }
    this.passes.gba.dispose();
    this.passes.ndsTop.dispose();
    this.passes.ndsBottom.dispose();
  }
}

let _sharedPipeline = null;
function getPipeline() {
  if (!_sharedPipeline) {
    _sharedPipeline = new ShaderPipelineManager();
  }
  return _sharedPipeline;
}

/**
 * Redesenha o overlay WebGL apenas quando o emulador entrega um novo frame real.
 */
export function notifyDisplayShaderFrame() {
  if (_sharedPipeline) {
    _sharedPipeline.notifyFrame();
  }
}

/**
 * Aplica o shader WebGL e a correção de cor GBA/DS aos canvases sem alterar resolução ou tamanho.
 */
export function applyDisplayShader(shaderId, { persist = true, colorCorrection = null, consoleMode = null } = {}) {
  const preset = getShaderPreset(shaderId);
  if (persist) saveShaderId(preset.id);

  const ccEnabled = colorCorrection === null ? loadSavedColorCorrection() : saveColorCorrection(colorCorrection);

  if (typeof document === 'undefined') {
    return { ...preset, colorCorrection: ccEnabled };
  }

  const activeConsole =
    consoleMode || (document.body?.dataset?.console === 'nds' ? 'nds' : 'gba');

  // No Nintendo DS não há shaders nem correção de cor — renderização 2D nativa pura para máximo FPS
  if (activeConsole === 'nds') {
    document.body?.setAttribute('data-shader', 'raw');
    document.body?.setAttribute('data-color-correction', 'off');
    const ndsShell = document.getElementById('nds-shell');
    if (ndsShell) ndsShell.dataset.shader = 'raw';
    for (const vp of document.querySelectorAll('.nds-viewport')) {
      vp.dataset.shader = 'raw';
      vp.classList.remove('shader-grid-on');
    }
    for (const cv of document.querySelectorAll('#nds-screen-top, #nds-screen-bottom')) {
      cv.style.filter = 'none';
      cv.style.imageRendering = 'pixelated';
    }
    getPipeline().update({
      mode: 0,
      colorCorrection: false,
      consoleMode: 'nds'
    });
    return { ...preset, colorCorrection: ccEnabled };
  }

  document.body?.setAttribute('data-shader', preset.id);
  document.body?.setAttribute('data-color-correction', ccEnabled ? 'on' : 'off');
  const gbaShell = document.getElementById('gba-shell');
  if (gbaShell) gbaShell.dataset.shader = preset.id;

  const viewports = document.querySelectorAll('.gba-viewport');
  for (const vp of viewports) {
    vp.dataset.shader = preset.id;
    vp.classList.toggle('shader-grid-on', preset.grid);
  }

  // Fallback CSS/SVG limpo (sem blur!) enquanto o overlay WebGL não está ativo ou em modo sem WebGL
  const gbaCanvas = document.getElementById('gba-screen');
  if (gbaCanvas) {
    gbaCanvas.style.filter = 'none';
    gbaCanvas.style.imageRendering = preset.smooth ? 'auto' : 'pixelated';
  }

  getPipeline().update({
    mode: preset.mode,
    colorCorrection: ccEnabled,
    consoleMode: 'gba'
  });

  const select = document.getElementById('shader-select');
  if (select && select.value !== preset.id) {
    select.value = preset.id;
  }

  const ccBtn = document.getElementById('color-correction-btn');
  if (ccBtn) {
    ccBtn.classList.toggle('is-active', ccEnabled);
    ccBtn.setAttribute('aria-pressed', String(ccEnabled));
    ccBtn.textContent = ccEnabled ? 'Cor: GBA' : 'Cor: Original';
  }

  return { ...preset, colorCorrection: ccEnabled };
}
