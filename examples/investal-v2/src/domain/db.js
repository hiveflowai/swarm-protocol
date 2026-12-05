// SQLite through node:sqlite. Every table that holds customer data carries tenant_id and every
// query in the app goes through a tenant-scoped helper, so one organization never reads another's.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { config } from './config.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, pass_salt TEXT, pass_hash TEXT, level TEXT NOT NULL DEFAULT 'novato', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS memberships (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'owner', PRIMARY KEY (tenant_id, user_id));
CREATE TABLE IF NOT EXISTS sessions (id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, tenant_id TEXT NOT NULL, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_accounts (provider TEXT NOT NULL, subject TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (provider, subject));
CREATE TABLE IF NOT EXISTS login_codes (id TEXT PRIMARY KEY, email TEXT NOT NULL, code_hash TEXT NOT NULL, exp INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_codes (code_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, tenant_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, resource TEXT, approver INTEGER NOT NULL DEFAULT 0, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_refresh (token_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, tenant_id TEXT NOT NULL, approver INTEGER NOT NULL DEFAULT 0, access_id TEXT NOT NULL, resource TEXT, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lives (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, channel TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'noticias', pos INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE (tenant_id, user_id, channel));
CREATE TABLE IF NOT EXISTS mfa_pending (id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, how TEXT, exp INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS mfa_recovery (user_id TEXT NOT NULL, code_hash TEXT NOT NULL, used_at INTEGER, PRIMARY KEY (user_id, code_hash));
CREATE TABLE IF NOT EXISTS api_tokens (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_used INTEGER);
CREATE TABLE IF NOT EXISTS settings (tenant_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (tenant_id, key));
CREATE TABLE IF NOT EXISTS notes (tenant_id TEXT NOT NULL, brain_id TEXT NOT NULL DEFAULT 'main', path TEXT NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, brain_id, path));
CREATE TABLE IF NOT EXISTS memories (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, source TEXT, created_at INTEGER NOT NULL, brain_id TEXT NOT NULL DEFAULT 'main');
CREATE TABLE IF NOT EXISTS brains (tenant_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'activo', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, id));
CREATE TABLE IF NOT EXISTS watchlist (tenant_id TEXT NOT NULL, symbol TEXT NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, symbol));
CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, cash REAL NOT NULL, starting_cash REAL NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS positions (account_id TEXT NOT NULL, symbol TEXT NOT NULL, kind TEXT NOT NULL, qty REAL NOT NULL, avg_price REAL NOT NULL, opened_at INTEGER NOT NULL, meta TEXT, PRIMARY KEY (account_id, symbol));
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, account_id TEXT NOT NULL, symbol TEXT NOT NULL, kind TEXT NOT NULL, side TEXT NOT NULL, qty REAL NOT NULL, type TEXT NOT NULL, limit_price REAL, stop_price REAL, stop_loss REAL, take_profit REAL, status TEXT NOT NULL, fill_price REAL, filled_at INTEGER, note TEXT, context TEXT, meta TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS trades (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, account_id TEXT NOT NULL, symbol TEXT NOT NULL, kind TEXT NOT NULL, direction TEXT NOT NULL, qty REAL NOT NULL, entry_price REAL NOT NULL, exit_price REAL NOT NULL, entry_at INTEGER NOT NULL, exit_at INTEGER NOT NULL, pnl REAL NOT NULL, entry_context TEXT, exit_context TEXT, review TEXT);
CREATE TABLE IF NOT EXISTS equity (account_id TEXT NOT NULL, at INTEGER NOT NULL, value REAL NOT NULL, PRIMARY KEY (account_id, at));
CREATE TABLE IF NOT EXISTS lessons (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, trade_id TEXT, title TEXT NOT NULL, body TEXT NOT NULL, tag TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rules (tenant_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, reason TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, key));
CREATE TABLE IF NOT EXISTS backtests (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, strategy TEXT NOT NULL, symbol TEXT NOT NULL, params TEXT NOT NULL, summary TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS connectors (tenant_id TEXT NOT NULL, kind TEXT NOT NULL, secret TEXT NOT NULL, info TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, kind));
CREATE TABLE IF NOT EXISTS mcp_servers (tenant_id TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL, secret TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, name));
CREATE TABLE IF NOT EXISTS permissions (user_id TEXT NOT NULL, tenant_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, tenant_id, key));
CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT, actor TEXT NOT NULL, via TEXT, kind TEXT NOT NULL, action TEXT NOT NULL, detail TEXT, result TEXT, tab TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS activity_t ON activity (tenant_id, at);
CREATE TABLE IF NOT EXISTS dev_messages (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, tenant_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, meta TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS dev_chats (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, tenant_id TEXT NOT NULL, n INTEGER NOT NULL, name TEXT NOT NULL, session TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS charts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, symbol TEXT NOT NULL, interval TEXT NOT NULL, indicators TEXT, drawings TEXT, pos INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS charts_u ON charts (tenant_id, user_id, pos);
CREATE TABLE IF NOT EXISTS dev_folders (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, tenant_id TEXT NOT NULL, name TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0, collapsed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cash_ledger (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, account_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, symbol TEXT, qty REAL, price REAL, amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, balance REAL NOT NULL, order_id TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS ledger_acct ON cash_ledger (account_id, at);
CREATE INDEX IF NOT EXISTS orders_acct ON orders (account_id, status);
CREATE INDEX IF NOT EXISTS trades_acct ON trades (account_id, exit_at);
CREATE INDEX IF NOT EXISTS memories_t ON memories (tenant_id, created_at);
`;

export function openDb(file = config.db) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  // columns added after the first version
  for (const sql of ['ALTER TABLE users ADD COLUMN developer INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE dev_messages ADD COLUMN chat_id TEXT', "ALTER TABLE dev_chats ADD COLUMN status TEXT NOT NULL DEFAULT 'activo'", 'ALTER TABLE dev_chats ADD COLUMN folder_id TEXT', 'ALTER TABLE dev_chats ADD COLUMN pos INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE dev_folders ADD COLUMN parent TEXT', 'ALTER TABLE api_tokens ADD COLUMN approver INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE watchlist ADD COLUMN section TEXT', 'ALTER TABLE watchlist ADD COLUMN source TEXT', 'ALTER TABLE watchlist ADD COLUMN pos INTEGER', 'ALTER TABLE users ADD COLUMN theme TEXT', 'ALTER TABLE tenants ADD COLUMN brand TEXT', 'ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1', 'ALTER TABLE users ADD COLUMN totp_secret TEXT', 'ALTER TABLE users ADD COLUMN totp_pending TEXT', 'ALTER TABLE users ADD COLUMN totp_last_step INTEGER', 'ALTER TABLE sessions ADD COLUMN created_at INTEGER', 'ALTER TABLE sessions ADD COLUMN last_seen INTEGER', 'ALTER TABLE sessions ADD COLUMN ua TEXT', 'ALTER TABLE sessions ADD COLUMN ip TEXT', 'ALTER TABLE sessions ADD COLUMN how TEXT', 'ALTER TABLE login_codes ADD COLUMN purpose TEXT', 'ALTER TABLE login_codes ADD COLUMN sent_at INTEGER', 'ALTER TABLE api_tokens ADD COLUMN exp INTEGER', 'ALTER TABLE api_tokens ADD COLUMN client_id TEXT']) { try { db.exec(sql); } catch { /* already there */ } }
  // several brains per organization: notes and memories carry brain_id ('main' is the first one)
  if (!db.prepare('PRAGMA table_info(notes)').all().some((c) => c.name === 'brain_id')) {
    db.exec('BEGIN');
    try {
      db.exec(`CREATE TABLE notes_v2 (tenant_id TEXT NOT NULL, brain_id TEXT NOT NULL DEFAULT 'main', path TEXT NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, brain_id, path));
        INSERT INTO notes_v2 (tenant_id, brain_id, path, body, updated_at) SELECT tenant_id, 'main', path, body, updated_at FROM notes;
        DROP TABLE notes; ALTER TABLE notes_v2 RENAME TO notes;`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  try { db.exec("ALTER TABLE memories ADD COLUMN brain_id TEXT NOT NULL DEFAULT 'main'"); } catch { /* already there */ }
  const cache = new Map();
  const stmt = (sql) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  return {
    raw: db,
    all: (sql, ...p) => stmt(sql).all(...p),
    get: (sql, ...p) => stmt(sql).get(...p),
    run: (sql, ...p) => stmt(sql).run(...p),
    tx(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    close: () => db.close(),
  };
}

export const id = (prefix = '') => prefix + crypto.randomBytes(9).toString('base64url');
export const now = () => Date.now();
export const json = (v) => (v === undefined ? null : JSON.stringify(v));
export const parse = (s, d = null) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };

// AES-256-GCM for broker keys and MCP headers stored per tenant
const KEY = crypto.createHash('sha256').update(config.secretKey).digest();
export function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
export function unseal(s) {
  if (!s) return null;
  const b = Buffer.from(s, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}
