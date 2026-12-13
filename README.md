# Pokémon Ultra Moon — Soul Link Tracker (100% Web)

Aplicação web em tempo real para jogar **Pokémon Ultra Moon** em modo **Nuzlocke Soul Link** no emulador **Azahar** com seus amigos — **sem precisar instalar Python ou scripts locais**.

## Como Funciona

1. **Leitura Direta do Save no Navegador (`File System Access API`):**
   - Cada jogador abre o link do app no **Chrome, Edge, Brave ou Opera**, digita o nome da sala e seu nome, e clica em **"Vincular Save do Azahar"**.
   - Basta selecionar uma vez o arquivo `main` do Ultra Moon (`%APPDATA%\Azahar\sdmc\...\001b5100\data\00000001\main`).
   - O navegador monitora o arquivo localmente a cada **1,5 segundo** (sem enviar o arquivo binário pela rede — apenas os dados extraídos da Party e das 32 Boxes).
   - Toda vez que alguém salva o jogo (`X -> Save`), a tela de todos os amigos atualiza automaticamente via WebSocket (`Socket.io`).

2. **Regras Automatizadas:**
   - **Pareamento por Rota (`MetLocation`):** Capturas na mesma rota de Alola são conectadas automaticamente entre os jogadores.
   - **Evoluções Rastreadas:** Usa o ID interno (`EC + PID`) do Pokémon no save; quando um Pokémon evolui, o link permanece intacto e o sprite atualiza sozinho.
   - **Rotas & Dupes Clause:** Lista os Pokémon capturáveis em cada rota do *Ultra Moon* e risca automaticamente espécies já capturadas por qualquer jogador da sala.
   - **Cemitério Automático (Box 32):** Mover um Pokémon derrotado para a **Box 32** e salvar marca o Pokémon e seu parceiro linkado como **Mortos** na hora.
   - **Modo OBS / Discord:** Acesse `/?overlay=1` para uma visão limpa sem menus.

---

## Opção 1: Hospedar Online Grátis (Render / Railway / Koyeb)

> Como a API do navegador que lê arquivos locais exige **HTTPS** (ou `localhost`), hospedar na nuvem permite que todos os amigos usem a leitura automática do save pelo link público.

1. Suba esta pasta (`pokemon-ultramoon-soullink-web`) para um repositório no **GitHub**.
2. Crie uma conta gratuita no **[Render.com](https://render.com)** (ou Railway / Koyeb).
3. Clique em **New → Web Service**, conecte o repositório e configure:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. Assim que o deploy terminar, copie o link HTTPS gerado (ex: `https://ultramoon-soullink.onrender.com`) e envie para seus amigos!

---

## Opção 2: Rodar Localmente (Seu PC / Radmin VPN)

> Requer **Node.js 18+** instalado apenas no PC de quem vai hospedar.

```bash
npm install
npm start
```

- **No seu navegador (Host):** abra `http://localhost:3000` (em `localhost`, o navegador libera a leitura automática do save do Azahar normalmente).
- **Para seus amigos (via Radmin VPN):** eles acessam `http://SEU_IP_RADMIN:3000`. Como conexões HTTP por IP externo não têm HTTPS, seus amigos podem usar o botão **"Enviar Save (Manual)"** sempre que quiserem atualizar, ou vocês podem usar um túnel HTTPS gratuito (como `ngrok http 3000` ou Cloudflare Tunnel) para liberar a leitura automática para todos.

---

## Onde fica o Save do Pokémon Ultra Moon no Azahar?

No Windows, copie este caminho no botão **"Copiar Caminho do Azahar"** dentro do app e cole na barra de endereço da janela de seleção de arquivo:

```text
%APPDATA%\Azahar\sdmc\Nintendo 3DS
```

Depois navegue até:
```text
00000000000000000000000000000000 \ 00000000000000000000000000000000 \ title \ 00040000 \ 001b5100 \ data \ 00000001 \ main
```
*(Se algum amigo estiver jogando **Pokémon Ultra Sun**, a pasta do título será `001b5000` — o app reconhece automaticamente.)*
