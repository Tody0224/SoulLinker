/**
 * Ponte direta com o core open-source mGBA WebAssembly (/vendor/mgba/mgba.js).
 * Mapeia EWRAM (0x02000000) e IWRAM (0x03000000) dentro do HEAPU8 do Emscripten
 * para leitura/escrita em tempo real sem depender do idioma da ROM.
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
    this.cachedIwramBase = null;
    this.lastScanAt = 0;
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
        this.module = await mGBAFactory({
          canvas: this.canvas,
          locateFile: (path) => `/vendor/mgba/${path}`
        });

        for (const dir of ['/roms', '/data', '/data/saves']) {
          try {
            this.module.FS.mkdir(dir);
          } catch {
            // Diretório já existe
          }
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

  activateSandboxDemo(romLabel = 'Pokemon_Emerald.gba') {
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
      const savName = this.romName
        ? this.romName.replace(/\.gba$/i, '.sav')
        : file.name;

      for (const dir of ['/data', '/data/saves', '/roms']) {
        try {
          this.module.FS.mkdir(dir);
        } catch {
          // Já existe
        }
      }

      this.module.FS.writeFile(`/data/saves/${savName}`, bytes);
      this.module.FS.writeFile(`/roms/${savName}`, bytes);
      if (this.romName) {
        this.module.loadGame(`/roms/${this.romName}`);
        this.cachedEwramBase = null;
        this.cachedIwramBase = null;
      }
      return true;
    } catch (err) {
      console.warn('[mGBA Bridge] Erro ao importar .sav:', err);
      return false;
    }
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
    this.canvas.focus();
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
   * Localiza dinamicamente EWRAM (0x02000000) e IWRAM (0x03000000) no HEAPU8
   * usando assinatura estrutural da 3ª geração independente de idioma.
   */
  scanHeapRegions() {
    const now = Date.now();
    if (now - this.lastScanAt < 1800) return;
    this.lastScanAt = now;

    if (!this.module || !this.module.HEAPU8) return;
    const heap = this.module.HEAPU8;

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
          // Bit 1 (hasSpecies) deve estar ativo em qualquer Pokémon válido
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
          // gSaveBlock2Ptr sempre aponta para a EWRAM (0x02020000..0x0203F000) alinhado em 4 bytes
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
    if (!this.module || !this.module.HEAPU8) return 0;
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
    this.ctx.fillStyle = '#07110e';
    this.ctx.fillRect(0, 0, width, height);

    this.ctx.strokeStyle = '#10b981';
    this.ctx.lineWidth = 2;
    this.ctx.strokeRect(6, 6, width - 12, height - 12);

    this.ctx.fillStyle = '#10b981';
    this.ctx.font = 'bold 11px monospace';
    this.ctx.fillText('EMERALD SOUL LINK ENGINE', 16, 28);

    this.ctx.fillStyle = '#ecfdf5';
    this.ctx.font = '9px monospace';
    this.ctx.fillText(`ROM: ${this.romName.slice(0, 26)}`, 16, 48);
    this.ctx.fillStyle = '#4ade80';
    this.ctx.fillText(`MODO: ${this.mode}`, 16, 64);

    this.ctx.fillStyle = '#94b8aa';
    this.ctx.fillText(statusLine.slice(0, 32), 16, 86);

    this.ctx.fillStyle = '#facc15';
    this.ctx.fillText('Use o painel "Simulador RAM" abaixo', 16, 118);
    this.ctx.fillText('para testar capturas e mortes ao vivo.', 16, 132);
  }
}
