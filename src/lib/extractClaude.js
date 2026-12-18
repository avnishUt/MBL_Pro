import Anthropic from '@anthropic-ai/sdk';
import { FIELD_SCHEMA, FIELD_SYSTEM, SCHEMA, SYSTEM, fieldTurn, imageTurn, parseModelJson, repairOutput, userTurn } from './prompt.js';

// Server-only module: imported by the /api functions, never by the browser bundle.
export const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';

let client;
function getClient() {
  if (client === undefined) client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
  return client;
}

export const claudeEnabled = () => getClient() !== null;

/**
 * @returns {Promise<{changes: any[], unrecognized: string[], usage: object}>}
 */
export async function extractWithClaude({ transcript, image, state, activeRow, now }) {
  const client = getClient();
  if (!client) throw new Error('ANTHROPIC_API_KEY not set');
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 8000,
    // Low effort: this is a short, latency-sensitive extraction, not a hard reasoning task.
    thinking: { type: 'adaptive' },
    // Reading handwriting off a photo deserves a little more care than a transcript.
    output_config: { effort: image ? 'medium' : 'low', format: { type: 'json_schema', schema: SCHEMA } },
    // On a safety decline, the API retries on a suitable fallback model inside the same call.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages: [
      {
        role: 'user',
        content: image
          ? [
              { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } },
              { type: 'text', text: imageTurn({ note: transcript, state, activeRow, now }) },
            ]
          : userTurn({ transcript, state, activeRow, now }),
      },
    ],
  });

  if (response.stop_reason === 'refusal') throw new Error('Model declined this request');
  if (response.stop_reason === 'max_tokens') throw new Error('Model output was cut off');
  const text = response.content.find((b) => b.type === 'text')?.text;
  if (!text) throw new Error('Model returned no output');
  return { ...repairOutput(parseModelJson(text), transcript), usage: response.usage };
}

/** One field's value from speech (see FIELD_SYSTEM in prompt.js). */
export async function fieldWithClaude(input) {
  const client = getClient();
  if (!client) throw new Error('ANTHROPIC_API_KEY not set');
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 2000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'low', format: { type: 'json_schema', schema: FIELD_SCHEMA } },
    system: FIELD_SYSTEM,
    messages: [{ role: 'user', content: fieldTurn(input) }],
  });
  if (response.stop_reason === 'refusal') throw new Error('Model declined this request');
  const text = response.content.find((b) => b.type === 'text')?.text;
  if (!text) throw new Error('Model returned no output');
  return { value: String(parseModelJson(text).value ?? '').trim(), usage: response.usage };
}
