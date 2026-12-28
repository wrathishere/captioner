import React, { useEffect, useState } from 'react';
import { rpc } from '../lib/api.js';

export default function Start({ system, onImport, onOpen, fail }) {
  const [projects, setProjects] = useState([]);
  const load = () => rpc('projects.list').then(setProjects).catch(fail);
  useEffect(() => { load(); }, []);
  return (
    <div className="start">
      <div className="drop">
        <h1>Caption your videos, on your own computer</h1>
        <p>Drop a video here, or</p>
        <button className="primary big" onClick={onImport}>Import video</button>
        <p className="muted">
          {system.cuda ? `NVIDIA ${system.gpu.name} detected: GPU acceleration on.` : 'No compatible NVIDIA GPU: using the CPU.'}
          {' '}{system.ramGb} GB RAM · suggested model: {system.recommendedModel}
        </p>
      </div>
      {projects.length > 0 && (
        <section>
          <h2>Recent projects</h2>
          <ul className="projects">
            {projects.map((p) => (
              <li key={p.id}>
                <button className="open" onClick={() => onOpen(p.id)}><strong>{p.name}</strong><span>{p.path}</span></button>
                <button onClick={() => { if (window.confirm(`Delete the project "${p.name}"? The video file is not deleted.`)) rpc('projects.delete', { project_id: p.id }).then(load).catch(fail); }}>Delete</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
