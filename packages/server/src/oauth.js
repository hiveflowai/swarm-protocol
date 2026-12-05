// OAuth 2.1 for the MCP endpoint, so Claude, ChatGPT or any MCP client or hub connects with a URL and a
// sign-in instead of a pasted token: discovery (RFC 9728 + RFC 8414), dynamic client registration
// (RFC 7591), authorization code with PKCE S256 only, rotating refresh tokens, public clients only.
// "May approve permissions" is a checkbox the person ticks on the consent screen, never a default.
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { SwarmError } from '@swarmprotocol/core';

const ACCESS_S = 3600;
const REFRESH_MS = 90 * 24 * 3600e3;
const CODE_MS = 10 * 60e3;
const PENDING_MS = 10 * 60e3;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const b64url = (buf) => Buffer.from(buf).toString('base64url');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function okRedirect(raw) {
  let u; try { u = new URL(String(raw)); } catch { return false; }
  if (u.hash) return false;
  return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname));
}
function withParams(uri, params) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
  return u.toString();
}

export class OAuthServer {
  /**
   * @param {object} o
   * @param {string} o.appName shown on the consent screen
   * @param {string|DatabaseSync} [o.db] sqlite path or handle (default in memory)
   * @param {string} [o.scope] the one scope this resource uses
   * @param {object} [o.strings] consent/error page texts merged over DEFAULT_OAUTH_STRINGS (to localize them)
   */
  constructor({ appName = 'Swarm app', db = ':memory:', scope = 'mcp', strings } = {}) {
    this.appName = appName;
    this.strings = { ...DEFAULT_OAUTH_STRINGS, ...(strings || {}) };
    this.scope = scope;
    this.db = typeof db === 'string' ? new DatabaseSync(db) : db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, name TEXT, redirect_uris TEXT, created_at INTEGER);
      CREATE TABLE IF NOT EXISTS oauth_codes (code_hash TEXT PRIMARY KEY, client_id TEXT, user_id TEXT, tenant_id TEXT, redirect_uri TEXT, challenge TEXT, resource TEXT, approver INTEGER, exp INTEGER);
      CREATE TABLE IF NOT EXISTS oauth_access (token_hash TEXT PRIMARY KEY, grant_id TEXT, client_id TEXT, user_id TEXT, tenant_id TEXT, approver INTEGER, exp INTEGER);
      CREATE TABLE IF NOT EXISTS oauth_refresh (token_hash TEXT PRIMARY KEY, grant_id TEXT, client_id TEXT, user_id TEXT, tenant_id TEXT, approver INTEGER, resource TEXT, exp INTEGER);
      CREATE TABLE IF NOT EXISTS oauth_grants (id TEXT PRIMARY KEY, client_id TEXT, user_id TEXT, tenant_id TEXT, approver INTEGER, created_at INTEGER, revoked INTEGER DEFAULT 0);
    `);
    this.pending = new Map();
  }

  metadata(origin) {
    return {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [this.scope],
    };
  }
  resource(origin) {
    return { resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ['header'], scopes_supported: [this.scope], resource_name: this.appName };
  }

  register(b = {}) {
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
    if (!uris.length || uris.length > 5) return { status: 400, body: { error: 'invalid_redirect_uri', error_description: 'send 1 to 5 redirect_uris' } };
    const bad = uris.find((u) => !okRedirect(u));
    if (bad) return { status: 400, body: { error: 'invalid_redirect_uri', error_description: `not accepted: ${bad} (https, or http only to loopback)` } };
    if (b.token_endpoint_auth_method && b.token_endpoint_auth_method !== 'none') return { status: 400, body: { error: 'invalid_client_metadata', error_description: 'public clients only (token_endpoint_auth_method: none) with PKCE' } };
    const name = String(b.client_name || 'MCP client').replace(/[\u0000-\u001f]/g, '').slice(0, 60);
    const id = `oc_${b64url(crypto.randomBytes(12))}`;
    this.db.prepare('INSERT INTO oauth_clients VALUES (?,?,?,?)').run(id, name, JSON.stringify(uris), Date.now());
    return { status: 201, body: { client_id: id, client_name: name, redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', client_id_issued_at: Math.floor(Date.now() / 1000) } };
  }
  client(id) {
    const c = this.db.prepare('SELECT * FROM oauth_clients WHERE id = ?').get(String(id || ''));
    return c ? { ...c, redirect_uris: JSON.parse(c.redirect_uris) } : null;
  }

  /** GET /oauth/authorize. `who` is the signed-in person ({userId, tenantId, email}) or null. */
  authorize(q, who) {
    const client = this.client(q.get('client_id'));
    if (!client) return { page: errorPage(this.appName, this.strings.notRegistered, this.strings) };
    const redirect = q.get('redirect_uri') || (client.redirect_uris.length === 1 ? client.redirect_uris[0] : '');
    if (!client.redirect_uris.includes(redirect)) return { page: errorPage(this.appName, this.strings.badRedirect, this.strings) };
    const back = (params) => ({ redirect: withParams(redirect, { ...params, state: q.get('state') || undefined }) });
    if (q.get('response_type') !== 'code') return back({ error: 'unsupported_response_type' });
    if (!q.get('code_challenge') || q.get('code_challenge_method') !== 'S256') return back({ error: 'invalid_request', error_description: 'PKCE with S256 is required' });
    if (!who) return { login: true };
    for (const [k, v] of this.pending) if (Date.now() - v.at > PENDING_MS) this.pending.delete(k);
    const pid = b64url(crypto.randomBytes(18));
    this.pending.set(pid, { userId: who.userId, tenantId: who.tenantId ?? null, client, at: Date.now(), params: { redirect, state: q.get('state') || null, challenge: q.get('code_challenge'), resource: q.get('resource') || null } });
    return { page: consentPage(this.appName, { pid, client, redirect, email: who.email }, this.strings) };
  }

  /** POST /oauth/authorize from the consent screen (same origin, signed in). */
  decide(form, who) {
    const p = this.pending.get(String(form.request || ''));
    if (!p || p.userId !== who?.userId || Date.now() - p.at > PENDING_MS) return { page: errorPage(this.appName, this.strings.expired, this.strings) };
    this.pending.delete(String(form.request));
    const { redirect, state, challenge, resource } = p.params;
    if (form.decision !== 'allow') return { redirect: withParams(redirect, { error: 'access_denied', state: state || undefined }) };
    const code = b64url(crypto.randomBytes(32));
    const approver = form.approver === 'on' || form.approver === '1' || form.approver === true;
    this.db.prepare('DELETE FROM oauth_codes WHERE exp < ?').run(Date.now());
    this.db.prepare('INSERT INTO oauth_codes VALUES (?,?,?,?,?,?,?,?,?)').run(sha(code), p.client.id, p.userId, p.tenantId, redirect, challenge, resource, approver ? 1 : 0, Date.now() + CODE_MS);
    return { redirect: withParams(redirect, { code, state: state || undefined }) };
  }

  /** POST /oauth/token → { status, body }. */
  token(f = {}) {
    const fail = (error, error_description) => ({ status: 400, body: { error, ...(error_description ? { error_description } : {}) } });
    if (f.grant_type === 'authorization_code') {
      const row = this.db.prepare('SELECT * FROM oauth_codes WHERE code_hash = ?').get(sha(f.code || ''));
      if (row) this.db.prepare('DELETE FROM oauth_codes WHERE code_hash = ?').run(row.code_hash);
      if (!row || row.exp < Date.now()) return fail('invalid_grant', 'invalid or expired code');
      if (row.client_id !== f.client_id) return fail('invalid_grant', 'code belongs to another client');
      if (row.redirect_uri !== f.redirect_uri) return fail('invalid_grant', 'redirect_uri mismatch');
      if (!f.code_verifier || b64url(crypto.createHash('sha256').update(String(f.code_verifier)).digest()) !== row.challenge) return fail('invalid_grant', 'PKCE verifier does not match');
      const grantId = `g_${b64url(crypto.randomBytes(9))}`;
      this.db.prepare('INSERT INTO oauth_grants VALUES (?,?,?,?,?,?,0)').run(grantId, row.client_id, row.user_id, row.tenant_id, row.approver, Date.now());
      return { status: 200, body: this.#issue(grantId, row) };
    }
    if (f.grant_type === 'refresh_token') {
      const row = this.db.prepare('SELECT * FROM oauth_refresh WHERE token_hash = ?').get(sha(f.refresh_token || ''));
      if (!row || row.exp < Date.now()) return fail('invalid_grant', 'invalid or expired refresh token');
      if (f.client_id && row.client_id !== f.client_id) return fail('invalid_grant', 'refresh token belongs to another client');
      this.db.prepare('DELETE FROM oauth_refresh WHERE token_hash = ?').run(row.token_hash);
      const grant = this.db.prepare('SELECT * FROM oauth_grants WHERE id = ?').get(row.grant_id);
      if (!grant || grant.revoked) return fail('invalid_grant', 'access was revoked');
      this.db.prepare('DELETE FROM oauth_access WHERE grant_id = ?').run(row.grant_id);
      return { status: 200, body: this.#issue(row.grant_id, row) };
    }
    return fail('unsupported_grant_type');
  }
  #issue(grantId, row) {
    const access = `sw_${b64url(crypto.randomBytes(24))}`;
    const refresh = `swr_${b64url(crypto.randomBytes(32))}`;
    this.db.prepare('DELETE FROM oauth_access WHERE exp < ?').run(Date.now());
    this.db.prepare('INSERT INTO oauth_access VALUES (?,?,?,?,?,?,?)').run(sha(access), grantId, row.client_id, row.user_id, row.tenant_id, row.approver ? 1 : 0, Date.now() + ACCESS_S * 1000);
    this.db.prepare('INSERT INTO oauth_refresh VALUES (?,?,?,?,?,?,?,?)').run(sha(refresh), grantId, row.client_id, row.user_id, row.tenant_id, row.approver ? 1 : 0, row.resource ?? null, Date.now() + REFRESH_MS);
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_S, refresh_token: refresh, scope: this.scope };
  }

  /** Bearer → ctx, or null if it is not one of ours / expired / revoked. */
  verify(token) {
    if (!token || !token.startsWith('sw_')) return null;
    const row = this.db.prepare('SELECT a.*, g.revoked FROM oauth_access a JOIN oauth_grants g ON g.id = a.grant_id WHERE a.token_hash = ?').get(sha(token));
    if (!row || row.revoked || row.exp < Date.now()) return null;
    const client = this.client(row.client_id);
    return { userId: row.user_id, tenantId: row.tenant_id, via: 'oauth', tokenId: row.grant_id, approver: !!row.approver, clientName: client?.name || row.client_id };
  }
  grants(userId) { return this.db.prepare("SELECT g.id, g.client_id AS clientId, c.name, g.approver, g.created_at AS createdAt FROM oauth_grants g LEFT JOIN oauth_clients c ON c.id = g.client_id WHERE g.user_id = ? AND g.revoked = 0").all(userId).map((r) => ({ ...r, approver: !!r.approver })); }
  revoke(userId, grantId) {
    const g = this.db.prepare('SELECT * FROM oauth_grants WHERE id = ?').get(grantId);
    if (!g || g.user_id !== userId) throw new SwarmError(404, 'not_found', 'no such connection');
    this.db.prepare('UPDATE oauth_grants SET revoked = 1 WHERE id = ?').run(grantId);
    this.db.prepare('DELETE FROM oauth_access WHERE grant_id = ?').run(grantId);
    this.db.prepare('DELETE FROM oauth_refresh WHERE grant_id = ?').run(grantId);
    return { ok: true };
  }
}

const CSS = 'body{margin:0;font-family:system-ui,sans-serif;background:#0b0f14;color:#e6edf3;display:grid;place-items:center;min-height:100vh}main{width:min(420px,92vw);background:#111821;border:1px solid #223042;border-radius:14px;padding:24px}h1{font-size:18px;margin:0 0 12px}p{color:#9fb0c3;line-height:1.5;font-size:14px}label{display:flex;gap:8px;font-size:13px;background:#1a2330;border:1px solid #2b3a4e;border-radius:10px;padding:10px;margin:14px 0}small{display:block;color:#f0b429;margin-top:4px}.row{display:flex;gap:8px;margin-top:16px}button{flex:1;padding:10px;border-radius:10px;border:1px solid #2b3a4e;background:#1a2330;color:#e6edf3;font-size:14px;cursor:pointer}button.ok{background:#2f81f7;border-color:#2f81f7;color:#fff}';

/** Texts of the consent and error pages. Override any of them with the `strings` option of OAuthServer. */
export const DEFAULT_OAUTH_STRINGS = {
  lang: 'en',
  title: (appName) => `Connect to ${appName}`,
  /** gets already-escaped names, returns HTML */
  heading: (clientName, appName) => `Connect <b>${clientName}</b> to ${appName}?`,
  body: (appName) => `It will be able to use the tools of ${appName} through MCP on your behalf and move your screen. Delicate actions still ask for your permission.`,
  account: 'Account',
  returnsTo: 'Returns to',
  approver: 'May approve permissions',
  approverHint: 'Only for your own hub, never for an agent.',
  cancel: 'Cancel',
  allow: 'Allow',
  errorHeading: 'Could not connect',
  notRegistered: 'This application is not registered.',
  badRedirect: 'The return address does not match the one the application registered.',
  expired: 'The request expired. Connect again from the application.',
};
const fill = (v, ...args) => (typeof v === 'function' ? v(...args) : String(v));

function consentPage(appName, { pid, client, redirect, email }, t = DEFAULT_OAUTH_STRINGS) {
  const host = (() => { try { return new URL(redirect).host; } catch { return redirect; } })();
  return `<!doctype html><html lang="${esc(t.lang)}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(fill(t.title, appName))}</title><style>${CSS}</style>
<main><h1>${fill(t.heading, esc(client.name), esc(appName))}</h1>
<p>${esc(fill(t.body, appName))}</p>
<p>${esc(t.account)}: <b>${esc(email || '')}</b><br>${esc(t.returnsTo)}: <code>${esc(host)}</code></p>
<form method="post" action="/oauth/authorize"><input type="hidden" name="request" value="${esc(pid)}">
<label><input type="checkbox" name="approver" value="1"><span>${esc(t.approver)}<small>${esc(t.approverHint)}</small></span></label>
<div class="row"><button name="decision" value="deny">${esc(t.cancel)}</button><button class="ok" name="decision" value="allow">${esc(t.allow)}</button></div></form></main></html>`;
}
export function errorPage(appName, msg, t = DEFAULT_OAUTH_STRINGS) {
  return `<!doctype html><html lang="${esc(t.lang)}"><meta charset="utf-8"><title>${esc(appName)}</title><style>${CSS}</style><main><h1>${esc(t.errorHeading)}</h1><p>${esc(msg)}</p></main></html>`;
}
