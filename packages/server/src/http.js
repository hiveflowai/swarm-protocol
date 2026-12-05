// Small HTTP helpers shared by the server, voice and examples. No framework needed; the
// handler works with node:http, Express, Fastify (raw) or anything that passes (req, res).
import { SwarmError } from '@hiveflow/swarm-core';

export function send(res, status, body, headers = {}) {
  if (res.headersSent) return;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(body === undefined ? '' : JSON.stringify(body));
}
export function sendHtml(res, status, html, headers = {}) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'", ...headers });
  res.end(html);
}
export function redirect(res, location) { res.writeHead(302, { location, 'cache-control': 'no-store' }); res.end(); }

export async function readBody(req, limit = 1_000_000) {
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body; // parsed by a framework
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new SwarmError(413, 'body_too_large', 'request body is too large');
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  const type = String(req.headers['content-type'] || '');
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  try { return JSON.parse(text); } catch { throw new SwarmError(400, 'invalid_json', 'body is not valid JSON'); }
}
export const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
export const bearer = (req) => { const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || '')); return m ? m[1].trim() : null; };

/** Cookie-authenticated writes must come from our own page (blocks cross-site posts). */
export function sameOrigin(req) {
  if (req.headers.authorization) return true;
  const o = req.headers.origin;
  if (!o) return req.headers['x-swarm'] === '1';
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}
export function originOf(req, publicUrl) {
  if (publicUrl) return publicUrl.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] === 'https' || req.socket?.encrypted ? 'https' : 'http';
  return `${proto}://${req.headers.host}`;
}
export function errorBody(e) {
  if (e instanceof SwarmError || e?.expose) return { status: e.status || 400, body: { error: e.message, code: e.code || 'error', ...(e.data ? { data: e.data } : {}) } };
  return { status: 500, body: { error: 'internal error; see the server log', code: 'internal' } };
}

/** A fixed-window limiter per key. */
export class RateLimit {
  constructor({ max = 600, windowMs = 60_000 } = {}) { this.max = max; this.windowMs = windowMs; this.hits = new Map(); }
  take(key) {
    const now = Date.now();
    let h = this.hits.get(key);
    if (!h || now - h.start > this.windowMs) { h = { start: now, n: 0 }; this.hits.set(key, h); }
    h.n += 1;
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (now - v.start > this.windowMs) this.hits.delete(k);
    if (h.n > this.max) throw new SwarmError(429, 'rate_limited', 'too many requests; slow down');
  }
}
