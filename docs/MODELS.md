# Choosing a model

Jarvis is a harness. The brain is whatever Ollama model you point it at, and that
choice matters more than anything else in this repo.

The numbers below are download sizes. Running them needs a bit more than that in
RAM, roughly the model size plus a couple of GB of context.

## Recommended

```bash
ollama pull abliterant/qwen3.5-rana:9b-q4_K_M
```

**6.5 GB.** An uncensored (abliterated) Qwen3.5 9B. Tool calling works reliably,
it has thinking and vision, and a 256K context window. This is the model the repo
was built and tested against. Runs in about 8 GB of RAM.

## Alternatives

| Model | Size | Verdict |
|---|---|---|
| `abliterant/qwen3.5-rana:9b-q3_K_M` | 5.5 GB | Same model, lower quantisation. Use if RAM is tight. Slightly dumber. |
| `qwen2.5:1.5b` | 1 GB | Fast and tiny, but it rarely calls tools and tends to guess instead. Fine for plain chat, not for an agent. |
| `llama3.2:3b` | 2 GB | Decent middle ground if 6.5 GB is too much. |
| A 27B at q4 | 18 GB | Noticeably smarter, needs 24 to 32 GB of RAM and is slow on a laptop CPU. |

## How to judge a model for this

Two questions decide it:

1. **Does it emit tool calls at all?** Some small models describe what they would
   do instead of doing it. Test: ask "what time is it?" A working model calls the
   time tool; a broken one invents a time.
2. **Does it stop calling tools?** A model that loops forever on the same call is
   unusable as an agent.

Both are cheap to test. Ask the time, then ask it to remember a fact, then ask for
the fact back.

## Switching models

**Mac agent.** It prefers RANA if installed, then falls back to anything else that
is not `qwen2.5:1.5b`. To force one, edit `pickModel()` in `mac/jarvis.js`.

**Browser twin and Python.** There is a model dropdown, or set `JARVIS_MODEL`.

## Speed expectations

A 9B at q4 on Apple silicon runs comfortably in conversation. The first reply
after launch is slow, 20 to 60 seconds, because the model has to load into memory.
After that it is responsive. On an Intel Mac, expect it to feel sluggish.

## The embedding model (274 MB)

Separate from the chat model, and worth every megabyte:

```bash
ollama pull nomic-embed-text
```

`make-galaxy.js` uses it to turn every note into a vector, so note search matches
on meaning instead of words. Without it, "what do I charge for a subscription"
misses a note that only says "pricing tiers", because the two share no words. With
it, that note ranks first.

At 274 MB it is the cheapest upgrade in this repo. If it is not installed, note
search quietly falls back to keyword matching.
