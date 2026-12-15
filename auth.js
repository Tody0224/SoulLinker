const crypto = require('crypto');

const SESSION_COOKIE_NAME = 'sl_session';
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias

function resolveSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  if (!global.__SL_FALLBACK_SESSION_SECRET__) {
    global.__SL_FALLBACK_SESSION_SECRET__ = crypto.randomBytes(32).toString('hex');
  }
  return global.__SL_FALLBACK_SESSION_SECRET__;
}

function validateUsername(rawUsername) {
  const clean = String(rawUsername || '').trim();
  if (clean.length < 3 || clean.length > 20) {
    return { ok: false, error: 'O usuário deve ter entre 3 e 20 caracteres.' };
  }
  if (!/^[a-zA-Z0-9_.-]+$/.test(clean)) {
    return { ok: false, error: 'Use apenas letras, números, ".", "_" ou "-" no usuário.' };
  }
  return { ok: true, username: clean, usernameLower: clean.toLowerCase() };
}

function validatePassword(rawPassword) {
  const pass = String(rawPassword || '');
  if (pass.length < 4 || pass.length > 64) {
    return { ok: false, error: 'A senha deve ter entre 4 e 64 caracteres.' };
  }
  return { ok: true, password: pass };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const actualBuf = crypto.scryptSync(String(password), salt, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  }
  // Legacy SHA-256 fallback only for existing local dev records
  const shaHex = crypto.createHash('sha256').update(String(password)).digest('hex');
  const actualBuf = Buffer.from(shaHex, 'hex');
  const expectedBuf = Buffer.from(storedHash, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function signSessionToken(user, secret = resolveSessionSecret()) {
  const payload = {
    uid: user.id,
    usr: user.username,
    exp: Date.now() + TOKEN_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token, secret = resolveSessionSecret()) {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload || !payload.uid || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return { id: String(payload.uid), username: String(payload.usr || 'Treinador') };
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  return proto === 'https' || Boolean(req?.socket?.encrypted);
}

function buildSessionCookie(token, req) {
  const maxAge = Math.floor(TOKEN_TTL_MS / 1000);
  const base = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Max-Age=${maxAge}`;
  if (isHttpsRequest(req)) {
    return `${base}; SameSite=None; Secure; Partitioned`;
  }
  return `${base}; SameSite=Lax`;
}

function clearSessionCookie(req) {
  const base = `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0`;
  if (isHttpsRequest(req)) {
    return `${base}; SameSite=None; Secure; Partitioned`;
  }
  return `${base}; SameSite=Lax`;
}

function extractTokenFromRequest(req) {
  const authHeader = String(req?.headers?.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req?.headers?.cookie);
  return cookies[SESSION_COOKIE_NAME] || null;
}

module.exports = {
  SESSION_COOKIE_NAME,
  resolveSessionSecret,
  validateUsername,
  validatePassword,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
  parseCookies,
  buildSessionCookie,
  clearSessionCookie,
  extractTokenFromRequest
};
