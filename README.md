# Soulinker

Plataforma web multiplayer em tempo real para campanhas **Nuzlocke Soul Link** e **História Co-op** com suporte **Dual-Console** no navegador:
- **Game Boy Advance (Gen 3)**: **Pokémon Emerald**, **FireRed / LeafGreen** e **Ruby / Sapphire** via **mGBA (WebAssembly)** com extração nativa de rotas/sprites da ROM e sincronização automática via leitura de RAM.
- **Nintendo DS (Gen 5 — Unova)**: **Pokémon Black / White** e **Pokémon Black 2 / White 2** via **DeSmuME (WebAssembly HLE — sem arquivos de BIOS)**, carcaça **Nintendo DS Indigo** com layout **Vertical Clássico** e alternância para **Lado a Lado**, tela inferior sensível ao toque (**Stylus**) e monitoramento sincronizado de rotas Soul Link de Unova.

---

## Principais Recursos

### 1. Seleção de Console na Criação da Sala (GBA | Nintendo DS)
- Seletor segmentado diretamente na janela de criação/entrada da sala (**Game Boy Advance** ou **Nintendo DS**), filtrando automaticamente os cartuchos disponíveis (`Emerald` / `FireRed` ou `Black / White` / `Black 2 / White 2`).
- Cada sala mantém seu console e jogo sincronizados entre todos os jogadores conectados.

### 2. Emulador GBA Integrado (mGBA WASM)
- **Execução 100% local no navegador**: carregue seu arquivo `.gba` localmente sem enviar a ROM para o servidor.
- **Carcaça GBA Indigo**: moldura dedicada com painel lateral de rotas exibido automaticamente após o carregamento da ROM.
- **Extração Nativa Direto da ROM (`gen3-rom-parser.js`)**: lê espécies por rota (grama, água, pesca, Rock Smash), taxas percentuais e sprites LZ77/4bpp direto do cartucho.
- **Controles e Áudio**:
  - **Fast Forward** (`1x` a `4x`) com modos alternar (`toggle`) ou segurar (`hold`).
  - **Controle de volume** integrado (`0%` a `100%`) com mudo e preferência persistida em `localStorage`.
  - **Remapeamento completo de teclado** (D-Pad, A, B, L, R, Start, Select e Fast Forward).
  - **Importação e exportação de saves (`.sav`)**.
- **Leitura de RAM otimizada**: varredura incremental com orçamento de tempo por quadro e acesso *zero-copy*.

### 3. Emulador Nintendo DS Integrado (DeSmuME WASM — Gen 5 Unova)
- **Execução 100% local no navegador (sem BIOS)**: carregue sua ROM `.nds` localmente (**Pokémon Black, White, Black 2 ou White 2**).
- **Carcaça Nintendo DS Indigo Translúcido**:
  - **Layout Vertical Clássico** (padrão): tampa superior com saídas de alto-falante, tela superior `256×192`, dobradiça central com `MIC` + LED `POWER`, base inferior com D-Pad, tela inferior sensível ao toque (`256×192`) e botões `X/Y/A/B` + `Start/Select`.
  - **Botão "Layout: Vertical / Lado a Lado"**: alterna instantaneamente para o chassi widescreen lado a lado (preferência salva em `localStorage`).
- **Stylus (Toque e Mouse)** na tela inferior com indicador tátil discreto e mapeamento exato `256×192`.
- **Áudio Estéreo via AudioWorklet**: sincronizado com o controle global de volume/mudo, mais botão **Pausar / Retomar**.
- **Remapeamento completo de 12 botões DS** (D-Pad, A, B, X, Y, L, R, Start, Select) salvo separadamente do perfil GBA.
- **Auto-save em IndexedDB + Importar/Exportar `.sav`**.
- **Rotas Soul Link de Unova (`routes-gen5.js`)**: catálogo completo de **Black / White** e **Black 2 / White 2** com registro rápido inline em cada rota (**Capturar**, **Falhou**, **Marcar Morte** e **Confirmar Release**) sincronizado em tempo real com a sala.

### 4. Interface Mobile Retrátil (Estilo MyBoy!)
- **Todas as abas retráteis em telas pequenas e touch**: a barra superior, a barra de ferramentas inferior e os painéis laterais (**Rotas & Encontros** e **Co-op / Regras / Histórico**) iniciam recolhidos para maximizar a área de jogo.
- **Botão flutuante `☰ Menu`**: abre e recolhe as barras com um toque; os painéis laterais deslizam em gaveta lateral (*drawer*) sobre o jogo sem empurrar a tela.
- **Controle virtual multi-touch (`touch-gamepad.js`)**: D-Pad com deslize de polegar em 8 direções, ombros `L`/`R`, `A`/`B` (GBA) ou diamante `X`/`Y`/`A`/`B` (Nintendo DS) e `Select`/`Start`, com modo retrato ergonômico, modo paisagem translúcido em tela cheia e opção **Pad: On/Off** para quem usa controle Bluetooth.

### 5. Modos de Sala (Co-op e Competitivo)
- **Modos Cooperativos (sem divisão de times)**:
  - **História Co-op em Dupla (`coop2_story`)**: campanha cooperativa em dupla (com presença do parceiro em tempo real no mapa no modo GBA) e regras compartilhadas.
  - **Cooperativo (`coop2`, `coop3`, `coop4`)**: todos os participantes compartilham o mesmo pool de rotas da sala.
- **Modos Competitivos (com times)**:
  - **`2v2`**, **`2v2v2`** e **`3v3`**: seleção de time no lobby, rotas isoladas por time e placar comparativo.
- **Convite rápido**: código de sala, botão copiar e proteção opcional por senha.

### 6. Otimizações de Banco de Dados, Rede e Memória
- **Banco de Dados (`db.js` e `src/db/`)**:
  - Pool PostgreSQL enxuto para ambientes serverless (`max: 6`, `idleTimeoutMillis: 20s`, `connectionTimeoutMillis: 8s`, `statement_timeout: 10s`, `allowExitOnIdle: true`).
  - Inicialização coalescida em consulta única com índice `rooms_updated_at_idx`, leitura limitada (`LIMIT 200`), teto no histórico (`100` registros por sala) e poda de salas antigas (`pruneInactiveRooms`).
  - Persistência opcional com *debounce* (`1,5s`) no `server.js`, além de cache em memória + escrita atômica no modo local.
- **Servidor HTTP/WebSocket (`server.js`)**:
  - Coletor automático de salas ociosas (`sweepIdleRooms`) após 2 horas sem jogadores conectados.
  - Heartbeat WebSocket (`ping/pong` a cada 30s) e limite de `256 KB` por frame (`maxPayload`).
  - Compressão `gzip` em streaming para ativos estáticos (incluindo `.wasm`), `Cache-Control` adequado e barreira estrita contra *path traversal*.
- **Emuladores e Interface (`public/js/`)**:
  - Carregamento sob demanda (*lazy load*) do núcleo DS (`1,9 MB` só baixados quando uma ROM `.nds` é aberta).
  - Pausa automática dos loops de emulação e polling quando a aba fica em segundo plano (`document.hidden`) e liberação limpa de recursos em `pagehide`.
  - Cache LRU limitado de sprites (`160` entradas) e `dispose()` ao trocar de cartucho.

---

## Estrutura do Projeto

```text
.
├── server.js                           # Servidor HTTP/WS Dual-Console (GBA + NDS), gzip, heartbeat e GC de salas
├── db.js                               # Repositório PostgreSQL otimizado / fallback local atômico
├── auth.js                             # Autenticação com hash scrypt e verificação segura de sessão
├── src/db/                             # Schema Drizzle e pool PostgreSQL configurado
├── scripts/
│   ├── setup-mgba.js                   # Prepara os núcleos WASM em public/vendor/mgba/ e public/vendor/nds/
│   └── gen3-memory.test.mjs            # Testes de RAM Gen 3, ROM/sprites, catálogo Gen 5, helpers NDS e salas Co-op/DS
├── test/
│   ├── auth-db.test.js                 # Testes de autenticação, pool/índices e persistência
│   └── display-scale.test.js           # Testes de escala da tela do emulador
└── public/
    ├── index.html                      # Interface Dual-Console (GBA Indigo + Nintendo DS Indigo)
    ├── css/styles.css                  # Tema Indigo Translúcido (GBA, DS Vertical e DS Lado a Lado)
    ├── assets/                         # Logo e ícone do Soulinker
    └── js/
        ├── app.js                      # Orquestração da UI, seletor de console, emuladores, rotas e multiplayer
        ├── data/
        │   ├── routes-gen3.js          # Catálogo offline de rotas e espécies Gen 3 (Hoenn / Kanto)
        │   ├── routes-gen5.js          # Catálogo offline de rotas e espécies Gen 5 (Unova BW / B2W2)
        │   └── gen3-progression.js     # Tabela de progressão e level caps Gen 3
        ├── emulator/
        │   ├── mgba-bridge.js          # Ponte mGBA WebAssembly (GBA)
        │   ├── nds-bridge.js           # Ponte DeSmuME WebAssembly (Nintendo DS: 2 telas, Stylus, áudio e saves)
        │   ├── nds-audio-worklet.js    # AudioWorklet estéreo de baixa latência para Nintendo DS
        │   ├── gen3-memory.js          # Decodificação de RAM Gen 3 e regras Soul Link
        │   ├── gen3-rom-parser.js      # Parser nativo de encontros e sprites LZ77/4bpp (GBA)
        │   ├── coop-overlay.js         # Renderização Co-op sobre o canvas GBA
        │   ├── touch-gamepad.js        # Controle virtual multi-touch (GBA e DS) para celular
        │   ├── display-scale.js        # Cálculo de escala da tela do emulador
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

O script `postinstall` (`npm run build`) prepara automaticamente os núcleos WebAssembly do **mGBA** (`public/vendor/mgba/`) e do **Nintendo DS** (`public/vendor/nds/`). O servidor inicia por padrão em `http://localhost:3000`.

### Variáveis de Ambiente (Opcionais)

O Soulinker funciona normalmente sem nenhuma variável configurada. Para configurar porta ou banco de dados externo, copie `.env.example` para `.env`:

- `PORT` — Porta HTTP/WebSocket do servidor (padrão: `3000`).
- `DATABASE_URL` — *(Opcional)* Connection string PostgreSQL para persistência de salas em nuvem.
- `DB_POOL_MAX` — *(Opcional)* Máximo de conexões simultâneas no pool PostgreSQL (padrão: `6`, limite `1–20`).
- `SESSION_SECRET` — *(Opcional)* Segredo aleatório (32+ caracteres) para assinatura de tokens de sessão.

---

## Testes e Verificação

```bash
# Testes do motor Gen 3, catálogo/helpers Nintendo DS Gen 5, Co-op e GC de memória
node --test scripts/gen3-memory.test.mjs

# Testes de autenticação, otimizações de banco de dados e escala de tela
node --test test/auth-db.test.js test/display-scale.test.js

# Verificação de sintaxe e preparação dos binários WebAssembly
npm run lint
npm run build
```

---

## Deploy no Render

O arquivo [`render.yaml`](./render.yaml) está configurado para deploy como **Web Service Node.js** (`name: soulinker`, healthcheck em `/api/health`, que retorna `wasmCoreAvailable` e `ndsCoreAvailable`). O servidor [`server.js`](./server.js) envia automaticamente os cabeçalhos de isolamento exigidos pelo `SharedArrayBuffer`:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`
- `Cross-Origin-Resource-Policy: cross-origin`
- `Content-Type: application/wasm` para arquivos `.wasm`
