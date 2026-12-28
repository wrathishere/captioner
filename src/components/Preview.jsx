import React, { useEffect, useRef, useState } from 'react';
import JASSUB from 'jassub';
import { rpc } from '../lib/api.js';
import { formatTime } from '../lib/captions.js';

const asset = (name) => new URL(`jassub/${name}`, window.location.href).href;

export default function Preview({ project, cues, videoRef, time, onTime, change, runTask, fail }) {
  const { video, style } = project;
  const [source, setSource] = useState(() => window.studio.mediaUrl(video.path));
  const [playing, setPlaying] = useState(false);
  const [broken, setBroken] = useState(false);
  const [muted, setMuted] = useState(false);
  const renderer = useRef(null); // { instance, fontsKey, ready }
  const request = useRef(0);
  const proxied = useRef(false);
  const stage = useRef(null);

  const useProxy = async () => {
    if (proxied.current) { setBroken(true); return; }
    proxied.current = true;
    try {
      const path = await runTask('Preparing a preview copy', 'proxy', { path: video.path });
      setSource(window.studio.mediaUrl(path));
    } catch (error) { setBroken(true); fail(error); }
  };

  // Chromium plays H.264/VP9/AV1 in MP4/WebM; other formats get a preview copy.
  const checkPicture = () => { if (videoRef.current && !videoRef.current.videoWidth) useProxy(); };

  // A paused video presents no new frames, so re-seek to make the caption layer redraw.
  const repaint = () => [60, 350].forEach((delay) => setTimeout(() => {
    const v = videoRef.current;
    if (v && v.paused) renderer.current?.instance.setCurrentTime(true, v.currentTime);
  }, delay));

  useEffect(() => {
    const id = ++request.current;
    const timer = setTimeout(async () => {
      try {
        const result = await rpc('preview', { cues, style, width: video.width, height: video.height });
        if (id !== request.current || !videoRef.current) return;
        // One engine per video: recreating it on a font change left the preview blank.
        const known = renderer.current?.fonts || new Set();
        const added = await Promise.all(result.fonts.filter((f) => !known.has(f)).map(async (f) =>
          [f, new Uint8Array(await (await fetch(window.studio.mediaUrl(f))).arrayBuffer())]));
        if (id !== request.current || !videoRef.current) return;
        if (!renderer.current) {
          const instance = new JASSUB({
            video: videoRef.current, subContent: result.ass, fonts: added.map(([, data]) => data),
            workerUrl: asset('jassub-worker.js'), wasmUrl: asset('jassub-worker.wasm'),
            legacyWasmUrl: asset('jassub-worker.wasm.js'), modernWasmUrl: asset('jassub-worker-modern.wasm'),
            availableFonts: { 'liberation sans': asset('default.woff2') }, useLocalFonts: false,
            offscreenRender: false, onDemandRender: false,
          });
          renderer.current = { instance, fonts: new Set() };
          instance.addEventListener('ready', () => repaint());
        } else {
          added.forEach(([, data]) => renderer.current.instance.addFont(data));
          renderer.current.instance.setTrack(result.ass);
        }
        added.forEach(([file]) => renderer.current.fonts.add(file));
        repaint();
      } catch (error) { fail(error); }
    }, 60);
    return () => clearTimeout(timer);
  }, [cues, style, video, source]);

  useEffect(() => () => { request.current++; renderer.current?.instance.destroy(); renderer.current = null; }, []);

  // Smooth playhead while playing.
  useEffect(() => {
    if (!playing) return undefined;
    let frame;
    const tick = () => { onTime(videoRef.current.currentTime); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // Drag on the picture to position captions.
  const place = (e) => {
    const box = stage.current.querySelector('video').getBoundingClientRect();
    const scale = Math.min(box.width / video.width, box.height / video.height);
    const w = video.width * scale;
    const h = video.height * scale;
    const x = ((e.clientX - box.left - (box.width - w) / 2) / w) * 100;
    const y = ((e.clientY - box.top - (box.height - h) / 2) / h) * 100;
    const clamp = (v) => Math.round(Math.max(3, Math.min(97, v)) * 10) / 10;
    change((p) => ({ ...p, style: { ...p.style, x: clamp(x), y: clamp(y) } }), 'position');
  };
  const startDrag = (e) => {
    if (!e.shiftKey) { const v = videoRef.current; if (v) v.paused ? v.play() : v.pause(); return; }
    place(e);
    const stop = () => { window.removeEventListener('pointermove', place); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', place);
    window.addEventListener('pointerup', stop);
  };

  return (
    <section className="preview">
      <div className="stage" ref={stage} onPointerDown={startDrag} title="Click to play or pause. Shift+drag to move the captions.">
        <div className="holder">
          <video ref={videoRef} src={source} preload="auto" playsInline muted={muted}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
            onSeeked={(e) => onTime(e.target.currentTime)} onTimeUpdate={(e) => onTime(e.target.currentTime)}
            onLoadedData={checkPicture} onError={useProxy} />
        </div>
        {broken && <p className="error-text">This video cannot be previewed. Check that the file still exists at {video.path}</p>}
      </div>
      <div className="transport">
        <button onClick={() => { const v = videoRef.current; v.paused ? v.play() : v.pause(); }} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
        <span className="clock">{formatTime(time)} / {formatTime(video.duration)}</span>
        <input type="range" aria-label="Seek" min="0" max={video.duration || 1} step="0.01" value={time}
          onChange={(e) => { videoRef.current.currentTime = Number(e.target.value); onTime(Number(e.target.value)); }} />
        <button onClick={() => setMuted(!muted)}>{muted ? 'Unmute' : 'Mute'}</button>
        <span className="muted">{video.width}×{video.height}</span>
      </div>
    </section>
  );
}
