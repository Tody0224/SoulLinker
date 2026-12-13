# GBA Soul Link Online — Web Server + Emulador mGBA Integrado (Pronto para Render)

Servidor web full-stack (`Node.js` + `WebSocket`) que hospeda o **emulador mGBA WebAssembly** diretamente na aplicação e sincroniza em tempo real o **Monitor de Nuzlocke Soul Link** para até **6 jogadores** (`2v2`, `2v2v2` ou `3v3`).

## Arquitetura do Web Server

- **Emulador embutido no servidor (`@thenick775/mgba-wasm`):** Durante o `npm install`, o script `scripts/setup-mgba.js` prepara automaticamente o `mgba.js` e `mgba.wasm`, e o `server.js` os entrega na rota `/vendor/mgba/` com os cabeçalhos obrigatórios `Cross-Origin-Opener-Policy: same-origin` e `Cross-Origin-Embedder-Policy: require-corp`.
- **Upload local da ROM (`.gba`):** O jogador seleciona sua própria ROM `.gba` no navegador; o arquivo roda localmente no canvas WebAssembly e envia apenas o hash **SHA-1** e os eventos lidos da RAM para a sala WebSocket.
- **Regras Ativáveis e Desativáveis:** Modo `SET` forçado na RAM, proibição de itens em batalha, morte sincronizada com *Release* obrigatório, apelidos obrigatórios sincronizados entre o Soul Link, 1º encontro por rota e *Dupes Clause*.

## Deploy no Render (Passo a Passo)

1. Suba esta pasta para um repositório no **GitHub** ou **GitLab**.
2. No painel do **Render** (`dashboard.render.com`), clique em **New + → Blueprint** (ou **Web Service**):
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
3. O arquivo `render.yaml` já está incluído na raiz do projeto para configurar tudo automaticamente.

## Rodando Localmente

```bash
npm install
npm start
```

Abra `http://localhost:3000` no navegador.
