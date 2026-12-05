// MCP over Streamable HTTP, stateless, JSON responses. initialize, server/discover, ping,
// tools/list, tools/call, notifications. Every tools/call goes through app.run() — the same
// pipeline as REST and voice — so permissions and the audit log apply the same way.
import { toMcpTool, toMcpResult, SwarmError } from '@hiveflow/swarm-core';

export const SUPPORTED_VERSIONS = ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export async function handleRpc(app, msg, ctx) {
  const id = msg?.id ?? null;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request');
  const info = () => ({
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: app.info.name, version: app.info.version, title: app.info.title || app.info.name },
    instructions: app.instructions(ctx),
  });
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      return reply({ protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[1], ...info() });
    }
    case 'server/discover': return reply({ supportedVersions: SUPPORTED_VERSIONS, ...info() });
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: app.toolsFor(ctx).map(toMcpTool) });
    case 'tools/call': {
      const name = msg.params?.name;
      if (typeof name !== 'string') return fail(-32602, 'params.name is required');
      try {
        const out = await app.run(ctx, name, msg.params?.arguments ?? {});
        return reply(toMcpResult(out));
      } catch (e) {
        if (e instanceof SwarmError && e.code === 'unknown_tool') return fail(-32602, e.message);
        // tool errors are results, so the model can read them and adapt
        const text = e?.expose || e instanceof SwarmError ? e.message : 'internal error';
        return reply({ content: [{ type: 'text', text: `Error (${e?.code || 'error'}): ${text}` }], isError: true, structuredContent: { error: text, code: e?.code || 'error' } });
      }
    }
    default:
      if (msg.id === undefined || msg.method.startsWith('notifications/')) return null;
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}
