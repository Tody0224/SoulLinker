/**
 * Middleware Express/Node caso o serviço no Render rode como Web Service Node.js
 * Adicione antes de `express.static(...)`
 */
export function coopCoepHeaders(req, res, next) {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  next();
}
