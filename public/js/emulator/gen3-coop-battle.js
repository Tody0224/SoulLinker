/**
 * Motor puro de História Co-op GBA (2 Personagens + Batalhas em Dupla Reais com Time Próprio).
 *
 * Responsabilidades:
 *  1. Recriptografia reversível de OTID da Gen 3 (evita desobediência de Pokémon do parceiro sem alterar checksum).
 *  2. Combinação de equipes [P1, P2, P1, P2, P1, P2] (até 3 de cada jogador, priorizando vivos na liderança).
 *  3. Extração pós-batalha por PID: devolve EXP, Nível, HP, PP, Status e Golpes para a equipe real de cada jogador.
 *  4. Fusão monotônica (bitwise OR) das flags de treinadores derrotados e insígnias entre os dois saves.
 *  5. Detecção automática em IWRAM de qual slot (Esquerda = Líder / Direita = Parceiro) está escolhendo ação na Batalha em Dupla.
 */

export const GEN3_PARTY_SLOT_SIZE = 100;
export const GEN3_MAX_PARTY = 6;

export function bytesToBase64(bytes) {
  if (!bytes || bytes.length === 0) return '';
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64) {
  if (!b64 || typeof b64 !== 'string') return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToHex(bytes) {
  if (!bytes || bytes.length === 0) return '';
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex, expectedLen = 0) {
  if (!hex || typeof hex !== 'string') {
    return expectedLen > 0 ? new Uint8Array(expectedLen) : new Uint8Array(0);
  }
  const clean = hex.replace(/[^0-9a-f]/gi, '');
  const len = Math.floor(clean.length / 2);
  const outLen = expectedLen > 0 ? expectedLen : len;
  const out = new Uint8Array(outLen);
  const limit = Math.min(len, outLen);
  for (let i = 0; i < limit; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

/**
 * Recriptografa os 48 bytes da subestrutura Gen 3 trocando apenas o OTID (offset 0x04).
 * Como `encNew = enc ^ (oldOtId ^ newOtId)`, os 48 bytes descriptografados permanecem idênticos
 * e o checksum de 16 bits em 0x1C continua 100% válido.
 * Permite que Pokémon do parceiro obedeçam em qualquer nível e ganhem EXP normal 1.0x.
 */
export function reencryptGen3PokemonOtId(rawBytes, newOtId) {
  if (!rawBytes || rawBytes.length < 80) return null;
  const copy = new Uint8Array(rawBytes);
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  const oldOtId = view.getUint32(0x04, true);
  const targetOtId = (Number(newOtId) || 0) >>> 0;
  if (targetOtId === 0 || oldOtId === targetOtId) {
    return copy;
  }

  const xorMask = (oldOtId ^ targetOtId) >>> 0;
  view.setUint32(0x04, targetOtId, true);
  for (let off = 0x20; off < 0x50; off += 4) {
    const enc = view.getUint32(off, true);
    view.setUint32(off, (enc ^ xorMask) >>> 0, true);
  }
  return copy;
}

function normalizeSlotInput(slot, fallbackIndex) {
  if (!slot) return null;
  let rawBytes = null;
  if (slot.rawBytes instanceof Uint8Array && slot.rawBytes.length >= GEN3_PARTY_SLOT_SIZE) {
    rawBytes = new Uint8Array(slot.rawBytes.subarray(0, GEN3_PARTY_SLOT_SIZE));
  } else if (typeof slot.rawBase64 === 'string' && slot.rawBase64.length > 0) {
    const decoded = base64ToBytes(slot.rawBase64);
    if (decoded.length >= GEN3_PARTY_SLOT_SIZE) {
      rawBytes = decoded.subarray(0, GEN3_PARTY_SLOT_SIZE);
    }
  }
  if (!rawBytes) return null;

  const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
  const pid = slot.pid !== undefined ? (slot.pid >>> 0) : view.getUint32(0x00, true);
  const otId = slot.otId !== undefined ? (slot.otId >>> 0) : view.getUint32(0x04, true);
  const level = Number(slot.level ?? rawBytes[0x54]) || 1;
  const hp = Number(slot.hp ?? view.getUint16(0x56, true)) || 0;
  const maxHp = Number(slot.maxHp ?? view.getUint16(0x58, true)) || 1;

  return {
    originalIndex: Number.isInteger(slot.originalIndex) ? slot.originalIndex : fallbackIndex,
    pid,
    otId,
    speciesId: Number(slot.speciesId) || 0,
    speciesName: String(slot.speciesName || 'Pokémon'),
    nickname: String(slot.nickname || slot.speciesName || 'Pokémon'),
    level,
    hp,
    maxHp,
    rawBytes
  };
}

function prioritizeHealthy(slots) {
  const healthy = slots.filter((s) => s.hp > 0);
  const fainted = slots.filter((s) => s.hp <= 0);
  return [...healthy, ...fainted];
}

/**
 * Monta a equipe combinada de até 6 Pokémon para Batalha em Dupla Co-op:
 *  - Slot 0 (Esquerda) = 1º Pokémon vivo do Líder da Batalha
 *  - Slot 1 (Direita)  = 1º Pokémon vivo do Parceiro
 *  - Slots 2..5        = alternando [Líder, Parceiro, Líder, Parceiro] (até 3 de cada; completa se um tiver < 3)
 */
export function buildCoopMergedParty(leaderSlotsRaw, partnerSlotsRaw, leaderOtId = 0) {
  const leaderAll = (leaderSlotsRaw || [])
    .map((s, idx) => normalizeSlotInput(s, idx))
    .filter(Boolean)
    .slice(0, GEN3_MAX_PARTY);
  const partnerAll = (partnerSlotsRaw || [])
    .map((s, idx) => normalizeSlotInput(s, idx))
    .filter(Boolean)
    .slice(0, GEN3_MAX_PARTY);

  if (leaderAll.length === 0 || partnerAll.length === 0) {
    return null;
  }

  const effectiveLeaderOtId = (Number(leaderOtId) || leaderAll[0].otId || 0) >>> 0;
  const leaderOrdered = prioritizeHealthy(leaderAll);
  const partnerOrdered = prioritizeHealthy(partnerAll);

  // Alocação justa: 3 de cada quando ambos têm >= 3; se um tem menos, cede slots extras ao outro
  let leaderQuota = Math.min(3, leaderOrdered.length);
  let partnerQuota = Math.min(3, partnerOrdered.length);
  let remaining = GEN3_MAX_PARTY - (leaderQuota + partnerQuota);
  while (remaining > 0) {
    const canAddLeader = leaderQuota < leaderOrdered.length;
    const canAddPartner = partnerQuota < partnerOrdered.length;
    if (!canAddLeader && !canAddPartner) break;
    if (canAddLeader && remaining > 0) {
      leaderQuota++;
      remaining--;
    }
    if (canAddPartner && remaining > 0) {
      partnerQuota++;
      remaining--;
    }
  }

  const chosenLeader = leaderOrdered.slice(0, leaderQuota);
  const chosenPartner = partnerOrdered.slice(0, partnerQuota);

  const interleaved = [];
  const maxPairs = Math.max(chosenLeader.length, chosenPartner.length);
  for (let i = 0; i < maxPairs && interleaved.length < GEN3_MAX_PARTY; i++) {
    if (i < chosenLeader.length && interleaved.length < GEN3_MAX_PARTY) {
      interleaved.push({ owner: 'leader', mon: chosenLeader[i] });
    }
    if (i < chosenPartner.length && interleaved.length < GEN3_MAX_PARTY) {
      interleaved.push({ owner: 'partner', mon: chosenPartner[i] });
    }
  }

  const mergedBytes = new Uint8Array(GEN3_MAX_PARTY * GEN3_PARTY_SLOT_SIZE);
  const entries = [];
  const injectedPartnerPids = [];

  for (let i = 0; i < interleaved.length; i++) {
    const { owner, mon } = interleaved[i];
    const slotBytes =
      owner === 'partner' && effectiveLeaderOtId
        ? reencryptGen3PokemonOtId(mon.rawBytes, effectiveLeaderOtId)
        : new Uint8Array(mon.rawBytes);
    mergedBytes.set(slotBytes.subarray(0, GEN3_PARTY_SLOT_SIZE), i * GEN3_PARTY_SLOT_SIZE);

    if (owner === 'partner') {
      injectedPartnerPids.push(mon.pid);
    }

    entries.push({
      mergedIndex: i,
      owner,
      originalIndex: mon.originalIndex,
      pid: mon.pid,
      originalOtId: mon.otId,
      speciesId: mon.speciesId,
      speciesName: mon.speciesName,
      nickname: mon.nickname
    });
  }

  const manifest = {
    leaderOtId: effectiveLeaderOtId,
    originalLeaderCount: leaderAll.length,
    originalLeaderParty: leaderAll.map((m) => ({
      originalIndex: m.originalIndex,
      pid: m.pid,
      otId: m.otId,
      rawBase64: bytesToBase64(m.rawBytes)
    })),
    injectedPartnerPids,
    entries
  };

  return {
    mergedBytes,
    mergedCount: interleaved.length,
    manifest,
    summary: {
      leaderMons: chosenLeader.map((m) => ({
        pid: m.pid,
        speciesId: m.speciesId,
        speciesName: m.speciesName,
        nickname: m.nickname,
        level: m.level,
        hp: m.hp,
        maxHp: m.maxHp
      })),
      partnerMons: chosenPartner.map((m) => ({
        pid: m.pid,
        speciesId: m.speciesId,
        speciesName: m.speciesName,
        nickname: m.nickname,
        level: m.level,
        hp: m.hp,
        maxHp: m.maxHp
      }))
    }
  };
}

/**
 * Separa os resultados pós-batalha de volta para o Líder e para o Parceiro combinando por PID.
 * Preserva todos os Pokémon reservas (4º–6º) do Líder intocados e re-criptografa os do Parceiro
 * de volta para o OTID original antes do envio.
 */
export function extractCoopBattleResults(postBattleSlotsRaw, manifest) {
  if (!manifest || !Array.isArray(manifest.originalLeaderParty)) {
    return null;
  }

  const postByPid = new Map();
  for (let i = 0; i < (postBattleSlotsRaw || []).length; i++) {
    const slot = normalizeSlotInput(postBattleSlotsRaw[i], i);
    if (slot && slot.pid) {
      postByPid.set(slot.pid, slot);
    }
  }

  // 1. Reconstrói a party completa original do Líder com os estados atualizados da batalha
  const restoredLeaderBytes = new Uint8Array(GEN3_MAX_PARTY * GEN3_PARTY_SLOT_SIZE);
  const restoredLeaderCount = Math.min(GEN3_MAX_PARTY, manifest.originalLeaderParty.length);

  for (let i = 0; i < restoredLeaderCount; i++) {
    const orig = manifest.originalLeaderParty[i];
    const updated = postByPid.get(orig.pid);
    const bytes = updated ? updated.rawBytes : base64ToBytes(orig.rawBase64);
    if (bytes && bytes.length >= GEN3_PARTY_SLOT_SIZE) {
      restoredLeaderBytes.set(bytes.subarray(0, GEN3_PARTY_SLOT_SIZE), i * GEN3_PARTY_SLOT_SIZE);
    }
  }

  // 2. Extrai os Pokémon do Parceiro recriptografados de volta para o OTID original do Parceiro
  const partnerUpdates = [];
  for (const entry of manifest.entries || []) {
    if (entry.owner !== 'partner') continue;
    const updated = postByPid.get(entry.pid);
    if (!updated) continue;

    const restoredPartnerBytes = reencryptGen3PokemonOtId(updated.rawBytes, entry.originalOtId);
    if (!restoredPartnerBytes) continue;

    partnerUpdates.push({
      originalIndex: entry.originalIndex,
      pid: entry.pid,
      originalOtId: entry.originalOtId,
      speciesId: updated.speciesId || entry.speciesId,
      speciesName: updated.speciesName || entry.speciesName,
      nickname: updated.nickname || entry.nickname,
      level: updated.level,
      hp: updated.hp,
      maxHp: updated.maxHp,
      rawBase64: bytesToBase64(restoredPartnerBytes)
    });
  }

  return {
    restoredLeaderBytes,
    restoredLeaderCount,
    partnerUpdates
  };
}

function popcountByte(b) {
  let x = b & 0xff;
  let c = 0;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}

/**
 * Mescla monotonicamente (bitwise OR) as flags de treinadores derrotados e insígnias
 * entre os dois jogadores para manter o progresso da história sincronizado sem causar softlocks.
 */
export function mergeStoryProgressFlags(localInput, remoteInput) {
  const localBytes =
    localInput?.trainerFlags instanceof Uint8Array
      ? localInput.trainerFlags
      : hexToBytes(localInput?.trainerFlagsHex || '');
  const remoteBytes =
    remoteInput?.trainerFlags instanceof Uint8Array
      ? remoteInput.trainerFlags
      : hexToBytes(remoteInput?.trainerFlagsHex || '');

  const len = Math.max(localBytes.length, remoteBytes.length);
  const merged = new Uint8Array(len);
  let changed = false;
  let defeatedTrainersCount = 0;

  for (let i = 0; i < len; i++) {
    const a = i < localBytes.length ? localBytes[i] : 0;
    const b = i < remoteBytes.length ? remoteBytes[i] : 0;
    const m = (a | b) & 0xff;
    merged[i] = m;
    if (m !== a) changed = true;
    defeatedTrainersCount += popcountByte(m);
  }

  const localBadges = (Number(localInput?.badgeMask) || 0) & 0xff;
  const remoteBadges = (Number(remoteInput?.badgeMask) || 0) & 0xff;
  const badgeMask = (localBadges | remoteBadges) & 0xff;
  if (badgeMask !== localBadges) changed = true;
  const badgeCount = popcountByte(badgeMask);

  return {
    trainerFlags: merged,
    trainerFlagsHex: bytesToHex(merged),
    badgeMask,
    changed,
    defeatedTrainersCount,
    badgeCount
  };
}

function isThumbRomPtr(ptr) {
  return ptr >= 0x08000001 && ptr < 0x0a000000 && (ptr & 1) === 1;
}

/**
 * Detecta automaticamente qual lado da Batalha em Dupla Gen 3 está escolhendo ação no momento,
 * lendo `gBattlerControllerFuncs[4]` em IWRAM:
 *  - No estado ocioso/introdução de uma Double Battle, `[0]==[2]==PlayerBufferRunCommand` e `[1]==[3]==OpponentBufferRunCommand`.
 *  - Quando apenas `[0]` muda, é a vez do Slot 0 (Esquerda = Líder da Batalha).
 *  - Quando apenas `[2]` muda, é a vez do Slot 1 (Direita = Parceiro).
 *  - Quando ambos coincidem com o idle, animações ou diálogos estão rodando (`slot: -1`).
 */
export function detectDoubleBattleControllerTurn(readU32, gameVersion = 'emerald', trackerState = {}) {
  if (typeof readU32 !== 'function') {
    return { detected: false, slot: -1 };
  }

  const verifyIdleQuad = (addr) => {
    const f0 = readU32(addr);
    const f1 = readU32(addr + 4);
    const f2 = readU32(addr + 8);
    const f3 = readU32(addr + 12);
    if (
      isThumbRomPtr(f0) &&
      isThumbRomPtr(f1) &&
      f0 === f2 &&
      f1 === f3 &&
      f0 !== f1
    ) {
      return { addr, playerIdleFunc: f0, oppIdleFunc: f1 };
    }
    return null;
  };

  if (!trackerState.controllerFuncsAddr) {
    const priorityCandidates =
      gameVersion === 'firered'
        ? [0x03004fe0, 0x03004fdc, 0x03004fe4, 0x03004fd8, 0x03004fe8]
        : [0x03005d60, 0x03005d64, 0x03005d68, 0x03005d5c, 0x03005d6c, 0x03005d70, 0x03005d74];

    let found = null;
    for (const cand of priorityCandidates) {
      found = verifyIdleQuad(cand);
      if (found) break;
    }

    if (!found) {
      for (let addr = 0x03004800; addr <= 0x03006800; addr += 4) {
        found = verifyIdleQuad(addr);
        if (found) break;
      }
    }

    if (found) {
      trackerState.controllerFuncsAddr = found.addr;
      trackerState.playerIdleFunc = found.playerIdleFunc;
      trackerState.oppIdleFunc = found.oppIdleFunc;
    } else {
      return { detected: false, slot: -1 };
    }
  }

  const addr = trackerState.controllerFuncsAddr;
  const f0 = readU32(addr);
  const f2 = readU32(addr + 8);

  if (!isThumbRomPtr(f0) || !isThumbRomPtr(f2)) {
    trackerState.controllerFuncsAddr = 0;
    trackerState.playerIdleFunc = 0;
    return { detected: false, slot: -1 };
  }

  if (f0 === f2) {
    // Atualiza referência idle caso ambos apontem para a mesma função ociosa
    trackerState.playerIdleFunc = f0;
    return { detected: true, slot: -1, addr, playerIdleFunc: f0 };
  }

  const idle = trackerState.playerIdleFunc;
  if (f0 !== idle && f2 === idle) {
    return { detected: true, slot: 0, addr, playerIdleFunc: idle };
  }
  if (f2 !== idle && f0 === idle) {
    return { detected: true, slot: 1, addr, playerIdleFunc: idle };
  }

  return { detected: true, slot: -1, addr, playerIdleFunc: idle };
}
