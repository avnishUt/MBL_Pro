// Server-only module: imported by the /api functions, never by the browser bundle.
import { buildFieldMessages, buildMessages, chatJson, finishOutput } from './extractLlm.js';
import { FIELD_SCHEMA, parseModelJson } from './prompt.js';

const DEFAULT_MODEL = 'gemini-2.5-flash';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const cleanEnv = (v) => String(v || '').trim().replace(/^["']|["']$/g, '');

/**
 * Google Gemini via its OpenAI-compatible endpoint, so it reuses the local
 * engine's prompt, JSON schema and image format. Enabled by GEMINI_API_KEY;
 * engine.js runs it first when configured, falling back to Claude / local AI.
 */
function cfg(modelOverride) {
  const env = process.env;
  const pinnedModel = cleanEnv(env.GEMINI_MODEL);
  return {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiKey: cleanEnv(env.GEMINI_API_KEY),
    model: modelOverride || pinnedModel || DEFAULT_MODEL,
    pinned: Boolean(pinnedModel),
    timeoutMs: Number(env.GEMINI_TIMEOUT_MS || 60_000),
    // Flash models think by default, and thinking tokens count against max_tokens.
    reasoningEffort: cleanEnv(env.GEMINI_REASONING_EFFORT) || 'low',
    maxTokens: 8192,
    seed: false,
  };
}

export const geminiEnabled = () => Boolean(cfg().apiKey);
export const geminiModel = () => cfg().model;

async function callGemini(ep, messages) {
  try {
    return await chatJson(ep, messages);
  } catch (err) {
    if (err.status === 400 && ep.reasoningEffort && /reasoning|thinking/i.test(err.message)) {
      return chatJson({ ...ep, reasoningEffort: '' }, messages);
    }
    throw err;
  }
}

async function runWithFallback(messages, schema) {
  if (!geminiEnabled()) throw new Error('GEMINI_API_KEY not set');
  const primary = cfg();
  const candidates = primary.pinned ? [primary.model] : [primary.model, FALLBACK_MODEL];
  let lastErr;
  for (let i = 0; i < candidates.length; i++) {
    const ep = { ...cfg(candidates[i]), ...(schema ? { schema } : {}) };
    try {
      const res = await callGemini(ep, messages);
      return { ...res, model: ep.model };
    } catch (err) {
      lastErr = err;
      const retryable = err.name === 'TimeoutError' || [404, 429, 503].includes(err.status);
      if (!retryable || i === candidates.length - 1) throw err;
    }
  }
  throw lastErr;
}

/** @returns {Promise<{changes: any[], unrecognized: string[], usage: object|null, model: string}>} */
export async function extractWithGemini(input) {
  const { text, usage, model } = await runWithFallback(buildMessages(input));
  return { ...finishOutput(text, input.transcript), usage, model };
}

/** One field's value from speech (see FIELD_SYSTEM in prompt.js). */
export async function fieldWithGemini(input) {
  const { text, usage, model } = await runWithFallback(buildFieldMessages(input), FIELD_SCHEMA);
  return { value: String(parseModelJson(text).value ?? '').trim(), usage, model };
}
