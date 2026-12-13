# Correção Completa para Render Web Service (`emerald-soullink-webserver-fix.zip`)

No Render, serviços do tipo **Web Service** ignoram `_headers` e blocos `headers:` de Static Sites. Por isso, o próprio servidor Node/Express precisa injetar os headers de isolamento (`COOP` e `COEP`) e servir `.wasm` com o MIME type correto.

## Conteúdo do ZIP

1. **`server.js`**: Servidor Express pronto para o Render Web Service com:
   - `Cross-Origin-Opener-Policy: same-origin`
   - `Cross-Origin-Embedder-Policy: require-corp`
   - `Cross-Origin-Resource-Policy: cross-origin` (evita bloqueio de `mgba.worker.js` e `.wasm`)
   - `Content-Type: application/wasm` para arquivos `.wasm`
   - Rota `/health` para healthcheck do Render
2. **`express-coop-coep-snippet.js`**: Caso você já tenha um `server.js` / `index.js` com Socket.IO, basta colar esse middleware no topo (antes do `express.static`).
3. **`render.yaml`**: Blueprint configurado para `runtime: node` (`type: web`).
4. **`js/emulator/mgba-bridge.js`**: Bridge corrigido com:
   - Recriação limpa do `<canvas>` antes do boot WebGL (elimina conflito com contexto `2d` da tela Sandbox)
   - `await instance.FSInit()` obrigatório antes de escrever a ROM ou chamar `loadGame()`
   - Pausa segura do `MainLoop` no `catch`, eliminando o loop infinito de `RuntimeError: indirect call to null`
5. **`css/emulator-overlay.css`**: Estilos da camada DOM do Modo Sandbox.

## Atenção a CDNs externos quando COEP está ativo

Com `Cross-Origin-Embedder-Policy: require-corp`, se o seu `index.html` carregar scripts ou fontes de domínios externos (ex: Google Fonts ou CDN), adicione o atributo `crossorigin="anonymous"` nas tags `<script>` e `<link>`, ou sirva os arquivos localmente.
