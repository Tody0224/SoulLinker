/**
 * mGBA WASM Bridge - Emerald Soul Link Engine (Web Service Edition)
 *
 * Resolve:
 * 1. `RuntimeError: indirect call to null` em `loadGame` (`mgba-bridge.js:72`)
 * 2. `Uncaught RuntimeError: indirect call to null` em `MainLoop_runner`
 * 3. Travamento do contexto WebGL/SDL2 causado pelo desenho 2D do Modo Sandbox no mesmo <canvas>
 * 4. Inicialização obrigatória de `FSInit()` + diretórios `/data/games` e `/data/saves`
 */

export class MGBABridge {
  constructor(options = {}) {
    this.canvasId = options.canvasId || 'emulator-canvas';
    this.wasmBasePath = (options.wasmBasePath || '/vendor/mgba/').replace(/\/?$/, '/');
    this.onStatusChange = options.onStatusChange || (() => {});
    this.onFallbackSandbox = options.onFallbackSandbox || (() => {});

    this.module = null;
    this.isReady = false;
    this.isRunning = false;
    this.isSandbox = false;
    this.currentRomName = '';
    this.virtualRomPath = '/data/games/active_rom.gba';
    this.virtualSavePath = '/data/saves/active_rom.sav';
    this._initPromise = null;
  }

  /**
   * Substitui o <canvas> por um elemento novo e virgem antes de iniciar o WebGL/SDL2.
   * Motivo: se `canvas.getContext('2d')` foi chamado antes (ex: tela verde Sandbox),
   * `canvas.getContext('webgl')` retorna `null` e o mGBA dispara `indirect call to null`.
   */
  createFreshCanvas() {
    const existing = document.getElementById(this.canvasId);
    if (!existing) {
      throw new Error(`Elemento <canvas id="${this.canvasId}"> não encontrado no DOM.`);
    }

    const fresh = document.createElement('canvas');
    fresh.id = existing.id;
    fresh.className = existing.className;
    fresh.width = existing.width || 480;
    fresh.height = existing.height || 320;
    fresh.style.cssText = existing.style.cssText;
    fresh.tabIndex = 0;

    existing.parentNode.replaceChild(fresh, existing);
    return fresh;
  }

  /**
   * Inicializa o módulo WASM do mGBA e o sistema de arquivos virtual (FSInit).
   */
  async init() {
    if (this.module && this.isReady) return this.module;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      if (!window.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') {
        console.warn(
          '[mGBA Bridge] window.crossOriginIsolated = false. ' +
          'Verifique os headers COOP/COEP no seu Web Service Node/Express.'
        );
      }

      const factory = window.mGBA || globalThis.mGBA;
      if (typeof factory !== 'function') {
        throw new Error('window.mGBA não encontrado. Confirme se /vendor/mgba/mgba.js foi carregado.');
      }

      const cleanCanvas = this.createFreshCanvas();

      const instance = await factory({
        canvas: cleanCanvas,
        locateFile: (file) => {
          if (/^(https?:)?\//.test(file)) return file;
          return `${this.wasmBasePath}${file}`;
        },
        print: (msg) => console.debug('[mGBA]', msg),
        printErr: (msg) => console.warn('[mGBA stderr]', msg),
        onAbort: (reason) => {
          console.error('[mGBA Bridge] Core abortado:', reason);
          this.stopMainLoopSafely();
        }
      });

      // Essencial nas builds @thenick775/mgba-wasm antes de escrever ROMs ou chamar loadGame
      if (typeof instance.FSInit === 'function') {
        await instance.FSInit();
      }

      this.module = instance;
      this.ensureDirectories();
      this.isReady = true;
      this.onStatusChange({ ready: true, sandbox: false });
      return instance;
    })();

    try {
      return await this._initPromise;
    } catch (err) {
      this._initPromise = null;
      throw err;
    }
  }

  ensureDirectories() {
    const FS = this.module?.FS;
    if (!FS) return;

    for (const dir of ['/data', '/data/games', '/data/saves']) {
      try {
        if (typeof FS.mkdirTree === 'function') {
          FS.mkdirTree(dir);
        } else {
          FS.mkdir(dir);
        }
      } catch (_) {
        // Já existe
      }
    }
  }

  /**
   * Carrega a ROM (.gba / .gbc / .gb) no emulador WASM.
   * Aceita File, Blob ou ArrayBuffer.
   */
  async loadRomFile(fileOrBuffer, displayName = 'Pokemon - Emerald.gba', saveBuffer = null) {
    this.currentRomName = fileOrBuffer?.name || displayName;

    try {
      // Se já havia uma sessão anterior, recria o módulo/canvas limpos para evitar ponteiros SDL nulos
      if (this.isRunning || this.isSandbox) {
        this.stopMainLoopSafely();
        this.module = null;
        this.isReady = false;
        this._initPromise = null;
      }

      await this.init();

      const buffer =
        fileOrBuffer instanceof ArrayBuffer
          ? fileOrBuffer
          : await fileOrBuffer.arrayBuffer();

      const romBytes = new Uint8Array(buffer);
      if (romBytes.byteLength < 0x200) {
        throw new Error(`ROM inválida ou corrompida (${romBytes.byteLength} bytes).`);
      }

      const extMatch = this.currentRomName.match(/\.(gba|gbc|gb)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'gba';
      this.virtualRomPath = `/data/games/active_rom.${ext}`;
      this.virtualSavePath = `/data/saves/active_rom.sav`;

      this.ensureDirectories();

      try {
        this.module.FS.unlink(this.virtualRomPath);
      } catch (_) {}

      // Grava como Uint8Array no Emscripten FS
      this.module.FS.writeFile(this.virtualRomPath, romBytes);

      if (saveBuffer) {
        const savBytes =
          saveBuffer instanceof Uint8Array
            ? saveBuffer
            : new Uint8Array(
                saveBuffer instanceof ArrayBuffer ? saveBuffer : await saveBuffer.arrayBuffer()
              );
        this.module.FS.writeFile(this.virtualSavePath, savBytes);
      }

      if (typeof this.module.loadGame !== 'function') {
        throw new Error('Método loadGame() ausente no módulo mGBA WASM.');
      }

      const ok = this.module.loadGame(this.virtualRomPath);
      if (ok === false || ok === 0) {
        throw new Error(`loadGame('${this.virtualRomPath}') retornou falso.`);
      }

      if (typeof this.module.resumeGame === 'function') {
        this.module.resumeGame();
      }

      this.isRunning = true;
      this.isSandbox = false;
      this.hideSandboxOverlay();

      this.onStatusChange({
        ready: true,
        running: true,
        sandbox: false,
        romName: this.currentRomName
      });

      this.module.canvas?.focus();
      return true;
    } catch (err) {
      console.error('[mGBA Bridge] Falha ao iniciar core WASM, usando fallback Sandbox:', err);

      // Interrompe imediatamente o loop do Emscripten para evitar `indirect call to null` em MainLoop_runner
      this.stopMainLoopSafely();

      this.isRunning = false;
      this.isSandbox = true;
      this.showSandboxOverlay(this.currentRomName, err.message);
      this.onFallbackSandbox(err);

      this.onStatusChange({
        ready: true,
        running: false,
        sandbox: true,
        romName: this.currentRomName,
        error: err.message
      });

      return false;
    }
  }

  // Aliases caso outra parte do código chame loadRom ou loadROM
  loadRom(fileOrBuffer, displayName, saveBuffer) {
    return this.loadRomFile(fileOrBuffer, displayName, saveBuffer);
  }

  loadROM(fileOrBuffer, displayName, saveBuffer) {
    return this.loadRomFile(fileOrBuffer, displayName, saveBuffer);
  }

  /**
   * Pausa o MainLoop do Emscripten em caso de falha no boot da ROM.
   */
  stopMainLoopSafely() {
    try {
      this.module?.pauseGame?.();
    } catch (_) {}

    try {
      this.module?.pauseMainLoop?.();
    } catch (_) {}

    try {
      this.module?.Browser?.mainLoop?.pause?.();
    } catch (_) {}
  }

  /**
   * Renderiza a tela verde do Modo Sandbox em uma <div> separada do <canvas> WebGL.
   */
  showSandboxOverlay(romName, errorReason = '') {
    const canvas = document.getElementById(this.canvasId);
    const parent = canvas?.parentElement;
    if (!parent) return;

    if (getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative';
    }

    let overlay = document.getElementById('mgba-sandbox-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'mgba-sandbox-overlay';
      overlay.className = 'mgba-sandbox-overlay';
      parent.appendChild(overlay);
    }

    overlay.innerHTML = `
      <div class="mgba-sandbox-box">
        <div class="mgba-sandbox-title">EMERALD SOUL LINK ENGINE</div>
        <div class="mgba-sandbox-line"><strong>ROM:</strong> ${this._escape(romName || 'Nenhuma ROM')}</div>
        <div class="mgba-sandbox-status">MODO: SANDBOX</div>
        <div class="mgba-sandbox-sub">Monitor de RAM &amp; Soul Link Ativo</div>
        <div class="mgba-sandbox-hint">
          Use o painel "Simulador RAM" abaixo para testar capturas e mortes ao vivo.
        </div>
        ${errorReason ? `<div class="mgba-sandbox-err">Detalhe: ${this._escape(errorReason)}</div>` : ''}
      </div>
    `;
    overlay.style.display = 'flex';
  }

  hideSandboxOverlay() {
    const overlay = document.getElementById('mgba-sandbox-overlay');
    if (overlay) {
      overlay.style.display = 'none';
    }
  }

  pressButton(button) {
    if (this.isRunning) this.module?.buttonPress?.(button);
  }

  releaseButton(button) {
    if (this.isRunning) this.module?.buttonUnpress?.(button);
  }

  async importSaveFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!this.module?.FS) return;
    this.ensureDirectories();
    this.module.FS.writeFile(this.virtualSavePath, bytes);
    if (typeof this.module.loadSave === 'function') {
      this.module.loadSave(this.virtualSavePath);
    } else if (this.isRunning && typeof this.module.loadGame === 'function') {
      this.module.loadGame(this.virtualRomPath);
    }
  }

  exportSaveFile(filename = 'emerald-soullink.sav') {
    if (!this.module?.FS) return null;
    try {
      const data =
        typeof this.module.getSave === 'function'
          ? this.module.getSave()
          : this.module.FS.readFile(this.virtualSavePath);

      const blob = new Blob([data], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      return data;
    } catch (err) {
      console.error('[mGBA Bridge] Erro ao exportar .sav:', err);
      return null;
    }
  }

  readMemory(offset, length = 1) {
    const heap = this.module?.HEAPU8;
    if (!heap || offset < 0 || offset + length > heap.length) return null;
    return heap.slice(offset, offset + length);
  }

  _escape(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

if (typeof window !== 'undefined') {
  window.MGBABridge = MGBABridge;
}

export default MGBABridge;
