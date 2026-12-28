import React, { useEffect, useState } from 'react';
import { job, rpc } from '../lib/api.js';

export default function ModelsDialog({ system, settings, saveSettings, onClose, refresh, fail }) {
  const [index, setIndex] = useState(null);
  const [indexError, setIndexError] = useState('');
  const [busy, setBusy] = useState(null);
  const [filter, setFilter] = useState('');
  const loadIndex = (reload) => {
    setIndexError('');
    rpc('models.translationIndex', { refresh: reload }).then(setIndex).catch((e) => setIndexError(e.message));
  };
  useEffect(() => loadIndex(false), []);

  const download = async (key, method, params) => {
    const handle = job(method, params, (e) => setBusy((b) => b && { ...b, progress: e.progress }));
    setBusy({ key, progress: null, cancel: handle.cancel });
    try { await handle.done; } catch (error) { fail(error); }
    setBusy(null);
    refresh();
  };
  const remove = (kind, name) => rpc('models.delete', { kind, name }).then(refresh).catch(fail);

  const action = (key, installed, onDownload, onDelete) => {
    if (busy?.key === key) return <><progress value={busy.progress ?? undefined} /><button onClick={busy.cancel}>Cancel</button></>;
    if (installed) return <><span className="ok">Installed</span><button disabled={!!busy} onClick={onDelete}>Delete</button></>;
    return <button disabled={!!busy} onClick={onDownload}>Download</button>;
  };
  const installedPairs = system.installedTranslation.map((p) => p.id);
  const pairs = (index || system.installedTranslation).filter((p) => `${p.fromName} ${p.toName}`.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="overlay">
      <div className="dialog wide">
        <div className="row"><h2>Models</h2><div className="spacer" /><button disabled={!!busy} onClick={onClose}>Close</button></div>
        <p className="muted">Downloads need internet once. After that everything runs offline.</p>
        <label className="field">Run speech recognition on
          <select value={settings.device} onChange={(e) => saveSettings({ device: e.target.value })}>
            <option value="auto">Automatic ({system.cuda ? 'NVIDIA GPU' : 'CPU'})</option>
            <option value="cpu">CPU</option>
            {system.cuda && <option value="cuda">NVIDIA GPU</option>}
          </select>
        </label>
        <h3>Speech recognition</h3>
        <ul className="models">
          {Object.entries(system.whisperModels).map(([name, m]) => (
            <li key={name}>
              <div><strong>{name}</strong> <span className="muted">{m.size}</span>{name === system.recommendedModel && <span className="badge">Suggested</span>}<br /><span className="muted">{m.note}</span></div>
              {action(name, system.installedWhisper.includes(name), () => download(name, 'models.downloadWhisper', { name }), () => remove('whisper', name))}
            </li>
          ))}
        </ul>
        <h3>Translation languages</h3>
        <div className="row">
          <input placeholder="Search, e.g. Hindi" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button onClick={() => loadIndex(true)}>Refresh list</button>
        </div>
        {indexError && <p className="error-text">{indexError}</p>}
        {!index && !indexError && <p className="muted">Loading the language list…</p>}
        <ul className="models">
          {pairs.map((p) => (
            <li key={p.id}>
              <div>{p.fromName} → {p.toName}</div>
              {action(p.id, installedPairs.includes(p.id), () => download(p.id, 'models.downloadTranslation', { pair_id: p.id }), () => remove('translation', p.id))}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
