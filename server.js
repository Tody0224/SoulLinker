import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

/**
 * 1. HEADERS OBRIGATÓRIOS PARA mGBA WASM (SharedArrayBuffer / pthreads)
 * No Render (tipo Web Service), _headers e render.yaml static headers são ignorados.
 * O próprio servidor Node/Express precisa enviar COOP e COEP antes de qualquer rota.
 */
app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});

/**
 * 2. SERVIR ARQUIVOS ESTÁTICOS + MIME TYPE CORRETO PARA .wasm
 * Ajuste `PUBLIC_DIR` caso seu index.html esteja em `./public` em vez da raiz `.`
 */
const PUBLIC_DIR = __dirname;

app.use(
  express.static(PUBLIC_DIR, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.wasm')) {
        res.setHeader('Content-Type', 'application/wasm');
      }
      // Garante que workers do mGBA (mgba.worker.js) e assets passem pelo COEP
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    }
  })
);

// Endpoint de healthcheck para o Render Web Service
app.get('/health', (_req, res) => {
  res.status(200).json({
    ok: true,
    service: 'emerald-soullink-web',
    timestamp: new Date().toISOString()
  });
});

// Fallback SPA (caso utilize rotas client-side)
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/socket.io') || req.path.includes('.')) {
    return next();
  }
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Server] Rodando na porta ${PORT} com COOP/COEP habilitados`);
});
