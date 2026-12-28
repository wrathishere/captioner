import React, { useEffect, useRef, useState } from 'react';
import { rpc } from '../lib/api.js';
import * as C from '../lib/captions.js';

export default function Timeline({ project, cues, time, selected, onSelect, onSeek, setCues }) {
  const { duration, path } = project.video;
  const [zoom, setZoom] = useState(60); // pixels per second
  const [wave, setWave] = useState(null);
  const [drag, setDrag] = useState(null);
  const scroller = useRef(null);
  const canvas = useRef(null);
  const [view, setView] = useState({ left: 0, width: 1000 });
  const width = Math.max(view.width, duration * zoom);

  useEffect(() => { setWave(null); if (project.video.audioCodec) rpc('waveform', { path }).then((w) => setWave({ ...w, max: w.peaks.reduce((a, b) => Math.max(a, b), 0.05) })).catch(() => setWave(null)); }, [path]);
  useEffect(() => {
    const measure = () => setView({ left: scroller.current.scrollLeft, width: scroller.current.clientWidth });
    const observer = new ResizeObserver(measure);
    observer.observe(scroller.current);
    return () => observer.disconnect();
  }, []);
  // Follow the playhead.
  useEffect(() => {
    const el = scroller.current;
    const x = time * zoom;
    if (!drag && (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40)) el.scrollLeft = Math.max(0, x - 80);
  }, [time, zoom]);

  // Only the visible part is drawn, so long videos stay fast.
  useEffect(() => {
    const el = canvas.current;
    el.width = view.width;
    el.height = 76;
    const g = el.getContext('2d');
    g.fillStyle = '#7b8199';
    g.font = '10px system-ui';
    const step = [0.5, 1, 2, 5, 10, 30, 60, 300].find((s) => s * zoom >= 60) || 600;
    for (let t = Math.floor(view.left / zoom / step) * step; t * zoom < view.left + view.width; t += step) {
      const x = t * zoom - view.left;
      g.fillRect(x, 0, 1, 6);
      g.fillText(C.formatTime(t).replace(/\.000$/, ''), x + 3, 12);
    }
    if (!wave) return;
    g.fillStyle = '#4a5170';
    for (let x = 0; x < view.width; x++) {
      const from = Math.floor(((view.left + x) / zoom) * wave.perSecond);
      const to = Math.max(from + 1, Math.floor(((view.left + x + 1) / zoom) * wave.perSecond));
      let peak = 0;
      for (let i = from; i < to && i < wave.peaks.length; i++) peak = Math.max(peak, wave.peaks[i]);
      const h = (peak / (wave.max || 1)) * 56;
      g.fillRect(x, 46 - h / 2, 1, h);
    }
  }, [wave, view, zoom]);

  const timeAt = (clientX) => Math.max(0, Math.min(duration, (clientX - scroller.current.getBoundingClientRect().left + scroller.current.scrollLeft) / zoom));

  const startDrag = (e, cue, mode) => {
    e.stopPropagation();
    onSelect(cue.id);
    const origin = e.clientX;
    let range = null;
    const move = (ev) => {
      const delta = (ev.clientX - origin) / zoom;
      if (Math.abs(ev.clientX - origin) < 3 && !range) return;
      const [s, en] = C.fitRange(cues, cue.id, mode === 'end' ? cue.start : cue.start + delta, mode === 'start' ? cue.end : cue.end + delta, duration, mode);
      range = { id: cue.id, start: s, end: en };
      setDrag(range);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      if (range) setCues((all) => all.map((c) => (c.id === range.id ? C.retime(c, range.start, range.end) : c)));
      else onSeek(cue.start + Math.min(0.5, (cue.end - cue.start) / 2));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const scrub = (e) => {
    onSelect(null);
    onSeek(timeAt(e.clientX));
    const move = (ev) => onSeek(timeAt(ev.clientX));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <section className="timeline">
      <div className="timeline-bar">
        <span className="panel-title">Timeline</span>
        <span className="muted">Drag a caption to move it, or its edges to trim.</span>
        <div className="spacer" />
        <label>Zoom <input type="range" min="5" max="300" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} /></label>
      </div>
      <div className="scroller" ref={scroller} onScroll={(e) => setView({ left: e.target.scrollLeft, width: e.target.clientWidth })}>
        <div className="track" style={{ width }} onPointerDown={scrub}>
          <canvas ref={canvas} style={{ left: view.left }} />
          {cues.filter((c) => c.end * zoom > view.left - 200 && c.start * zoom < view.left + view.width + 200).map((cue) => {
            const shown = drag?.id === cue.id ? drag : cue;
            return (
              <div key={cue.id} className={`block ${cue.id === selected ? 'selected' : ''}`}
                style={{ left: shown.start * zoom, width: Math.max(6, (shown.end - shown.start) * zoom) }}
                onPointerDown={(e) => startDrag(e, cue, 'move')} title={C.cueText(cue)}>
                <i className="handle left" onPointerDown={(e) => startDrag(e, cue, 'start')} />
                <span>{C.cueText(cue)}</span>
                <i className="handle right" onPointerDown={(e) => startDrag(e, cue, 'end')} />
              </div>
            );
          })}
          <div className="playhead" style={{ left: time * zoom }} />
        </div>
      </div>
    </section>
  );
}
