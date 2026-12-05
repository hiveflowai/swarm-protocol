#!/usr/bin/env node
// Runs Investal v2 locally: http://127.0.0.1:7821 (sign in with any e-mail; dev login).
// Voice: VAPI_PUBLIC_KEY, ELEVENLABS_API_KEY + ELEVENLABS_AGENT_ID, OPENAI_API_KEY (Realtime).
// Model: ANTHROPIC_API_KEY (Claude) or OPENAI_API_KEY (GPT), or the local Claude CLI; pick it in Ajustes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInvestal, listen } from '../src/app.js';
import { createLLM } from '@hiveflow/swarm-llm';

const home = process.env.INVESTAL_HOME || path.join(os.homedir(), '.investal-v2');
fs.mkdirSync(home, { recursive: true, mode: 0o700 });
const fileKey = (p) => { try { return fs.readFileSync(p, 'utf8').trim() || null; } catch { return null; } };
const vapiKey = process.env.VAPI_PUBLIC_KEY || (() => { try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.panal', 'vapi.json'), 'utf8')).publicKey; } catch { return null; } })();
const voice = {};
if (vapiKey) voice.vapi = { publicKey: vapiKey, assistant: { voice: { provider: 'cartesia', voiceId: '5c5ad5e7-1020-476b-8b91-fdcbe9cc313c', model: 'sonic-3', language: 'es' } } };
const xi = process.env.ELEVENLABS_API_KEY || fileKey(path.join(os.homedir(), '.panal', 'elevenlabs.key'));
if (xi && process.env.ELEVENLABS_AGENT_ID) voice.elevenlabs = { apiKey: xi, agentId: process.env.ELEVENLABS_AGENT_ID };
if (process.env.OPENAI_API_KEY) voice.openai = { apiKey: process.env.OPENAI_API_KEY };
voice.browser = {};

const llm = process.env.ANTHROPIC_API_KEY ? createLLM({ provider: 'anthropic' }) : process.env.OPENAI_API_KEY ? createLLM({ provider: 'openai' }) : createLLM({ provider: 'claude-cli' });
const port = Number(process.env.PORT || 7821);
const app = createInvestal({ dbFile: path.join(home, 'investal.db'), dataDir: home, llm, voice, devLogin: process.env.INVESTAL_DEV_LOGIN !== '0', publicUrl: process.env.PUBLIC_URL, allowedHosts: ['127.0.0.1', 'localhost', ...(process.env.PUBLIC_URL ? [new URL(process.env.PUBLIC_URL).hostname] : [])] });
await listen(app, { port });
console.log(`Investal v2 on http://127.0.0.1:${port}  ·  model: ${llm.id}  ·  voice: ${Object.keys(voice).join(', ')}`);
