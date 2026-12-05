# Writing a skill

A skill is a markdown file in `~/.jarvis/skills/`. Every `.md` file there is read
into the system prompt at startup, so the assistant knows the procedure without
you explaining it every time.

Keep each one short. Anything longer than about 700 characters gets cut, and a
bloated skills folder crowds out the actual conversation.

Good skills are procedures with a clear trigger, not essays.

---

## Example: morning briefing

Save as `~/.jarvis/skills/morning-briefing.md`

```markdown
# Morning briefing

When the user says "brief me", "morning" or "what's today looking like":

1. Call get_time for the date.
2. Call search_notes with "today" and with "this week" to find anything scheduled
   or pending in the notes.
3. Call system_info and mention disk space only if free space is under 20 GB.
4. Answer in at most four lines: date, the one thing that matters today, anything
   urgent from the notes, and one short observation.

Do not list everything found. Pick what matters and say it in one line.
```

---

## Example: research a topic

Save as `~/.jarvis/skills/research.md`

```markdown
# Research

When the user says "research X":

1. Call web_lookup with X to get a summary.
2. Pick the most relevant URL from the results and call read_url on it.
3. Write the answer as three bullets: what it is, why it matters, what to do next.
4. Call write_note with the three bullets so it is saved.
5. Say one sentence out loud. The detail is in the note.
```

---

## What makes a good skill

- **A trigger.** Say exactly what the user will say to start it.
- **Ordered steps.** Name the tools to call and in what order.
- **A stopping rule.** "At most four lines", "one sentence". Without it the model
  rambles.
- **No facts.** Skills are procedures. Facts belong in memory or notes, because
  they change and skills should not.
