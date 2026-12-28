"""Development only: run the interface in a browser against the real backend.

Stands in for electron/main.js and preload.js. Usage: browser_harness.py VIDEO DATA_DIR
"""
import json
import os
import subprocess
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VIDEO, DATA = sys.argv[1], sys.argv[2]
env = {**os.environ, "CAPTION_STUDIO_DATA": DATA, "CAPTION_STUDIO_FONTS": str(ROOT / "vendor" / "fonts")}
backend = subprocess.Popen([sys.executable, "-u", str(ROOT / "backend" / "server.py")], env=env,
                           stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")
waiting, progress, lock = {}, [], threading.Lock()


def reader():
    for line in backend.stdout:
        message = json.loads(line)
        if message.get("event"):
            progress.append(message)
        else:
            entry = waiting.pop(message["id"])
            entry[1] = message
            entry[0].set()


threading.Thread(target=reader, daemon=True).start()
BRIDGE = """
const listeners = new Set();
const post = (url, body) => fetch(url, {method:'POST', body:JSON.stringify(body)}).then(r => r.json());
setInterval(async () => (await post('/progress', {})).forEach(e => listeners.forEach(f => f(e))), 200);
window.studio = {
  rpc: (method, params, id) => post('/rpc', {id, method, params}),
  cancel: (id) => post('/cancel', {id}),
  onProgress: (f) => (listeners.add(f), () => listeners.delete(f)),
  onFlush: () => () => {},
  openVideo: async () => %s,
  saveFile: async (name) => %s + '/' + name,
  pathFor: async () => null,
  mediaUrl: (p) => '/media/' + encodeURIComponent(p),
  showItem: () => {},
};
""" % (json.dumps(VIDEO), json.dumps(DATA))
TYPES = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
         ".mp4": "video/mp4", ".ttf": "font/ttf", ".woff2": "font/woff2"}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def reply(self, body, kind="application/json", status=200, extra=()):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        for key, value in extra:
            self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/bridge.js":
            return self.reply(BRIDGE.encode(), "text/javascript")
        if path.startswith("/media/"):
            file = Path(urllib.parse.unquote(path[7:]))
        else:
            file = ROOT / "dist" / (path.lstrip("/") or "index.html")
        if not file.is_file():
            print("404", self.path, file=sys.stderr, flush=True)
            return self.reply(b"", status=404)
        body = file.read_bytes()
        if file.name == "index.html":
            body = body.replace(b"<head>", b'<head><script src="/bridge.js"></script>')
        rng = self.headers.get("Range")
        if rng:
            a, _, b = rng.split("=")[1].partition("-")
            a, b = int(a or 0), int(b) if b else len(body) - 1
            return self.reply(body[a:b + 1], TYPES.get(file.suffix, ""), 206,
                              [("Content-Range", f"bytes {a}-{b}/{len(body)}"), ("Accept-Ranges", "bytes")])
        self.reply(body, TYPES.get(file.suffix, "application/octet-stream"))

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/progress":
            events, progress[:] = list(progress), []
            return self.reply(json.dumps(events).encode())
        if self.path == "/cancel":
            data = {"method": "cancel", "params": {"id": data["id"]}}
        else:
            waiting[data["id"]] = entry = [threading.Event(), None]
        with lock:
            backend.stdin.write(json.dumps(data) + "\n")
            backend.stdin.flush()
        if self.path == "/cancel":
            return self.reply(b"{}")
        entry[0].wait()
        self.reply(json.dumps(entry[1]).encode())


ThreadingHTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
