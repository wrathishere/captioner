// Thin wrapper over the bridge exposed by electron/preload.js.
let counter = 0;
const listeners = new Map();
window.studio.onProgress((e) => listeners.get(e.id)?.(e));

export async function rpc(method, params) {
  const reply = await window.studio.rpc(method, params, ++counter);
  if (reply.error) throw Object.assign(new Error(reply.error), { cancelled: reply.cancelled });
  return reply.result;
}

// A long task with progress and cancellation.
export function job(method, params, onProgress) {
  const id = ++counter;
  listeners.set(id, onProgress);
  const done = window.studio.rpc(method, params, id).then((reply) => {
    listeners.delete(id);
    if (reply.error) throw Object.assign(new Error(reply.error), { cancelled: reply.cancelled });
    return reply.result;
  });
  return { done, cancel: () => window.studio.cancel(id) };
}
