# Soulinker

Plataforma web multiplayer em tempo real para campanhas **Nuzlocke Soul Link** e **História Co-op** de **Pokémon Gen 3** (**Emerald**, **FireRed / LeafGreen**, **Ruby / Sapphire**), com emulador **mGBA (WebAssembly)** rodando direto no navegador, extração nativa de rotas e sprites a partir da própria ROM `.gba` e sincronização automática via leitura de memória (RAM).

---

## Principais Recursos

### 1. Emulador GBA Integrado (mGBA WASM)
- **Execução 100% local no navegador**: carregue seu arquivo `.gba` localmente sem enviar a ROM para o servidor.
- **Identidade GBA Indigo**: moldura dedicada com painel lateral de rotas exibido automaticamente somente após o carregamento da ROM.
- **Controles e Áudio**:
  - **Fast Forward** (`1x` a `4x`) com modos alternar (`toggle`) ou segurar (`hold`).
  - **Controle de volume** integrado na barra inferior (`0%` a `100%`) com botão de mudo e preferência salva em `localStorage`.
  - **Remapeamento completo de teclado** (D-Pad, A, B, L, R, Start, Select e Fast Forward).
  - **Importação e exportação de saves (`.sav`)**.
- **Leitura de RAM otimizada**: varredura incremental com orçamento de tempo por quadro e acesso *zero-copy* para evitar engasgadas durante a emulação.

### 2. Extração Nativa Direto da ROM (Sem APIs Externas)
- Ao carregar uma ROM `.gba`, o módulo `public/js/emulator/gen3-rom-parser.js` lê diretamente as tabelas internas do cartucho:
  - **Espécies por rota**: grama, água (Surf), pesca (Old/Good/Super Rod) e Rock Smash, com níveis e **taxas percentuais reais**.
  - **Sprites e ícones nativos**: decodificação LZ77 + paletas 4bpp extraídos diretamente da ROM (incluindo suporte a `GFRomHeader` e varredura estrutural para ROMs modificadas).
  - Catálogo offline integrado como fallback caso alguma tabela customizada não seja reconhecida.

### 3. Modos de Sala (Co-op e Competitivo)
- **Modos Cooperativos (sem divisão de times)**:
  - **História Co-op em Dupla (`coop2_story`)**: campanha cooperativa em dupla com presença do parceiro em tempo real no mapa (`coop-overlay.js`) e regras compartilhadas.
  - **Cooperativo (`coop2`, `coop3`, `coop4`)**: todos os participantes compartilham o mesmo pool de rotas da sala, sem separação de times no frontend nem no backend.
- **Modos Competitivos (com times)**:
  - **`2v2`**, **`2v2v2`** e **`3v3`**: seleção de time no lobby, rotas isoladas por time e placar comparativo.
- **Convite rápido**: código de sala, link direto e proteção opcional por senha.

### 4. Monitor de Soul Link em Tempo Real
- Leitura automática de equipe, PC, insígnias e localização na RAM do emulador (`public/js/emulator/gen3-memory.js`).
- **1º Encontro por Rota**, **Vínculo de Mortes (Permadeath/Release)**, **Dupes Clause**, **Modo SET obrigatório**, **Apelidos sincronizados** e **Level Cap por Ginásio**.

### 5. Otimizações de Banco de Dados, Rede e Memória
- **Banco de Dados (`db.js` e `src/db/`)**:
  - Pool PostgreSQL enxuto para ambientes serverless (`max: 6`, `idleTimeoutMillis: 20s`, `connectionTimeoutMillis: 8s`, `statement_timeout: 10s`, `allowExitOnIdle: true`) com tratamento de erros em conexões ociosas.
  - Inicialização coalescida em consulta única com índice dedicado `rooms_updated_at_idx`, leitura limitada por padrão (`LIMIT 200`), teto no histórico (`100` registros por sala) e função `pruneInactiveRooms()` para limpeza de salas antigas.
  - Persistência opcional com *debounce* (`1,5s` por sala) no `server.js` apenas em eventos estruturais (nunca a cada pacote de posição Co-op), além de cache em memória + escrita atômica no modo local.
- **Servidor HTTP/WebSocket (`server.js`)**:
  - Coletor automático de salas ociosas (`sweepIdleRooms`) que libera memória após 2 horas sem jogadores conectados.
  - Heartbeat WebSocket (`ping/pong` a cada 30s) para encerrar conexões zumbis e limite de `256 KB` por frame (`maxPayload`).
  - Compressão `gzip` em streaming para ativos estáticos, `Cache-Control` adequado para binários/imagens e barreira estrita contra *path traversal*.
- **Emulador e Interface (`public/js/`)**:
  - Varredura incremental de RAM com orçamento de tempo (`2,5 ms`) e leituras *zero-copy* (`subarray`), evitando travamentos e engasgadas durante a emulação.
  - Buffers de descriptografia reutilizados no monitor Gen 3 (`gen3-memory.js`), objeto de interpolação sem alocação no overlay Co-op (`coop-overlay.js`) e pausa automática dos timers quando a aba está oculta.
  - Cache LRU limitado de sprites (`160` entradas), canvas auxiliar reutilizado e método `dispose()` no catálogo da ROM (`gen3-rom-parser.js`) para liberar a ROM anterior ao trocar de cartucho ou fechar a aba.

---

## Estrutura do Projeto

```text
.
├── server.js                           # Servidor HTTP/WS com gzip, heartbeat, GC de salas e persistência debounced
├── db.js                               # Repositório PostgreSQL otimizado (pool + índice + poda) / cache local atômico
├── auth.js                             # Autenticação com hash scrypt e verificação segura de sessão
├── src/db/                             # Schema Drizzle e pool PostgreSQL configurado
├── scripts/
│   ├── setup-mgba.js                   # Copia os binários WASM do @thenick775/mgba-wasm para public/vendor/mgba/
│   └── gen3-memory.test.mjs            # Testes de RAM, parser de ROM/sprites, Co-op e GC de memória
├── test/
│   ├── auth-db.test.js                 # Testes de autenticação, pool/índices e persistência
│   ├── display-scale.test.js           # Testes de escala da tela do emulador
│   └── progression-randomizer.test.js  # Testes de progressão e randomizer determinístico
└── public/
    ├── index.html                      # Interface principal do Soulinker
    ├── css/styles.css                  # Tema GBA Indigo e layout responsivo
    ├── assets/                         # Logo e ícone do Soulinker
    └── js/
        ├── app.js                      # Orquestração da UI, sala, emulador, rotas e ciclo de vida de timers
        ├── data/
        │   ├── routes-gen3.js          # Catálogo offline de rotas e espécies Gen 3
        │   └── gen3-progression.js     # Tabela de progressão e level caps
        ├── emulator/
        │   ├── mgba-bridge.js          # Ponte mGBA WebAssembly, volume, fast forward, teclado e acesso zero-copy à RAM
        │   ├── gen3-memory.js          # Decodificação otimizada de party, PC, insígnias, pose e regras Soul Link
        │   ├── gen3-rom-parser.js      # Parser nativo de encontros e sprites LZ77/4bpp com cache LRU e dispose()
        │   ├── coop-overlay.js         # Renderização Co-op sobre o canvas GBA com poda de parceiros inativos
        │   ├── display-scale.js        # Cálculo de escala inteira/proporcional da tela GBA
        │   └── rom-randomizer.js       # Randomizer determinístico por seed no navegador
        └── net/
            └── socket-client.js        # Cliente WebSocket com reconexão automática
```

---

## Executando Localmente

### Pré-requisitos
- **Node.js 18+** (`>=18.0.0 <25.0.0`)

### Instalação e Inicialização

```bash
npm install
npm start
```

O script `postinstall` (`npm run build`) copia automaticamente os arquivos do núcleo **mGBA WebAssembly** para `public/vendor/mgba/`. O servidor inicia por padrão em `http://localhost:3000`.

### Variáveis de Ambiente (Opcionais)

O Soulinker funciona normalmente sem nenhuma variável configurada. Caso deseje configurar porta personalizada ou banco de dados externo, copie `.env.example` para `.env`:

- `PORT` — Porta HTTP/WebSocket do servidor (padrão: `3000`).
- `DATABASE_URL` — *(Opcional)* Connection string PostgreSQL (ex.: Neon) para persistência de salas em nuvem.
- `DB_POOL_MAX` — *(Opcional)* Número máximo de conexões simultâneas no pool PostgreSQL (padrão: `6`, limite `1–20`).
- `SESSION_SECRET` — *(Opcional)* Segredo aleatório (32+ caracteres) para assinatura de tokens de sessão.

---

## Testes e Verificação

```bash
# Testes do motor Gen 3, extração de ROM/sprites, Co-op/Competitivo e GC de memória
node --test scripts/gen3-memory.test.mjs

# Testes de autenticação, otimizações de banco de dados e escala de tela
node --test test/auth-db.test.js test/display-scale.test.js

# Verificação de sintaxe e build dos ativos do emulador
npm run lint
npm run build
```

---

## Deploy no Render

O arquivo [`render.yaml`](./render.yaml) já está configurado para deploy como **Web Service Node.js** (`name: soulinker`, healthcheck em `/api/health`). O servidor [`server.js`](./server.js) envia automaticamente os cabeçalhos de isolamento exigidos pelo `SharedArrayBuffer` do mGBA WebAssembly:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`
- `Cross-Origin-Resource-Policy: cross-origin`
- `Content-Type: application/wasm` para arquivos `.wasm`
