#!/usr/bin/env python3
"""
Jarvis - a local assistant with voice, memory and skills, powered by Ollama.

Quick start
-----------
1. Install Ollama:      https://ollama.com/download
2. Pull a model:        ollama pull qwen2.5:1.5b
3. Run:
       python jarvis.py                 # text
       python jarvis.py --voice         # talk to it (needs the voice extras)
       python jarvis.py --check         # verify Ollama + model

Memory and skills live in ~/.jarvis (override with JARVIS_HOME):
    ~/.jarvis/memory.md        durable facts about you, loaded into every chat
    ~/.jarvis/skills/*.md      drop-in skills the model can read and follow

Cloud: point OLLAMA_URL at any reachable Ollama host to use a remote brain.
    OLLAMA_URL=https://my-box.example.com python jarvis.py --voice

Everything runs on your machine. No API keys, no accounts, no cost.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
import webbrowser
from datetime import datetime
from pathlib import Path
from urllib.parse import quote_plus
from urllib.request import Request, urlopen

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434").rstrip("/")
DEFAULT_MODEL = os.environ.get("JARVIS_MODEL", "qwen2.5:1.5b")
HOME = Path(os.environ.get("JARVIS_HOME", Path.home() / ".jarvis"))
MEMORY_FILE = HOME / "memory.md"
SKILLS_DIR = HOME / "skills"
NOTES_FILE = HOME / "notes.md"

BASE_PROMPT = (
    "You are Jarvis, {user}'s personal assistant. You are concise, warm and dependable. "
    "Speak in at most three short sentences unless asked for detail. "
    "Use your tools whenever they would give a real answer instead of a guess. "
    "Never invent the result of a tool call. "
    "Tools never return web page contents: if a tool only opens a browser, "
    "say the page is open on screen instead of guessing what it says. "
    "Save durable facts about {user} with remember when they tell you something worth keeping. "
    "If a skill matches the request, open it with open_skill and follow its instructions."
)

STARTER_SKILL = """---
name: daily-brief
description: Give a morning briefing when the user asks what is going on today
---
1. Call get_time.
2. Open a news search for the user's country if they asked about news.
3. Summarise in at most three sentences: date, anything already on screen, and one suggestion.
"""


# ---------------------------------------------------------------- storage

def ensure_home() -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    SKILLS_DIR.mkdir(parents=True, exist_ok=True)
    if not MEMORY_FILE.exists():
        MEMORY_FILE.write_text("# Jarvis memory\n", encoding="utf-8")
    starter = SKILLS_DIR / "daily-brief.md"
    if not starter.exists() and not any(SKILLS_DIR.glob("*.md")):
        starter.write_text(STARTER_SKILL, encoding="utf-8")


def load_memory() -> str:
    try:
        raw = MEMORY_FILE.read_text(encoding="utf-8")
    except OSError:
        return ""
    lines = [ln.strip() for ln in raw.splitlines() if ln.strip().startswith("- ")]
    return "\n".join(lines[-60:])


def remember_fact(fact: str) -> str:
    ensure_home()
    fact = " ".join((fact or "").split())
    if not fact:
        return "Nothing to remember."
    words = {w for w in re.findall(r"[a-z0-9]+", fact.lower()) if len(w) > 2}
    for line in load_memory().splitlines():
        old = {w for w in re.findall(r"[a-z0-9]+", line.lower()) if len(w) > 2}
        if not words or not old:
            continue
        if fact.lower() in line.lower() or len(words & old) / len(words | old) > 0.6:
            return "Already in memory."
    stamp = datetime.now().strftime("%Y-%m-%d")
    with MEMORY_FILE.open("a", encoding="utf-8") as fh:
        fh.write(f"- ({stamp}) {fact}\n")
    return f"Remembered: {fact}"


def forget_fact(fact: str) -> str:
    needle = " ".join((fact or "").split()).lower()
    if not needle:
        return "Nothing to forget."
    try:
        lines = MEMORY_FILE.read_text(encoding="utf-8").splitlines()
    except OSError:
        return "Memory file is missing."
    kept = [ln for ln in lines if needle not in ln.lower()]
    if len(kept) == len(lines):
        return "That was not in memory."
    MEMORY_FILE.write_text("\n".join(kept) + "\n", encoding="utf-8")
    return "Forgotten."


def parse_skill(path: Path) -> dict:
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError:
        return {}
    meta = {"name": path.stem, "description": "", "body": raw.strip()}
    if raw.startswith("---"):
        parts = raw.split("---", 2)
        if len(parts) >= 3:
            for line in parts[1].splitlines():
                if ":" in line:
                    key, value = line.split(":", 1)
                    if key.strip() in {"name", "description"}:
                        meta[key.strip()] = value.strip()
            meta["body"] = parts[2].strip()
    return meta


def skills_index() -> str:
    rows = []
    for path in sorted(SKILLS_DIR.glob("*.md")):
        meta = parse_skill(path)
        if meta:
            rows.append(f"- {meta['name']}: {meta.get('description', '')}")
    return "\n".join(rows)


# ---------------------------------------------------------------- tools

TOOLS = [
    {"type": "function", "function": {
        "name": "get_time", "description": "Get the current local date and time.",
        "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {
        "name": "web_search", "description": "Search the web in the browser (for current facts, news, prices).",
        "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}}},
    {"type": "function", "function": {
        "name": "open_website", "description": "Open a website in the default browser.",
        "parameters": {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}}},
    {"type": "function", "function": {
        "name": "open_app", "description": "Launch a local application by name, e.g. notepad, calculator, spotify.",
        "parameters": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}}},
    {"type": "function", "function": {
        "name": "system_info", "description": "Report the operating system, CPU cores and free disk space.",
        "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {
        "name": "remember", "description": "Save a durable fact about the user so it survives restarts.",
        "parameters": {"type": "object", "properties": {"fact": {"type": "string"}}, "required": ["fact"]}}},
    {"type": "function", "function": {
        "name": "forget", "description": "Delete a saved fact from memory.",
        "parameters": {"type": "object", "properties": {"fact": {"type": "string"}}, "required": ["fact"]}}},
    {"type": "function", "function": {
        "name": "list_skills", "description": "List the skills available to you.",
        "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {
        "name": "open_skill", "description": "Read a skill's full instructions before following it.",
        "parameters": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}}},
    {"type": "function", "function": {
        "name": "save_note", "description": "Append a short note to the user's notes file.",
        "parameters": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}}},
]


def tool_get_time() -> str:
    return datetime.now().strftime("%A %d %B %Y, %H:%M")


def tool_web_search(query: str = "") -> str:
    query = (query or "").strip()
    if not query:
        return "No query given."
    webbrowser.open("https://duckduckgo.com/?q=" + quote_plus(query))
    return (f"Opened a browser search page for: {query}. "
            "No search results were read, so you do not know the answer. "
            "Tell the user the search is open on their screen.")


def tool_open_website(url: str = "") -> str:
    url = (url or "").strip()
    if not url:
        return "No address given."
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    webbrowser.open(url)
    return f"Opened {url} in the browser. You have not read the page."


def tool_open_app(name: str = "") -> str:
    name = (name or "").strip()
    if not name:
        return "No application name given."
    system = platform.system()
    try:
        if system == "Windows":
            subprocess.Popen(["cmd", "/c", "start", "", name])
        elif system == "Darwin":
            subprocess.Popen(["open", "-a", name])
        else:
            subprocess.Popen([name.lower()])
        return f"Launched {name}."
    except Exception as exc:  # noqa: BLE001
        return f"Could not launch {name}: {exc}"


def tool_system_info() -> str:
    total, _used, free = shutil.disk_usage(Path.home())
    return (f"{platform.system()} {platform.release()}, {os.cpu_count()} CPU cores, "
            f"{free / 1e9:.0f} GB free on the home disk.")


def tool_list_skills() -> str:
    return skills_index() or "No skills installed."


def tool_open_skill(name: str = "") -> str:
    wanted = (name or "").strip().lower().replace(" ", "-")
    for path in SKILLS_DIR.glob("*.md"):
        meta = parse_skill(path)
        if meta.get("name", "").lower() == wanted or path.stem.lower() == wanted:
            return meta["body"]
    return f"No skill called {name}."


def tool_save_note(text: str = "") -> str:
    text = (text or "").strip()
    if not text:
        return "Nothing to save."
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    with NOTES_FILE.open("a", encoding="utf-8") as fh:
        fh.write(f"[{stamp}] {text}\n")
    return f"Saved to {NOTES_FILE}."


TOOL_IMPL = {
    "get_time": tool_get_time,
    "web_search": tool_web_search,
    "open_website": tool_open_website,
    "open_app": tool_open_app,
    "system_info": tool_system_info,
    "remember": remember_fact,
    "forget": forget_fact,
    "list_skills": tool_list_skills,
    "open_skill": tool_open_skill,
    "save_note": tool_save_note,
}


def run_tool(name: str, args: dict) -> str:
    fn = TOOL_IMPL.get(name or "")
    if fn is None:
        return f"Unknown tool: {name}"
    try:
        return fn(**args) if args else fn()
    except TypeError:
        try:
            return fn()
        except Exception as exc:  # noqa: BLE001
            return f"Tool {name} failed: {exc}"
    except Exception as exc:  # noqa: BLE001
        return f"Tool {name} failed: {exc}"


# ---------------------------------------------------------------- ollama

def ollama_post(path: str, payload: dict, timeout: int = 300) -> dict:
    req = Request(f"{OLLAMA_URL}{path}", data=json.dumps(payload).encode("utf-8"),
                  headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def ollama_get(path: str, timeout: int = 15) -> dict:
    with urlopen(f"{OLLAMA_URL}{path}", timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def check_ollama(model: str) -> bool:
    try:
        tags = ollama_get("/api/tags")
    except Exception:
        print("! Ollama is not reachable on", OLLAMA_URL)
        print("  Install it from https://ollama.com/download and make sure it is running")
        print("  (on macOS/Windows it starts automatically; on Linux run: ollama serve)")
        return False
    names = {m.get("name", "") for m in tags.get("models", [])}
    base = {n.split(":")[0] for n in names}
    if model not in names and model.split(":")[0] not in base:
        print(f"! Model '{model}' is not downloaded yet.")
        print(f"  Run:  ollama pull {model}")
        return False
    print(f"OK  Ollama is up, model '{model}' is ready.")
    return True


def build_system_prompt(user: str) -> str:
    parts = [BASE_PROMPT.format(user=user)]
    memory = load_memory()
    if memory:
        parts.append("What you already know about the user:\n" + memory)
    bodies = []
    for path in sorted(SKILLS_DIR.glob("*.md")):
        meta = parse_skill(path)
        if meta:
            bodies.append(f"### {meta['name']}\n{meta['body']}")
    if bodies and sum(len(b) for b in bodies) < 3000:
        parts.append("Your skills. Follow the matching one when the request fits:\n"
                     + "\n\n".join(bodies))
    elif bodies:
        parts.append("Installed skills (open one with open_skill before using it):\n" + skills_index())
    return "\n\n".join(parts)


def match_skill(user_text: str) -> str:
    """Return a skill body when the message clearly refers to it."""
    text = user_text.lower()
    best, best_score = "", 0
    for path in SKILLS_DIR.glob("*.md"):
        meta = parse_skill(path)
        if not meta:
            continue
        score = 0
        for word in re.findall(r"[a-z0-9]+", meta["name"].lower().replace("-", " ")):
            if len(word) > 3 and word in text:
                score += 2
        for word in re.findall(r"[a-z0-9]+", meta.get("description", "").lower()):
            if len(word) > 4 and word in text:
                score += 1
        if score > best_score:
            best, best_score = meta["body"], score
    return best if best_score >= 2 else ""


def chat_turn(messages: list, model: str, think: bool = False, on_tool=None) -> str:
    for _ in range(5):
        payload = {
            "model": model,
            "messages": messages,
            "stream": False,
            "options": {"temperature": 0.6, "num_ctx": 4096},
            "tools": TOOLS,
            "think": think,
        }
        try:
            data = ollama_post("/api/chat", payload)
        except Exception as exc:  # noqa: BLE001
            return f"I could not reach Ollama: {exc}"

        message = data.get("message") or {}
        calls = message.get("tool_calls") or []
        messages.append({"role": "assistant", "content": message.get("content", ""),
                         **({"tool_calls": calls} if calls else {})})

        if not calls:
            content = (message.get("content") or "").strip()
            if not content:
                content = (message.get("thinking") or "").strip()
            if content:
                return content
            break

        for call in calls:
            fn = call.get("function") or {}
            name = fn.get("name") or ""
            args = fn.get("arguments") or {}
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except json.JSONDecodeError:
                    args = {}
            result = run_tool(name, args if isinstance(args, dict) else {})
            if on_tool is not None:
                on_tool(name, str(result))
            print(f"  [tool] {name} -> {result}")
            messages.append({"role": "tool", "tool_name": name, "content": str(result)})

    # last resort: one plain call with no tools, so the user always gets an answer
    try:
        data = ollama_post("/api/chat", {
            "model": model, "messages": messages, "stream": False, "think": False,
            "options": {"temperature": 0.6, "num_ctx": 4096},
        })
        text = ((data.get("message") or {}).get("content") or "").strip()
        if text:
            return text
    except Exception:
        pass
    return "(no reply)"


def learn_from(messages: list, model: str, user: str) -> list:
    """One extra call at the end of a session: pull out durable facts worth keeping."""
    convo = "\n".join(
        f"{m['role']}: {m.get('content', '')}"
        for m in messages if m.get("role") in {"user", "assistant"} and m.get("content")
    )[-4000:]
    if not convo.strip():
        return []
    prompt = (
        "Read the conversation below and write down what is worth remembering about the user "
        "in a later chat: who they are, people close to them, projects, preferences, routines, "
        "decisions. Skip one-off task details and anything the assistant said about itself.\n\n"
        "Write each fact as one short full sentence on its own line, starting with '- '.\n"
        "Example output:\n"
        "- Runs an online casino called VANTA.\n"
        "- Prefers short answers.\n\n"
        "If nothing is worth keeping, reply with exactly: NONE\n\n"
        "Conversation:\n" + convo
    )
    try:
        data = ollama_post("/api/chat", {
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "stream": False,
            "think": False,
            "options": {"temperature": 0.2, "num_ctx": 8192},
        }, timeout=180)
    except Exception:
        return []
    text = ((data.get("message") or {}).get("content") or "").strip()
    if not text or "NONE" in text.upper()[:40]:
        return []
    saved = []
    for line in text.splitlines():
        line = line.strip().lstrip("-*0123456789. ").strip().strip('"').strip()
        if 10 < len(line) < 300 and line.upper() != "NONE":
            if remember_fact(line).startswith("Remembered"):
                saved.append(line)
    return saved[:3]


# ---------------------------------------------------------------- voice

def make_listener():
    try:
        import numpy as np
        import sounddevice as sd
        from faster_whisper import WhisperModel
    except ImportError:
        return None

    size = os.environ.get("JARVIS_WHISPER", "base.en")
    print(f"  loading speech-to-text model '{size}' (first run downloads it)...")
    whisper = WhisperModel(size, device="cpu", compute_type="int8")

    def listen() -> str:
        sr = 16000
        frames = []
        speech = False
        silence = 0
        print("  listening...", flush=True)
        try:
            with sd.InputStream(samplerate=sr, channels=1, dtype="int16") as stream:
                start = time.time()
                while time.time() - start < 15:
                    block, _ = stream.read(int(sr * 0.1))
                    frames.append(block.copy())
                    rms = float(np.sqrt(np.mean(block.astype("float32") ** 2)))
                    if rms > 450:
                        speech = True
                        silence = 0
                    elif speech:
                        silence += 1
                        if silence > 8:
                            break
        except Exception as exc:  # noqa: BLE001
            print(f"  (microphone unavailable: {exc})")
            return ""

        if not speech or not frames:
            return ""
        audio = np.concatenate(frames).flatten().astype("float32") / 32768.0
        segments, _ = whisper.transcribe(audio, language="en", vad_filter=True)
        return " ".join(s.text.strip() for s in segments).strip()

    return listen


def make_speaker():
    try:
        import pyttsx3
    except ImportError:
        return None
    engine = pyttsx3.init()
    engine.setProperty("rate", 175)

    def say(text: str) -> None:
        try:
            engine.say(text)
            engine.runAndWait()
        except Exception:  # noqa: BLE001
            pass

    return say


# ---------------------------------------------------------------- main

def main() -> int:
    parser = argparse.ArgumentParser(description="Local Jarvis on top of Ollama.")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Ollama model name")
    parser.add_argument("--voice", action="store_true", help="use microphone and speech output")
    parser.add_argument("--think", action="store_true", help="show reasoning tokens (thinking models)")
    parser.add_argument("--no-learn", action="store_true", help="skip fact extraction at exit")
    parser.add_argument("--memory", action="store_true", help="print what Jarvis remembers, then exit")
    parser.add_argument("--check", action="store_true", help="verify Ollama and the model, then exit")
    args = parser.parse_args()

    ensure_home()

    if args.memory:
        print(load_memory() or "(nothing saved yet)")
        print("\nSkills:", tool_list_skills())
        return 0

    if not check_ollama(args.model):
        return 1
    if args.check:
        return 0

    listen = make_listener() if args.voice else None
    speak = make_speaker() if args.voice else None
    if args.voice and listen is None:
        print("! Voice extras are missing. Install them with:")
        print("  pip install faster-whisper sounddevice numpy pyttsx3")
        print("  Falling back to text mode.\n")

    user = os.environ.get("JARVIS_USER", "the user")
    messages = [{"role": "system", "content": build_system_prompt(user)}]
    print(f"\nJarvis is ready ({args.model}). Memory: {len(load_memory().splitlines())} facts, "
          f"skills: {len(list(SKILLS_DIR.glob('*.md')))}. Type 'exit' to quit.\n")

    try:
        while True:
            try:
                if listen is not None:
                    user_text = listen() or input("You: ").strip()
                else:
                    user_text = input("You: ").strip()
            except (EOFError, KeyboardInterrupt):
                print()
                break

            if not user_text:
                continue
            if user_text.lower().strip(" .!?") in {"exit", "quit", "goodbye", "stop", "bye"}:
                print("Jarvis: Goodbye.")
                if speak:
                    speak("Goodbye.")
                break

            skill = match_skill(user_text)
            content = user_text
            if skill:
                content = (f"Follow this skill for the request below.\n\n{skill}\n\n"
                           f"Request: {user_text}")
            messages.append({"role": "user", "content": content})
            if len(messages) > 16:
                messages = [messages[0]] + messages[-14:]

            reply = chat_turn(messages, args.model, think=args.think)
            print(f"Jarvis: {reply}\n")
            if speak:
                speak(reply)
            messages.append({"role": "assistant", "content": reply})
    finally:
        if not args.no_learn:
            saved = learn_from(messages, args.model, user)
            if saved:
                print("Learned: " + "; ".join(saved))

    return 0


if __name__ == "__main__":
    sys.exit(main())
