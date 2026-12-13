/**
 * Ponte direta com o core open-source mGBA WebAssembly (/vendor/mgba/mgba.js).
 * Corrige:
 *  - Conflito de contexto 2D vs WebGL no <canvas id="gba-screen"> (causa de `indirect call to null`)
 *  - Inicialização obrigatória de `FSInit()` antes de gravar a ROM e chamar `loadGame()`
 *  - Pausa segura do `MainLoop` do Emscripten se o core falhar durante o boot
 *  - Suporte a `HEAPU8` e `wasmMemory.buffer` para leitura/escrita da RAM (EWRAM / IWRAM)
 */
export class MgbaBridge {
  constructor(canvasElement) {
    this.canvas = canvasElement;
    this.module = null;
    this.mode = 'IDLE'; // 'IDLE' | 'WASM' | 'SANDBOX'
    this.romLoaded = false;
    this.romName = '';
    this.romHash = '';
    this.virtualRam = new Uint8Array(0x04000000);
    this.sandboxParty = [];
    this.cachedEwramBase = null;
    this.cachedIwramBase = null;
    this.lastScanAt = 0;
  }

  /**
   * Garante um <canvas id="gba-screen"> sem contexto '2d' travado.
   * No HTML5, se `getContext('2d')` foi chamado antes no mesmo elemento,
   * `getContext('webgl')` retorna null e o SDL2 do mGBA dispara `indirect call to null`.
   */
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

  async loadRomFile(file) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    this.romName = file.name;
    this.romHash = await this.computeSha1(buffer);
    this.cachedEwramBase = null;
    this.cachedIwramBase = null;

    const mGBAFactory = await this.ensureMgbaFactory();

    if (typeof mGBAFactory === 'function') {
      try {
        // Para loop anterior se já havia uma instância rodando
        this.stopMainLoopSafely();
        this.module = null;

        // Cria canvas limpo para o WebGL/SDL2
        const cleanCanvas = this.getCleanCanvas();

        this.module = await mGBAFactory({
          canvas: cleanCanvas,
          locateFile: (path) => `/vendor/mgba/${path}`
        });

        // Obrigatório nas builds @thenick775/mgba-wasm antes de escrever arquivos ou chamar loadGame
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
          } catch {
            // Diretório já existe
          }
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
        } catch {
          // Já existe
        }
      }

      this.module.FS.writeFile('/data/saves/active_rom.sav', bytes);
      if (typeof this.module.loadSave === 'function') {
        this.module.loadSave('/data/saves/active_rom.sav');
      } else {
        this.module.loadGame('/data/games/active_rom.gba');
      }
      this.cachedEwramBase = null;
      this.cachedIwramBase = null;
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
          } catch {
            // Tenta próximo caminho
          }
        }
      } catch (err) {
        console.warn('[mGBA Bridge] Erro ao exportar .sav:', err);
      }
    }
    return false;
  }

  sendButtonInput(keyCode, keyName) {
    this.canvas.focus();

    const gbaButtonMap = {
      KeyZ: 'A',
      KeyX: 'B',
      KeyA: 'L',
      KeyS: 'R',
      Enter: 'Start',
      Backspace: 'Select',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right'
    };

    const gbaBtn = gbaButtonMap[keyCode];
    if (this.mode === 'WASM' && gbaBtn && typeof this.module?.buttonPress === 'function') {
      this.module.buttonPress(gbaBtn);
      setTimeout(() => {
        this.module?.buttonUnpress?.(gbaBtn);
      }, 90);
      return;
    }

    const down = new KeyboardEvent('keydown', { key: keyName, code: keyCode, bubbles: true });
    const up = new KeyboardEvent('keyup', { key: keyName, code: keyCode, bubbles: true });
    this.canvas.dispatchEvent(down);
    window.dispatchEvent(down);
    setTimeout(() => {
      this.canvas.dispatchEvent(up);
      window.dispatchEvent(up);
    }, 90);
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
   * Localiza dinamicamente EWRAM (0x02000000) e IWRAM (0x03000000) no HEAPU8
   * usando assinatura estrutural da 3ª geração independente de idioma.
   */
  scanHeapRegions() {
    const now = Date.now();
    if (now - this.lastScanAt < 1800) return;
    this.lastScanAt = now;

    const heap = this.getHeapU8();
    if (!heap) return;

    // 1) Localiza EWRAM (256 KB) pela assinatura do Slot 0 de gPlayerParty + gPlayerPartyCount
    if (this.cachedEwramBase === null) {
      const layouts = [
        { countOff: 0x0244E9, partyOff: 0x0244EC }, // Pokémon Emerald
        { countOff: 0x024029, partyOff: 0x024284 }  // FireRed / LeafGreen
      ];

      for (const { countOff, partyOff } of layouts) {
        for (let base = 0; base < heap.length - 0x40000; base += 16) {
          const count = heap[base + countOff];
          if (count < 1 || count > 6) continue;

          const slotAddr = base + partyOff;
          const miscFlags = heap[slotAddr + 0x13];
          if ((miscFlags & 0x02) === 0) continue;

          const level = heap[slotAddr + 0x54];
          const hp = heap[slotAddr + 0x56] | (heap[slotAddr + 0x57] << 8);
          const maxHp = heap[slotAddr + 0x58] | (heap[slotAddr + 0x59] << 8);

          if (level >= 1 && level <= 100 && maxHp >= 10 && maxHp <= 999 && hp <= maxHp) {
            this.cachedEwramBase = base;
            break;
          }
        }
        if (this.cachedEwramBase !== null) break;
      }
    }

    // 2) Localiza IWRAM (32 KB) pela assinatura do ponteiro gSaveBlock2Ptr (0x03005D90 / 0x0300500C)
    if (this.cachedIwramBase === null) {
      const sb2PtrOffsets = [0x005D90, 0x00500C];
      for (const ptrOff of sb2PtrOffsets) {
        for (let base = 0; base < heap.length - 0x8000; base += 16) {
          const addr = base + ptrOff;
          const ptrVal = (heap[addr] | (heap[addr + 1] << 8) | (heap[addr + 2] << 16) | (heap[addr + 3] << 24)) >>> 0;
          if (ptrVal >= 0x02020000 && ptrVal <= 0x0203F000 && (ptrVal & 0x3) === 0) {
            this.cachedIwramBase = base;
            break;
          }
        }
        if (this.cachedIwramBase !== null) break;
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
      if (this.cachedEwramBase === null) this.scanHeapRegions();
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
        return heap.slice(ptr, ptr + length);
      }
    }
    const offset = gbaAddress & 0x00FFFFFF;
    return this.virtualRam.slice(offset, offset + length);
  }

  writeBytes(gbaAddress, data) {
    const heap = this.getHeapU8();
    if (this.mode === 'WASM' && heap) {
      const ptr = this.resolveWasmPointer(gbaAddress);
      if (ptr > 0 && ptr + data.length <= heap.length) {
        heap.set(data, ptr);
        return;
      }
    }
    const offset = gbaAddress & 0x00FFFFFF;
    this.virtualRam.set(data, offset);
  }

  /**
   * Renderiza a tela do Modo Sandbox em uma <div> DOM separada,
   * mantendo o <canvas id="gba-screen"> 100% livre para o WebGL do emulador.
   */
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

    overlay.innerHTML = `
      <div class="sandbox-frame">
        <div class="sandbox-title">EMERALD SOUL LINK ENGINE</div>
        <div class="sandbox-rom">ROM: ${this._escapeHtml(this.romName || 'Nenhuma ROM')}</div>
        <div class="sandbox-mode">MODO: ${this._escapeHtml(this.mode)}</div>
        <div class="sandbox-status">${this._escapeHtml(statusLine)}</div>
        <div class="sandbox-hint">
          Use o painel "Simulador RAM" abaixo para testar capturas e mortes ao vivo.
        </div>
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
