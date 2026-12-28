import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { job, rpc } from './lib/api.js';
import * as C from './lib/captions.js';
import Preview from './components/Preview.jsx';
import Transcript from './components/Transcript.jsx';
import Timeline from './components/Timeline.jsx';
import StylePanel from './components/StylePanel.jsx';
import ModelsDialog from './components/ModelsDialog.jsx';
import ExportDialog from './components/ExportDialog.jsx';
import Start from './components/Start.jsx';

// Undo history. Edits sharing a "group" within a second collapse into one step.
function history(state, action) {
  const { past, present, future } = state;
  switch (action.type) {
    case 'open':
      return { past: [], present: action.project, future: [] };
    case 'change': {
      if (!present) return state;
      const next = action.change(present);
      if (next === present) return state;
      const now = Date.now();
      const merge = action.group && action.group === state.group && now - state.time < 1000;
      return { past: merge ? past : [...past.slice(-99), present], present: next, future: [], group: action.group, time: now };
    }
    case 'undo':
      return past.length ? { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] } : state;
    case 'redo':
      return future.length ? { past: [...past, present], present: future[0], future: future.slice(1) } : state;
    default:
      return state;
  }
}

export default function App() {
  const [state, dispatch] = useReducer(history, { past: [], present: null, future: [] });
  const project = state.present;
  const [system, setSystem] = useState(null);
  const [settings, setSettings] = useState(null);
  const [selected, setSelected] = useState(null);
  const [time, setTime] = useState(0);
  const [dialog, setDialog] = useState(null);
  const [task, setTask] = useState(null);
  const [toast, setToast] = useState(null);
  const video = useRef(null);
  const saveTimer = useRef(null);
  const latest = useRef(null);
  latest.current = project;

  const notify = useCallback((message, kind = 'info') => setToast({ message, kind, key: Date.now() }), []);
  const fail = useCallback((error) => { if (!error.cancelled) notify(error.message, 'error'); }, [notify]);
  const refreshSystem = useCallback(() => rpc('system').then(setSystem).catch(fail), [fail]);

  useEffect(() => {
    refreshSystem();
    rpc('settings').then(setSettings).catch(fail);
  }, [refreshSystem, fail]);

  useEffect(() => {
    if (!toast || toast.kind === 'error') return undefined;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current);
    if (latest.current) await rpc('projects.save', { project: latest.current });
  }, []);
  useEffect(() => {
    if (!project) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => flush().catch(fail), 600);
  }, [project, flush, fail]);
  useEffect(() => window.studio.onFlush(() => flush().catch(() => {})), [flush]);

  const change = useCallback((fn, group) => dispatch({ type: 'change', change: fn, group }), []);
  const cues = project ? project.tracks[project.active] || [] : [];
  const setCues = useCallback((fn, group) => change((p) => {
    const before = p.tracks[p.active] || [];
    const after = fn(before);
    return after === before ? p : { ...p, tracks: { ...p.tracks, [p.active]: after } };
  }, group), [change]);
  const saveSettings = (changes) => rpc('settings', { changes }).then(setSettings).catch(fail);

  const seek = useCallback((t) => {
    if (video.current) video.current.currentTime = Math.max(0, t);
    setTime(Math.max(0, t));
  }, []);

  const open = useCallback((p) => {
    dispatch({ type: 'open', project: p });
    setSelected(null);
    setTime(0);
  }, []);

  const importVideo = useCallback(async (path) => {
    try {
      const file = path || (await window.studio.openVideo());
      if (!file) return;
      await flush();
      const info = await rpc('probe', { path: file });
      open(await rpc('projects.create', { video: info }));
      if (info.hdr) notify('This is an HDR video. The export is standard dynamic range and colours may look different.');
    } catch (error) { fail(error); }
  }, [flush, open, notify, fail]);

  // Runs one long task with the progress overlay.
  const runTask = useCallback(async (title, method, params) => {
    const handle = job(method, params, (e) => setTask((t) => t && { ...t, progress: e.progress, message: e.message }));
    setTask({ title, progress: null, message: '', cancel: handle.cancel });
    try {
      return await handle.done;
    } finally {
      setTask(null);
    }
  }, []);

  const transcribe = async (model, language) => {
    const id = project.id;
    try {
      video.current?.pause();
      const result = await runTask('Transcribing', 'transcribe', {
        path: project.video.path, model, language, device: settings.device,
        options: { max_chars: settings.maxChars, max_words: settings.maxWords },
      });
      if (latest.current?.id !== id) return;
      change((p) => ({ ...p, language: result.language, active: 'original', tracks: { original: result.cues } }));
      saveSettings({ model });
      notify(result.notice || `Created ${result.cues.length} captions (${result.language}).`);
    } catch (error) { fail(error); }
  };

  const translate = async (target) => {
    const id = project.id;
    try {
      const result = await runTask('Translating', 'translate', { cues: project.tracks.original, source: project.language, target });
      if (latest.current?.id !== id) return;
      change((p) => ({ ...p, active: target, tracks: { ...p.tracks, [target]: result } }));
      setSelected(null);
    } catch (error) { fail(error); }
  };

  const split = useCallback(() => {
    const cue = cues.find((c) => c.id === selected) || cues.find((c) => time >= c.start && time < c.end);
    if (cue) setCues((list) => C.split(list, cue.id, time));
  }, [cues, selected, time, setCues]);

  const add = useCallback(() => {
    const result = C.addCue(cues, time, project?.video.duration);
    if (!result) return notify('Move the playhead to an empty spot on the timeline first.');
    setCues(() => result.cues);
    setSelected(result.cue.id);
  }, [cues, time, project, setCues, notify]);

  useEffect(() => {
    const onKey = (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== 'range';
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === 's') { e.preventDefault(); flush().then(() => notify('Project saved.')).catch(fail); return; }
      if (typing || !project || dialog || task) return;
      if ((e.ctrlKey || e.metaKey) && key === 'z') { e.preventDefault(); dispatch({ type: e.shiftKey ? 'redo' : 'undo' }); }
      else if ((e.ctrlKey || e.metaKey) && key === 'y') { e.preventDefault(); dispatch({ type: 'redo' }); }
      else if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); const v = video.current; if (v) v.paused ? v.play() : v.pause(); }
      else if (key === 'arrowleft' && e.target.type !== 'range') seek(time - (e.shiftKey ? 5 : 1 / project.video.fps));
      else if (key === 'arrowright' && e.target.type !== 'range') seek(time + (e.shiftKey ? 5 : 1 / project.video.fps));
      else if (key === 'delete' && selected) { setCues((list) => list.filter((c) => c.id !== selected)); setSelected(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [project, dialog, task, time, selected, seek, setCues, flush, notify, fail]);

  const drop = (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) window.studio.pathFor(file).then((p) => p ? importVideo(p) : notify('That is not a supported video file.', 'error'));
  };

  const goHome = async () => { await flush().catch(fail); dispatch({ type: 'open', project: null }); };

  if (!system || !settings) {
    return <div className="boot">{toast ? <p className="error-text">{toast.message}</p> : 'Starting Caption Studio…'}</div>;
  }

  return (
    <div className="app" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <header>
        <button className="brand" onClick={goHome} title="All projects"><span className="logo">CC</span> Caption Studio</button>
        {project && (
          <input className="project-name" aria-label="Project name" value={project.name}
            onChange={(e) => change((p) => ({ ...p, name: e.target.value }), 'name')} />
        )}
        <div className="spacer" />
        {project && <button onClick={() => dispatch({ type: 'undo' })} disabled={!state.past.length} title="Undo (Ctrl+Z)">↶ Undo</button>}
        {project && <button onClick={() => dispatch({ type: 'redo' })} disabled={!state.future.length} title="Redo (Ctrl+Y)">↷ Redo</button>}
        <button onClick={() => importVideo()}>Import video</button>
        <button onClick={() => setDialog('models')}>Models</button>
        {project && <button className="primary" onClick={() => { video.current?.pause(); setDialog('export'); }} disabled={!cues.length}>Export</button>}
      </header>

      {!project ? (
        <Start system={system} onImport={() => importVideo()} onOpen={(id) => rpc('projects.load', { project_id: id }).then(open).catch(fail)} fail={fail} />
      ) : (
        <main>
          <Transcript project={project} cues={cues} selected={selected} time={time} system={system} settings={settings}
            onSelect={(cue) => {
              setSelected(cue.id);
              // Land inside the caption, past its entrance animation, so it is visible while editing.
              if (time < cue.start || time >= cue.end) seek(cue.start + Math.min(0.5, (cue.end - cue.start) / 2));
            }}
            onPlay={(cue) => { setSelected(cue.id); seek(cue.start); video.current?.play(); }}
            setCues={setCues} change={change} split={split} add={add} transcribe={transcribe} translate={translate}
            openModels={() => setDialog('models')} saveSettings={saveSettings} />
          <Preview key={project.id} project={project} cues={cues} videoRef={video} time={time} onTime={setTime}
            change={change} runTask={runTask} fail={fail} />
          <StylePanel style={project.style} system={system} change={change} fail={fail} />
          <Timeline project={project} cues={cues} time={time} selected={selected} onSelect={setSelected}
            onSeek={seek} setCues={setCues} />
        </main>
      )}

      {dialog === 'models' && <ModelsDialog system={system} settings={settings} saveSettings={saveSettings}
        onClose={() => setDialog(null)} refresh={refreshSystem} fail={fail} />}
      {dialog === 'export' && project && <ExportDialog project={project} cues={cues} system={system} settings={settings}
        saveSettings={saveSettings} runTask={runTask} notify={notify} fail={fail} onClose={() => setDialog(null)} />}
      {task && (
        <div className="overlay">
          <div className="dialog task">
            <h2>{task.title}</h2>
            <progress value={task.progress ?? undefined} />
            <p>{task.progress != null && `${Math.round(task.progress * 100)}% · `}{task.message}</p>
            <button onClick={task.cancel}>Cancel</button>
          </div>
        </div>
      )}
      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)} aria-label="Dismiss">✕</button>
        </div>
      )}
    </div>
  );
}
