# Troubleshooting

## "Ollama is not answering, or no model is installed"

The Ollama app is not running, or nothing has been pulled.

```bash
open -a Ollama
ollama list
```

If `ollama list` is empty:

```bash
ollama pull abliterant/qwen3.5-rana:9b-q4_K_M
```

## The browser page says "Failed to fetch"

Ollama refuses requests from `file://` pages by default. Once per reboot:

```bash
launchctl setenv OLLAMA_ORIGINS "*"; killall Ollama 2>/dev/null; sleep 2; open -a Ollama
```

The Mac agent does not need this. It talks to Ollama through curl, not the browser,
so there is no CORS at all.

## A downloaded `.command` file will not open

macOS Gatekeeper on recent versions offers only "Done" or "Move to Bin" for
downloaded scripts. Three ways around it:

1. Run `./install-mac.sh` from a clone. Files created locally are not quarantined.
2. Right-click the file and choose Open, then confirm.
3. System Settings, Privacy and Security, then "Open Anyway".

## It answers but never actually does anything

Almost always the model, not the app. Small models like `qwen2.5:1.5b` describe
actions instead of calling tools. Switch to a 9B. See [MODELS.md](MODELS.md).

## It says "I can't take control of your machine"

Same cause. A weak model reads "open my files" as a safety question and gives a
canned refusal. A model with working tool calling just calls the tool.

## It keeps asking permission

That is the "ask first" mode chosen on first launch. To change it:

```
~/.jarvis/config.txt
```

Set `ask_first=no` and relaunch. It then runs shell commands without asking.

## My notes are not found

It looks in `~/Notes`, `~/Documents/Notes`, `~/Obsidian`, `~/Documents/Obsidian`,
`~/Desktop/Notes` and an iCloud Obsidian vault. If yours is elsewhere, add a line
to `~/.jarvis/config.txt`:

```
notes=/Users/you/path/to/notes
```

Only `.md` files are indexed.

## The first reply takes a minute

The model is loading into memory. Every reply after that is fast. It reloads after
a long idle period or a restart.

## It forgot something between sessions

Durable facts go in `~/.jarvis/memory.txt`, which the agent reads at startup. If a
fact is missing, check the file. `remember` writes there, and also drops a markdown
copy in `~/.jarvis/captures/`.

## Everything is slow

A 9B model on a laptop CPU is slow by nature. Options, in order of impact: close
other memory-hungry apps, switch to the `q3_K_M` quantisation at 5.5 GB, or use a
smaller model and accept weaker tool calling.

## The model download keeps restarting

`ollama pull` resumes partial layers, but a connection that dies during the digest
check makes it start that layer over. Check free space first (`df -h ~`, you want
10 GB), then either run the pull in a retry loop in the background (see the README)
or fetch the identical weights from Hugging Face with `curl -C -`, which resumes
cleanly and can be re-run as often as needed.

## "OpenRouter says: ..." or a 429

Free models have a daily request cap, and one Jarvis reply can spend two or three
requests when it reaches for tools. Check what is left with:

```bash
curl -s https://openrouter.ai/api/v1/key -H "Authorization: Bearer YOUR_KEY"
```

The `free_model_daily_requests` block in that answer is the real number for your
account. Adding a few dollars of credit raises the cap; type `brain local` to go
back to the offline model.
