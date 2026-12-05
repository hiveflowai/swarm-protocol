// The brain: markdown notes for an organization. Org notes are shared; private notes belong to one
// person (their personal brain, connected). Notes link with [[wikilinks]]; the brain keeps backlinks
// and a simple ranked search. Storage is pluggable: memory, a folder of .md files, or your database.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { SwarmError, defineTool } from '@hiveflow/swarm-core';

const SLUG_RE = /^[a-z0-9][a-z0-9/_-]{0,119}$/;
export const slugify = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9/_-]+/g, '-').replace(/-+/g, '-').replace(/^[-/]+|[-/]+$/g, '').slice(0, 120);
const WIKI_RE = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

export function parseNote(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(String(text));
  if (!m) return { meta: {}, body: String(text) };
  let meta = {};
  try { meta = YAML.parse(m[1]) || {}; } catch { meta = {}; }
  return { meta: typeof meta === 'object' && !Array.isArray(meta) ? meta : {}, body: m[2] };
}
export function renderNote({ meta = {}, body = '' }) {
  const clean = Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined && v !== null));
  return Object.keys(clean).length ? `---\n${YAML.stringify(clean).trimEnd()}\n---\n\n${body.replace(/^\n+/, '')}` : body;
}
export const linksOf = (body) => [...new Set([...String(body).matchAll(WIKI_RE)].map((m) => slugify(m[1].trim())).filter(Boolean))];

export class MemoryNotes {
  constructor() { this.m = new Map(); }
  key(t, s) { return `${t ?? '-'}\u0000${s}`; }
  get(t, s) { return this.m.get(this.key(t, s)) || null; }
  put(t, s, text) { this.m.set(this.key(t, s), text); }
  del(t, s) { return this.m.delete(this.key(t, s)); }
  list(t) { const p = `${t ?? '-'}\u0000`; return [...this.m.keys()].filter((k) => k.startsWith(p)).map((k) => k.slice(p.length)); }
}
/** Notes as files: <root>/<tenant>/<slug>.md — the format people already keep in Obsidian or git. */
export class FolderNotes {
  constructor(root) { this.root = root; }
  file(t, s) {
    const full = path.resolve(this.root, String(t ?? '_'), `${s}.md`);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new SwarmError(400, 'bad_slug', 'bad note name');
    return full;
  }
  get(t, s) { try { return fs.readFileSync(this.file(t, s), 'utf8'); } catch { return null; } }
  put(t, s, text) { const f = this.file(t, s); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
  del(t, s) { try { fs.unlinkSync(this.file(t, s)); return true; } catch { return false; } }
  list(t) {
    const dir = path.resolve(this.root, String(t ?? '_'));
    const out = [];
    const walk = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name.startsWith('.')) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.md')) out.push(path.relative(dir, p).slice(0, -3).split(path.sep).join('/')); } };
    walk(dir);
    return out;
  }
}

export class Brain {
  constructor({ store = new MemoryNotes(), maxBytes = 200_000 } = {}) { this.store = store; this.maxBytes = maxBytes; }

  #load(ctx, slug) {
    const text = this.store.get(ctx.tenantId, slug);
    if (text === null) return null;
    const { meta, body } = parseNote(text);
    return { slug, title: meta.title || slug.split('/').pop(), visibility: meta.visibility || 'org', owner: meta.owner || null, tags: [].concat(meta.tags || []), updatedAt: meta.updated || null, meta, body, links: linksOf(body) };
  }
  #visible(ctx, n) { return n && (n.visibility !== 'private' || n.owner === ctx.userId); }
  #all(ctx) { return this.store.list(ctx.tenantId).map((s) => this.#load(ctx, s)).filter((n) => this.#visible(ctx, n)); }

  read(ctx, slug) {
    const n = this.#load(ctx, slugify(slug));
    if (!this.#visible(ctx, n)) throw new SwarmError(404, 'note_not_found', `no note "${slug}"`);
    return { ...n, backlinks: this.backlinks(ctx, n.slug) };
  }
  write(ctx, { slug, title, body = '', tags, visibility, append = false }) {
    const s = slugify(slug || title);
    if (!SLUG_RE.test(s)) throw new SwarmError(400, 'bad_slug', 'give a title or a slug (letters, numbers, - _ /)');
    const prev = this.#load(ctx, s);
    if (prev && !this.#visible(ctx, prev)) throw new SwarmError(404, 'note_not_found', `no note "${s}"`);
    if (prev && prev.visibility === 'private' && visibility && visibility !== 'private' && prev.owner !== ctx.userId) throw new SwarmError(403, 'not_owner', 'only the owner changes who sees a private note');
    const vis = visibility || prev?.visibility || 'org';
    if (!['private', 'org'].includes(vis)) throw new SwarmError(400, 'bad_visibility', 'visibility is private or org');
    const text = append && prev ? `${prev.body.replace(/\s+$/, '')}\n\n${body}` : body;
    if (Buffer.byteLength(text) > this.maxBytes) throw new SwarmError(413, 'note_too_big', 'note too big');
    const meta = { ...(prev?.meta || {}), title: title || prev?.title || s, visibility: vis, owner: vis === 'private' ? (prev?.owner || ctx.userId) : (prev?.owner || ctx.userId), tags: tags ?? prev?.tags, updated: new Date().toISOString(), by: ctx.actor && ctx.actor !== 'user' ? ctx.actor : undefined };
    if (Array.isArray(meta.tags) && !meta.tags.length) delete meta.tags;
    this.store.put(ctx.tenantId, s, renderNote({ meta, body: text }));
    return { slug: s, created: !prev, links: linksOf(text) };
  }
  delete(ctx, slug) {
    const n = this.#load(ctx, slugify(slug));
    if (!this.#visible(ctx, n)) throw new SwarmError(404, 'note_not_found', `no note "${slug}"`);
    if (n.visibility === 'private' && n.owner !== ctx.userId) throw new SwarmError(403, 'not_owner', 'not your note');
    this.store.del(ctx.tenantId, n.slug);
    return { ok: true, slug: n.slug };
  }
  backlinks(ctx, slug) { return this.#all(ctx).filter((n) => n.links.includes(slug)).map((n) => ({ slug: n.slug, title: n.title })); }
  list(ctx, { tag, prefix } = {}) {
    return this.#all(ctx).filter((n) => (!tag || n.tags.includes(tag)) && (!prefix || n.slug.startsWith(prefix)))
      .map((n) => ({ slug: n.slug, title: n.title, tags: n.tags, visibility: n.visibility, updatedAt: n.updatedAt }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }
  search(ctx, q, { limit = 10 } = {}) {
    const words = slugify(q).split(/[-/]+/).filter((w) => w.length > 1);
    if (!words.length) return [];
    const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    return this.#all(ctx).map((n) => {
      const title = norm(n.title); const body = norm(n.body); const tags = n.tags.map(norm);
      let score = 0;
      for (const w of words) score += (title.includes(w) ? 5 : 0) + (tags.some((t) => t.includes(w)) ? 3 : 0) + Math.min(5, body.split(w).length - 1);
      const i = body.indexOf(words[0]);
      return { slug: n.slug, title: n.title, score, snippet: n.body.slice(Math.max(0, i - 60), Math.max(0, i - 60) + 200).replace(/\s+/g, ' ').trim() };
    }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  }
  /** Nodes and edges for a graph view. */
  graph(ctx) {
    const notes = this.#all(ctx);
    const ids = new Set(notes.map((n) => n.slug));
    return { nodes: notes.map((n) => ({ id: n.slug, title: n.title, tags: n.tags })), edges: notes.flatMap((n) => n.links.filter((l) => ids.has(l)).map((l) => ({ from: n.slug, to: l }))) };
  }
  /** Context for a model: the notes that match the question, cut to a budget. */
  contextFor(ctx, q, { maxChars = 6000 } = {}) {
    let out = '';
    for (const hit of this.search(ctx, q, { limit: 5 })) {
      const n = this.read(ctx, hit.slug);
      const part = `\n## ${n.title} [[${n.slug}]]\n${n.body.trim()}\n`;
      if (out.length + part.length > maxChars) break;
      out += part;
    }
    return out ? `Notes from the brain:${out}` : '';
  }

  tools() {
    const slug = { type: 'string', description: 'note name, e.g. clientes/acme' };
    return [
      defineTool({ name: 'brain_search', readOnly: true, instant: true, label: 'Buscar en el cerebro', description: 'Search the organization brain (and the user\'s private notes). Returns titles, slugs and snippets.', input: { type: 'object', required: ['q'], properties: { q: { type: 'string', minLength: 1 }, limit: { type: 'integer', minimum: 1, maximum: 30 } }, additionalProperties: false }, handler: (ctx, a) => this.search(ctx, a.q, a) }),
      defineTool({ name: 'brain_read', readOnly: true, instant: true, label: 'Leer una nota', description: 'Read a note with its links and backlinks.', input: { type: 'object', required: ['slug'], properties: { slug }, additionalProperties: false }, handler: (ctx, a) => this.read(ctx, a.slug) }),
      defineTool({ name: 'brain_list', readOnly: true, instant: true, label: 'Listar notas', description: 'List notes, optionally by tag or folder prefix.', input: { type: 'object', properties: { tag: { type: 'string' }, prefix: { type: 'string' } }, additionalProperties: false }, handler: (ctx, a) => this.list(ctx, a) }),
      defineTool({ name: 'brain_write', level: 'write', label: 'Escribir una nota', description: 'Create or update a note in markdown. Link other notes with [[name]]. visibility: org (everyone in the organization) or private (only this user). append adds to the end.', input: { type: 'object', properties: { slug, title: { type: 'string', maxLength: 200 }, body: { type: 'string', maxLength: 200000 }, tags: { type: 'array', items: { type: 'string' }, maxItems: 20 }, visibility: { type: 'string', enum: ['org', 'private'] }, append: { type: 'boolean' } }, additionalProperties: false }, summarize: (a) => `Nota ${a.slug || a.title}${a.append ? ' (agregar)' : ''}`, handler: (ctx, a) => this.write(ctx, a) }),
      defineTool({ name: 'brain_delete', level: 'sensitive', tags: ['delete'], label: 'Borrar una nota', description: 'Delete a note.', input: { type: 'object', required: ['slug'], properties: { slug }, additionalProperties: false }, handler: (ctx, a) => this.delete(ctx, a.slug) }),
    ];
  }
}

/** Plugin for createSwarmApp: adds the brain tools and marks the manifest. */
export function brainPlugin(brain = new Brain()) {
  return { name: 'brain', brain, tools: () => brain.tools(), instructions: () => 'This app has a brain: search it with brain_search before answering questions about the organization, and save what should be remembered with brain_write.' };
}
