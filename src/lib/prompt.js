// Server-only module: imported by the /api functions, never by the browser bundle.
import { FORM, findBlock } from './form.js';
import { describeState } from './validate.js';

/**
 * The prompt, output schema and output repair shared by every AI engine
 * (Claude and any local OpenAI-compatible model such as Ollama or Docker
 * Model Runner). One prompt means the capture log's promptVersion means the
 * same thing whichever model ran.
 */
export const PROMPT_VERSION = 'vf-2026-11-23';

function formSpecText() {
  return FORM.blocks
    .map((block) => {
      const head =
        block.kind === 'grid'
          ? `Block "${block.key}" — "${block.title}" — GRID, one row per round, max ${block.maxRows} rows (row numbers are 1-based)`
          : `Block "${block.key}"${block.title ? ` — "${block.title}"` : ''} — FLAT (single value per field, rowIndex must be null)`;
      const fields = block.fields
        .map(
          (f) =>
            `  - ${f.key}: "${f.label}" type=${f.type}${f.unit ? ` unit=${f.unit}` : ''}; people say: ${f.aliases.map((a) => `"${a}"`).join(', ')}`,
        )
        .join('\n');
      return `${head}\n${fields}`;
    })
    .join('\n\n');
}

// Worked examples. Large models barely need them; 3B–20B local models get
// noticeably better at rows, corrections and "don't guess" with them.
const EXAMPLES = `Examples (default row 1 unless stated):

Transcript: "round 2 time 2:30 pm turbidity point four p h six point five"
{"changes":[{"blockKey":"four_hourly","rowIndex":2,"fieldKey":"time","value":"14:30","heard":"time 2:30 pm","confidence":"high"},{"blockKey":"four_hourly","rowIndex":2,"fieldKey":"turbidity","value":"0.4","heard":"turbidity point four","confidence":"high"},{"blockKey":"four_hourly","rowIndex":2,"fieldKey":"ph","value":"6.5","heard":"p h six point five","confidence":"high"}],"unrecognized":[]}

Transcript: "ph 7.2 no sorry 7.4, tea ds 410 and 0.6"
{"changes":[{"blockKey":"four_hourly","rowIndex":1,"fieldKey":"ph","value":"7.4","heard":"ph 7.2 no sorry 7.4","confidence":"high"},{"blockKey":"four_hourly","rowIndex":1,"fieldKey":"tds","value":"410","heard":"tea ds 410","confidence":"medium"}],"unrecognized":["0.6"]}

Transcript: "date today, total hardness 85, iron zero point zero five"
{"changes":[{"blockKey":"header","rowIndex":null,"fieldKey":"date","value":"today","heard":"date today","confidence":"high"},{"blockKey":"daily","rowIndex":null,"fieldKey":"total_hardness","value":"85","heard":"total hardness 85","confidence":"high"},{"blockKey":"daily","rowIndex":null,"fieldKey":"iron","value":"0.05","heard":"iron zero point zero five","confidence":"high"}],"unrecognized":[]}`;

// Stable across every request so it caches (Claude prompt cache, Ollama /
// llama.cpp prefix cache); per-request facts go in the user turn.
export const SYSTEM = `You turn what a quality executive says out loud on a beverage plant floor into field values for one digital quality form. Your output is a proposal only: the executive reviews every value before anything is saved, so precision matters more than coverage.

Form: ${FORM.name} (${FORM.formCode}), ${FORM.line}.

${formSpecText()}

How to read the transcript:
- It comes from speech-to-text, often Indian English or Hinglish, and may contain recognition errors ("p h" = pH, "tea ds" = TDS, "point" = decimal point, "zero point two" = 0.2, "das" = 10).
- Propose a value only for a field the speaker actually gave a value for. Never infer, average, round, or fill a field that was not spoken. If something sounds like a reading but you can't tell which field it belongs to, put that phrase in "unrecognized" instead of guessing.
- value: digits only for decimals ("0.2", "10.8"), "HH:MM" 24-hour or "now" for time, "YYYY-MM-DD" or "today"/"yesterday" for date. Never add units.
- Grid rows: if the speaker names a round/row/reading ("round 2", "second reading", "dusra round"), use that number. If they give a time that matches an existing row's time, use that row. Otherwise use the default row given in the current state.
- If the speaker corrects themselves ("pH 7.2, no sorry 7.4"), output only the corrected value.
- heard: the exact words from the transcript that produced this value, copied verbatim.
- confidence: "high" when field and value are unambiguous, "medium" when you resolved a likely speech-to-text error, "low" when it is a plausible but uncertain reading.

${EXAMPLES}

Reply with the JSON object only.`;

export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['changes', 'unrecognized'],
  properties: {
    changes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['blockKey', 'rowIndex', 'fieldKey', 'value', 'heard', 'confidence'],
        properties: {
          blockKey: { type: 'string', enum: FORM.blocks.map((b) => b.key) },
          rowIndex: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
          fieldKey: {
            type: 'string',
            enum: [...new Set(FORM.blocks.flatMap((b) => b.fields.map((f) => f.key)))],
          },
          value: { type: 'string' },
          heard: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
      },
    },
    unrecognized: { type: 'array', items: { type: 'string' } },
  },
};

export function userTurn({ transcript, state, activeRow, now }) {
  return `Current local time: ${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)}

Current record state:
${describeState(state, activeRow)}

Transcript:
"""${transcript}"""`;
}

/** User-turn text sent alongside a photo instead of a transcript. */
export function imageTurn({ note, state, activeRow, now }) {
  return `Current local time: ${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)}

Current record state:
${describeState(state, activeRow)}

No transcript this time: the executive took the attached PHOTO instead. It may be a handwritten or printed log sheet, a lab report, a chart, or an instrument display (pH meter, turbidimeter, TDS meter).
- Read only values you can actually see in the photo, and map each to the field it is labelled with. Never guess a field from a bare number with no label or column heading.
- If the photo shows several rounds or times (a table of readings), put each value in its row: use the round number if written, else match the written time to an existing row's time, else number the rows top to bottom from 1.
- heard: the label and value exactly as written in the photo (e.g. "pH 6.8" or "Turbidity | 0.18").
- Smudged, crossed-out or hard-to-read handwriting: use confidence "low", or put it in "unrecognized" if you can't read it.
- A value the writer corrected (struck through and rewritten): use the rewritten value.${note ? `\n\nThe executive's note about this photo: "${note}"` : ''}`;
}

// Field keys are unique across blocks, so the field alone says which block it
// lives in. Small models often get the block wrong while the field is right.
const BLOCK_OF_FIELD = new Map(FORM.blocks.flatMap((b) => b.fields.map((f) => [f.key, b.key])));

const ROW_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
  pehla: 1, pahla: 1, pehle: 1, dusra: 2, doosra: 2, dusre: 2, teesra: 3, tisra: 3, teesre: 3,
  chautha: 4, chauthe: 4, panchva: 5, paanchva: 5, chhatha: 6, chhata: 6,
};
const ROW_TOKEN = `(\\d|${Object.keys(ROW_WORDS).join('|')})`;
const ROW_MARKER = new RegExp(
  `\\b(?:round|row|reading)\\s+${ROW_TOKEN}\\b|\\b${ROW_TOKEN}\\s+(?:round|row|reading)\\b`,
  'gi',
);

/** The round the speaker named, when they named exactly one ("round 2",
 * "second reading", "dusra round"); otherwise null. */
export function spokenRow(transcript) {
  const rows = new Set();
  for (const m of String(transcript).matchAll(ROW_MARKER)) {
    const token = (m[1] ?? m[2]).toLowerCase();
    rows.add(/^\d$/.test(token) ? Number(token) : ROW_WORDS[token]);
  }
  return rows.size === 1 ? [...rows][0] : null;
}

/**
 * Tidies model output before validation: fixes the block from the field,
 * coerces "2" → 2 for grid rows and nulls rows on flat blocks, drops entries
 * with no value. When the speaker named exactly one round, every grid value
 * goes to that round: small models are unreliable at this, and a value in the
 * wrong row is worse than none. Nothing here invents data; validateChanges()
 * still checks every key, row, type and spec.
 */
export function repairOutput(parsed, transcript = '') {
  const named = spokenRow(transcript);
  const changes = (Array.isArray(parsed?.changes) ? parsed.changes : [])
    .filter((c) => c && typeof c === 'object')
    .map((c) => {
      const fieldKey = String(c.fieldKey ?? '').trim();
      const blockKey = BLOCK_OF_FIELD.get(fieldKey) ?? c.blockKey;
      const block = findBlock(blockKey);
      let rowIndex = c.rowIndex == null || c.rowIndex === '' ? null : Number(c.rowIndex);
      if (block?.kind === 'grid' && named) rowIndex = named;
      if (block?.kind !== 'grid' || !Number.isFinite(rowIndex)) rowIndex = null;
      return {
        blockKey,
        rowIndex,
        fieldKey,
        value: c.value == null ? '' : String(c.value).trim(),
        heard: String(c.heard ?? '').trim(),
        confidence: ['high', 'medium', 'low'].includes(c.confidence) ? c.confidence : 'medium',
      };
    })
    .filter((c) => c.value !== '');
  // "Round 2" is a row marker, not a reading the model failed to place.
  const unrecognized = (Array.isArray(parsed?.unrecognized) ? parsed.unrecognized : [])
    .map(String)
    .filter((u) => u.trim() && !new RegExp(`^(?:${ROW_MARKER.source})$`, 'i').test(u.trim().replace(/[.,]$/, '')));
  return { changes, unrecognized };
}

/** JSON.parse that tolerates a model wrapping its answer in ```json fences. */
export function parseModelJson(text) {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('Model returned no JSON');
  return JSON.parse(trimmed.slice(start, end + 1));
}

/* ---------- single-field voice input (mic button beside each field) ---------- */

export const FIELD_PROMPT_VERSION = 'vf-field-2026-12-04';

/** Output: the field's value in English, or "" when the speech holds none. */
export const FIELD_SCHEMA = {
  type: 'object',
  properties: { value: { type: 'string' } },
  required: ['value'],
  additionalProperties: false,
};

export const FIELD_SYSTEM = `You fill ONE field of a quality form at a beverage plant from what the executive said into that field's microphone. They may speak English, Hindi or Hinglish; the speech recogniser may write it in Latin or Devanagari script. The form is kept in English, so "value" is ALWAYS in English and Latin script.

By field type:
- decimal: only the number, digits with "." as the decimal point, no unit and no words. Hindi: शून्य 0, एक 1, दो 2, तीन 3, चार 4, पांच 5, छह 6, सात 7, आठ 8, नौ 9, दस 10; "दशमलव" / "पॉइंट" / "point" is the decimal point. If they correct themselves ("7.2 nahi 7.4"), use the corrected number.
- time: 24-hour HH:MM. "ढाई बजे दोपहर" → "14:30"; "abhi" / "अभी" / "now" → the current time given.
- date: YYYY-MM-DD. "आज" / "today" → the current date given; "कल" as yesterday only when clearly past ("कल का").
- text: a faithful, natural English translation of what they said, as a complete sentence with normal capitalisation and punctuation. Keep their meaning, tone and first person ("we", "I"). Do not summarise, add facts, or answer them. If they already spoke English, return it cleaned up (fix obvious recogniser mistakes, punctuation) without rewording.

If the speech has no usable value for this field, return {"value": ""}.

Examples:
Field "Cl2 (0.0 ppm)" type=decimal unit=ppm. Speech: "क्लोरीन तीन दशमलव छह पीपीएम था" → {"value":"3.6"}
Field "pH (Min 4.9)" type=decimal. Speech: "पीएच सात पॉइंट दो नहीं सात पॉइंट चार" → {"value":"7.4"}
Field "Remarks" type=text. Speech: "फॉर्म के फील्ड्स जो भरी गई थी वो गलत भरी गई थी तो हम उसको अप्रूव नहीं कर सकते इसलिए हम फॉर्म को रिजेक्ट कर रहे हैं" → {"value":"The form fields were filled in incorrectly, so we cannot approve it. Therefore, we are rejecting the form."}
Field "Remarks" type=text. Speech: "sample retest karna hai kal subah" → {"value":"The sample needs to be retested tomorrow morning."}

Return only the JSON object.`;

export function fieldTurn({ transcript, field, now }) {
  return `Current local date and time: ${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)}
Field: "${field.label}" type=${field.type}${field.unit ? ` unit=${field.unit}` : ''}
Speech:
"""${transcript}"""`;
}
