import React, { useEffect, useRef, useState } from 'react';
import * as C from '../lib/captions.js';

export const LANGUAGES = [['', 'Auto-detect'], ['en', 'English'], ['hi', 'Hindi'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'],
  ['pt', 'Portuguese'], ['it', 'Italian'], ['ru', 'Russian'], ['ar', 'Arabic'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'],
  ['bn', 'Bengali'], ['ta', 'Tamil'], ['te', 'Telugu'], ['mr', 'Marathi'], ['gu', 'Gujarati'], ['ur', 'Urdu'], ['id', 'Indonesian'],
  ['tr', 'Turkish'], ['nl', 'Dutch'], ['pl', 'Polish'], ['vi', 'Vietnamese']];
export const languageName = (code) => LANGUAGES.find(([c]) => c === code)?.[1] || code;

function TimeField({ value, label, onCommit }) {
  const [text, setText] = useState(C.formatTime(value));
  useEffect(() => setText(C.formatTime(value)), [value]);
  const commit = () => {
    const parsed = C.parseTime(text);
    if (parsed == null) setText(C.formatTime(value));
    else if (Math.abs(parsed - value) > 0.0005) { setText(C.formatTime(value)); onCommit(parsed); }
  };
  return <input className="time" aria-label={label} value={text} onChange={(e) => setText(e.target.value)}
    onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />;
}

// Keeps the typed text (including trailing spaces) until focus leaves.
function CueText({ cue, onEdit, onFocus }) {
  const [draft, setDraft] = useState(null);
  const value = draft ?? C.cueText(cue);
  return <textarea rows={Math.max(1, value.split('\n').length)} value={value} aria-label="Caption text" onFocus={onFocus}
    onChange={(e) => { setDraft(e.target.value); onEdit(e.target.value); }} onBlur={() => setDraft(null)} />;
}

export default function Transcript({ project, cues, selected, time, system, settings, onSelect, onPlay, setCues, change, split, add, transcribe, translate, openModels, saveSettings }) {
  const installed = system.installedWhisper;
  const preferred = [settings.model, system.recommendedModel].find((m) => installed.includes(m)) || installed[0] || '';
  const [model, setModel] = useState(preferred);
  const [language, setLanguage] = useState('');
  const [target, setTarget] = useState('');
  const list = useRef(null);
  const chosen = installed.includes(model) ? model : preferred;
  const activeId = cues.find((c) => time >= c.start && time < c.end)?.id;

  useEffect(() => { list.current?.querySelector(`[data-id="${selected || activeId}"]`)?.scrollIntoView({ block: 'nearest' }); }, [selected, activeId]);

  const packs = system.installedTranslation;
  const reachable = packs.filter((p) => p.from === project.language).map((p) => p.to);
  if (reachable.includes('en')) packs.filter((p) => p.from === 'en' && p.to !== project.language).forEach((p) => reachable.push(p.to));
  const targets = [...new Set(reachable)];

  const setTiming = (cue, start, end) => setCues((all) => {
    const mode = start !== cue.start ? 'start' : 'end';
    const [s, e] = C.fitRange(all, cue.id, start, end, project.video.duration, mode);
    return all.map((c) => (c.id === cue.id ? C.retime(c, s, e) : c));
  });

  const run = () => {
    if (project.tracks.original.length && !window.confirm('Transcribe again? This replaces all captions and translations. You can undo it.')) return;
    transcribe(chosen, language);
  };

  return (
    <aside className="transcript">
      <div className="panel-title">Transcript</div>
      <div className="controls">
        {installed.length ? (
          <>
            <label>Model<select value={chosen} onChange={(e) => setModel(e.target.value)}>{installed.map((m) => <option key={m}>{m}</option>)}</select></label>
            <label>Spoken language<select value={language} onChange={(e) => setLanguage(e.target.value)}>{LANGUAGES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>
            <label>Words per caption<input type="number" min="1" max="20" value={settings.maxWords}
              onChange={(e) => saveSettings({ maxWords: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} /></label>
            <button className="primary" onClick={run}>{project.tracks.original.length ? 'Transcribe again' : 'Transcribe'}</button>
          </>
        ) : (
          <>
            <p className="muted">Download a speech model to start. For this computer, <strong>{system.recommendedModel}</strong> is suggested.</p>
            <button className="primary" onClick={openModels}>Download a model</button>
          </>
        )}
      </div>
      {project.tracks.original.length > 0 && (
        <div className="controls">
          <label>Track<select value={project.active} onChange={(e) => change((p) => ({ ...p, active: e.target.value }))}>
            {Object.keys(project.tracks).map((k) => <option key={k} value={k}>{k === 'original' ? `Original (${languageName(project.language) || 'manual'})` : languageName(k)}</option>)}
          </select></label>
          {project.active !== 'original' && <button onClick={() => change((p) => {
            const tracks = { ...p.tracks }; delete tracks[p.active]; return { ...p, tracks, active: 'original' };
          })}>Remove translation</button>}
          {!project.language && project.active === 'original' && (
            <label>Caption language<select value="" onChange={(e) => change((p) => ({ ...p, language: e.target.value }))}>
              <option value="">Choose to translate</option>{LANGUAGES.slice(1).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
            </select></label>
          )}
          {targets.length ? (
            <div className="row">
              <select aria-label="Translate to" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Translate to…</option>{targets.map((t) => <option key={t} value={t}>{languageName(t)}</option>)}
              </select>
              <button disabled={!targets.includes(target)} onClick={() => translate(target)}>Translate</button>
            </div>
          ) : <button onClick={openModels}>Get translation languages</button>}
        </div>
      )}
      <div className="row toolbar">
        <button onClick={add}>+ Add</button>
        <button onClick={split} disabled={!cues.length}>Split at playhead</button>
      </div>
      <ol className="cues" ref={list}>
        {cues.map((cue) => (
          <li key={cue.id} data-id={cue.id} className={`${cue.id === selected ? 'selected' : ''} ${cue.id === activeId ? 'active' : ''}`}>
            <div className="cue-head">
              <TimeField label="Start time" value={cue.start} onCommit={(v) => setTiming(cue, v, cue.end)} />
              <span>→</span>
              <TimeField label="End time" value={cue.end} onCommit={(v) => setTiming(cue, cue.start, v)} />
              <button title="Play from here" onClick={() => onPlay(cue)}>▶</button>
              <button title="Merge with next" onClick={() => setCues((all) => C.mergeNext(all, cue.id))}>⇣</button>
              <button title="Delete caption" onClick={() => setCues((all) => all.filter((c) => c.id !== cue.id))}>✕</button>
            </div>
            <CueText cue={cue} onFocus={() => onSelect(cue)}
              onEdit={(text) => setCues((all) => all.map((c) => (c.id === cue.id ? C.editText(c, text) : c)), `text-${cue.id}`)} />
          </li>
        ))}
        {!cues.length && <li className="muted empty">No captions yet. Transcribe the video or add one by hand.</li>}
      </ol>
    </aside>
  );
}
