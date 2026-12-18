import { extractLocally } from './extractLocal.js';
import { validateChanges } from './validate.js';
import { load, save } from './storage.js';
import { hasDevanagari, singleSpokenNumber } from './spokenNumber.js';

const CODE_KEY = 'vf-access-code';

export async function getConfig() {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) throw new Error();
    return await res.json();
  } catch {
    // Static hosting with no /api (e.g. a plain `vite preview`): offline mode.
    return { engine: { kind: 'local' }, vision: false, passwordRequired: false };
  }
}

function localNowIso() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

/** Runs the offline parser in the browser: same output shape as the API. */
function runLocally({ transcript, blocks, activeRow }, notice = null) {
  const started = performance.now();
  const raw = extractLocally({ transcript });
  return {
    engine: 'local',
    model: 'offline-parser-v1',
    promptVersion: '—',
    notice,
    changes: validateChanges(raw.changes, { blocks }, { activeRow, now: new Date() }),
    unrecognized: raw.unrecognized,
    latencyMs: Math.round(performance.now() - started),
  };
}

/**
 * Ask the server's vision AI to read a photo onto the form. Unlike voice
 * there is no offline fallback (the keyword parser can't read images), so
 * every failure throws with a message for the executive.
 */
export async function photoFill({ image, note, blocks, activeRow }, { askCode } = {}) {
  const body = JSON.stringify({
    transcript: note ?? '',
    image: { mediaType: image.mediaType, data: image.data },
    blocks,
    activeRow,
    clientNow: localNowIso(),
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await fetch('/api/voice-fill', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-key': load(CODE_KEY, '') },
        body,
      });
    } catch {
      throw new Error('Server unreachable. Reading photos needs the AI server.');
    }
    if (res.status === 401 && attempt === 0 && askCode) {
      const code = await askCode();
      if (!code) throw new Error('An access code is needed to read photos.');
      save(CODE_KEY, code);
      continue;
    }
    const json = await res.json().catch(() => ({}));
    if (res.status === 404) throw new Error('Reading photos needs the AI server (/api), which this deployment lacks.');
    if (!res.ok) throw new Error(json.message || `Couldn't read the photo (HTTP ${res.status}).`);
    return json;
  }
  save(CODE_KEY, '');
  throw new Error('Access code not accepted.');
}

/**
 * Ask the server (Claude or a local LLM) to map a transcript onto the form. Falls back to the
 * in-browser parser if the API is missing or down, so a demo never dead-ends.
 * Throws only for user-actionable errors (rate limit, bad input).
 */
export async function voiceFill({ transcript, blocks, activeRow }, { askCode } = {}) {
  const body = JSON.stringify({ transcript, blocks, activeRow, clientNow: localNowIso() });
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await fetch('/api/voice-fill', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-key': load(CODE_KEY, '') },
        body,
      });
    } catch {
      return runLocally({ transcript, blocks, activeRow }, 'Server unreachable, so the offline parser was used');
    }
    if (res.status === 401 && attempt === 0 && askCode) {
      const code = await askCode();
      if (!code) return runLocally({ transcript, blocks, activeRow }, 'No access code entered, so the offline parser was used');
      save(CODE_KEY, code);
      continue;
    }
    if (res.status === 404) return runLocally({ transcript, blocks, activeRow });
    const json = await res.json().catch(() => ({}));
    if (res.status === 400 || res.status === 429) throw new Error(json.message || 'Request rejected');
    if (!res.ok) return runLocally({ transcript, blocks, activeRow }, `AI unavailable (HTTP ${res.status}), so the offline parser was used`);
    return json;
  }
  save(CODE_KEY, '');
  return runLocally({ transcript, blocks, activeRow }, 'Access code not accepted, so the offline parser was used');
}

/**
 * The mic beside one field: speech (English / Hindi / Hinglish) → that field's
 * value in English. The server translates text and normalises readings; if it
 * can't be reached, a single spoken number or English remark still works here.
 * Resolves { value|null, engine, model, notice, latencyMs }; throws with a
 * message for the executive.
 */
export async function fieldFill({ transcript, blockKey, field, lang }, { askCode } = {}) {
  const started = performance.now();
  const offline = (why) => {
    const n = field.type === 'decimal' ? singleSpokenNumber(transcript) : null;
    if (n !== null) return { value: n, engine: 'local', model: 'offline-parser-v1', notice: null, latencyMs: Math.round(performance.now() - started) };
    if (field.type === 'text') {
      return {
        value: transcript.trim(),
        engine: 'local',
        model: 'offline-parser-v1',
        notice: `${why}, so it was kept as spoken${hasDevanagari(transcript) ? ' (not translated)' : ''}`,
        latencyMs: Math.round(performance.now() - started),
      };
    }
    throw new Error(`${why}: converting this needs the AI server.`);
  };
  const body = JSON.stringify({ transcript, blockKey, fieldKey: field.key, lang, clientNow: localNowIso() });
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await fetch('/api/field-fill', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-key': load(CODE_KEY, '') },
        body,
      });
    } catch {
      return offline('Server unreachable');
    }
    if (res.status === 401 && attempt === 0 && askCode) {
      const code = await askCode();
      if (!code) return offline('No access code entered');
      save(CODE_KEY, code);
      continue;
    }
    if (res.status === 404) return offline('No AI server');
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || `Couldn't convert that (HTTP ${res.status}).`);
    return json;
  }
  save(CODE_KEY, '');
  return offline('Access code not accepted');
}
