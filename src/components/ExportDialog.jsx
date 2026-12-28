import React from 'react';
import { rpc } from '../lib/api.js';

export default function ExportDialog({ project, cues, system, settings, saveSettings, runTask, notify, fail, onClose }) {
  const options = settings.export;
  const set = (key, value) => saveSettings({ export: { ...options, [key]: value } });
  const suffix = project.active === 'original' ? '' : `.${project.active}`;
  const safeName = project.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'captions';
  const nvenc = options.codec === 'h265' ? system.nvencH265 : system.nvencH264;

  const select = (label, key, choices) => (
    <label className="field">{label}
      <select value={options[key]} onChange={(e) => set(key, e.target.value)}>{choices.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
    </label>
  );

  const exportSrt = async () => {
    try {
      const output = await window.studio.saveFile(`${safeName}${suffix}.srt`, 'srt');
      if (!output) return;
      await rpc('exportSrt', { cues, output });
      notify(`Subtitles saved to ${output}`);
      window.studio.showItem(output);
    } catch (error) { fail(error); }
  };

  const exportVideo = async () => {
    try {
      const output = await window.studio.saveFile(`${safeName}${suffix}.captioned.mp4`, 'video');
      if (!output) return;
      onClose();
      const result = await runTask('Rendering video', 'render', { source: project.video.path, cues, style: project.style, output, settings: options });
      notify(`${result.notice ? `${result.notice} ` : ''}Video saved to ${result.output} (encoded on ${result.encoder}).`);
      window.studio.showItem(result.output);
    } catch (error) { fail(error); }
  };

  return (
    <div className="overlay">
      <div className="dialog">
        <div className="row"><h2>Export</h2><div className="spacer" /><button onClick={onClose}>Close</button></div>
        {select('Resolution', 'resolution', [['source', `Source (${project.video.width}×${project.video.height})`], ['1080', 'Up to 1080p'], ['720', 'Up to 720p']])}
        {select('Format', 'codec', [['h264', 'H.264 (plays everywhere)'], ['h265', 'H.265 (smaller files)']])}
        {select('Quality', 'quality', [['high', 'High'], ['balanced', 'Balanced'], ['small', 'Smaller file']])}
        {select('Encoder', 'encoder', [['auto', `Automatic (${nvenc ? 'NVIDIA' : 'CPU'})`], ['cpu', 'CPU'], ...(nvenc ? [['gpu', 'NVIDIA GPU']] : [])])}
        <div className="row end">
          <button onClick={exportSrt}>Export SRT</button>
          <button className="primary" onClick={exportVideo}>Render video</button>
        </div>
      </div>
    </div>
  );
}
