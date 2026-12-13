# Pokémon Emerald Soul Link Online — Emulador mGBA Open-Source + Monitor Multiplayer

Servidor web full-stack (`Node.js` + `WebSocket`) que hospeda o emulador open-source **mGBA (WebAssembly)** diretamente no navegador e sincroniza em tempo real o **Monitor de Nuzlocke Soul Link** para **Pokémon Emerald** (e suporte opcional a FireRed/LeafGreen) para até **6 jogadores** (`2v2`, `2v2v2` ou `3v3`).

## Destaques Técnicos

- **Emulador mGBA Open-Source Integrado (`@thenick775/mgba-wasm`):** Durante o `npm install`, o script `scripts/setup-mgba.js` prepara automaticamente os artefatos `mgba.js` e `mgba.wasm`, e o `server.js` os serve em `/vendor/mgba/` com os headers obrigatórios `Cross-Origin-Opener-Policy: same-origin` e `Cross-Origin-Embedder-Policy: require-corp` para `SharedArrayBuffer`.
- **Leitura e Escrita Direta na RAM do GBA:** Valida checksum da estrutura de 80/100 bytes da 3ª geração, detecta capturas por rota oficial de Hoenn, força o modo `SET`, audita itens em batalha, injeta apelidos sincronizados na party e alerta mortes com *Release* obrigatório.
- **Privacidade & Performance:** Sua ROM `.gba` roda 100% localmente no navegador; apenas o hash SHA-1 e os eventos da partida são sincronizados via WebSocket. Também permite exportar e importar arquivos de save (`.sav`).

## Deploy no Render

1. Suba os arquivos deste pacote para o repositório no GitHub (`Tody0224/pokemon-ultramoon-soullink-web`).
2. No painel do **Render**, clique em **Manual Deploy → Deploy latest commit** (ou crie um **Web Service** usando `render.yaml`):
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`

## Rodando Localmente

```bash
npm install
npm start
```

Acesse `http://localhost:3000` e carregue sua ROM `.gba` de Pokémon Emerald.
