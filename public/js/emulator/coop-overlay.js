/**
 * Camada de renderização Co-op Overworld em tempo real (240x160 pixel-perfect sobre o canvas do mGBA).
 * Calcula a posição relativa do parceiro em tiles 16x16 da 3ª Geração, suaviza deslocamentos por interpolação,
 * desenha o sprite de treinador GBA com direção/animação de passo e exibe seta de direção quando fora da tela.
 */

export const GBA_SCREEN_W = 240;
export const GBA_SCREEN_H = 160;
export const GBA_TILE_PX = 16;

// Na 3ª Geração (Emerald / FireRed), o jogador local fica ancorado no centro exato da tela (x=112..128, y=64..80)
const LOCAL_PLAYER_ANCHOR_X = 112;
const LOCAL_PLAYER_ANCHOR_Y = 64;

/**
 * Calcula coordenadas de tela (240x160) e estado de visibilidade do parceiro em relação ao jogador local.
 */
export function computePartnerScreenPosition(localPose, partnerPose) {
  if (!localPose || !partnerPose) {
    return { sameMap: false, visible: false, screenX: 0, screenY: 0, tileDist: 0, edge: null };
  }

  const sameMap =
    localPose.mapGroup === partnerPose.mapGroup &&
    localPose.mapNum === partnerPose.mapNum;

  if (!sameMap) {
    return { sameMap: false, visible: false, screenX: 0, screenY: 0, tileDist: 0, edge: null };
  }

  const dx = partnerPose.x - localPose.x;
  const dy = partnerPose.y - localPose.y;
  const tileDist = Math.round(Math.hypot(dx, dy));

  const screenX = Math.round(LOCAL_PLAYER_ANCHOR_X + dx * GBA_TILE_PX);
  const screenY = Math.round(LOCAL_PLAYER_ANCHOR_Y + dy * GBA_TILE_PX);

  const visible =
    screenX >= -12 &&
    screenX <= GBA_SCREEN_W - 4 &&
    screenY >= -16 &&
    screenY <= GBA_SCREEN_H - 4;

  let edge = null;
  if (!visible) {
    if (Math.abs(dx) >= Math.abs(dy)) {
      edge = dx > 0 ? 'right' : 'left';
    } else {
      edge = dy > 0 ? 'down' : 'up';
    }
  }

  return { sameMap: true, visible, screenX, screenY, tileDist, edge };
}

/**
 * Desenha um sprite de treinador estilo Gen 3 (16x22 px) em pixel-art nítido com direção e passo.
 */
function drawGbaTrainerSprite(ctx, x, y, { gender = 0, facing = 'down', walkPhase = 0, gameVersion = 'emerald' }) {
  const isFemale = gender === 1;
  const isFireRed = gameVersion === 'firered';

  // Paleta autêntica por edição e gênero (Emerald Brendan/May ou FireRed Red/Leaf)
  const capColor = isFireRed
    ? (isFemale ? '#f4f4f8' : '#d63333')
    : (isFemale ? '#d9383a' : '#f1f2f6');
  const bandColor = isFireRed
    ? (isFemale ? '#e04f5f' : '#f4f4f8')
    : (isFemale ? '#2eb872' : '#25a55f');
  const hairColor = isFireRed
    ? (isFemale ? '#7d4e2d' : '#1f1d28')
    : (isFemale ? '#6b4426' : '#1c1b24');
  const outfitColor = isFireRed
    ? (isFemale ? '#3b82f6' : '#d63333')
    : (isFemale ? '#e0483e' : '#df4b39');
  const pantsColor = '#25314d';
  const skinColor = '#f7cfa0';
  const outline = '#181824';

  const stepBob = walkPhase === 1 ? -1 : 0;
  const oy = y - 6 + stepBob;

  // Sombra elíptica no chão (estilo overworld GBA)
  ctx.fillStyle = 'rgba(10, 10, 22, 0.42)';
  ctx.fillRect(x + 2, y + 13, 12, 3);
  ctx.fillRect(x + 4, y + 12, 8, 5);

  // Cabeça / Chapéu / Bandana
  ctx.fillStyle = outline;
  ctx.fillRect(x + 3, oy, 10, 9);
  ctx.fillStyle = capColor;
  ctx.fillRect(x + 4, oy + 1, 8, 4);
  ctx.fillStyle = bandColor;
  ctx.fillRect(x + 4, oy + 4, 8, 2);

  // Rosto ou cabelo atrás (conforme direção)
  if (facing === 'up') {
    ctx.fillStyle = hairColor;
    ctx.fillRect(x + 4, oy + 5, 8, 3);
  } else {
    ctx.fillStyle = skinColor;
    ctx.fillRect(x + 4, oy + 6, 8, 3);
    ctx.fillStyle = outline;
    if (facing === 'down') {
      ctx.fillRect(x + 5, oy + 7, 1, 2);
      ctx.fillRect(x + 10, oy + 7, 1, 2);
    } else if (facing === 'left') {
      ctx.fillRect(x + 5, oy + 7, 1, 2);
      ctx.fillStyle = hairColor;
      ctx.fillRect(x + 10, oy + 5, 2, 3);
    } else if (facing === 'right') {
      ctx.fillRect(x + 10, oy + 7, 1, 2);
      ctx.fillStyle = hairColor;
      ctx.fillRect(x + 4, oy + 5, 2, 3);
    }
  }

  // Corpo / Jaqueta
  ctx.fillStyle = outline;
  ctx.fillRect(x + 3, oy + 9, 10, 7);
  ctx.fillStyle = outfitColor;
  ctx.fillRect(x + 4, oy + 10, 8, 5);

  // Braços alternando no passo
  const leftArmY = walkPhase === 1 ? oy + 9 : oy + 10;
  const rightArmY = walkPhase === 1 ? oy + 11 : oy + 10;
  ctx.fillStyle = outfitColor;
  ctx.fillRect(x + 2, leftArmY, 2, 4);
  ctx.fillRect(x + 12, rightArmY, 2, 4);

  // Pernas / Passos
  ctx.fillStyle = pantsColor;
  if (walkPhase === 1) {
    ctx.fillRect(x + 4, oy + 15, 3, 4);
    ctx.fillRect(x + 9, oy + 14, 3, 3);
  } else {
    ctx.fillRect(x + 4, oy + 15, 3, 3);
    ctx.fillRect(x + 9, oy + 15, 3, 3);
  }
}

export class CoopOverworldOverlay {
  constructor(canvasElement) {
    this.canvas = canvasElement;
    this.ctx = canvasElement ? canvasElement.getContext('2d') : null;
    this.localPose = null;
    this.partners = new Map(); // playerId -> { name, pose, renderX, renderY, updatedAt, walkTick }
    this.gameVersion = 'emerald';
    this.enabled = true;
    this._rafId = null;
    this._canvasDirty = false;
    this._interpPose = { mapGroup: 0, mapNum: 0, x: 0, y: 0 };
  }

  setGameVersion(version) {
    this.gameVersion = version || 'emerald';
  }

  setLocalPose(pose) {
    this.localPose = pose;
    this._scheduleFrame();
  }

  upsertPartnerPose(playerId, name, pose) {
    if (!playerId || !pose) return;
    const prev = this.partners.get(playerId);
    const sameMap = prev && prev.pose.mapGroup === pose.mapGroup && prev.pose.mapNum === pose.mapNum;
    const moved = !prev || prev.pose.x !== pose.x || prev.pose.y !== pose.y;

    this.partners.set(playerId, {
      id: playerId,
      name: name || 'Parceiro',
      pose,
      renderX: sameMap ? prev.renderX : pose.x,
      renderY: sameMap ? prev.renderY : pose.y,
      walkTick: moved ? ((prev?.walkTick || 0) + 1) % 2 : (prev?.walkTick || 0),
      updatedAt: Date.now()
    });
    this._scheduleFrame();
  }

  removePartner(playerId) {
    this.partners.delete(playerId);
    this._scheduleFrame();
  }

  clearPartners() {
    this.partners.clear();
    this._scheduleFrame();
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    this._scheduleFrame();
  }

  start() {
    this._scheduleFrame();
  }

  stop() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _scheduleFrame() {
    if (this._rafId || typeof requestAnimationFrame === 'undefined') return;
    this._rafId = requestAnimationFrame(() => {
      this._rafId = null;
      const needsMoreFrames = this.render();
      if (needsMoreFrames) {
        this._scheduleFrame();
      }
    });
  }

  render() {
    if (!this.ctx || !this.canvas) return false;
    const ctx = this.ctx;

    if (!this.enabled || !this.localPose || this.localPose.inBattle || this.partners.size === 0) {
      if (this._canvasDirty) {
        ctx.clearRect(0, 0, GBA_SCREEN_W, GBA_SCREEN_H);
        this._canvasDirty = false;
      }
      return false;
    }

    ctx.clearRect(0, 0, GBA_SCREEN_W, GBA_SCREEN_H);
    this._canvasDirty = true;

    const now = Date.now();
    ctx.imageSmoothingEnabled = false;
    let stillInterpolating = false;

    for (const [partnerId, partner] of this.partners.entries()) {
      // Remove parceiros inativos há mais de 15 segundos para evitar acúmulo em memória
      if (now - partner.updatedAt > 15000) {
        this.partners.delete(partnerId);
        continue;
      }

      // Interpolação suave em tiles para deslocamento fluido a 60fps
      partner.renderX += (partner.pose.x - partner.renderX) * 0.28;
      partner.renderY += (partner.pose.y - partner.renderY) * 0.28;
      if (Math.abs(partner.pose.x - partner.renderX) < 0.03) {
        partner.renderX = partner.pose.x;
      } else {
        stillInterpolating = true;
      }
      if (Math.abs(partner.pose.y - partner.renderY) < 0.03) {
        partner.renderY = partner.pose.y;
      } else {
        stillInterpolating = true;
      }

      this._interpPose.mapGroup = partner.pose.mapGroup;
      this._interpPose.mapNum = partner.pose.mapNum;
      this._interpPose.x = partner.renderX;
      this._interpPose.y = partner.renderY;
      const pos = computePartnerScreenPosition(this.localPose, this._interpPose);
      if (!pos.sameMap) continue;

      if (pos.visible) {
        drawGbaTrainerSprite(ctx, pos.screenX, pos.screenY, {
          gender: partner.pose.gender,
          facing: partner.pose.facing,
          walkPhase: partner.pose.moving ? partner.walkTick : 0,
          gameVersion: this.gameVersion
        });

        // Tag de nome limpa acima do parceiro
        const label = partner.pose.inBattle ? `${partner.name} [Batalha]` : partner.name;
        ctx.font = 'bold 7px monospace';
        const textW = Math.ceil(ctx.measureText(label).width);
        const boxW = textW + 6;
        const boxX = Math.max(2, Math.min(GBA_SCREEN_W - boxW - 2, pos.screenX + 8 - Math.floor(boxW / 2)));
        const boxY = Math.max(2, pos.screenY - 17);

        ctx.fillStyle = partner.pose.inBattle ? 'rgba(180, 83, 9, 0.88)' : 'rgba(14, 14, 30, 0.86)';
        ctx.fillRect(boxX, boxY, boxW, 10);
        ctx.strokeStyle = partner.pose.inBattle ? '#fbbf24' : '#34d399';
        ctx.lineWidth = 1;
        ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxW - 1, 9);

        ctx.fillStyle = '#f4f4ff';
        ctx.fillText(label, boxX + 3, boxY + 7.5);
      } else if (pos.edge) {
        // Indicador direcional na borda quando parceiro está no mesmo mapa fora da tela
        const arrow = { left: '<', right: '>', up: '^', down: 'v' }[pos.edge];
        const tag = `${arrow} ${partner.name.slice(0, 8)} ${pos.tileDist}t`;
        ctx.font = 'bold 7px monospace';
        const w = Math.ceil(ctx.measureText(tag).width) + 8;
        let bx = 8;
        let by = 8;
        if (pos.edge === 'right') { bx = GBA_SCREEN_W - w - 6; by = Math.max(8, Math.min(GBA_SCREEN_H - 18, pos.screenY)); }
        if (pos.edge === 'left')  { bx = 6; by = Math.max(8, Math.min(GBA_SCREEN_H - 18, pos.screenY)); }
        if (pos.edge === 'up')    { bx = Math.max(6, Math.min(GBA_SCREEN_W - w - 6, pos.screenX)); by = 6; }
        if (pos.edge === 'down')  { bx = Math.max(6, Math.min(GBA_SCREEN_W - w - 6, pos.screenX)); by = GBA_SCREEN_H - 17; }

        ctx.fillStyle = 'rgba(14, 14, 30, 0.88)';
        ctx.fillRect(bx, by, w, 11);
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, by + 0.5, w - 1, 10);
        ctx.fillStyle = '#e5e7ff';
        ctx.fillText(tag, bx + 4, by + 8);
      }
    }
    return stillInterpolating;
  }
}
