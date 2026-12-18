// Server-only module: imported by the /api functions, never by the browser bundle.
import { FIELD_SCHEMA, FIELD_SYSTEM, SCHEMA, SYSTEM, fieldTurn, imageTurn, parseModelJson, repairOutput, userTurn } from './prompt.js';

/**
 * Free, self-hosted AI engine: any OpenAI-compatible chat endpoint.
 *
 *   Ollama               LLM_BASE_URL=http://localhost:11434/v1
 *   Docker Model Runner  LLM_BASE_URL=http://localhost:12434/engines/v1
 *   (from inside a container use host.docker.internal instead of localhost)
 *
 * Output is constrained with response_format json_schema, which both Ollama
 * and llama.cpp-based runners enforce with a grammar, so even a 3B model
 * returns well-formed JSON with only this form's block/field keys.
 */
// Read lazily: Vite dev and Vercel populate process.env after import.
function cfg() {
  const env = process.env;
  // test
  return {
    baseUrl: (env.LLM_BASE_URL || '').replace(/\/+$/, ''),
    model: env.LLM_MODEL || '',
    // Optional vision-capable model for photos (e.g. qwen2.5vl:3b, llava); text models can't read images.
    visionModel: env.LLM_VISION_MODEL || '',
    apiKey: env.LLM_API_KEY || '',
    // Only for reasoning models (e.g. gpt-oss: "low"); others reject the field.
    reasoningEffort: env.LLM_REASONING_EFFORT || '',
    // CPU-only machines are slow, and slower still on the first call.
    timeoutMs: Number(env.LLM_TIMEOUT_MS || 90_000),
  };
}

export const llmModel = () => cfg().model;
export const llmEnabled = () => Boolean(cfg().baseUrl && cfg().model);
export const llmVisionEnabled = () => Boolean(cfg().baseUrl && cfg().visionModel);

/**
 * POST JSON with node:http(s) rather than global fetch: fetch (undici) gives up
 * after 300s without response headers, and a CPU-only vision model can take
 * longer than that to read a photo. Here LLM_TIMEOUT_MS is the only limit.
 * Errors mirror fetch's, so engine.js labels them the same way.
 */
async function postJson(url, headers, body, timeoutMs) {
  const { request } = await import(url.startsWith('https:') ? 'node:https' : 'node:http');
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'POST', headers: { ...headers, 'content-length': Buffer.byteLength(body) } }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (raw += chunk));
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, raw }));
      res.on('error', reject);
    });
    const timer = setTimeout(() => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      req.destroy(err);
    }, timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('error', (err) => reject(err.name === 'TimeoutError' ? err : Object.assign(new Error('fetch failed'), { cause: err })));
    req.end(body);
  });
}

/** Pull a concise error message from an OpenAI/Gemini JSON error body, falling back to raw text. */
function extractErrorDetail(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  try {
    const parsed = JSON.parse(text);
    const item = Array.isArray(parsed) ? parsed[0] : parsed;
    const msg = item?.error?.message || item?.message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 160);
  } catch {}
  return text.slice(0, 160);
}

/**
 * One OpenAI-compatible chat call that must return the voice-fill JSON.
 * Shared by the local engine and Gemini (extractGemini.js), which differ only
 * in endpoint, key, model, timeout and token budget.
 * @param {{baseUrl: string, apiKey?: string, model: string, timeoutMs: number, reasoningEffort?: string, maxTokens?: number, seed?: boolean, schema?: object}} ep
 */
export async function chatJson(ep, messages) {
  const res = await postJson(
    `${ep.baseUrl}/chat/completions`,
    { 'content-type': 'application/json', ...(ep.apiKey ? { authorization: `Bearer ${ep.apiKey}` } : {}) },
    JSON.stringify({
      model: ep.model,
      messages,
      temperature: 0,
      // Repeatable answers where supported; Gemini rejects the field.
      ...(ep.seed === false ? {} : { seed: 7 }),
      max_tokens: ep.maxTokens ?? 1500,
      ...(ep.reasoningEffort ? { reasoning_effort: ep.reasoningEffort } : {}),
      response_format: { type: 'json_schema', json_schema: { name: 'voice_fill', strict: true, schema: ep.schema ?? SCHEMA } },
    }),
    ep.timeoutMs,
  );
  if (!res.ok) {
    const detail = extractErrorDetail(res.raw);
    const err = new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    err.status = res.status;
    err.detail = detail;
    throw err;
  }
  const json = JSON.parse(res.raw);
  const choice = json.choices?.[0];
  if (choice?.finish_reason === 'length') throw new Error('Model output was cut off');
  const text = choice?.message?.content;
  if (!text) throw new Error('Model returned no output');
  return { text, usage: json.usage ?? null };
}

/** The system + user turns for a spoken transcript or a photo (image_url data URL). */
export function buildMessages({ transcript, image, state, activeRow, now }) {
  const user = image
    ? [
        { type: 'text', text: imageTurn({ note: transcript, state, activeRow, now }) },
        { type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${image.data}` } },
      ]
    : userTurn({ transcript, state, activeRow, now });
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: user },
  ];
}

/** Messages for the single-field mic: translate / normalise one spoken value. */
export function buildFieldMessages(input) {
  return [
    { role: 'system', content: FIELD_SYSTEM },
    { role: 'user', content: fieldTurn(input) },
  ];
}

/** Parse + repair a model's JSON answer into { changes, unrecognized }. */
export const finishOutput = (text, transcript) => repairOutput(parseModelJson(text), transcript);

function localEndpoint(overrides = {}) {
  const c = cfg();
  return { baseUrl: c.baseUrl, apiKey: c.apiKey, model: c.model, timeoutMs: c.timeoutMs, reasoningEffort: c.reasoningEffort, ...overrides };
}

/** @returns {Promise<{changes: any[], unrecognized: string[], usage: object|null}>} */
export async function extractWithLlm(input) {
  if (input.image) {
    if (!llmVisionEnabled()) throw new Error('LLM_VISION_MODEL not set');
    const model = cfg().visionModel;
    const { text, usage } = await chatJson(localEndpoint({ model }), buildMessages(input));
    return { ...finishOutput(text, input.transcript), usage, model };
  }
  if (!llmEnabled()) throw new Error('LLM_BASE_URL / LLM_MODEL not set');
  const { text, usage } = await chatJson(localEndpoint(), buildMessages(input));
  return { ...finishOutput(text, input.transcript), usage };
}

/** One field's value from speech (see FIELD_SYSTEM). */
export async function fieldWithLlm(input) {
  if (!llmEnabled()) throw new Error('LLM_BASE_URL / LLM_MODEL not set');
  const { text, usage } = await chatJson(localEndpoint({ schema: FIELD_SCHEMA, maxTokens: 400 }), buildFieldMessages(input));
  return { value: String(parseModelJson(text).value ?? '').trim(), usage };
}

/**
 * Loads the model and primes its prompt cache with the (fixed) system
 * prompt, so the first real capture in a demo isn't the slow one.
 */
export async function warmUpLlm() {
  if (!llmEnabled()) return;
  const started = Date.now();
  try {
    await chatJson(localEndpoint({ timeoutMs: 300_000 }), [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: 'Transcript:\n"""ph 7"""' },
    ]);
    console.log(`[voice-fill] local LLM ${llmModel()} ready (${((Date.now() - started) / 1000).toFixed(1)}s warm-up)`);
  } catch (err) {
    console.warn(`[voice-fill] local LLM warm-up failed (${err.message}); captures will fall back if it stays down`);
  }
}
