// WebMCP bridge (optional). Registers the app's Swarm tools with the browser's model context
// (document.modelContext, W3C WebML Community Group draft), so in-browser agents can call them.
//
// Swarm does not depend on WebMCP: without it, agents use MCP on the server and the voice uses its
// own channel. With it, every call still runs through the server's pipeline — validation, never by
// voice, permissions (the card appears on this page), the tool, the audit log — because each tool's
// `execute` posts to /api/tools/<name> as an agent. Nothing is granted by registering a tool.

/** Tools an agent must never get: deciding approvals and loosening permissions belong to the person. */
export const WEBMCP_HIDDEN = Object.freeze(['approval_decide', 'permission_set', 'approvals_pending']);
const UI_TOOLS = { ui_state: 'state', ui_open: 'open', ui_set: 'set', ui_click: 'click', ui_scroll: 'scroll', ui_highlight: 'highlight', ui_notify: 'notify' };
const RISKY_TAGS = ['delete', 'credentials', 'billing'];

/** The browser's model context, or null. Falls back to the older navigator.modelContext. */
export function webMcpContext(doc = globalThis.document, nav = globalThis.navigator) {
  return doc?.modelContext || nav?.modelContext || null;
}

/** WebMCP annotations from Swarm's level and tags. */
export function webMcpAnnotations(op) {
  const level = op['x-swarm-level'] || 'write';
  const tags = op['x-swarm-tags'] || [];
  return {
    readOnlyHint: level === 'free',
    consequentialHint: level === 'sensitive' || level === 'critical' || tags.some((t) => RISKY_TAGS.includes(t)),
  };
}

async function postTool(base, name, input, signal, agentName) {
  const r = await fetch(`${base}/api/tools/${encodeURIComponent(name)}`, {
    method: 'POST',
    credentials: 'same-origin',
    signal,
    headers: { 'content-type': 'application/json', 'x-swarm': '1', 'swarm-actor': 'agent', 'swarm-agent': agentName },
    body: JSON.stringify(input ?? {}),
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  // Errors are returned, not thrown: browsers hide a thrown error's message from the agent
  // ("Tool execution failed"), and the agent needs to know it was a denial, not a bug.
  if (!r.ok) return { isError: true, error: data?.error || text || `HTTP ${r.status}`, code: data?.code || `http_${r.status}`, status: r.status };
  return data;
}

/**
 * @param {object} [o]
 * @param {'auto'|'on'|'off'} [o.mode] auto (default): register when the browser supports WebMCP; on: throw if it does not; off: do nothing
 * @param {string} [o.base] app origin prefix for /api (default same origin)
 * @param {object} [o.ui] createUi() result: UI verbs then run on this page instead of through the server relay
 * @param {(name:string, op:object) => boolean} [o.include] filter; default: every tool except WEBMCP_HIDDEN
 * @param {string[]} [o.exclude] extra tool names to keep out
 * @param {string[]} [o.exposedTo] origins of frames that may see the tools (default: same origin only)
 * @param {string} [o.agentName] recorded as the agent in the audit log (default 'webmcp')
 * @param {object} [o.modelContext] for tests or polyfills
 * @returns {Promise<{ registered: string[], reason: 'ok'|'off'|'unsupported', close: () => void }>}
 */
export async function exposeWebMcp(o = {}) {
  const mode = o.mode ?? 'auto';
  const none = (reason) => ({ registered: [], reason, close() {} });
  if (mode === 'off' || mode === false) return none('off');
  const mc = o.modelContext || webMcpContext();
  if (!mc?.registerTool) {
    if (mode === 'on' || mode === true) throw new Error('WebMCP is not available in this browser');
    return none('unsupported');
  }
  const base = o.base || '';
  const agentName = o.agentName || 'webmcp';
  const spec = await (await fetch(`${base}/api/openapi.json`, { credentials: 'same-origin' })).json();
  const exclude = new Set([...WEBMCP_HIDDEN, ...(o.exclude || [])]);
  const ac = new AbortController();
  const registered = [];
  for (const [path, item] of Object.entries(spec.paths || {})) {
    const op = item.post;
    const name = op?.operationId || path.split('/').pop();
    if (!op || exclude.has(name) || (o.include && !o.include(name, op))) continue;
    const verb = UI_TOOLS[name];
    const tool = {
      name,
      title: op.summary || name,
      description: op.description || op.summary || name,
      inputSchema: op.requestBody?.content?.['application/json']?.schema || { type: 'object', properties: {} },
      annotations: webMcpAnnotations(op),
      execute: verb && o.ui
        // on this page: same rules as the server relay (never-touch controls, sensitive ones ask first)
        ? async (input) => { const r = await o.ui.perform(verb, input || {}, 'agent'); return r?.error ? { isError: true, ...r } : r; }
        : (input, opts) => postTool(base, name, input, opts?.signal, agentName).catch((e) => ({ isError: true, error: String(e?.message || e), code: e?.name === 'AbortError' ? 'aborted' : 'network_error' })),
    };
    try {
      await mc.registerTool(tool, { signal: ac.signal, ...(o.exposedTo ? { exposedTo: o.exposedTo } : {}) });
      registered.push(name);
    } catch (e) {
      if (e?.name === 'InvalidStateError') continue; // already registered by this page
      throw e;
    }
  }
  return {
    registered,
    reason: 'ok',
    close() { ac.abort(); for (const n of registered) try { mc.unregisterTool?.(n); } catch { /* signal already removed it */ } },
  };
}
