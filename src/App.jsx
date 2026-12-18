import { useCallback, useEffect, useRef, useState } from 'react';
import { FORM, emptyState } from './lib/form.js';
import { load, save } from './lib/storage.js';
import { fieldFill, getConfig, photoFill, voiceFill } from './lib/api.js';
import { useSpeech } from './lib/useSpeech.js';
import { Header, Explainer } from './components/Layout.jsx';
import { FormView, cellId } from './components/FormView.jsx';
import { VoiceDock } from './components/VoiceDock.jsx';
import { ReviewDialog } from './components/ReviewDialog.jsx';
import { AuditDrawer } from './components/AuditDrawer.jsx';

// The demo user. In DQMS this is the logged-in executive from the JWT.
const USER = { id: 'u-1042', name: 'R. Sharma', role: 'QA Executive' };
const PLANT_NAME = 'Dasna Plant';
const newRecord = () => ({ id: 'REC-2026-0147', ...emptyState() });

/** A draft saved before the form gained a block (e.g. Remarks) gets that block added empty, keeping its values. */
function loadRecord() {
  const saved = load('vf-record', null);
  if (!saved?.blocks) return newRecord();
  return { ...saved, blocks: { ...emptyState().blocks, ...saved.blocks } };
}

/** Immutable cell write. `id` is "block::field" (flat) or "block:row:field" (grid). */
function withCell(record, id, raw, meta) {
  const next = structuredClone(record);
  const [blockKey, rowNo, fieldKey] = id.split(':');
  const value = raw === '' ? undefined : { raw, at: new Date().toISOString(), by: USER.name, ...meta };
  let target;
  if (rowNo === '') {
    target = next.blocks[blockKey];
  } else {
    const rows = next.blocks[blockKey];
    while (rows.length < Number(rowNo)) rows.push({});
    target = rows[Number(rowNo) - 1];
  }
  if (value) target[fieldKey] = value;
  else delete target[fieldKey];
  return next;
}

export default function App() {
  const [config, setConfig] = useState({ engine: null, vision: false });
  const [record, setRecord] = useState(loadRecord);
  const [captures, setCaptures] = useState(() => load('vf-captures', []));
  const [activeRow, setActiveRow] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [flash, setFlash] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [assistOpen, setAssistOpen] = useState(() => load('vf-assist-open', false));
  const [explainerHidden, setExplainerHidden] = useState(() => load('vf-explainer-hidden', false));
  const [toast, setToast] = useState(null);
  const toastTimer = useRef();
  // Speech language, shared by the assistant dock and the per-field mics.
  // Default hi-IN: Chrome's Hindi recogniser also handles English and mixed speech,
  // and every value is converted to English afterwards anyway.
  const [lang, setLang] = useState(() => load('vf-speech-lang', 'hi-IN'));
  // The field whose mic is in use: { id, phase: 'listening' | 'converting' }.
  const [fieldMic, setFieldMic] = useState(null);
  const micTarget = useRef(null);

  const locked = record.status === 'submitted';

  useEffect(() => {
    getConfig().then(setConfig);
  }, []);
  useEffect(() => save('vf-record', record), [record]);
  useEffect(() => save('vf-captures', captures), [captures]);
  useEffect(() => save('vf-assist-open', assistOpen), [assistOpen]);
  useEffect(() => save('vf-speech-lang', lang), [lang]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  /** One capture: spoken/typed text, or a photo (with an optional typed note in `transcript`). */
  const handleCapture = useCallback(
    async ({ transcript = '', image = null }) => {
      if (locked) return;
      setBusy(image ? 'Reading the photo…' : 'Understanding…');
      try {
        const askCode = async () => window.prompt('Enter the demo access code to use the AI:');
        const result = image
          ? await photoFill({ image, note: transcript, blocks: record.blocks, activeRow }, { askCode })
          : await voiceFill({ transcript, blocks: record.blocks, activeRow }, { askCode });
        const capture = {
          id: crypto.randomUUID(),
          kind: image ? 'photo' : 'voice',
          thumb: image?.thumb ?? null,
          recordId: record.id,
          formCode: FORM.formCode,
          userId: USER.id,
          userName: USER.name,
          transcript,
          engine: result.engine,
          model: result.model,
          promptVersion: result.promptVersion ?? '—',
          proposed: result.changes,
          unrecognized: result.unrecognized,
          latencyMs: result.latencyMs,
          createdAt: new Date().toISOString(),
        };
        setCaptures((prev) => [capture, ...prev]);
        setProposal({ ...result, transcript, kind: capture.kind, thumb: capture.thumb, captureId: capture.id });
      } catch (err) {
        showToast(err.message);
      } finally {
        setBusy(false);
      }
    },
    [record, activeRow, locked, showToast],
  );

  /** A field's mic finished listening: convert the speech to that field's English value and fill it in. */
  const onFieldSpeech = useCallback(
    async (text) => {
      const target = micTarget.current;
      if (!target) return;
      const { id, field } = target;
      const name = field.label.split(' (')[0];
      if (!text) {
        micTarget.current = null;
        setFieldMic(null);
        return showToast("Didn't catch anything. Click the mic and speak.");
      }
      setFieldMic({ id, phase: 'converting' });
      try {
        const askCode = async () => window.prompt('Enter the demo access code to use the AI:');
        const r = await fieldFill({ transcript: text, blockKey: id.split(':')[0], field, lang }, { askCode });
        const captureId = crypto.randomUUID();
        const rowNo = id.split(':')[1];
        const changeId = 'f1';
        const now = new Date().toISOString();
        setCaptures((prev) => [
          {
            id: captureId,
            kind: 'field',
            thumb: null,
            recordId: record.id,
            formCode: FORM.formCode,
            userId: USER.id,
            userName: USER.name,
            transcript: text,
            lang,
            engine: r.engine,
            model: r.model,
            promptVersion: r.promptVersion ?? '—',
            proposed: r.value == null ? [] : [{ id: changeId, label: field.label, rowIndex: rowNo ? Number(rowNo) : null, value: r.value }],
            unrecognized: r.value == null ? [text] : [],
            latencyMs: r.latencyMs,
            createdAt: now,
            // Speaking into one field is the executive choosing that field; they can still edit or clear it.
            acceptedIds: r.value == null ? [] : [changeId],
            rejectedIds: [],
            decidedBy: USER.name,
            decidedAt: now,
          },
          ...prev,
        ]);
        if (r.value == null) {
          showToast(`No ${name} value heard in "${text}".`);
        } else {
          setRecord((rec) => ({ ...withCell(rec, id, r.value, { source: 'voice', captureId }), updatedAt: now }));
          setFlash(new Set([id]));
          setTimeout(() => setFlash(new Set()), 1700);
          showToast(r.notice ?? `${name} filled from voice${r.engine === 'local' ? '' : ` (${r.engine === 'llm' ? 'Local AI' : r.engine === 'gemini' ? 'Gemini' : 'Claude'})`}.`);
        }
      } catch (err) {
        showToast(err.message);
      } finally {
        micTarget.current = null;
        setFieldMic(null);
      }
    },
    [lang, record.id, showToast],
  );
  const onFieldSpeechError = useCallback(
    (err) => {
      micTarget.current = null;
      setFieldMic(null);
      if (err === 'unsupported') showToast('Speech recognition needs Chrome or Edge.');
      else if (err === 'not-allowed') showToast('Microphone permission was denied.');
      else showToast(`Speech error: ${err}`);
    },
    [showToast],
  );
  const fieldSpeech = useSpeech({ lang, onDone: onFieldSpeech, onError: onFieldSpeechError });

  /** Mic button beside a field: first click listens, second click stops and fills. */
  const handleMic = (id, field) => {
    if (locked) return;
    if (fieldMic) {
      if (fieldMic.id === id && fieldMic.phase === 'listening') fieldSpeech.stop();
      return;
    }
    micTarget.current = { id, field };
    setFieldMic({ id, phase: 'listening' });
    fieldSpeech.start();
  };
  const liveText = `${fieldSpeech.finalText} ${fieldSpeech.interim}`.trim();

  const handleReviewClose = (acceptedIds) => {
    const p = proposal;
    setProposal(null);
    const accepted = p.changes.filter((c) => acceptedIds.includes(c.id));
    if (accepted.length) {
      let next = record;
      const ids = new Set();
      for (const c of accepted) {
        const id = cellId(c.blockKey, c.rowIndex, c.fieldKey);
        next = withCell(next, id, c.value, { source: 'voice', captureId: p.captureId });
        ids.add(id);
      }
      setRecord({ ...next, updatedAt: new Date().toISOString() });
      setFlash(ids);
      setTimeout(() => setFlash(new Set()), 1700);
      showToast(`${accepted.length} value${accepted.length === 1 ? '' : 's'} added to the draft. Submitting is still up to you.`);
    } else {
      showToast('Discarded. Nothing was changed.');
    }
    setCaptures((prev) =>
      prev.map((c) =>
        c.id === p.captureId
          ? {
              ...c,
              acceptedIds,
              rejectedIds: p.changes.map((x) => x.id).filter((id) => !acceptedIds.includes(id)),
              decidedBy: USER.name,
              decidedAt: new Date().toISOString(),
            }
          : c,
      ),
    );
  };

  const submit = () => {
    if (!record.blocks.header?.date) return showToast('Date is mandatory before submitting.');
    if (!window.confirm('Submit this record? It becomes read-only.')) return;
    const now = new Date().toISOString();
    setRecord({ ...record, status: 'submitted', submittedBy: USER.name, submittedAt: now, updatedAt: now });
    showToast('Record submitted by the executive.');
  };

  const reset = () => {
    if (!window.confirm('Clear the record and the capture log?')) return;
    setRecord(newRecord());
    setCaptures([]);
    setActiveRow(null);
  };

  return (
    <>
      <div className={`shell${assistOpen ? ' assist-open' : ''}`}>
        <Header user={USER} plantName={PLANT_NAME} onComingSoon={(what) => showToast(`${what} is part of the full DQMS app, not this prototype.`)} />
        <main className="page">
          {!explainerHidden && (
            <Explainer
              onClose={() => {
                setExplainerHidden(true);
                save('vf-explainer-hidden', true);
              }}
            />
          )}
          <section className="fill-head">
            <div className="fill-head-left">
              <button className="btn btn-outline btn-sm" type="button" onClick={() => showToast('Back goes to My Forms in the full app.')}>
                <svg className="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m15 18-6-6 6-6" />
                </svg>
                Back
              </button>
              <div className="fill-title">
                <h1>{FORM.name}</h1>
                <div className="fill-meta">
                  <span className="mono">{FORM.formCode}</span>
                  <span className="chip">Record No. {record.id.split('-').pop().replace(/^0+/, '')}</span>
                  <span className={`badge${locked ? ' submitted' : ''}`}>{locked ? `Submitted by ${record.submittedBy}` : 'Draft'}</span>
                </div>
              </div>
            </div>
            <div className="fill-actions">
              <label className="lang-pick" title="Language you will speak in. Values are always filled in English.">
                <svg className="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" />
                  <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
                </svg>
                <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Speech language">
                  <option value="hi-IN">हिंदी + English</option>
                  <option value="en-IN">English only</option>
                </select>
              </label>
              <button className="btn btn-outline btn-sm" type="button" onClick={() => setDrawerOpen(true)}>
                Voice log <span className="count">{captures.length}</span>
              </button>
              <button className="btn btn-ghost btn-sm" type="button" onClick={reset}>
                Reset demo
              </button>
              <button
                className="btn btn-outline btn-sm"
                type="button"
                disabled={locked}
                onClick={() => {
                  setRecord({ ...record, updatedAt: new Date().toISOString() });
                  showToast('Draft saved.');
                }}
              >
                Save draft
              </button>
              <button className="btn btn-primary btn-sm" type="button" disabled={locked} onClick={submit}>
                Submit
              </button>
            </div>
          </section>
          <FormView
            form={FORM}
            record={record}
            activeRow={activeRow}
            flash={flash}
            locked={locked}
            onCellChange={(id, raw) => setRecord((r) => withCell(r, id, raw.trim() === '' ? '' : raw, { source: 'manual' }))}
            fieldMic={fieldMic && { ...fieldMic, live: liveText }}
            onMic={handleMic}
            onToggleRow={(n) => setActiveRow((cur) => (cur === n ? null : n))}
            onAddRow={(blockKey) => {
              setRecord((r) => ({ ...r, blocks: { ...r.blocks, [blockKey]: [...r.blocks[blockKey], {}] } }));
              setActiveRow(record.blocks[blockKey].length + 1);
            }}
          />
        </main>
      </div>

      <VoiceDock
        engine={config.engine}
        vision={config.vision}
        disabled={locked || Boolean(busy)}
        busy={busy}
        captures={captures}
        open={assistOpen}
        onOpenChange={setAssistOpen}
        onCapture={handleCapture}
        onToast={showToast}
        lang={lang}
        onLangChange={setLang}
      />
      <ReviewDialog proposal={proposal} onClose={handleReviewClose} />
      <AuditDrawer open={drawerOpen} captures={captures} onClose={() => setDrawerOpen(false)} />

      <div className={`toast${toast ? ' show' : ''}`} role="status">
        {toast}
      </div>
      {busy && !assistOpen && (
        <div className="busy">
          <div className="spinner" />
          <span>{busy}</span>
        </div>
      )}
    </>
  );
}
