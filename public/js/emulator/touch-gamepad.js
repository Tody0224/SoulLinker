/**
 * Controle Virtual Touch estilo MyBoy! (multi-toque real + D-Pad com deslize de polegar).
 * Suporta tanto Game Boy Advance (D-Pad, A, B, L, R, Start, Select) quanto
 * Nintendo DS (D-Pad, A, B, X, Y, L, R, Start, Select).
 */

const DPAD_DIRECTIONS = ['Up', 'Down', 'Left', 'Right'];

/**
 * Converte deslocamento relativo (dx, dy) no pad direcional em direções ativas (4 ou 8 vias).
 * Puro e testável sem DOM.
 */
export function resolveDpadDirections(dx, dy, radius, deadzoneRatio = 0.22) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(radius) || radius <= 0) {
    return [];
  }
  const dist = Math.hypot(dx, dy);
  if (dist < radius * deadzoneRatio) {
    return [];
  }

  // Ângulo em graus (-180..180), 0 = Direita, 90 = Baixo, -90 = Cima
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const dirs = [];

  // Setores de 8 direções com diagonais de ~45° (22.5°..67.5°)
  if (angle > -67.5 && angle < 67.5) dirs.push('Right');
  if (angle > 112.5 || angle < -112.5) dirs.push('Left');
  if (angle > 22.5 && angle < 157.5) dirs.push('Down');
  if (angle < -22.5 && angle > -157.5) dirs.push('Up');

  return dirs;
}

export class TouchGamepadController {
  constructor(rootEl, { onPress, onRelease } = {}) {
    this.rootEl = rootEl;
    this.onPress = onPress || (() => {});
    this.onRelease = onRelease || (() => {});

    this._dpadPointerId = null;
    this._activeDpadDirs = new Set();
    this._buttonPointers = new Map(); // pointerId -> { btnId, el }
    this._pressedCounts = new Map(); // btnId -> count (suporta 2 dedos sem soltar cedo)

    this._dpadEl = rootEl?.querySelector('[data-touch-dpad]') || null;
    this._dpadVisuals = {};
    if (this._dpadEl) {
      for (const dir of DPAD_DIRECTIONS) {
        this._dpadVisuals[dir] = this._dpadEl.querySelector(`[data-dpad-arm="${dir}"]`);
      }
    }

    this._boundDpadDown = (e) => this._handleDpadDown(e);
    this._boundDpadMove = (e) => this._handleDpadMove(e);
    this._boundDpadUp = (e) => this._handleDpadUp(e);
    this._boundBtnDown = (e) => this._handleButtonDown(e);
    this._boundBtnUp = (e) => this._handleButtonUp(e);
    this._boundBlur = () => this.releaseAll();

    this._bind();
  }

  _vibrate() {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(8);
      }
    } catch {}
  }

  _pressButton(btnId) {
    const prev = this._pressedCounts.get(btnId) || 0;
    this._pressedCounts.set(btnId, prev + 1);
    if (prev === 0) {
      this.onPress(btnId);
    }
  }

  _releaseButton(btnId) {
    const prev = this._pressedCounts.get(btnId) || 0;
    if (prev <= 1) {
      this._pressedCounts.delete(btnId);
      if (prev === 1) this.onRelease(btnId);
    } else {
      this._pressedCounts.set(btnId, prev - 1);
    }
  }

  _updateDpadFromEvent(e) {
    if (!this._dpadEl) return;
    const rect = this._dpadEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = Math.min(rect.width, rect.height) / 2;
    const nextDirs = new Set(resolveDpadDirections(e.clientX - cx, e.clientY - cy, radius));

    for (const dir of DPAD_DIRECTIONS) {
      const wasActive = this._activeDpadDirs.has(dir);
      const isActive = nextDirs.has(dir);
      if (isActive && !wasActive) {
        this._activeDpadDirs.add(dir);
        this._pressButton(dir);
        this._dpadVisuals[dir]?.classList.add('pressed');
      } else if (!isActive && wasActive) {
        this._activeDpadDirs.delete(dir);
        this._releaseButton(dir);
        this._dpadVisuals[dir]?.classList.remove('pressed');
      }
    }
  }

  _handleDpadDown(e) {
    if (!this._dpadEl) return;
    e.preventDefault();
    this._dpadPointerId = e.pointerId;
    try {
      this._dpadEl.setPointerCapture(e.pointerId);
    } catch {}
    this._vibrate();
    this._updateDpadFromEvent(e);
  }

  _handleDpadMove(e) {
    if (this._dpadPointerId !== e.pointerId) return;
    e.preventDefault();
    this._updateDpadFromEvent(e);
  }

  _handleDpadUp(e) {
    if (this._dpadPointerId !== null && e.pointerId !== this._dpadPointerId) return;
    if (this._dpadPointerId !== null) {
      try {
        this._dpadEl?.releasePointerCapture(this._dpadPointerId);
      } catch {}
    }
    this._dpadPointerId = null;
    for (const dir of Array.from(this._activeDpadDirs)) {
      this._activeDpadDirs.delete(dir);
      this._releaseButton(dir);
      this._dpadVisuals[dir]?.classList.remove('pressed');
    }
  }

  _handleButtonDown(e) {
    const btnEl = e.currentTarget;
    const btnId = btnEl?.dataset?.touchBtn;
    if (!btnId) return;
    e.preventDefault();
    try {
      btnEl.setPointerCapture(e.pointerId);
    } catch {}
    this._buttonPointers.set(e.pointerId, { btnId, el: btnEl });
    btnEl.classList.add('pressed');
    this._vibrate();
    this._pressButton(btnId);
  }

  _handleButtonUp(e) {
    const entry = this._buttonPointers.get(e.pointerId);
    if (!entry) return;
    this._buttonPointers.delete(e.pointerId);
    try {
      entry.el.releasePointerCapture(e.pointerId);
    } catch {}
    entry.el.classList.remove('pressed');
    this._releaseButton(entry.btnId);
  }

  _bind() {
    if (!this.rootEl) return;

    if (this._dpadEl) {
      this._dpadEl.addEventListener('pointerdown', this._boundDpadDown);
      this._dpadEl.addEventListener('pointermove', this._boundDpadMove);
      this._dpadEl.addEventListener('pointerup', this._boundDpadUp);
      this._dpadEl.addEventListener('pointercancel', this._boundDpadUp);
    }

    this._buttons = Array.from(this.rootEl.querySelectorAll('[data-touch-btn]'));
    for (const btn of this._buttons) {
      btn.addEventListener('pointerdown', this._boundBtnDown);
      btn.addEventListener('pointerup', this._boundBtnUp);
      btn.addEventListener('pointercancel', this._boundBtnUp);
    }

    window.addEventListener('blur', this._boundBlur);
  }

  releaseAll() {
    this._dpadPointerId = null;
    for (const dir of Array.from(this._activeDpadDirs)) {
      this._activeDpadDirs.delete(dir);
      this._dpadVisuals[dir]?.classList.remove('pressed');
    }
    for (const [, entry] of this._buttonPointers.entries()) {
      entry.el.classList.remove('pressed');
    }
    this._buttonPointers.clear();

    for (const btnId of Array.from(this._pressedCounts.keys())) {
      this._pressedCounts.delete(btnId);
      this.onRelease(btnId);
    }
  }

  dispose() {
    this.releaseAll();
    if (this._dpadEl) {
      this._dpadEl.removeEventListener('pointerdown', this._boundDpadDown);
      this._dpadEl.removeEventListener('pointermove', this._boundDpadMove);
      this._dpadEl.removeEventListener('pointerup', this._boundDpadUp);
      this._dpadEl.removeEventListener('pointercancel', this._boundDpadUp);
    }
    for (const btn of this._buttons || []) {
      btn.removeEventListener('pointerdown', this._boundBtnDown);
      btn.removeEventListener('pointerup', this._boundBtnUp);
      btn.removeEventListener('pointercancel', this._boundBtnUp);
    }
    window.removeEventListener('blur', this._boundBlur);
  }
}
