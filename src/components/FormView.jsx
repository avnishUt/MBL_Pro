import { specWarning } from '../lib/validate.js';

export const cellId = (blockKey, rowNo, fieldKey) => (rowNo ? `${blockKey}:${rowNo}:${fieldKey}` : `${blockKey}::${fieldKey}`);

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" fill="currentColor" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </svg>
  );
}

/**
 * One input plus its mic button. Click the mic, speak (English or Hindi),
 * click again to stop: the value is converted to English and filled in.
 * mic: { phase: 'listening' | 'converting', live } while this field's mic is in use.
 */
function Cell({ field, value, id, flash, locked, onChange, mic, micBusy, onMic }) {
  const raw = value?.raw ?? '';
  const warn =
    field.type === 'decimal' && raw !== '' && Number.isNaN(Number(raw)) ? 'Not a number' : raw !== '' ? specWarning(field, raw) : null;
  const voice = value?.source === 'voice';
  const title = voice
    ? `Voice · confirmed by ${value.by} at ${new Date(value.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : undefined;
  const phase = mic?.phase;
  const input =
    field.type === 'text' ? (
      <textarea value={raw} rows={3} disabled={locked} onChange={(e) => onChange(id, e.target.value)} aria-label={field.label} />
    ) : (
      <input
        type={field.type === 'decimal' ? 'text' : field.type}
        inputMode={field.type === 'decimal' ? 'decimal' : undefined}
        value={raw}
        disabled={locked}
        onChange={(e) => onChange(id, e.target.value)}
        aria-label={field.label}
      />
    );
  return (
    <div className={`cell${voice ? ' voice' : ''}${warn ? ' oos' : ''}${flash ? ' flash' : ''}${phase ? ` mic-${phase}` : ''}`} title={title}>
      {input}
      {!locked && (
        <button
          type="button"
          className={`fmic${phase ? ` ${phase}` : ''}${voice ? ' filled' : ''}`}
          disabled={phase === 'converting' || (micBusy && !phase)}
          onClick={() => onMic(id, field)}
          aria-label={phase === 'listening' ? `Stop and fill ${field.label}` : `Speak ${field.label}`}
          title={phase === 'listening' ? 'Click to stop' : phase === 'converting' ? 'Converting to English…' : `Speak ${field.label} (English or Hindi)`}
        >
          {phase === 'converting' ? <span className="mini-spin" /> : <MicIcon />}
        </button>
      )}
      {phase === 'listening' && <div className="live">{mic.live || 'Listening… click the mic to stop'}</div>}
      {phase === 'converting' && <div className="live">Converting to English…</div>}
      {warn && !phase && <div className="caption">{warn}</div>}
    </div>
  );
}

export function FormView({ form, record, activeRow, flash, locked, onCellChange, onToggleRow, onAddRow, fieldMic, onMic }) {
  const micProps = (id) => ({ mic: fieldMic?.id === id ? fieldMic : null, micBusy: Boolean(fieldMic), onMic });
  return (
    <div className="form-root">
      {form.blocks.map((block) => {
        const data = record.blocks[block.key];
        if (block.kind === 'flat') {
          return (
            <section className="card" key={block.key}>
              {block.title && (
                <header>
                  <h3>{block.title}</h3>
                  <small>{block.note ?? 'Once per day'}</small>
                </header>
              )}
              <div className="card-body">
                <div className="flat-grid">
                  {block.fields.map((f) => {
                    const id = cellId(block.key, null, f.key);
                    return (
                      <div className={`field${f.type === 'text' ? ' wide' : ''}`} key={f.key}>
                        <label>
                          {f.label}
                          {f.mandatory && <span className="req"> *</span>}
                        </label>
                        <Cell field={f} value={data[f.key]} id={id} flash={flash.has(id)} locked={locked} onChange={onCellChange} {...micProps(id)} />
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          );
        }
        return (
          <section className="card" key={block.key}>
            <header>
              <h3>{block.title}</h3>
              <small>Every 4 hours · up to {block.maxRows} rounds</small>
            </header>
            <div className="card-body">
              <div className="grid-wrap">
                <table className="grid">
                  <thead>
                    <tr>
                      <th />
                      {block.fields.map((f) => (
                        <th key={f.key}>{f.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.map((row, i) => {
                      const n = i + 1;
                      return (
                        <tr key={n} className={activeRow === n ? 'active' : undefined}>
                          <td className="rowno" title="Click to make this the row voice fills by default" onClick={() => onToggleRow(n)}>
                            Round <b>{n}</b>
                          </td>
                          {block.fields.map((f) => {
                            const id = cellId(block.key, n, f.key);
                            return (
                              <td key={f.key}>
                                <Cell field={f} value={row[f.key]} id={id} flash={flash.has(id)} locked={locked} onChange={onCellChange} {...micProps(id)} />
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="grid-foot">
                <span>
                  {activeRow ? (
                    <>
                      Voice goes to <b>Round {activeRow}</b> unless you say a round.{' '}
                      <a href="#" onClick={(e) => (e.preventDefault(), onToggleRow(activeRow))}>
                        Auto-pick
                      </a>
                    </>
                  ) : (
                    'Say "round 2…" to target a row, or click a round number.'
                  )}
                </span>
                <button className="btn btn-outline btn-sm" type="button" disabled={data.length >= block.maxRows || locked} onClick={() => onAddRow(block.key)}>
                  + Add round
                </button>
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
