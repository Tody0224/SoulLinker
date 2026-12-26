const fs = require('fs');
const path = require('path');

function setupMgbaCore() {
  const pkgRoot = path.join(__dirname, '..', 'node_modules', '@thenick775', 'mgba-wasm');
  const candidates = [path.join(pkgRoot, 'dist'), pkgRoot];
  const destDir = path.join(__dirname, '..', 'public', 'vendor', 'mgba');

  fs.mkdirSync(destDir, { recursive: true });

  let copied = 0;

  for (const srcDir of candidates) {
    if (!fs.existsSync(srcDir)) continue;
    const entries = fs.readdirSync(srcDir);
    for (const file of entries) {
      if (
        file.startsWith('mgba') &&
        (
          file.endsWith('.js') ||
          file.endsWith('.mjs') ||
          file.endsWith('.wasm') ||
          file.endsWith('.worker.js') ||
          file.endsWith('.data') ||
          file.endsWith('.mem')
        )
      ) {
        fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
        copied++;
      }
    }
    if (copied > 0) break;
  }

  if (copied === 0) {
    console.warn('[setup-mgba] Aviso: artefatos mgba.js / mgba.wasm / mgba.data não encontrados em node_modules/@thenick775/mgba-wasm.');
    return;
  }

  console.log(`[setup-mgba] ${copied} arquivo(s) do core mGBA WebAssembly preparados em public/vendor/mgba.`);

  const mgbaJsPath = path.join(destDir, 'mgba.js');
  if (fs.existsSync(mgbaJsPath)) {
    let content = fs.readFileSync(mgbaJsPath, 'utf8');
    let modified = false;

    if (!content.includes('Module["HEAPU8"]=HEAPU8')) {
      content = content.replace(
        'HEAPF64=new Float64Array(b);',
        'HEAPF64=new Float64Array(b);Module["HEAPU8"]=HEAPU8;Module["HEAP32"]=HEAP32;Module["HEAP16"]=HEAP16;Module["wasmMemory"]=wasmMemory;'
      );
      content = content.replace(
        'return Module}',
        'Module["HEAPU8"]=HEAPU8;Module["HEAP32"]=HEAP32;Module["HEAP16"]=HEAP16;Module["wasmMemory"]=wasmMemory;return Module}'
      );
      modified = true;
    }

    const dprCanvasSnippet = 'const dpr=window.devicePixelRatio||1;Module.canvas.width=$0*dpr;Module.canvas.height=$1*dpr';
    if (content.includes(dprCanvasSnippet)) {
      content = content.replace(dprCanvasSnippet, 'Module.canvas.width=$0;Module.canvas.height=$1');
      modified = true;
    }

    const dprFnSnippet = 'function _emscripten_get_device_pixel_ratio(){if(ENVIRONMENT_IS_PTHREAD)return proxyToMainThread(42,0,1);return devicePixelRatio}';
    if (content.includes(dprFnSnippet)) {
      content = content.replace(
        dprFnSnippet,
        'function _emscripten_get_device_pixel_ratio(){if(ENVIRONMENT_IS_PTHREAD)return proxyToMainThread(42,0,1);return 1}'
      );
      modified = true;
    }

    if (modified) {
      fs.writeFileSync(mgbaJsPath, content, 'utf8');
      console.log('[setup-mgba] mgba.js configurado com exportação de memória e framebuffer nativo 240x160.');
    }
  }
}

function setupNdsCore() {
  const pkgRoot = path.join(__dirname, '..', 'node_modules', 'desmond-emu');
  const srcJs = path.join(pkgRoot, 'desmond.min.js');
  const srcWasm = path.join(pkgRoot, 'desmond.wasm');
  const destDir = path.join(__dirname, '..', 'public', 'vendor', 'nds');

  if (!fs.existsSync(srcJs) || !fs.existsSync(srcWasm)) {
    console.warn('[setup-nds] Aviso: artefatos do core DeSmuME WASM não encontrados em node_modules/desmond-emu.');
    return;
  }

  fs.mkdirSync(destDir, { recursive: true });
  const wasmBytes = fs.readFileSync(srcWasm);
  // Mantém memória inicial em 600 MiB (9600 páginas) e eleva o teto máximo para 1020 MiB (16320 páginas)
  // permitindo ROMs NDS completas de 512 MiB (ex.: Black 2 / White 2) sem aumentar o uso base.
  const memSectionSig = Buffer.from([5, 6, 1, 1, 128, 75, 128, 75]);
  const memIdx = wasmBytes.indexOf(memSectionSig);
  if (memIdx >= 0) {
    wasmBytes[memIdx + 6] = 192; // 16320 em unsigned LEB128 (2 bytes) = [192, 127]
    wasmBytes[memIdx + 7] = 127;
  } else {
    console.warn('[setup-nds] Aviso: assinatura da seção de memória não encontrada em desmond.wasm.');
  }
  fs.writeFileSync(path.join(destDir, 'desmond.wasm'), wasmBytes);

  const raw = fs.readFileSync(srcJs, 'utf8');
  const coreMarker = 'var key,Module=void 0!==Module';
  const startIdx = raw.indexOf(coreMarker);
  if (startIdx < 0) {
    console.warn('[setup-nds] Aviso: marcador Emscripten não encontrado em desmond.min.js.');
    return;
  }

  let coreCode = raw.slice(startIdx);
  coreCode = coreCode.replace(
    'wasmBinaryFile="node_modules/desmond-emu/desmond.wasm"',
    'wasmBinaryFile="/vendor/nds/desmond.wasm?v=2"'
  );

  const oldResizeHeap = 'function _emscripten_resize_heap(e){HEAPU8.length;abortOnCannotGrowMemory(e>>>=0)}';
  const newResizeHeap =
    'function _emscripten_resize_heap(e){' +
    'e>>>=0;var old=HEAPU8.length;if(e<=old)return 1;' +
    'var max=16320*65536;if(e>max)return 0;' +
    'var headroom=16*1024*1024;' +
    'var target=Math.min(max,Math.ceil((e+headroom)/65536)*65536);' +
    'var pages=Math.ceil((target-old)/65536);' +
    'try{wasmMemory.grow(pages);updateGlobalBufferAndViews(wasmMemory.buffer);return 1}' +
    'catch(_){' +
    'var minPages=Math.ceil((e-old)/65536);' +
    'try{wasmMemory.grow(minPages);updateGlobalBufferAndViews(wasmMemory.buffer);return 1}' +
    'catch(__){return 0}' +
    '}' +
    '}';
  if (coreCode.includes(oldResizeHeap)) {
    coreCode = coreCode.replace(oldResizeHeap, newResizeHeap);
  } else {
    console.warn('[setup-nds] Aviso: _emscripten_resize_heap padrão não encontrado em desmond.min.js.');
  }

  // Empacota o loader Emscripten puro em uma factory limpa sem UI externa nem window.onerror=alert
  const wrapped = `(function(globalScope){
  globalScope.createSoulinkerNdsCore = function(userModule) {
    var Module = Object.assign({}, userModule || {});
    function wasmReady() {
      if (typeof Module.onWasmReady === 'function') {
        Module.onWasmReady(Module);
      }
    }
    ${coreCode}
    return Module;
  };
})(typeof window !== 'undefined' ? window : globalThis);
`;

  fs.writeFileSync(path.join(destDir, 'desmume-core.js'), wrapped, 'utf8');
  console.log('[setup-nds] Core DeSmuME WebAssembly (desmume-core.js + desmond.wasm) preparado com memória dinâmica até 1020 MiB em public/vendor/nds.');
}

setupMgbaCore();
setupNdsCore();
