// Skills in the Agent Skills format (https://agentskills.io/specification) plus swarm.* metadata.
// A skill is a folder with SKILL.md (YAML frontmatter + Markdown) and optional scripts/, references/, assets/.
// Loading is progressive: name + description first, the body when activated, files when needed.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { validate as validateSchema, defineTool, SwarmError } from '@swarmprotocol/core';

export const SKILL_FILE = 'SKILL.md';
export const NAME_RE = /^(?!-)(?!.*--)[a-z0-9-]{1,64}(?<!-)$/;
export const SWARM_KINDS = ['instructions', 'brand', 'package', 'protocol', 'app'];
export const VISIBILITY = ['private', 'workspace', 'org', 'public'];
/** Where a skill is meant to be loaded. Apps may use their own targets; unknown ones only warn. */
export const APPLIES_TO = ['all', 'agents', 'voice', 'apps', 'build'];
const MAX_FILE_BYTES = 2_000_000;
const MAX_FILES = 200;
const TEXT_EXT = /\.(md|txt|json|ya?ml|csv|js|mjs|ts|py|sh|html|css|svg|xml|toml)$/i;

const META_SCHEMA = {
  type: 'object',
  additionalProperties: { type: 'string' },
  properties: {
    'swarm.kind': { type: 'string', enum: SWARM_KINDS },
    'swarm.visibility': { type: 'string', enum: VISIBILITY },
    'swarm.applies-to': { type: 'string', pattern: '^(all|[a-z-]+(,[a-z-]+)*)$' },
    'swarm.version': { type: 'string', pattern: '^[0-9]+\\.[0-9]+\\.[0-9]+([-+].*)?$' },
    'swarm.protocol': { type: 'string', pattern: '^0\\.[0-9]+$' },
    'swarm.always-loaded': { type: 'string', enum: ['true', 'false'] },
  },
};

/** Splits SKILL.md into frontmatter (object) and body (string). Throws on a missing or broken frontmatter. */
export function parseSkill(text) {
  const src = String(text ?? '').replace(/^﻿/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(src);
  if (!m) throw new SwarmError(400, 'invalid_skill', 'SKILL.md must start with YAML frontmatter between --- lines');
  let fm;
  try { fm = YAML.parse(m[1], { strict: true, uniqueKeys: true }) ?? {}; } catch (e) { throw new SwarmError(400, 'invalid_skill', `frontmatter is not valid YAML: ${e.message}`); }
  if (typeof fm !== 'object' || Array.isArray(fm)) throw new SwarmError(400, 'invalid_skill', 'frontmatter must be a mapping');
  return { frontmatter: fm, body: m[2] };
}

/** Renders a skill back to SKILL.md text. */
export function renderSkill({ frontmatter, body }) {
  return `---\n${YAML.stringify(frontmatter, { lineWidth: 0 }).trimEnd()}\n---\n\n${String(body || '').replace(/^\n+/, '')}`;
}

const estimateTokens = (s) => Math.ceil(String(s || '').length / 4);

/**
 * Checks a skill against the Agent Skills spec and the swarm.* extension.
 * @returns {{ ok: boolean, errors: string[], warnings: string[] }}
 */
export function validateSkill({ dirName, frontmatter: fm, body = '', files = [] }) {
  const errors = [];
  const warnings = [];
  const known = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools']);
  for (const k of Object.keys(fm || {})) if (!known.has(k)) warnings.push(`unknown frontmatter field "${k}" (put extensions in metadata)`);
  if (typeof fm?.name !== 'string' || !NAME_RE.test(fm.name)) errors.push('name: 1-64 chars, a-z 0-9 and hyphens, no leading/trailing or double hyphen');
  if (dirName !== undefined && fm?.name !== dirName) errors.push(`name "${fm?.name}" must match its folder "${dirName}"`);
  if (typeof fm?.description !== 'string' || !fm.description.trim()) errors.push('description: required');
  else if (fm.description.length > 1024) errors.push('description: max 1024 characters');
  if (fm?.compatibility !== undefined && (typeof fm.compatibility !== 'string' || fm.compatibility.length < 1 || fm.compatibility.length > 500)) errors.push('compatibility: 1-500 characters');
  if (fm?.license !== undefined && typeof fm.license !== 'string') errors.push('license: must be a string');
  if (fm?.['allowed-tools'] !== undefined && typeof fm['allowed-tools'] !== 'string') errors.push('allowed-tools: space-separated string');
  if (fm?.metadata !== undefined) {
    if (typeof fm.metadata !== 'object' || Array.isArray(fm.metadata) || fm.metadata === null) errors.push('metadata: must be a map of strings');
    else for (const e of validateSchema(META_SCHEMA, fm.metadata, 'metadata')) errors.push(e);
    const applies = fm.metadata?.['swarm.applies-to'];
    if (typeof applies === 'string') for (const a of applies.split(',')) if (!APPLIES_TO.includes(a)) warnings.push(`metadata.swarm.applies-to: unknown target "${a}"`);
  }
  const lines = String(body).split('\n').length;
  if (lines > 500) warnings.push(`body has ${lines} lines; keep SKILL.md under 500 and move details to references/`);
  if (estimateTokens(body) > 5000) warnings.push(`body is ~${estimateTokens(body)} tokens; recommended under 5000`);
  for (const f of files) {
    if (f.split('/').length > 2) warnings.push(`file "${f}" is more than one level deep`);
    if (f.includes('..') || path.isAbsolute(f)) errors.push(`file "${f}" escapes the skill folder`);
  }
  // relative links in the body should point to files that exist
  for (const [, link] of String(body).matchAll(/\]\((?!https?:|#|mailto:)([^)\s]+)\)/g)) {
    const clean = link.split('#')[0];
    if (clean && files.length && !files.includes(clean)) warnings.push(`link to missing file "${clean}"`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

function listFiles(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) continue; // never follow links out of the folder
    if (ent.isDirectory()) listFiles(full, base, out);
    else if (ent.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
    if (out.length > MAX_FILES) throw new SwarmError(400, 'too_many_files', `a skill may have at most ${MAX_FILES} files`);
  }
  return out;
}

/** Loads one skill folder. */
export function loadSkillDir(dir) {
  const text = fs.readFileSync(path.join(dir, SKILL_FILE), 'utf8');
  const { frontmatter, body } = parseSkill(text);
  const files = listFiles(dir).filter((f) => f !== SKILL_FILE);
  const check = validateSkill({ dirName: path.basename(dir), frontmatter, body, files });
  return makeSkill({ frontmatter, body, files, dir, check, source: 'dir' });
}

function makeSkill({ frontmatter, body, files, dir = null, bundle = null, check, source }) {
  const md = frontmatter.metadata || {};
  return {
    name: frontmatter.name,
    description: frontmatter.description,
    frontmatter,
    body,
    files,
    dir,
    bundle, // { path: content } when imported from a bundle
    kind: md['swarm.kind'] || 'instructions',
    visibility: md['swarm.visibility'] || 'org',
    appliesTo: (md['swarm.applies-to'] || 'all').split(','),
    alwaysLoaded: md['swarm.always-loaded'] === 'true',
    version: md['swarm.version'] || null,
    tokens: estimateTokens(body),
    check,
    source,
  };
}

/**
 * The set of skills an app (or a person) has. Visibility follows the brain rule: private skills are
 * only seen by their owner, workspace ones by the workspace, org and public by everyone in the org.
 */
export class SkillLibrary {
  constructor({ strict = true } = {}) { this.skills = new Map(); this.strict = strict; }

  add(skill, { owner = null, workspaceId = null } = {}) {
    if (this.strict && !skill.check.ok) throw new SwarmError(400, 'invalid_skill', `skill "${skill.name}": ${skill.check.errors.join('; ')}`);
    this.skills.set(skill.name, { ...skill, owner, workspaceId });
    return this;
  }
  /** Loads every folder under root that has a SKILL.md (one level, or nested skills/ folders). */
  loadAll(root, opts) {
    const found = [];
    const walk = (dir, depth) => {
      if (depth > 3 || !fs.existsSync(dir)) return;
      if (fs.existsSync(path.join(dir, SKILL_FILE))) { found.push(dir); return; }
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) if (ent.isDirectory() && !ent.name.startsWith('.') && ent.name !== 'node_modules') walk(path.join(dir, ent.name), depth + 1);
    };
    walk(root, 0);
    const problems = [];
    for (const d of found) {
      try { this.add(loadSkillDir(d), opts); } catch (e) { problems.push({ dir: d, error: e.message }); }
    }
    return { loaded: found.length - problems.length, problems };
  }

  visible(ctx = {}, s) {
    if (s.visibility === 'private') return !s.owner || s.owner === ctx.userId;
    if (s.visibility === 'workspace') return !s.workspaceId || s.workspaceId === ctx.workspaceId;
    return true;
  }
  /** Level 1 of progressive loading: what each skill is and when to use it. */
  catalog(ctx = {}, { appliesTo } = {}) {
    return [...this.skills.values()]
      .filter((s) => this.visible(ctx, s))
      .filter((s) => !appliesTo || s.appliesTo.includes('all') || s.appliesTo.includes(appliesTo))
      .map((s) => ({ name: s.name, description: s.description, kind: s.kind, alwaysLoaded: s.alwaysLoaded, tokens: s.tokens, files: s.files }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  get(ctx, name) {
    const s = this.skills.get(name);
    if (!s || !this.visible(ctx, s)) throw new SwarmError(404, 'skill_not_found', `no skill named "${name}"`);
    return s;
  }
  /** Level 2 (body) or level 3 (a file). Paths are confined to the skill folder. */
  read(ctx, name, file) {
    const s = this.get(ctx, name);
    if (!file || file === SKILL_FILE) return { name: s.name, file: SKILL_FILE, content: renderSkill(s), files: s.files };
    const clean = path.posix.normalize(String(file)).replace(/^\/+/, '');
    if (clean.startsWith('..') || !s.files.includes(clean)) throw new SwarmError(404, 'file_not_found', `"${file}" is not a file of skill "${name}"`);
    if (s.bundle) return { name: s.name, file: clean, content: s.bundle[clean] };
    const full = path.resolve(s.dir, clean);
    if (!full.startsWith(path.resolve(s.dir) + path.sep)) throw new SwarmError(400, 'bad_path', 'path escapes the skill');
    const st = fs.statSync(full);
    if (st.size > MAX_FILE_BYTES) throw new SwarmError(413, 'file_too_big', 'file too big to read through a tool');
    if (!TEXT_EXT.test(clean)) return { name: s.name, file: clean, binary: true, bytes: st.size };
    return { name: s.name, file: clean, content: fs.readFileSync(full, 'utf8') };
  }
  /** Text for a system prompt: the catalog, plus the full body of always-loaded skills. */
  contextFor(ctx = {}, { appliesTo } = {}) {
    const cat = this.catalog(ctx, { appliesTo });
    if (!cat.length) return '';
    const lines = cat.map((s) => `- ${s.name}: ${s.description}`);
    const always = cat.filter((s) => s.alwaysLoaded).map((s) => `\n## Skill ${s.name}\n${this.get(ctx, s.name).body.trim()}`);
    return `Skills available (read one with skill_read when it applies):\n${lines.join('\n')}${always.join('\n')}`;
  }
  /** A portable bundle: { 'name/SKILL.md': text, 'name/references/x.md': text }. */
  export(ctx, name) {
    const s = this.get(ctx, name);
    const out = { [`${s.name}/${SKILL_FILE}`]: renderSkill(s) };
    for (const f of s.files) {
      const r = this.read(ctx, name, f);
      if (r.content !== undefined) out[`${s.name}/${f}`] = r.content;
    }
    return out;
  }
  /** Imports a bundle produced by export() (or any { path: text } map with one skill). */
  import(bundle, opts) {
    const entries = Object.entries(bundle || {});
    const skillPath = entries.map(([p]) => p).find((p) => p.endsWith(`/${SKILL_FILE}`) && p.split('/').length === 2);
    if (!skillPath) throw new SwarmError(400, 'invalid_bundle', 'bundle must contain <name>/SKILL.md');
    const dirName = skillPath.split('/')[0];
    const files = {};
    for (const [p, content] of entries) {
      if (p === skillPath) continue;
      const rel = path.posix.normalize(p).split('/').slice(1).join('/');
      if (!p.startsWith(`${dirName}/`) || rel.startsWith('..') || !rel) throw new SwarmError(400, 'invalid_bundle', `bad path in bundle: ${p}`);
      if (typeof content !== 'string' || content.length > MAX_FILE_BYTES) throw new SwarmError(400, 'invalid_bundle', `bad content for ${p}`);
      files[rel] = content;
    }
    if (Object.keys(files).length > MAX_FILES) throw new SwarmError(400, 'too_many_files', 'too many files');
    const { frontmatter, body } = parseSkill(bundle[skillPath]);
    const check = validateSkill({ dirName, frontmatter, body, files: Object.keys(files) });
    const skill = makeSkill({ frontmatter, body, files: Object.keys(files), bundle: files, check, source: 'bundle' });
    this.add(skill, opts);
    return { name: skill.name, warnings: check.warnings };
  }
  /** Writes a skill to disk as a folder. */
  writeTo(ctx, name, root) {
    const bundle = this.export(ctx, name);
    for (const [p, content] of Object.entries(bundle)) {
      const full = path.join(root, p);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
    return path.join(root, name);
  }

  /** The MCP tools: list (level 1) and read (levels 2 and 3). Read-only. */
  tools() {
    return [
      defineTool({
        name: 'skills_list', readOnly: true, instant: true, label: 'List skills',
        description: 'List the skills available here: name, description and kind. Read one with skill_read before doing a task it describes.',
        input: { type: 'object', properties: { appliesTo: { type: 'string', enum: APPLIES_TO } }, additionalProperties: false },
        handler: (ctx, a) => this.catalog(ctx, a),
      }),
      defineTool({
        name: 'skill_read', readOnly: true, instant: true, label: 'Read a skill',
        description: 'Read a skill: without file, its SKILL.md; with file, one of its references/, assets/ or scripts/ files.',
        input: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, file: { type: 'string' } }, additionalProperties: false },
        handler: (ctx, a) => this.read(ctx, a.name, a.file),
      }),
    ];
  }
}
