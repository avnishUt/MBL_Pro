import { useCallback, useEffect, useRef, useState } from 'react';
import { useSpeech } from '../lib/useSpeech.js';
import { ENGINE_TITLES, engineLabel } from '../lib/engineLabel.js';
import { prepareImage } from '../lib/image.js';

export const SAMPLES = [
  'Date today. Round 1, time 10:30, chlorine zero, turbidity 0.18, pH 6.8, TDS 410',
  'Round 2 time 2:30 pm turbidity point four, p h six point five, TDS four hundred twenty',
  'Total hardness 85, calcium hardness 60, chlorides 120, iron 0.05',
  'Round 1 pH 7.2, no sorry 7.4',
];

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" fill="none" />
    </svg>
  );
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtDay = (iso) => {
  const d = new Date(iso);
  const today = new Date();
  const yest = new Date(Date.now() - 864e5);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
};
const fieldText = (p) => `${p.label.split(' (')[0]}${p.rowIndex ? ` · R${p.rowIndex}` : ''}`;

/** The assistant's side of one capture: what it proposed and what the executive kept. */
function AssistantReply({ c }) {
  const accepted = new Set(c.acceptedIds ?? []);
  const decided = Boolean(c.decidedAt);
  const n = c.proposed.length;

  let headline;
  const photo = c.kind === 'photo';
  if (n === 0) headline = photo ? "I couldn't read any values for this form in that photo." : "I couldn't find any values for this form in that.";
  else if (!decided) headline = `I found ${n} value${n === 1 ? '' : 's'}. Check them in the review window.`;
  else if (accepted.size === 0) headline = 'You discarded these. Nothing was changed.';
  else headline = `Added ${accepted.size} of ${n} value${n === 1 ? '' : 's'} to the draft.`;

  return (
    <div className="msg msg-ai">
      <div className="bubble">
        <p>{headline}</p>
        {n > 0 && (
          <ul className="msg-values">
            {c.proposed.map((p) => {
              const state = !decided ? 'pending' : accepted.has(p.id) ? 'kept' : 'dropped';
              return (
                <li key={p.id} className={state}>
                  <span>{fieldText(p)}</span>
                  <b>{p.value ?? '✕'}</b>
                </li>
              );
            })}
          </ul>
        )}
        {c.unrecognized?.length > 0 && (
          <p className="msg-note">
            {photo ? 'Seen but not placed' : 'Not placed'}: <b>{c.unrecognized.join(', ')}</b>
          </p>
        )}
      </div>
      <span className="msg-meta">
        {c.model} · {(c.latencyMs / 1000).toFixed(1)}s · {fmtTime(c.decidedAt ?? c.createdAt)}
      </span>
    </div>
  );
}

/**
 * Floating voice-assistant button (bottom-right). Clicking it opens a side
 * panel holding the whole conversation: earlier captures (persisted) plus
 * the mic / type composer for the next one.
 */
export function VoiceDock({ engine, vision, disabled, busy, captures, open, onOpenChange, onCapture, onToast, lang, onLangChange }) {
  const [typed, setTyped] = useState('');
  const listRef = useRef(null);
  const fileRef = useRef(null);

  const send = useCallback(
    (text) => {
      onOpenChange(true);
      onCapture({ transcript: text });
    },
    [onOpenChange, onCapture],
  );

  // Photo of a log sheet / meter / lab report. Whatever is typed in the box goes along as a note.
  const onPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const image = await prepareImage(file);
      const note = typed.trim();
      setTyped('');
      onOpenChange(true);
      onCapture({ transcript: note, image });
    } catch (err) {
      onToast(err.message);
    }
  };

  const onDone = useCallback(
    (text) => {
      if (text) send(text);
      else onToast("Didn't catch anything. Hold the mic while you speak.");
    },
    [send, onToast],
  );
  const onError = useCallback(
    (err) => {
      if (err === 'unsupported') onToast('Speech recognition needs Chrome or Edge. You can type instead.');
      else if (err === 'not-allowed') onToast('Microphone permission was denied.');
      else onToast(`Speech error: ${err}`);
    },
    [onToast],
  );
  const speech = useSpeech({ lang, onDone, onError });

  // Hold Space to talk (outside inputs and dialogs) — works with the panel closed too.
  useEffect(() => {
    let down = false;
    const kd = (e) => {
      if (e.code !== 'Space' || down || e.repeat || disabled) return;
      if (e.target.closest('input, select, textarea, dialog, button')) return;
      e.preventDefault();
      down = true;
      onOpenChange(true);
      speech.start();
    };
    const ku = (e) => {
      if (e.code !== 'Space' || !down) return;
      down = false;
      speech.stop();
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
    };
  }, [speech, disabled, onOpenChange]);

  // Oldest first, like any chat; captures are stored newest-first.
  const history = [...captures].reverse();
  const live = speech.listening ? `${speech.finalText} ${speech.interim}`.trim() : '';

  // Keep the newest message in view.
  useEffect(() => {
    const el = listRef.current;
    if (open && el) el.scrollTop = el.scrollHeight;
  }, [open, captures, busy, live]);

  const kind = engine?.kind ?? 'local';
  let lastDay = null;

  return (
    <>
      <button
        className={`assist-fab${open ? ' hidden' : ''}${speech.listening ? ' listening' : ''}`}
        type="button"
        aria-label="Open voice assistant"
        title="Voice assistant"
        onClick={() => onOpenChange(true)}
      >
        <MicIcon />
        {captures.length > 0 && <span className="fab-count">{captures.length}</span>}
      </button>

      <aside className={`assist${open ? ' open' : ''}`} aria-hidden={!open} aria-label="Voice assistant">
        <header className="assist-head">
          <div>
            <h3>Voice assistant</h3>
            <span
              className={`engine${kind === 'local' ? ' local' : ''}`}
              title={ENGINE_TITLES[kind] ?? ENGINE_TITLES.local}
            >
              {kind === 'local' ? 'Offline demo parser' : `AI: ${engineLabel(kind, engine.model)}`}
            </span>
          </div>
          <button className="icon-btn" type="button" aria-label="Close voice assistant" onClick={() => onOpenChange(false)}>
            ✕
          </button>
        </header>

        <div className="assist-list" ref={listRef}>
          {history.length === 0 && !busy && !live && (
            <div className="assist-empty">
              <MicIcon />
              <p>
                Hold the mic<span className="desktop-only"> (or hold <kbd>Space</kbd>)</span> and say the readings, or tap
                the camera to photograph a log sheet or meter. I'll map them onto this form, and you confirm each value.
              </p>
            </div>
          )}

          {history.map((c) => {
            const day = fmtDay(c.createdAt);
            const divider = day !== lastDay;
            lastDay = day;
            return (
              <div className="turn" key={c.id}>
                {divider && <div className="day">{day}</div>}
                <div className="msg msg-user">
                  {c.kind === 'photo' ? (
                    <div className="bubble bubble-photo">
                      {c.thumb ? <img src={c.thumb} alt="Captured photo" /> : <span>Photo</span>}
                      {c.transcript && <p>{c.transcript}</p>}
                    </div>
                  ) : (
                    <div className="bubble">{c.transcript}</div>
                  )}
                  <span className="msg-meta">
                    {c.userName} · {fmtTime(c.createdAt)}
                  </span>
                </div>
                <AssistantReply c={c} />
              </div>
            );
          })}

          {live && (
            <div className="msg msg-user">
              <div className="bubble live-bubble">{live}</div>
            </div>
          )}
          {busy && (
            <div className="msg msg-ai">
              <div className="bubble typing" aria-label={busy}>
                <i />
                <i />
                <i />
                <span>{busy}</span>
              </div>
            </div>
          )}
        </div>

        <footer className="assist-compose">
          <div className="samples">
            {SAMPLES.map((s) => (
              <button key={s} type="button" disabled={disabled} title={s} onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
          <div className="compose-row">
            <button
              className={`mic${speech.listening ? ' listening' : ''}`}
              type="button"
              aria-label="Hold to speak"
              disabled={disabled}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                speech.start();
              }}
              onPointerUp={speech.stop}
              onPointerCancel={speech.stop}
            >
              <MicIcon />
              <span className="ring" />
            </button>
            <button
              className="cam"
              type="button"
              aria-label="Take or upload a photo"
              title={vision ? 'Photo of a log sheet, meter or lab report' : 'Reading photos needs AI on the server'}
              disabled={disabled}
              onClick={() =>
                vision
                  ? fileRef.current.click()
                  : onToast('Reading photos needs AI. Add ANTHROPIC_API_KEY to the server .env (the offline parser only understands speech).')
              }
            >
              <CameraIcon />
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={onPhoto} />
            <form
              className="type-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (typed.trim() && !disabled) send(typed.trim());
                setTyped('');
              }}
            >
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={speech.listening ? 'Listening…' : 'Speak, type, or add a photo'}
                autoComplete="off"
                disabled={disabled}
              />
              <button className="btn btn-outline" type="submit" disabled={disabled}>
                Send
              </button>
            </form>
          </div>
          <div className="compose-foot">
            <select value={lang} onChange={(e) => onLangChange(e.target.value)} title="Speech language">
              <option value="hi-IN">हिंदी + English</option>
              <option value="en-IN">English only (India)</option>
              <option value="en-US">English (US)</option>
            </select>
            <small>Values are only added after you confirm them.</small>
          </div>
        </footer>
      </aside>
    </>
  );
}
