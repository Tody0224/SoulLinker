/**
 * Trecho para colar no topo do seu server.js / index.js existente (CommonJS - require)
 * Cole ANTES de `app.use(express.static(...))` e ANTES das suas rotas!
 */
app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});

// Garante Content-Type application/wasm para o núcleo do mGBA
app.use('/vendor/mgba', (req, res, next) => {
  if (req.path.endsWith('.wasm')) {
    res.type('application/wasm');
  }
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});
