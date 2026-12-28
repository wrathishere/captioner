import React, { useEffect, useState } from 'react';
import { rpc } from '../lib/api.js';

export default function StylePanel({ style, system, change, fail }) {
  const [presets, setPresets] = useState({ builtin: {}, user: {} });
  const [tab, setTab] = useState('style');
  const [name, setName] = useState('');
  const load = () => rpc('presets.list').then(setPresets).catch(fail);
  useEffect(() => { load(); }, []);

  const set = (key, value) => change((p) => ({ ...p, style: { ...p.style, [key]: value } }), `style-${key}`);
  const apply = (preset) => change((p) => ({ ...p, style: { ...p.style, ...preset } }));
  const slider = (label, key, min, max, step = 0.1) => (
    <label className="field">{label}<span>{style[key]}</span>
      <input type="range" min={min} max={max} step={step} value={style[key]} onChange={(e) => set(key, Number(e.target.value))} />
    </label>
  );
  const colour = (label, key) => <label className="field inline">{label}<input type="color" value={style[key]} onChange={(e) => set(key, e.target.value.toUpperCase())} /></label>;
  const toggle = (label, key) => <label className="check"><input type="checkbox" checked={style[key]} onChange={(e) => set(key, e.target.checked)} />{label}</label>;
  const choice = (label, key, options) => (
    <label className="field">{label}
      <select value={style[key]} onChange={(e) => set(key, e.target.value)}>{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
    </label>
  );

  return (
    <aside className="style">
      <div className="tabs">
        {[['style', 'Style'], ['motion', 'Animation'], ['presets', 'Presets']].map(([id, label]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      <div className="scroll">
        {tab === 'style' && (
          <>
            {choice('Font', 'font', system.fonts.map((f) => [f, f]))}
            {slider('Size (% of height)', 'size', 2, 15)}
            <div className="row">{toggle('Bold', 'bold')}{toggle('Italic', 'italic')}{toggle('UPPERCASE', 'uppercase')}</div>
            {slider('Letter spacing', 'spacing', 0, 2, 0.05)}
            <h3>Colours</h3>
            {colour('Text', 'color')}
            {colour('Highlight', 'highlight')}
            <h3>Outline and shadow</h3>
            {colour('Outline colour', 'outlineColor')}
            {slider('Outline width', 'outline', 0, 2, 0.05)}
            {toggle('Background box', 'box')}
            {style.box ? (
              <>{colour('Box colour', 'boxColor')}{slider('Box opacity', 'boxOpacity', 0, 1, 0.05)}</>
            ) : (
              <>{colour('Shadow colour', 'shadowColor')}{slider('Shadow distance', 'shadow', 0, 2, 0.05)}{slider('Shadow opacity', 'shadowOpacity', 0, 1, 0.05)}</>
            )}
            <h3>Position</h3>
            <div className="row">
              {[['Top', 15], ['Middle', 50], ['Bottom', 82]].map(([n, y]) => <button key={n} onClick={() => apply({ x: 50, y })}>{n}</button>)}
            </div>
            {slider('Horizontal %', 'x', 0, 100, 0.5)}
            {slider('Vertical %', 'y', 0, 100, 0.5)}
            {slider('Maximum width %', 'maxWidth', 30, 100, 1)}
            {choice('Alignment', 'align', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']])}
          </>
        )}
        {tab === 'motion' && (
          <>
            {choice('Entrance', 'animation', [['none', 'None'], ['fade', 'Fade'], ['pop', 'Pop'], ['slide', 'Slide up']])}
            {slider('Entrance length (ms)', 'animationMs', 60, 600, 10)}
            {choice('Word effect', 'wordEffect', [['none', 'None'], ['highlight', 'Highlight current word'], ['fill', 'Karaoke fill'],
              ['reveal', 'Word-by-word reveal'], ['reveal-highlight', 'Reveal + highlight']])}
            <p className="muted">Play the video to see the animation. The preview uses the same caption engine as the export.</p>
          </>
        )}
        {tab === 'presets' && (
          <>
            {Object.entries(presets.builtin).map(([n, s]) => <button key={n} className="preset" onClick={() => apply(s)}>{n}</button>)}
            <h3>My presets</h3>
            {Object.entries(presets.user).map(([n, s]) => (
              <div className="row" key={n}>
                <button className="preset" onClick={() => apply(s)}>{n}</button>
                <button title="Delete preset" onClick={() => rpc('presets.delete', { name: n }).then(load).catch(fail)}>✕</button>
              </div>
            ))}
            <div className="row">
              <input placeholder="Preset name" value={name} onChange={(e) => setName(e.target.value)} />
              <button disabled={!name.trim()} onClick={() => rpc('presets.save', { name, style }).then(() => { setName(''); load(); }).catch(fail)}>Save current</button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
