/**
 * Ponte direta com o core mGBA WebAssembly servido pelo próprio Web Server (/vendor/mgba/mgba.js).
 * Localiza automaticamente o bloco de EWRAM/IWRAM dentro do HEAPU8 do Emscripten para leitura/escrita em tempo real.
 */
export class MgbaBridge {
  constructor(canvasElement) {
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext('2d');
    this.module = null;
    this.mode = 'IDLE'; // 'IDLE' | 'WASM' | 'SANDBOX'
    this.romLoaded = false;
    this.romName = '';
    this.romHash = '';
    this.virtualRam = new Uint8Array(0x04000000);
    this.sandboxParty = [];
    this.cachedEwramBase = null;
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

    const mGBAFactory = await this.ensureMgbaFactory();

    if (typeof mGBAFactory === 'function') {
      try {
        this.module = await mGBAFactory({
          canvas: this.canvas,
          locateFile: (path) => `/vendor/mgba/${path}`
        });

        try {
          this.module.FS.mkdir('/roms');
        } catch {
          // Diretório já existe
        }

        const romPath = `/roms/${file.name}`;
        this.module.FS.writeFile(romPath, bytes);
        this.module.loadGame(romPath);

        if (typeof this.module.setVolume === 'function') {
          this.module.setVolume(0.6);
        }

        this.mode = 'WASM';
        this.romLoaded = true;
        return { mode: 'WASM', romName: this.romName, romHash: this.romHash };
      } catch (err) {
        console.warn('[mGBA Bridge] Falha ao iniciar core WASM, usando fallback Sandbox:', err);
      }
    }

    this.mode = 'SANDBOX';
    this.romLoaded = true;
    this.renderSandboxScreen();
    return { mode: 'SANDBOX', romName: this.romName, romHash: this.romHash };
  }

  activateSandboxDemo(romLabel = 'Pokemon_FireRed_PTBR.gba') {
    this.romName = romLabel;
    this.romHash = 'demo-sha1-9f84c2a1b7e0';
    this.mode = 'SANDBOX';
    this.romLoaded = true;
    this.renderSandboxScreen();
    return { mode: 'SANDBOX', romName: this.romName, romHash: this.romHash };
  }

  isReady() {
    return this.romLoaded;
  }

  exportSaveFile() {
    if (this.mode === 'WASM' && this.module && this.module.FS) {
      try {
        const savName = this.romName.replace(/\.gba$/i, '.sav');
        const candidates = [`/data/saves/${savName}`, `/roms/${savName}`, `/${savName}`];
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
    const down = new KeyboardEvent('keydown', { key: keyName, code: keyCode, bubbles: true });
    const up = new KeyboardEvent('keyup', { key: keyName, code: keyCode, bubbles: true });
    this.canvas.dispatchEvent(down);
    window.dispatchEvent(down);
    setTimeout(() => {
      this.canvas.dispatchEvent(up);
      window.dispatchEvent(up);
    }, 90);
  }

  /**
   * Localiza a base da EWRAM (0x02000000) dentro de module.HEAPU8
   * usando assinatura estrutural da 3ª geração (gPlayerParty) ou símbolos exportados.
   */
  resolveWasmPointer(gbaAddress) {
    if (!this.module || !this.module.HEAPU8) return 0;
    const region = (gbaAddress >>> 24) & 0xFF;
    const offset = gbaAddress & 0x00FFFFFF;

    if (region === 0x02 && typeof this.module._getEwramPtr === 'function') {
      return this.module._getEwramPtr() + offset;
    }
    if (region === 0x03 && typeof this.module._getIwramPtr === 'function') {
      return this.module._getIwramPtr() + offset;
    }

    // Descoberta dinâmica da EWRAM no HEAPU8 pela assinatura do Slot 0 da Party Gen 3
    if (region === 0x02) {
      if (this.cachedEwramBase !== null) {
        return this.cachedEwramBase + offset;
      }

      const heap = this.module.HEAPU8;
      const partyOffsets = [0x024284, 0x0244EC]; // FireRed & Emerald

      for (const partyOff of partyOffsets) {
        for (let base = 0; base < heap.length - 0x40000; base += 4) {
          const slotAddr = base + partyOff;
          // Idioma (0x0202) no offset +0x12 e terminator 0xFF no apelido (+0x11)
          const lang = heap[slotAddr + 0x12] | (heap[slotAddr + 0x13] << 8);
          if (lang === 0x0202) {
            const level = heap[slotAddr + 0x54];
            const hp = heap[slotAddr + 0x56] | (heap[slotAddr + 0x57] << 8);
            const maxHp = heap[slotAddr + 0x58] | (heap[slotAddr + 0x59] << 8);
            if (level >= 1 && level <= 100 && maxHp >= 10 && maxHp <= 999 && hp <= maxHp) {
              this.cachedEwramBase = base;
              return base + offset;
            }
          }
        }
      }
    }

    return 0;
  }

  readBytes(gbaAddress, length) {
    if (this.mode === 'WASM' && this.module && this.module.HEAPU8) {
      const ptr = this.resolveWasmPointer(gbaAddress);
      if (ptr > 0 && ptr + length <= this.module.HEAPU8.length) {
        return this.module.HEAPU8.slice(ptr, ptr + length);
      }
    }
    const offset = gbaAddress & 0x00FFFFFF;
    return this.virtualRam.slice(offset, offset + length);
  }

  writeBytes(gbaAddress, data) {
    if (this.mode === 'WASM' && this.module && this.module.HEAPU8) {
      const ptr = this.resolveWasmPointer(gbaAddress);
      if (ptr > 0 && ptr + data.length <= this.module.HEAPU8.length) {
        this.module.HEAPU8.set(data, ptr);
        return;
      }
    }
    const offset = gbaAddress & 0x00FFFFFF;
    this.virtualRam.set(data, offset);
  }

  renderSandboxScreen(statusLine = 'Monitor de RAM & Soul Link Ativo') {
    if (!this.ctx) return;
    const { width, height } = this.canvas;
    this.ctx.fillStyle = '#0f172a';
    this.ctx.fillRect(0, 0, width, height);

    this.ctx.strokeStyle = '#38bdf8';
    this.ctx.lineWidth = 2;
    this.ctx.strokeRect(6, 6, width - 12, height - 12);

    this.ctx.fillStyle = '#38bdf8';
    this.ctx.font = 'bold 11px monospace';
    this.ctx.fillText('GBA SOUL LINK ENGINE', 16, 28);

    this.ctx.fillStyle = '#e2e8f0';
    this.ctx.font = '9px monospace';
    this.ctx.fillText(`ROM: ${this.romName.slice(0, 26)}`, 16, 48);
    this.ctx.fillStyle = '#4ade80';
    this.ctx.fillText(`MODO: ${this.mode}`, 16, 64);

    this.ctx.fillStyle = '#94a3b8';
    this.ctx.fillText(statusLine.slice(0, 32), 16, 86);

    this.ctx.fillStyle = '#facc15';
    this.ctx.fillText('Use o painel "Simulador RAM" abaixo', 16, 118);
    this.ctx.fillText('para testar capturas e mortes ao vivo.', 16, 132);
  }
}
