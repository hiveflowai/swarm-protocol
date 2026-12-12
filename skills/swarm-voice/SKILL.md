---
name: swarm-voice
description: Voice in Swarm Protocol — pick Vapi, ElevenLabs, OpenAI Realtime or the free browser voice with one setting; the server mints short-lived credentials and meters minutes, the browser runs the call and every tool through the app's permissions. Use it when adding voice to an app, choosing a provider, or writing the voice's behaviour.
license: Apache-2.0
metadata:
  swarm.kind: protocol
  swarm.version: "0.1.0"
  swarm.protocol: "0.1"
  swarm.applies-to: all
---

# Voice

## Choose a provider

| Provider | Needs (server) | Tool results | Notes |
|---|---|---|---|
| `vapi` | public key | sent back as context | Client tools cannot return values; results are injected as a system message |
| `elevenlabs` | API key + agent id | returned to the agent | Tools must also exist on the agent with the same names and "wait for response" |
| `openai` | API key | returned (`function_call_output`) | WebRTC, model `gpt-realtime-2.1`, ephemeral client secret |
| `browser` | nothing | spoken | Web Speech API; local commands, or an LLM agent at `agentUrl` |
| `hiveflow` | a Hiveflow API key | sent back as context | Optional. Hiveflow creates the Vapi call (your tools as client tools) and bills the minutes; no Vapi account needed. The browser only gets the room and joins it with `vapi.reconnect()`: no Vapi key reaches the page |

Under a strict CSP (a browser extension, or a page without `unsafe-eval`), Vapi's Daily engine can't be downloaded and evaluated: serve Daily's `call-machine-object-bundle.js` and `audio-processor-bundle.js` (same version as `@daily-co/daily-js`) from your own origin and pass `dailyConfig: { avoidEval: true, bundlePathOverride: '/vendor/daily/' }`.

Every provider is optional and replaceable: with your own keys you need nothing from Hiveflow, and with no keys the browser voice is free.

```js
import { voicePlugin, VoiceMeter } from '@swarmprotocol/voice';
createSwarmApp({ …, plugins: [voicePlugin({
  providers: { vapi: { publicKey }, openai: { apiKey: process.env.OPENAI_API_KEY } },
  default: 'vapi',
  meter: new VoiceMeter({ creditsPerMinute: 0.15, budget: (ctx) => plan(ctx).voiceCredits }),
  enabled: (ctx) => org(ctx).voiceOn,          // admin console switch
})] });
```

Keys stay on the server. `POST /swarm/voice/session` returns only what the browser needs (a public key, a conversation token, an ephemeral secret).

## In the page

```js
import { createVoice } from '@swarmprotocol/voice/browser';
import Vapi from '@vapi-ai/web';
import { Conversation } from '@elevenlabs/client';
const voice = createVoice({ ui: swarm.ui, sdk: { vapi: Vapi, elevenlabs: Conversation }, onState: show });
await voice.start('vapi');      // or 'elevenlabs', 'openai', 'browser'
```

`ui_*` verbs run directly on the page (instant). Other tools go to `/api/tools/<name>` as actor `voice`, so permissions and never-by-voice apply. Tools slower than 6 s answer "working on it" and report a RESULT later.

Every text the voice hears or says is English by default. Localize it: `createVoice({ strings })` (merged over `DEFAULT_VOICE_STRINGS`) in the page, and `voicePlugin({ language: 'es-MX' })` on the server so the voice speaks that language. `extraPrompt` adds to the voice prompt; `prompt` replaces it.

## How the voice behaves

- Short: one or two sentences.
- Never by voice: delete, credentials, billing. It says it must be done on screen.
- A delicate action shows a card: "I'm asking for permission on your screen", then waits.
- Messages arrive while it talks: **RESULT** (a tool finished), **PROGRESS** (an agent is working), **ANSWER** (an agent replied), **PERMISSION** (a card is waiting). They are queued while the voice speaks and told in order after the sentence ends.

## Minutes

The browser reports elapsed seconds every 15 s and at the end; the server never accepts more than wall-clock time. When the budget runs out the voice says goodbye and stops. Starting a session with no budget is `402 voice_budget`. Sessions start only from the app screen (session auth), never from a token.
