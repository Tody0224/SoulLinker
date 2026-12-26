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
  fs.copyFileSync(srcWasm, path.join(destDir, 'desmond.wasm'));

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
    'wasmBinaryFile="/vendor/nds/desmond.wasm"'
  );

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
  console.log('[setup-nds] Core DeSmuME WebAssembly (desmume-core.js + desmond.wasm) preparado em public/vendor/nds.');
}

setupMgbaCore();
setupNdsCore();
