// SQLite store (node:sqlite) for permissions and the audit log.
import { DatabaseSync } from 'node:sqlite';

export class SqliteStore {
  /** @param {string|DatabaseSync} db a path (':memory:' works) or an open DatabaseSync */
  constructor(db = ':memory:') {
    this.db = typeof db === 'string' ? new DatabaseSync(db) : db;
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS swarm_permissions (
        tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (tenant_id, user_id, key));
      CREATE TABLE IF NOT EXISTS swarm_audit (
        tenant_id TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, json TEXT NOT NULL, hash TEXT NOT NULL,
        PRIMARY KEY (tenant_id, seq));
    `);
    this.q = {
      get: this.db.prepare('SELECT value FROM swarm_permissions WHERE tenant_id = ? AND user_id = ? AND key = ?'),
      set: this.db.prepare('INSERT INTO swarm_permissions (tenant_id, user_id, key, value, updated_at) VALUES (?,?,?,?,?) ON CONFLICT (tenant_id, user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'),
      list: this.db.prepare('SELECT key, value, updated_at AS updatedAt FROM swarm_permissions WHERE tenant_id = ? AND user_id = ?'),
      last: this.db.prepare('SELECT json FROM swarm_audit WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1'),
      append: this.db.prepare('INSERT INTO swarm_audit (tenant_id, seq, at, json, hash) VALUES (?,?,?,?,?)'),
      page: this.db.prepare('SELECT json FROM swarm_audit WHERE tenant_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?'),
      all: this.db.prepare('SELECT json FROM swarm_audit WHERE tenant_id = ? ORDER BY seq ASC'),
    };
  }
  #t(t) { return t ?? '-'; }
  getValue(userId, tenantId, key) { return this.q.get.get(this.#t(tenantId), userId, key)?.value || null; }
  setValue(userId, tenantId, key, value) { this.q.set.run(this.#t(tenantId), userId, key, value, Date.now()); }
  listValues(userId, tenantId) { return this.q.list.all(this.#t(tenantId), userId).map((r) => ({ ...r })); }
  auditLast(tenantId) { const r = this.q.last.get(this.#t(tenantId)); return r ? JSON.parse(r.json) : null; }
  auditAppend(e) { this.q.append.run(this.#t(e.tenantId), e.seq, e.at, JSON.stringify(e), e.hash); }
  auditList(tenantId, { limit = 100, beforeSeq } = {}) {
    return this.q.page.all(this.#t(tenantId), beforeSeq || Number.MAX_SAFE_INTEGER, Math.min(limit, 1000)).map((r) => JSON.parse(r.json));
  }
  *auditAll(tenantId) { for (const r of this.q.all.iterate(this.#t(tenantId))) yield JSON.parse(r.json); }
  close() { this.db.close(); }
}
