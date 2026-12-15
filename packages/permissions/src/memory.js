// In-memory store for permissions and the audit log. For tests and single-process demos.
export class MemoryStore {
  constructor() { this.values = new Map(); this.audit = new Map(); }
  #k(u, t, key) { return `${t ?? '-'}\u0000${u}\u0000${key}`; }
  getValue(userId, tenantId, key) { return this.values.get(this.#k(userId, tenantId, key))?.value || null; }
  setValue(userId, tenantId, key, value) { this.values.set(this.#k(userId, tenantId, key), { key, value, updatedAt: Date.now() }); }
  listValues(userId, tenantId) {
    const prefix = `${tenantId ?? '-'}\u0000${userId}\u0000`;
    return [...this.values.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
  }
  #chain(t) { const k = t ?? '-'; if (!this.audit.has(k)) this.audit.set(k, []); return this.audit.get(k); }
  auditLast(tenantId) { const c = this.#chain(tenantId); return c[c.length - 1] || null; }
  /** Appends only if the entry follows the last one; false when another writer took that seq. */
  auditAppend(entry) {
    const c = this.#chain(entry.tenantId);
    if (entry.seq !== (c[c.length - 1]?.seq || 0) + 1) return false;
    c.push(structuredClone(entry));
    return true;
  }
  auditList(tenantId, { limit = 100, beforeSeq } = {}) {
    const c = this.#chain(tenantId).filter((e) => !beforeSeq || e.seq < beforeSeq);
    return c.slice(-Math.min(limit, 1000)).reverse().map((e) => structuredClone(e));
  }
  *auditAll(tenantId) { for (const e of this.#chain(tenantId)) yield e; }
}
