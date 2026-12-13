const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, '..', 'node_modules', '@thenick775', 'mgba-wasm', 'dist');
const destDir = path.join(__dirname, '..', 'public', 'vendor', 'mgba');

fs.mkdirSync(destDir, { recursive: true });

if (!fs.existsSync(srcDir)) {
  console.warn('[setup-mgba] Pacote @thenick775/mgba-wasm ainda não encontrado em node_modules.');
  process.exit(0);
}

const entries = fs.readdirSync(srcDir);
let copied = 0;

for (const file of entries) {
  if (file.endsWith('.js') || file.endsWith('.wasm') || file.endsWith('.worker.js')) {
    fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
    copied++;
  }
}

console.log(`[setup-mgba] ${copied} arquivo(s) do core mGBA WebAssembly preparados em public/vendor/mgba.`);
