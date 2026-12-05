# Jarvis

A free, local AI assistant that actually does things on your machine.

No subscription. No API key. No cloud round trip. Your model runs on your own
computer, your notes never leave it, and the whole thing costs nothing after the
initial download.

Built and tested on macOS 26 with Ollama.

---

## What you get

| | |
|---|---|
| **Mac agent** | Native app-driven agent with 18 tools: shell, files, apps, web, screenshots, clipboard, notes |
| **Browser twin** | One HTML file, no install, no Terminal, talks to Ollama directly |
| **Python version** | Optional terminal and localhost web UI for anyone who has Python |
| **Second brain** | Answers from your own markdown notes, and saves new memories as notes |
| **Memory** | Durable facts about you, carried across sessions |
| **Skills** | Drop a markdown file in a folder and the assistant learns the procedure |

Three ways to run it. Use whichever fits your machine. They all share the same
Ollama install and the same model.

---

## Requirements

1. **Ollama** — https://ollama.com/download (about 1 GB)
2. **A model** — 6.5 GB is the sweet spot (see [docs/MODELS.md](docs/MODELS.md))
3. **An embedding model** — 274 MB, optional but strongly recommended
4. That is it. No Python, no Node, no pip, no API key.

```bash
ollama pull abliterant/qwen3.5-rana:9b-q4_K_M
ollama pull nomic-embed-text
```

Total disk: roughly 8.3 GB.

### If the 6.5 GB download will not finish

Some connections drop near the end and Ollama starts the layer again. Two ways out:

**Resume it in the background**, so a dropped connection does not lose progress:

```bash
nohup bash -c 'until ollama pull abliterant/qwen3.5-rana:9b-q4_K_M; do sleep 5; done' \
  > ~/Downloads/pull.log 2>&1 &
tail -f ~/Downloads/pull.log
```

**Or download the same weights from Hugging Face**, which resumes properly with
`-C -` (re-run the same line as many times as you like, it continues where it
stopped, 5.6 GB):

```bash
cd ~/Downloads
curl -L -C - -o rana.gguf \
  "https://huggingface.co/abliterant/Qwen3.5-9B-RANA-abliterated-GGUF/resolve/main/Qwen3.5-9B-RANA-abliterated-Q4_K_M.gguf"
printf 'FROM ./rana.gguf\nPARAMETER num_ctx 16384\nPARAMETER temperature 1\nPARAMETER top_p 0.95\nPARAMETER top_k 20\nPARAMETER min_p 0\nPARAMETER repeat_penalty 1\nPARAMETER presence_penalty 1.5\n' > Modelfile
ollama create rana -f Modelfile
```

That needs Ollama 0.40.5 or newer, because the Qwen 3.5 chat template is built into
Ollama rather than shipped in the file.

### The free cloud brain (no download at all)

Jarvis can use a free OpenRouter model instead of a local one. Same tools, same
memory, same notes. It is not private, and it is rate limited.

1. Get a key at [openrouter.ai/keys](https://openrouter.ai/keys) (sign in with Google,
   Create Key, copy the `sk-or-v1-...` value; it is shown once).
   In the galaxy page, click **Local** in the answer bar, paste the key, and it turns
   into **Cloud**. Click it again to go back. In the Mac agent, type `brain cloud`.
2. Start Jarvis. If no local model is installed it offers to take the key; paste it.
3. Later, type `brain cloud` or `brain local` to switch. The key is stored in
   `~/.jarvis/config.txt` and checked against the API the moment you paste it, so a
   bad key is rejected immediately and the greeting shows how many free requests
   are left today.

Good free models with tool calling: `google/gemma-4-31b-it:free` (the default),
`nvidia/nemotron-3-ultra-550b-a55b:free`, `particle-ai/particle-1:free`. Change it
with `openrouter_model=` in `~/.jarvis/config.txt`.

---

## Install

### A. Mac agent (recommended)

The full thing: real hands on the Mac, dialog interface, Desktop launcher.

```bash
git clone https://github.com/micheael-3/RealJarvis.git
cd RealJarvis
./install-mac.sh
```

No clone? One line installs it and starts it:

```bash
mkdir -p ~/jarvis && curl -sL https://raw.githubusercontent.com/micheael-3/RealJarvis/main/mac/jarvis.js -o ~/jarvis/jarvis.js && osascript -l JavaScript ~/jarvis/jarvis.js
```

First launch asks one question: whether shell commands should ask for your
approval each time, or just run. It also puts a **Jarvis** icon on your Desktop,
so afterwards you only double-click.

Requires macOS, because it uses JavaScript for Automation, which ships with the
system.

### B. Browser twin (no Terminal)

Open `browser/jarvis.html` in Chrome. Voice in, voice out, memory, model
dropdown, no install.

Ollama blocks requests from local files by default, so once per reboot:

```bash
launchctl setenv OLLAMA_ORIGINS "*"; killall Ollama 2>/dev/null; sleep 2; open -a Ollama
```

### C. Python version

Only if you already have Python 3.10+.

```bash
cd python
python3 jarvis_web.py      # http://localhost:8000
python3 jarvis.py          # terminal chat
python3 jarvis.py --voice  # add microphone and speech
```

`requirements.txt` is empty on purpose: text mode is standard library only.
Install `faster-whisper sounddevice numpy pyttsx3` only if you want voice.

### D. The galaxy (the interface from the prompt pack)

A 3D map of your notes. Every note is a star, notes that mention each other are
linked, and asking a question flies the camera to the source so you can see where
the answer came from.

```bash
mkdir -p ~/jarvis && cd ~/jarvis
curl -sLO https://raw.githubusercontent.com/micheael-3/RealJarvis/main/browser/galaxy.html
curl -sLO https://raw.githubusercontent.com/micheael-3/RealJarvis/main/galaxy/make-galaxy.js
osascript -l JavaScript make-galaxy.js
open galaxy.html
```

It indexes `~/jarvis/*.md`, your remembered facts in `~/.jarvis/captures` and your
notes folder, so the map is never empty. Re-run `make-galaxy.js` after adding
notes. Chrome is needed for the mic and the voice.

The same run also builds `~/.jarvis/embeddings.json` if `nomic-embed-text` is
pulled, which is what gives the Mac agent semantic note search.

Safari will not load `graph-data.js` from a local file, so the builder also bakes
the data into `galaxy-live.html`, a self-contained copy. **Open that one** (or the
Jarvis Galaxy icon, which points at it). In Chrome either works.

On a fresh install with no notes anywhere it writes three starter notes to
`~/jarvis/notes`, so the sky is never empty and the map has something to show. It
also drops a **Jarvis Galaxy** icon on your Desktop, which opens the interface with
one double-click from then on.

---

## What it can actually do

The Mac agent has these tools. It picks them itself, you just ask.

**Web**
`web_lookup` real answers from DuckDuckGo and Wikipedia · `read_url` fetch and read
any page · `open_search` open a search in the browser

**Your machine**
`run_shell` any command · `open_app` · `list_files` · `read_file` · `screenshot` ·
`clipboard` · `notify` · `system_info` · `get_time`

**Your knowledge**
`search_notes` answer from your own markdown notes · `list_notes` ·
`write_note` · `remember` · `forget`

Examples that work:

> "What does my note say about the VANTA pricing plan?"
> "How much disk space do I have left, and should I care?"
> "Open Spotify and skip this track."
> "Read this page and tell me what it actually says: https://..."
> "Remember that the launch market is Germany."
> "Screenshot this and put it on my Desktop."

---

## Memory, notes and the second brain

Everything lives in `~/.jarvis/`:

```
~/.jarvis/
├── memory.txt      durable facts about you
├── notes.txt       quick notes
├── config.txt      ask_first, speak, think, notes path
├── captures/       "remember that…" written as real markdown notes
└── skills/         markdown procedures loaded into the prompt
```

**Notes.** Point it at a markdown folder and it answers from your own writing
instead of the web. With `nomic-embed-text` pulled (274 MB), search works on
meaning rather than words: ask "what do I charge for a subscription" and it finds
the note that only says "pricing tiers". Without it, it falls back to keyword
matching. It auto-detects `~/Notes`, `~/Documents/Notes`, `~/Obsidian`,
`~/Documents/Obsidian`, `~/Desktop/Notes` and an iCloud Obsidian vault. Override
with a line in `config.txt`:

```
notes=/Users/you/Documents/MyVault
```

**Skills.** Any `.md` file in `~/.jarvis/skills/` is read into the prompt. Use it
to teach a procedure once. See [skills/example-skill.md](skills/example-skill.md).

**Total recall.** Say "remember that…" and it writes a markdown note into
`captures/`, so the fact becomes part of the searchable brain rather than a dead
line in a text file.

---

## Cost and privacy

Everything runs locally. Nothing is sent anywhere except the specific web lookups
you ask for, and those go from your machine, not through anyone's server.

There is no API bill. The model is a one-time download, and inference uses your
own CPU or GPU.

The trade-off is honest: a 9B model on a laptop is not as sharp as a frontier
cloud model. It is private, free and has real hands on your Mac. That is the
exchange.

---

## Troubleshooting

See [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md). The three that catch
everyone:

- **"Ollama is not answering"** — the Ollama app is not running.
- **Browser page says "Failed to fetch"** — the `launchctl setenv` line above.
- **A downloaded `.command` will not open** — macOS Gatekeeper. Run
  `install-mac.sh`, or right-click and Open.

---

## Repo layout

```
jarvis/
├── mac/jarvis.js          native macOS agent (JavaScript for Automation)
├── browser/jarvis.html    single-file browser twin
├── browser/galaxy.html    3D note galaxy with voice and fly-to-source
├── galaxy/make-galaxy.js  scans your notes into graph data (no Python)
├── python/                optional terminal and localhost versions
├── skills/                example skill in markdown
├── docs/                  model guide and troubleshooting
└── install-mac.sh         one-command Mac install
```

---

## License

MIT. Take it, fork it, ship it.
