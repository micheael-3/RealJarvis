#!/usr/bin/env python3
"""
Jarvis web UI - a local interface for your assistant.

    python jarvis_web.py

Opens http://localhost:8000 with a chat window, voice input/output, your memory
and your skills. Standard library only: nothing to pip install.

It reuses jarvis.py for the brain, so memory (~/.jarvis/memory.md) and skills
(~/.jarvis/skills/) are shared with the command line version.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

import jarvis

HOST = "127.0.0.1"
STATE = {"model": jarvis.DEFAULT_MODEL, "think": False}
SESSIONS: dict[str, list] = {"default": []}


PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Jarvis</title>
<style>
  :root{
    --bg:#0b0f14; --panel:#111820; --panel2:#16202b; --line:#22303d;
    --text:#e6edf3; --dim:#8b9bab; --accent:#3ddc97; --accent2:#2bb37b;
    --user:#1d2a38;
  }
  *{box-sizing:border-box}
  html,body{height:100%}
  body{margin:0;background:var(--bg);color:var(--text);
    font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,sans-serif;
    display:flex;flex-direction:column;overflow:hidden}
  header{display:flex;align-items:center;gap:12px;padding:12px 18px;
    border-bottom:1px solid var(--line);background:var(--panel)}
  .logo{font-weight:650;letter-spacing:.4px;font-size:16px}
  .logo span{color:var(--accent)}
  .dot{width:8px;height:8px;border-radius:50%;background:#444}
  .dot.on{background:var(--accent);box-shadow:0 0 8px var(--accent)}
  .dot.off{background:#e5534b}
  #status{color:var(--dim);font-size:12.5px}
  select,button,input,textarea{font:inherit;color:var(--text)}
  select{background:var(--panel2);border:1px solid var(--line);border-radius:8px;
    padding:6px 10px;max-width:340px}
  .spacer{flex:1}
  main{flex:1;display:flex;min-height:0}
  #chat{flex:1;overflow-y:auto;padding:22px 20px 8px;display:flex;
    flex-direction:column;gap:14px}
  .msg{max-width:min(760px,92%);padding:11px 15px;border-radius:14px;
    white-space:pre-wrap;word-wrap:break-word}
  .me{align-self:flex-end;background:var(--user);border:1px solid #26374a;
    border-bottom-right-radius:4px}
  .ai{align-self:flex-start;background:var(--panel2);border:1px solid var(--line);
    border-bottom-left-radius:4px}
  .tool{align-self:flex-start;color:var(--dim);font-size:12.5px;
    font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:2px 6px}
  .typing{align-self:flex-start;color:var(--dim);font-size:13px;padding:6px 8px}
  .typing b{display:inline-block;animation:blink 1.2s infinite}
  @keyframes blink{0%,100%{opacity:.25}50%{opacity:1}}
  footer{border-top:1px solid var(--line);background:var(--panel);padding:12px 16px}
  .row{display:flex;gap:10px;align-items:flex-end}
  textarea{flex:1;resize:none;background:var(--panel2);border:1px solid var(--line);
    border-radius:12px;padding:11px 13px;max-height:150px;outline:none}
  textarea:focus{border-color:var(--accent2)}
  .btn{background:var(--accent);color:#06120c;border:none;border-radius:12px;
    padding:11px 18px;font-weight:600;cursor:pointer}
  .btn:hover{background:var(--accent2)}
  .btn.ghost{background:transparent;border:1px solid var(--line);color:var(--dim);
    padding:9px 13px;font-weight:500}
  .btn.ghost.active{border-color:var(--accent);color:var(--accent)}
  .btn:disabled{opacity:.45;cursor:default}
  aside{width:290px;border-left:1px solid var(--line);background:var(--panel);
    overflow-y:auto;padding:16px}
  aside h3{margin:0 0 8px;font-size:12px;letter-spacing:.9px;text-transform:uppercase;
    color:var(--dim);font-weight:600}
  aside section{margin-bottom:22px}
  .fact{display:flex;gap:8px;align-items:flex-start;background:var(--panel2);
    border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:7px;
    font-size:13px}
  .fact p{margin:0;flex:1}
  .x{background:none;border:none;color:var(--dim);cursor:pointer;font-size:15px;
    line-height:1;padding:0 2px}
  .x:hover{color:#e5534b}
  .skill{font-size:13px;color:var(--dim);padding:6px 2px;border-bottom:1px dashed #1e2b38}
  .skill b{color:var(--text);font-weight:550}
  .empty{color:#5d6d7d;font-size:12.5px;font-style:italic}
  @media (max-width:820px){aside{display:none}}
</style>
</head>
<body>
<header>
  <div class="logo">Jarvis<span>.</span></div>
  <div class="dot" id="dot"></div>
  <div id="status">checking Ollama…</div>
  <div class="spacer"></div>
  <select id="model" title="Model"></select>
  <button class="btn ghost" id="voice" title="Speak replies">🔊 Voice off</button>
</header>

<main>
  <div id="chat"></div>
  <aside>
    <section>
      <h3>Memory</h3>
      <div id="memory"></div>
    </section>
    <section>
      <h3>Skills</h3>
      <div id="skills"></div>
    </section>
    <section>
      <button class="btn ghost" id="clear" style="width:100%">Clear conversation</button>
    </section>
  </aside>
</main>

<footer>
  <div class="row">
    <button class="btn ghost" id="mic" title="Hold a conversation by voice">🎙</button>
    <textarea id="input" rows="1" placeholder="Ask Jarvis anything…  (Enter to send, Shift+Enter for a new line)"></textarea>
    <button class="btn" id="send">Send</button>
  </div>
</footer>

<script>
const chatEl = document.getElementById('chat');
const inputEl = document.getElementById('input');
const sendEl = document.getElementById('send');
const modelEl = document.getElementById('model');
const voiceEl = document.getElementById('voice');
const micEl = document.getElementById('mic');
let speaking = false;
let busy = false;

function add(cls, text){
  const d = document.createElement('div');
  d.className = 'msg ' + cls;
  d.textContent = text;
  chatEl.appendChild(d);
  chatEl.scrollTop = chatEl.scrollHeight;
  return d;
}
function addTool(name, result){
  const d = document.createElement('div');
  d.className = 'tool';
  d.textContent = '⚙ ' + name + ' → ' + (result || '').slice(0, 160);
  chatEl.appendChild(d);
  chatEl.scrollTop = chatEl.scrollHeight;
}
function say(text){
  if (!speaking || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.03;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

async function loadState(){
  const r = await fetch('/api/state');
  const s = await r.json();
  document.getElementById('dot').className = 'dot ' + (s.ollama ? 'on' : 'off');
  document.getElementById('status').textContent = s.ollama
    ? (s.model ? 'ready · ' + s.model : 'ready')
    : 'Ollama not reachable';
  modelEl.innerHTML = '';
  (s.models.length ? s.models : [s.model]).forEach(m => {
    const o = document.createElement('option');
    o.value = m; o.textContent = m;
    if (m === s.model) o.selected = true;
    modelEl.appendChild(o);
  });
  const mem = document.getElementById('memory');
  mem.innerHTML = s.memory.length ? '' : '<div class="empty">Nothing remembered yet.</div>';
  s.memory.forEach(f => {
    const row = document.createElement('div');
    row.className = 'fact';
    const p = document.createElement('p'); p.textContent = f;
    const x = document.createElement('button'); x.className = 'x'; x.textContent = '×';
    x.title = 'Forget this';
    x.onclick = async () => {
      await fetch('/api/memory', {method:'DELETE', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({fact: f})});
      loadState();
    };
    row.appendChild(p); row.appendChild(x);
    mem.appendChild(row);
  });
  const sk = document.getElementById('skills');
  sk.innerHTML = s.skills.length ? '' : '<div class="empty">No skills installed.</div>';
  s.skills.forEach(k => {
    const d = document.createElement('div');
    d.className = 'skill';
    d.innerHTML = '<b></b> — <span></span>';
    d.querySelector('b').textContent = k.name;
    d.querySelector('span').textContent = k.description || '';
    sk.appendChild(d);
  });
}

async function send(){
  const text = inputEl.value.trim();
  if (!text || busy) return;
  inputEl.value = ''; inputEl.style.height = 'auto';
  add('me', text);
  busy = true; sendEl.disabled = true;
  const t = document.createElement('div');
  t.className = 'typing';
  t.innerHTML = 'Jarvis is thinking<b>…</b>';
  chatEl.appendChild(t);
  chatEl.scrollTop = chatEl.scrollHeight;
  const started = Date.now();
  try {
    const r = await fetch('/api/chat', {method:'POST',
      headers:{'Content-Type':'application/json'},
      body: JSON.stringify({message: text, model: modelEl.value})});
    const d = await r.json();
    t.remove();
    (d.tools || []).forEach(x => addTool(x[0], x[1]));
    add('ai', d.reply || d.error || '(no reply)');
    say(d.reply || '');
    if (d.learned && d.learned.length) loadState();
  } catch (e) {
    t.remove();
    add('ai', 'Could not reach the local server: ' + e.message);
  }
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  if (secs > 6) document.getElementById('status').textContent = 'last reply in ' + secs + 's';
  busy = false; sendEl.disabled = false; inputEl.focus();
}

sendEl.onclick = send;
inputEl.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey){ e.preventDefault(); send(); }
});
inputEl.addEventListener('input', () => {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 150) + 'px';
});

modelEl.onchange = async () => {
  await fetch('/api/model', {method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({model: modelEl.value})});
  loadState();
};

voiceEl.onclick = () => {
  speaking = !speaking;
  voiceEl.textContent = speaking ? '🔊 Voice on' : '🔊 Voice off';
  voiceEl.classList.toggle('active', speaking);
  if (!speaking && window.speechSynthesis) speechSynthesis.cancel();
};

// browser speech recognition: works in Chrome/Edge, no downloads
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
micEl.onclick = () => {
  if (!SR){ add('tool', 'Voice input needs Chrome or Edge.'); return; }
  if (rec){ rec.stop(); rec = null; micEl.classList.remove('active'); return; }
  rec = new SR();
  rec.lang = navigator.language || 'en-US';
  rec.interimResults = false;
  micEl.classList.add('active');
  rec.onresult = e => {
    inputEl.value = (inputEl.value + ' ' + e.results[0][0].transcript).trim();
    inputEl.dispatchEvent(new Event('input'));
  };
  rec.onend = () => { rec = null; micEl.classList.remove('active'); };
  rec.onerror = () => { rec = null; micEl.classList.remove('active'); };
  rec.start();
};

document.getElementById('clear').onclick = async () => {
  await fetch('/api/clear', {method:'POST'});
  chatEl.innerHTML = '';
  add('ai', 'Fresh start. What do you need?');
};

loadState();
add('ai', 'Ready. Talk or type.');
inputEl.focus();
</script>
</body>
</html>
"""


class Handler(BaseHTTPRequestHandler):
    server_version = "Jarvis"

    def log_message(self, fmt, *args):  # keep the console clean
        pass

    # ---------------------------------------------------------- helpers

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _html(self, text):
        body = text.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return {}

    # ---------------------------------------------------------- GET

    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/", "/index.html"):
            return self._html(PAGE)
        if path == "/api/state":
            ollama_up, models = False, []
            try:
                tags = jarvis.ollama_get("/api/tags")
                models = sorted(m.get("name", "") for m in tags.get("models", []))
                ollama_up = True
            except Exception:  # noqa: BLE001
                pass
            memory = [ln.lstrip("- ").strip() for ln in jarvis.load_memory().splitlines()]
            skills = []
            for f in sorted(jarvis.SKILLS_DIR.glob("*.md")):
                meta = jarvis.parse_skill(f)
                if meta:
                    skills.append({"name": meta["name"],
                                   "description": meta.get("description", "")})
            if models and STATE["model"] not in models:
                STATE["model"] = models[0]
            return self._json({"ollama": ollama_up, "model": STATE["model"],
                               "models": models, "memory": memory, "skills": skills})
        self._json({"error": "not found"}, 404)

    # ---------------------------------------------------------- POST

    def do_POST(self):
        path = urlparse(self.path).path
        body = self._body()

        if path == "/api/chat":
            text = (body.get("message") or "").strip()
            if not text:
                return self._json({"error": "empty message"}, 400)
            if body.get("model"):
                STATE["model"] = body["model"]
            history = SESSIONS["default"]
            tools_used = []

            def on_tool(name, result):
                tools_used.append([name, result])

            messages = [{"role": "system",
                         "content": jarvis.build_system_prompt(
                             os.environ.get("JARVIS_USER", "the user"))}]
            messages += [m for m in history if m.get("role") in {"user", "assistant"}][-12:]

            skill = jarvis.match_skill(text)
            content = text
            if skill:
                content = (f"Follow this skill for the request below.\n\n{skill}\n\n"
                           f"Request: {text}")
            messages.append({"role": "user", "content": content})

            reply = jarvis.chat_turn(messages, STATE["model"], on_tool=on_tool)

            history.append({"role": "user", "content": text})
            history.append({"role": "assistant", "content": reply})
            del history[:-20]

            return self._json({"reply": reply, "tools": tools_used,
                               "model": STATE["model"]})

        if path == "/api/model":
            if body.get("model"):
                STATE["model"] = body["model"]
            return self._json({"model": STATE["model"]})

        if path == "/api/clear":
            SESSIONS["default"] = []
            return self._json({"ok": True})

        self._json({"error": "not found"}, 404)

    # ---------------------------------------------------------- DELETE

    def do_DELETE(self):
        path = urlparse(self.path).path
        if path == "/api/memory":
            fact = (self._body().get("fact") or "").strip()
            if not fact:
                return self._json({"error": "no fact"}, 400)
            return self._json({"result": jarvis.forget_fact(fact)})
        self._json({"error": "not found"}, 404)


def serve(port: int, open_browser: bool) -> int:
    jarvis.ensure_home()
    for candidate in range(port, port + 12):
        try:
            httpd = ThreadingHTTPServer((HOST, candidate), Handler)
            break
        except OSError:
            continue
    else:
        print("! No free port between", port, "and", port + 11)
        return 1

    url = f"http://{HOST}:{candidate}"
    print(f"Jarvis web UI: {url}")
    print(f"Model: {STATE['model']}   (memory and skills: {jarvis.HOME})")
    print("Ctrl+C to stop.")
    if open_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        httpd.server_close()
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Local web interface for Jarvis.")
    parser.add_argument("--port", type=int, default=int(os.environ.get("JARVIS_PORT", 8000)))
    parser.add_argument("--model", default=jarvis.DEFAULT_MODEL)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    STATE["model"] = args.model
    return serve(args.port, not args.no_browser)


if __name__ == "__main__":
    sys.exit(main())
