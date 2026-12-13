const fs = require('fs');
const path = require('path');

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
} else {
  console.log(`[setup-mgba] ${copied} arquivo(s) do core mGBA WebAssembly preparados em public/vendor/mgba.`);

  const mgbaJsPath = path.join(destDir, 'mgba.js');
  if (fs.existsSync(mgbaJsPath)) {
    let content = fs.readFileSync(mgbaJsPath, 'utf8');
    if (!content.includes('Module["HEAPU8"]=HEAPU8')) {
      content = content.replace(
        'HEAPF64=new Float64Array(b);',
        'HEAPF64=new Float64Array(b);Module["HEAPU8"]=HEAPU8;Module["HEAP32"]=HEAP32;Module["HEAP16"]=HEAP16;Module["wasmMemory"]=wasmMemory;'
      );
      content = content.replace(
        'return Module}',
        'Module["HEAPU8"]=HEAPU8;Module["HEAP32"]=HEAP32;Module["wasmMemory"]=wasmMemory;return Module}'
      );
      fs.writeFileSync(mgbaJsPath, content, 'utf8');
      console.log('[setup-mgba] mgba.js configurado com exportação de Module.HEAPU8 e Module.wasmMemory.');
    }
  }
}
