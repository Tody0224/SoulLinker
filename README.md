# Soulinker — Nuzlocke Soul Link Multiplayer Online

Plataforma web multiplayer em tempo real para campanhas **Nuzlocke Soul Link** de **Pokémon Emerald** e **Pokémon FireRed / LeafGreen**, com emulador **mGBA (WebAssembly)** integrado no navegador, monitoramento automático de memória (RAM), **Randomizer determinístico por Seed** e transmissão de telas do grupo ao vivo.

---

## Principais Recursos

- **Emulador GBA Integrado (mGBA WASM)**: Jogue localmente sua ROM `.gba` sem instalar emuladores externos, com suporte a **Fast Forward (2x–6x)**, remapeamento de teclado, controle de volume, Quick Save/Load e importação/exportação de `.sav`.
- **Modos Cooperativos e Competitivos**: Salas para **Cooperativo (2, 3 ou 4 jogadores)**, **2v2**, **2v2v2** e **3v3**, com geração automática de código de sala, link de convite e proteção opcional por senha.
- **Monitor de Soul Link em Tempo Real**:
  - Detecção automática de capturas, derrotas (Permadeath/Release sincronizado entre o vínculo da rota) e **1º Encontro por Rota**.
  - **Apelidos Sincronizados**, **Modo SET Obrigatório**, **Dupes Clause** e **Level Cap por Ginásio** com bloqueio automático de XP além do teto.
- **Randomizer Determinístico por Seed (100% no navegador)**:
  - Cada sala pode compartilhar uma Seed para patchear localmente a ROM `.gba` sem enviar o arquivo ao servidor:
    - Encontros Selvagens
    - Pokémon Iniciais
    - Treinadores e Líderes de Ginásio
    - Itens no Chão (pool seguro sem Key Items/HMs)
    - Habilidades dos Pokémon
    - Golpes dos Pokémon
    - Evoluções por Troca liberadas por Nível
  - Opção para aplicar o patch mantendo o `.sav` atual e exportar a ROM patcheada.
- **Telas do Grupo Ao Vivo**: Compartilhamento da tela do emulador em tempo real entre os participantes da sala, com visualização em tira, **Modo Grade** e **Spotlight** ampliado.
- **Persistência e Contas de Treinador**: Autenticação com hash seguro (`scrypt`) e persistência em PostgreSQL (ex.: Neon) com fallback local em arquivo JSON.

---

## Executando Localmente

### Pré-requisitos
- Node.js **18+** (`>=18.0.0 <25.0.0`)

### Instalação e Inicialização

```bash
npm install
npm start
```

O servidor inicia por padrão em `http://localhost:3000`.

### Variáveis de Ambiente

Copie `.env.example` para `.env` e preencha conforme necessário:

- `PORT` — Porta HTTP/WebSocket do servidor (padrão: `3000`).
- `DATABASE_URL` — Connection string PostgreSQL (ex.: Neon) para salvar usuários e salas na nuvem.
- `SESSION_SECRET` — Segredo aleatório (32+ caracteres) para assinatura de tokens e cookies de sessão.

### Testes

```bash
node --test test/*.test.js
```

---

## Deploy no Render (Web Service)

O repositório já inclui [`render.yaml`](./render.yaml) configurado com `name: soulinker`, `runtime: node` e healthcheck em `/api/health`. O próprio [`server.js`](./server.js) injeta os headers de isolamento exigidos pelo `SharedArrayBuffer` do mGBA WebAssembly:

- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`
- `Cross-Origin-Resource-Policy: cross-origin`
- `Content-Type: application/wasm` para arquivos `.wasm`

> **Sobre o domínio `.onrender.com`**: No Render, o subdomínio `<nome>.onrender.com` é definido apenas na criação do serviço e não muda automaticamente ao renomear um serviço existente. Para usar `https://soulinker.onrender.com` (caso o nome esteja disponível no Render), crie um **novo Web Service** com o nome `soulinker` conectado a este repositório (ou via Blueprint usando o `render.yaml`), configure `DATABASE_URL` e `SESSION_SECRET`, e depois remova o serviço antigo.
