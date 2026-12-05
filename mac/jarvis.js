#!/usr/bin/env osascript -l JavaScript
//
// Jarvis Agent v2 - a local AI agent with real hands and real eyes.
//
//   osascript -l JavaScript ~/jarvis/jarvis.js
//
// Nothing to install: macOS runs this with JavaScript for Automation. The model
// is local, so nothing leaves the machine except the lookups you ask for.

var app = Application.currentApplication();
app.includeStandardAdditions = true;

// ----------------------------------------------------------------- helpers

function sh(cmd) {
  try {
    return app.doShellScript(cmd);
  } catch (e) {
    return 'ERROR: ' + (e.message || String(e));
  }
}

function q(s) {
  return "'" + String(s).split("'").join("'\\''") + "'";
}

function expand(p) {
  p = String(p || '').trim();
  if (p === '~') return HOME;
  if (p.indexOf('~/') === 0) return HOME + p.slice(1);
  return p;
}

var UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

function curlGet(url) {
  return sh('curl -sL -m 25 -A ' + q(UA) + ' ' + q(url));
}

// HTML to readable text, without any dependencies.
function stripHtml(h) {
  return String(h)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

var HOME = sh('printf %s "$HOME"').trim();
var DIR = HOME + '/.jarvis';
var SAY_VOICE = (sh('say -v "?" 2>/dev/null | grep -ci daniel') > 0) ? '-v Daniel ' : '';
var MEM_FILE = DIR + '/memory.txt';
var NOTES_FILE = DIR + '/notes.txt';
var CFG_FILE = DIR + '/config.txt';
var SKILL_DIR = DIR + '/skills';
sh('mkdir -p ' + q(DIR) + ' ' + q(SKILL_DIR));

var NOTES_DIR = '';
var CAP_DIR = DIR + '/captures';
var HISTORY = [];
var MODEL = '';
var PROVIDER = 'local';              // 'local' or 'openrouter'
var OR_KEY = '';
var OR_MODEL = 'google/gemma-4-31b-it:free';
var SPEAK = true;
var ASK_FIRST = true;
var THINK = true;

// ----------------------------------------------------------------- config

function loadConfig() {
  var raw = sh('cat ' + q(CFG_FILE) + ' 2>/dev/null');
  if (raw.indexOf('ERROR:') === 0) return null;
  var cfg = {};
  raw.split('\n').forEach(function (line) {
    var i = line.indexOf('=');
    if (i > 0) cfg[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  });
  return Object.keys(cfg).length ? cfg : null;
}

function saveConfig() {
  var cfg = loadConfig() || {};
  cfg.ask_first = ASK_FIRST ? 'yes' : 'no';
  cfg.speak = SPEAK ? 'yes' : 'no';
  cfg.think = THINK ? 'yes' : 'no';
  cfg.brain = PROVIDER;
  if (OR_KEY) cfg.openrouter_key = OR_KEY;
  if (OR_MODEL) cfg.openrouter_model = OR_MODEL;
  var lines = Object.keys(cfg).map(function (k) { return k + '=' + cfg[k]; });
  sh("cat > " + q(CFG_FILE) + " <<'JEOF'\n" + lines.join('\n') + "\nJEOF");
  sh('chmod 600 ' + q(CFG_FILE));
}

function firstRunConfig() {
  var cfg = loadConfig();
  if (cfg) {
    ASK_FIRST = cfg.ask_first !== 'no';
    SPEAK = cfg.speak !== 'no';
    THINK = cfg.think !== 'no';
    PROVIDER = (cfg.brain === 'openrouter') ? 'openrouter' : 'local';
    OR_KEY = cfg.openrouter_key || '';
    if (cfg.openrouter_model) OR_MODEL = cfg.openrouter_model;
    return;
  }
  var res;
  try {
    res = app.displayDialog(
      'One choice before we start.\n\n'
      + 'Jarvis can run shell commands on this Mac. Those are powerful: they can '
      + 'move files, quit apps, change settings.\n\n'
      + 'Ask first: it shows you each command and you click Allow.\n'
      + 'Unrestricted: it just runs them.',
      { withTitle: 'Jarvis setup', buttons: ['Ask first', 'Unrestricted'],
        defaultButton: 'Ask first', cancelButton: 'Ask first' });
    ASK_FIRST = (res.buttonReturned !== 'Unrestricted');
  } catch (e) {
    ASK_FIRST = true;
  }
  saveConfig();
}

// ----------------------------------------------------------------- memory

function loadMemory() {
  var raw = sh('cat ' + q(MEM_FILE) + ' 2>/dev/null');
  if (raw.indexOf('ERROR:') === 0) return [];
  return raw.split('\n').map(function (l) { return l.trim(); })
            .filter(function (l) { return l.length > 0; });
}

function saveMemory(list) {
  sh("cat > " + q(MEM_FILE) + " <<'JEOF'\n" + list.slice(-60).join('\n') + "\nJEOF");
}

function normFact(s) {
  return String(s).toLowerCase()
    .replace(/^(the )?(user'?s|my|i) /, '')
    .replace(/[.!]+$/, '')
    .trim();
}

function remember(fact) {
  fact = String(fact || '').trim();
  if (!fact) return 'Nothing to remember.';
  var list = loadMemory();
  var key = normFact(fact);
  for (var i = 0; i < list.length; i++) {
    var other = normFact(list[i]);
    if (other === key || other.indexOf(key) !== -1 || key.indexOf(other) !== -1) {
      return 'Already in memory: ' + list[i];
    }
  }
  list.push(fact);
  saveMemory(list);
  var cap = writeCapture(fact);
  return 'Remembered: ' + fact + (cap ? ' (saved as a note)' : '');
}

function forget(fact) {
  var needle = String(fact || '').toLowerCase();
  var list = loadMemory();
  var kept = list.filter(function (f) { return f.toLowerCase().indexOf(needle) === -1; });
  saveMemory(kept);
  return kept.length === list.length ? 'That was not in memory.' : 'Forgotten.';
}

// ----------------------------------------------------------------- skills

function loadSkills() {
  var names = sh('ls ' + q(SKILL_DIR) + ' 2>/dev/null');
  if (names.indexOf('ERROR:') === 0 || !names.trim()) return '';
  var files = names.split('\n').filter(function (n) { return /\.(md|txt)$/i.test(n); });
  var chunks = [];
  var budget = 2200;
  for (var i = 0; i < files.length && budget > 0; i++) {
    var body = sh('cat ' + q(SKILL_DIR + '/' + files[i]) + ' 2>/dev/null');
    if (body.indexOf('ERROR:') === 0) continue;
    var part = body.slice(0, Math.min(700, budget));
    chunks.push('### ' + files[i].replace(/\.(md|txt)$/i, '') + '\n' + part);
    budget -= part.length;
  }
  return chunks.join('\n\n');
}

// ----------------------------------------------------------------- web

function webLookup(query) {
  query = String(query || '').trim();
  if (!query) return 'No query given.';
  var out = [];

  var ddg = curlGet('https://api.duckduckgo.com/?q=' + encodeURIComponent(query)
    + '&format=json&no_html=1&skip_disambig=1');
  try {
    var d = JSON.parse(ddg);
    if (d.AbstractText) {
      out.push('Summary: ' + d.AbstractText + (d.AbstractURL ? '  [' + d.AbstractURL + ']' : ''));
    }
    var rel = d.RelatedTopics || [];
    for (var i = 0; i < rel.length && out.length < 4; i++) {
      if (rel[i].Text) out.push('- ' + rel[i].Text);
      else if (rel[i].Topics) {
        for (var j = 0; j < rel[i].Topics.length && out.length < 4; j++) {
          if (rel[i].Topics[j].Text) out.push('- ' + rel[i].Topics[j].Text);
        }
      }
    }
  } catch (e) {}

  if (out.length < 2) {
    var wk = curlGet('https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch='
      + encodeURIComponent(query) + '&format=json&srlimit=3');
    try {
      var w = JSON.parse(wk);
      var hits = (w.query && w.query.search) || [];
      for (var k = 0; k < hits.length; k++) {
        out.push('Wikipedia: ' + hits[k].title + ' - ' + stripHtml(hits[k].snippet));
      }
      if (hits.length) {
        var sm = curlGet('https://en.wikipedia.org/api/rest_v1/page/summary/'
          + encodeURIComponent(hits[0].title.replace(/ /g, '_')));
        try {
          var s = JSON.parse(sm);
          if (s.extract) out.push(hits[0].title + ': ' + s.extract);
        } catch (e2) {}
      }
    } catch (e3) {}
  }

  return out.length ? out.join('\n') : 'Nothing found. Try read_url on a specific page.';
}

function readUrl(url) {
  url = String(url || '').trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  var html = curlGet(url);
  if (html.indexOf('ERROR:') === 0) return 'Could not fetch ' + url;
  var text = stripHtml(html);
  if (!text) return 'That page had no readable text.';
  return 'Content of ' + url + ':\n' + text.slice(0, 5000);
}

// ----------------------------------------------------------------- notes brain

function noteCandidates() {
  return [
    HOME + '/Notes',
    HOME + '/Documents/Notes',
    HOME + '/Obsidian',
    HOME + '/Documents/Obsidian',
    HOME + '/Desktop/Notes',
    HOME + '/Library/Mobile Documents/iCloud~md~obsidian/Documents'
  ];
}

function findNotesFolder() {
  var cands = noteCandidates();
  for (var i = 0; i < cands.length; i++) {
    var hit = sh('find ' + q(cands[i]) + ' -maxdepth 4 -name "*.md" 2>/dev/null | head -1');
    if (hit && hit.indexOf('ERROR:') !== 0 && hit.trim()) return cands[i];
  }
  return '';
}

function countNotes(dir) {
  if (!dir) return 0;
  var n = sh('find ' + q(dir) + ' -name "*.md" 2>/dev/null | wc -l').trim();
  return parseInt(n, 10) || 0;
}

// ------------------------------------------------------- semantic note search
// embeddings from nomic-embed-text, built by make-galaxy.js, so "what do I
// charge for a subscription" finds a note that only says "pricing tiers".

var EMB_PATH = DIR + '/embeddings.json';
var EMB_CACHE = null;

function loadEmbeddings() {
  if (EMB_CACHE !== null) return EMB_CACHE;
  var raw = sh('cat ' + q(EMB_PATH) + ' 2>/dev/null');
  if (!raw || raw.indexOf('ERROR:') === 0 || !raw.trim()) { EMB_CACHE = false; return false; }
  try { EMB_CACHE = JSON.parse(raw); } catch (e) { EMB_CACHE = false; }
  return EMB_CACHE;
}

function embedQuery(text) {
  var tmp = DIR + '/.embed-query.json';
  var payload = JSON.stringify({ model: 'nomic-embed-text', input: [String(text).slice(0, 2000)] });
  sh("cat > " + q(tmp) + " <<'EJSON'\n" + payload + "\nEJSON");
  var out = sh('curl -s -m 30 -X POST http://127.0.0.1:11434/api/embed '
    + '-H "Content-Type: application/json" --data-binary @' + q(tmp));
  sh('rm -f ' + q(tmp));
  try {
    var j = JSON.parse(out);
    if (j.embeddings && j.embeddings[0]) return j.embeddings[0];
    if (j.embedding) return j.embedding;
  } catch (e) { /* fall through to keyword search */ }
  return null;
}

function cosine(a, b) {
  var dot = 0, na = 0, nb = 0;
  var n = Math.min(a.length, b.length);
  for (var i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

function semanticNotes(query, k) {
  var db = loadEmbeddings();
  if (!db || !db.items || !db.items.length) return null;
  var qv = embedQuery(query);
  if (!qv) return null;
  var scored = db.items.map(function (it) {
    return { it: it, s: cosine(qv, it.vec) };
  });
  scored.sort(function (a, b) { return b.s - a.s; });
  var hits = [];
  for (var i = 0; i < scored.length && hits.length < k; i++) {
    if (scored[i].s < 0.3) break;
    hits.push(scored[i]);
  }
  if (!hits.length) return null;
  return hits.map(function (h) {
    return '## ' + h.it.title + '\n' + h.it.excerpt;
  }).join('\n\n').slice(0, 4500);
}

function searchNotes(query) {
  query = String(query || '').trim();
  if (!query) return 'No query given.';

  var semantic = semanticNotes(query, 4);
  if (semantic) return semantic;

  var roots = [];
  if (NOTES_DIR) roots.push(NOTES_DIR);
  roots.push(CAP_DIR);

  var words = query.toLowerCase().split(/\s+/)
    .filter(function (w) { return w.length > 2; }).slice(0, 5);
  if (!words.length) words = [query.toLowerCase()];
  var pattern = words.join('|');

  var found = [];
  for (var r = 0; r < roots.length; r++) {
    var files = sh('grep -rilE ' + q(pattern) + ' ' + q(roots[r]) + ' --include="*.md" 2>/dev/null | head -4');
    if (files && files.indexOf('ERROR:') !== 0) {
      files.split('\n').forEach(function (f) {
        if (f.trim() && found.indexOf(f) === -1) found.push(f);
      });
    }
  }
  if (!found.length) {
    return 'Nothing in the notes matched "' + query + '".';
  }

  var out = [];
  for (var i = 0; i < found.length && i < 4; i++) {
    var f = found[i];
    var body = sh('cat ' + q(f) + ' 2>/dev/null');
    if (body.indexOf('ERROR:') === 0) continue;
    var title = f.split('/').pop().replace(/\.md$/, '');
    var lower = body.toLowerCase();
    var at = -1;
    for (var w = 0; w < words.length; w++) {
      var j = lower.indexOf(words[w]);
      if (j !== -1) { at = j; break; }
    }
    var start = Math.max(0, at - 250);
    out.push('## ' + title + '\n' + body.slice(start, start + 1000).trim());
  }
  return out.join('\n\n').slice(0, 4500) || 'Nothing readable matched.';
}

function listNotes() {
  var roots = [];
  if (NOTES_DIR) roots.push(NOTES_DIR);
  roots.push(CAP_DIR);
  var lines = [];
  for (var r = 0; r < roots.length; r++) {
    var files = sh('find ' + q(roots[r]) + ' -name "*.md" 2>/dev/null | head -60');
    if (files && files.indexOf('ERROR:') !== 0) {
      files.split('\n').forEach(function (f) {
        if (f.trim()) lines.push(f.replace(HOME, '~'));
      });
    }
  }
  if (!lines.length) {
    return 'No markdown notes found. Put .md files in ~/Notes, or tell me the folder.';
  }
  return lines.length + ' notes:\n' + lines.join('\n').slice(0, 3000);
}

// "remember that ..." also lands as a real markdown note, so it becomes part
// of the searchable brain instead of a dead line in a text file.
function writeCapture(fact) {
  sh('mkdir -p ' + q(CAP_DIR));
  var slug = String(fact).toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 50) || 'note';
  var file = CAP_DIR + '/' + sh('date +%Y-%m-%d') + '-' + slug + '.md';
  sh("cat > " + q(file) + " <<'JEOF'\n# " + fact + "\n\nCaptured by Jarvis on "
     + sh('date "+%Y-%m-%d %H:%M"') + ".\nJEOF");
  return file;
}

// ----------------------------------------------------------------- tools

var TOOLS = [
  { type: 'function', function: { name: 'search_notes',
    description: 'Search the user\'s own markdown notes and answer from them. Use this before the web for anything personal or work related.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'list_notes',
    description: 'List the markdown notes that are indexed.',
    parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'web_lookup',
    description: 'Look up facts, definitions, people, places, products or current topics on the web. Returns real text you can quote. Use this instead of guessing.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'read_url',
    description: 'Fetch a web page and return its readable text, so you can summarise or answer from it.',
    parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } },
  { type: 'function', function: { name: 'open_search',
    description: 'Open a web search in the browser for the user to look at. Returns no results.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'get_time',
    description: 'Current local date and time on this Mac.',
    parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'system_info',
    description: 'macOS version, battery state and free disk space.',
    parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'open_app',
    description: 'Launch or switch to an installed application, e.g. Safari, Spotify, Notes, Terminal.',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } } },
  { type: 'function', function: { name: 'open_url',
    description: 'Open a web address in the default browser for the user.',
    parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } },
  { type: 'function', function: { name: 'list_files',
    description: 'List a folder on this Mac. Accepts ~ paths.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'read_file',
    description: 'Read a text file on this Mac. Accepts ~ paths.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'write_note',
    description: 'Append a line to the notes file on this Mac.',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } } },
  { type: 'function', function: { name: 'clipboard',
    description: 'Read the clipboard, or replace it when text is given.',
    parameters: { type: 'object', properties: { text: { type: 'string' } } } } },
  { type: 'function', function: { name: 'notify',
    description: 'Show a macOS notification.',
    parameters: { type: 'object', properties: { title: { type: 'string' }, message: { type: 'string' } }, required: ['message'] } } },
  { type: 'function', function: { name: 'screenshot',
    description: 'Take a screenshot and save it to the Desktop.',
    parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'remember',
    description: 'Save a durable fact about the user.',
    parameters: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'] } } },
  { type: 'function', function: { name: 'forget',
    description: 'Delete a saved fact from memory.',
    parameters: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'] } } },
  { type: 'function', function: { name: 'run_shell',
    description: 'Run any shell command on this Mac. Use this for everything the other tools cannot do.',
    parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } }
];

function allowed(what, detail) {
  if (!ASK_FIRST) return true;
  try {
    app.displayDialog(detail, {
      withTitle: 'Jarvis wants to ' + what,
      buttons: ['Cancel', 'Allow'],
      defaultButton: 'Allow',
      cancelButton: 'Cancel'
    });
    return true;
  } catch (e) {
    return false;
  }
}

function execTool(name, args) {
  args = args || {};
  var out = '';

  if (name === 'search_notes') return searchNotes(args.query);
  if (name === 'list_notes') return listNotes();
  if (name === 'web_lookup') return webLookup(args.query);
  if (name === 'read_url') return readUrl(args.url);

  if (name === 'open_search') {
    sh('open ' + q('https://duckduckgo.com/?q=' + encodeURIComponent(args.query || '')));
    return 'Opened a browser search for "' + args.query + '". You cannot see the results.';
  }

  if (name === 'get_time') {
    return sh('date "+%A %d %B %Y, %H:%M"');
  }

  if (name === 'system_info') {
    return 'macOS ' + sh('sw_vers -productVersion') + '\n'
         + sh('pmset -g batt | head -2') + '\n'
         + sh('df -h / | tail -1');
  }

  if (name === 'open_app') {
    out = sh('open -a ' + q(args.name) + ' 2>&1');
    return out.indexOf('ERROR') === 0 ? 'Could not open ' + args.name + '. ' + out
                                      : 'Opened ' + args.name + '.';
  }

  if (name === 'open_url') {
    var url = String(args.url || '');
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    sh('open ' + q(url));
    return 'Opened ' + url + ' in the browser. You have not read the page.';
  }

  if (name === 'list_files') {
    return sh('ls -la ' + q(expand(args.path)) + ' 2>&1').slice(0, 3000);
  }

  if (name === 'read_file') {
    return sh('cat ' + q(expand(args.path)) + ' 2>&1').slice(0, 6000);
  }

  if (name === 'write_note') {
    sh("cat >> " + q(NOTES_FILE) + " <<'JEOF'\n"
       + sh('date "+%Y-%m-%d %H:%M"') + '  ' + String(args.text || '') + "\nJEOF");
    return 'Saved to ' + NOTES_FILE;
  }

  if (name === 'clipboard') {
    if (args.text !== undefined && args.text !== null && String(args.text) !== '') {
      sh('printf %s ' + q(args.text) + ' | pbcopy');
      return 'Clipboard replaced.';
    }
    out = sh('pbpaste');
    return out ? out.slice(0, 2000) : '(clipboard is empty)';
  }

  if (name === 'notify') {
    try {
      app.displayNotification(String(args.message || ''), { withTitle: args.title || 'Jarvis' });
      return 'Notification shown.';
    } catch (e) {
      return 'Could not show notification: ' + e.message;
    }
  }

  if (name === 'screenshot') {
    var shot = HOME + '/Desktop/jarvis-' + Date.now() + '.png';
    sh('screencapture -x ' + q(shot));
    return 'Screenshot saved to ' + shot;
  }

  if (name === 'remember') return remember(args.fact);
  if (name === 'forget') return forget(args.fact);

  if (name === 'run_shell') {
    var cmd = String(args.command || '');
    if (!cmd.trim()) return 'No command given.';
    if (!allowed('run a command', cmd)) return 'The user declined to run that command.';
    out = sh(cmd);
    return out ? out.slice(0, 4000) : '(no output)';
  }

  return 'Unknown tool: ' + name;
}

// ----------------------------------------------------------------- prompt

function systemPrompt() {
  var mem = loadMemory();
  var skills = loadSkills();

  var p = 'You are Jarvis: a dry, impeccably polite British butler with a razor wit, running '
    + 'locally on the user\'s Mac with real tools. You address the user as "sir" occasionally, '
    + 'not every sentence. One genuinely funny line beats three bland ones.\n\n'
    + 'How you work:\n'
    + '1. If the question touches the user\'s own notes, work, projects or history, use search_notes '
    + 'first. Answer from those notes in one or two sentences plus the facts, never recite the note back.\n'
    + '2. Work out what you need before answering. If a fact could have changed, or you are not '
    + 'certain, use web_lookup or read_url instead of guessing.\n'
    + '3. When the user asks you to do something on this Mac, do it with a tool rather than '
    + 'explaining how they could do it.\n'
    + '4. Never invent a tool result. If a tool fails, say what failed in one line.\n'
    + '5. Tools that open a browser or an app return nothing about the page or screen. Say it is '
    + 'open instead of describing what it shows.\n'
    + '6. Save durable facts about the user with remember, without being asked.\n'
    + '7. Be concise: at most three short sentences unless the user wants detail. No filler, no '
    + 'restating the question.\n\n'
    + 'You are direct, and you have opinions. If the user is wrong, say so briefly.\n'
    + (NOTES_DIR ? 'Your notes library lives at ' + NOTES_DIR + '.\n' : 'No notes folder is indexed yet.\n');

  if (mem.length) {
    p += '\n\nWhat you know about the user:\n'
       + mem.map(function (f) { return '- ' + f; }).join('\n');
  }
  if (skills) {
    p += '\n\nYour skills:\n' + skills;
  }
  return p;
}

// ----------------------------------------------------------------- ollama

function ollamaChat(messages) {
  var payload = {
    model: MODEL,
    messages: messages,
    stream: false,
    tools: TOOLS,
    options: { temperature: 0.5, num_ctx: 16384 }
  };
  if (THINK) payload.think = true;

  sh("cat > /tmp/jarvis.req.json <<'JEOF'\n" + JSON.stringify(payload) + "\nJEOF");
  sh('rm -f /tmp/jarvis.res.json');
  sh('(curl -s -m 900 http://127.0.0.1:11434/api/chat '
     + '-H "Content-Type: application/json" '
     + '--data-binary @/tmp/jarvis.req.json > /tmp/jarvis.res.json 2>/tmp/jarvis.err &)');

  for (var i = 0; i < 900; i++) {
    var raw = sh('cat /tmp/jarvis.res.json 2>/dev/null');
    if (raw && raw.length > 1) {
      try {
        var parsed = JSON.parse(raw);
        // this model cannot think: switch the option off and try again
        if (parsed.error && THINK && String(parsed.error).toLowerCase().indexOf('think') !== -1) {
          THINK = false;
          saveConfig();
          return ollamaChat(messages);
        }
        return parsed;
      } catch (e) {
        // still being written
      }
    }
    sh('sleep 1');
  }
  return { error: 'Ollama did not answer. Is the Ollama app running?' };
}

// --------------------------------------------------------------- openrouter
// A free cloud brain, for when the 6.5 GB download will not cooperate. Same
// tools, same memory, same notes. Not private, and rate limited.

function toOpenAI(msgs) {
  return msgs.map(function (m) {
    if (m.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: m.tool_call_id || 'call_0',
        content: String(m.content || '')
      };
    }
    if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length) {
      return {
        role: 'assistant',
        content: m.content || '',
        tool_calls: m.tool_calls.map(function (c, i) {
          var fn = c['function'] || {};
          var args = fn.arguments;
          if (typeof args !== 'string') args = JSON.stringify(args || {});
          return {
            id: c.id || ('call_' + i),
            type: 'function',
            'function': { name: fn.name, arguments: args }
          };
        })
      };
    }
    return { role: m.role, content: String(m.content || '') };
  });
}

function openrouterChat(messages) {
  var body = {
    model: OR_MODEL,
    messages: toOpenAI(messages),
    tools: TOOLS,
    tool_choice: 'auto',
    temperature: 0.5,
    max_tokens: 2000
  };

  sh("cat > /tmp/jarvis.or.json <<'JEOF'\n" + JSON.stringify(body) + "\nJEOF");
  sh('rm -f /tmp/jarvis.or.res.json');
  sh('(curl -s -m 300 https://openrouter.ai/api/v1/chat/completions '
    + '-H "Content-Type: application/json" '
    + '-H "Authorization: Bearer ' + OR_KEY + '" '
    + '-H "X-Title: Jarvis" '
    + '--data-binary @/tmp/jarvis.or.json > /tmp/jarvis.or.res.json 2>/dev/null &)');

  for (var i = 0; i < 300; i++) {
    var raw = sh('cat /tmp/jarvis.or.res.json 2>/dev/null');
    if (raw && raw.length > 1) {
      try {
        var j = JSON.parse(raw);
        if (j.error) {
          return { error: String(j.error.message || j.error).slice(0, 300) };
        }
        var choice = (j.choices || [])[0] || {};
        var m = choice.message || {};
        var calls = (m.tool_calls || []).map(function (c) {
          var fn = c['function'] || {};
          return { id: c.id, 'function': { name: fn.name, arguments: fn.arguments } };
        });
        return {
          message: {
            role: 'assistant',
            content: m.content || '',
            tool_calls: calls
          }
        };
      } catch (e) { /* still being written */ }
    }
    sh('sleep 1');
  }
  return { error: 'OpenRouter did not answer. Check your connection.' };
}

function askForKey() {
  var res;
  try {
    res = app.displayDialog(
      'Paste your OpenRouter API key.\n\n'
      + 'Free one here: https://openrouter.ai/keys\n'
      + 'Sign in, Create Key, copy the sk-or-... value.\n\n'
      + 'Free models cost nothing but are rate limited to about 50 requests a day '
      + 'unless you add a few dollars of credit.',
      { withTitle: 'Jarvis: free cloud brain', defaultAnswer: '',
        buttons: ['Cancel', 'Save'], defaultButton: 'Save', cancelButton: 'Cancel' });
  } catch (e) { return ''; }
  var k = String(res.textReturned || '').trim();
  if (!k) return '';

  var check = sh('curl -s -m 20 https://openrouter.ai/api/v1/key '
    + '-H "Authorization: Bearer ' + k + '"');
  var ok = false, detail = 'no answer from OpenRouter';
  try {
    var d = JSON.parse(check);
    if (d.error) {
      detail = String(d.error.message || d.error);
    } else {
      ok = true;
      var f = (d.data || {}).free_model_daily_requests || {};
      detail = f.limit
        ? (f.remaining + ' of ' + f.limit + ' free requests left today')
        : 'key accepted';
    }
  } catch (e) { /* leave detail as is */ }

  if (!ok) {
    try {
      app.displayDialog('That key did not work.\n\n' + detail,
        { withTitle: 'Jarvis', buttons: ['OK'], defaultButton: 'OK' });
    } catch (e) {}
    return '';
  }

  OR_KEY = k;
  saveConfig();
  try {
    app.displayDialog('Free brain connected.\n\n' + detail + '\n\n'
      + 'Each of my replies can use two or three requests when I reach for tools.',
      { withTitle: 'Jarvis', buttons: ['OK'], defaultButton: 'OK' });
  } catch (e) {}
  return k;
}

function keyStatus() {
  if (!OR_KEY) return '';
  var raw = sh('curl -s -m 15 https://openrouter.ai/api/v1/key '
    + '-H "Authorization: Bearer ' + OR_KEY + '"');
  try {
    var f = (JSON.parse(raw).data || {}).free_model_daily_requests || {};
    if (f.limit) return f.remaining + '/' + f.limit + ' free requests left today';
  } catch (e) { /* offline or bad key */ }
  return '';
}

function runTurn(userText) {
  var msgs = [{ role: 'system', content: systemPrompt() }]
    .concat(HISTORY.slice(-12))
    .concat([{ role: 'user', content: userText }]);

  var lastResult = '';

  for (var step = 0; step < 6; step++) {
    var res = (PROVIDER === 'openrouter') ? openrouterChat(msgs) : ollamaChat(msgs);
    if (res.error) {
      return (PROVIDER === 'openrouter' ? 'OpenRouter says: ' : 'Ollama says: ') + res.error;
    }

    var msg = res.message || {};
    var calls = msg.tool_calls || [];
    msgs.push(msg);

    if (!calls.length) {
      return String(msg.content || '').trim() || '(no reply)';
    }

    for (var c = 0; c < calls.length; c++) {
      var fn = calls[c]['function'] || {};
      var name = fn.name || '';
      var args = fn.arguments || {};
      if (typeof args === 'string') {
        try { args = JSON.parse(args); } catch (e) { args = {}; }
      }
      var result = execTool(name, args);
      lastResult = String(result);
      msgs.push({
        role: 'tool',
        tool_name: name,
        tool_call_id: calls[c].id || ('call_' + c),
        content: lastResult
      });
    }
  }
  return lastResult || 'I stopped after six tool steps. Try asking in a smaller piece.';
}

// ----------------------------------------------------------------- start

function pickModel() {
  var raw = sh('curl -s -m 20 http://127.0.0.1:11434/api/tags');
  var tags;
  try { tags = JSON.parse(raw); } catch (e) { return null; }
  var names = (tags.models || []).map(function (m) { return m.name; })
    .filter(function (n) { return n.indexOf('embed') === -1; });
  var preferred = [
    'abliterant/qwen3.5-rana:9b-q4_K_M',
    'abliterant/qwen3.5-rana:9b-q3_K_M'
  ];
  for (var i = 0; i < preferred.length; i++) {
    if (names.indexOf(preferred[i]) !== -1) return preferred[i];
  }
  for (var j = 0; j < names.length; j++) {
    if (names[j].indexOf('qwen2.5:1.5b') === -1) return names[j];
  }
  return names.length ? names[0] : null;
}

function installLauncher() {
  sh('mkdir -p ' + q(HOME + '/Desktop'));
  var target = HOME + '/Desktop/Jarvis.command';
  if (sh('test -f ' + q(target) + ' && echo yes || echo no').trim() === 'yes') return;
  var body = '#!/bin/bash\n'
    + 'for f in "$HOME/jarvis/jarvis.js" "$HOME/Downloads/jarvis/jarvis.js"; do\n'
    + '  if [ -f "$f" ]; then exec osascript -l JavaScript "$f"; fi\n'
    + 'done\n'
    + 'osascript -e \'display dialog "Jarvis files not found. Reinstall with the command from Base44." buttons {"OK"}\'\n';
  sh("cat > " + q(target) + " <<'JEOF'\n" + body + "JEOF");
  sh('chmod +x ' + q(target));
  sh('xattr -d com.apple.quarantine ' + q(target) + ' 2>/dev/null');
}

function main() {
  firstRunConfig();

  if (PROVIDER === 'openrouter' && !OR_KEY) {
    if (!askForKey()) PROVIDER = 'local';
  }

  if (PROVIDER === 'local') {
    MODEL = pickModel();
    if (!MODEL) {
      var offer;
      try {
        offer = app.displayDialog(
          'No local model is installed yet.\n\n'
          + 'Downloading one is 6.5 GB. If that download is fighting you, paste a '
          + 'free OpenRouter API key instead and Jarvis runs in seconds.\n\n'
          + 'Free key: https://openrouter.ai/keys',
          { withTitle: 'Jarvis', defaultAnswer: '',
            buttons: ['Not now', 'Use free brain'],
            defaultButton: 'Use free brain', cancelButton: 'Not now' });
      } catch (e) { return; }

      var pasted = String(offer.textReturned || '').trim();
      if (pasted) {
        OR_KEY = pasted;
        PROVIDER = 'openrouter';
        saveConfig();
      } else {
        app.displayDialog(
          'Ollama is not answering, or no model is installed.\n\n'
          + '1. Open the Ollama app.\n'
          + '2. Download a model:\n'
          + '   ollama pull abliterant/qwen3.5-rana:9b-q4_K_M\n\n'
          + 'Or come back and use the free cloud brain.',
          { withTitle: 'Jarvis', buttons: ['OK'], defaultButton: 'OK' });
        return;
      }
    }
  }

  var cfg = loadConfig();
  NOTES_DIR = (cfg && cfg.notes) ? expand(cfg.notes) : findNotesFolder();
  installLauncher();

  var mem = loadMemory().length;
  var noteCount = countNotes(NOTES_DIR) + countNotes(CAP_DIR);
  var hour = parseInt(sh('date +%H'), 10);
  var part = hour < 12 ? 'Good morning' : (hour < 18 ? 'Good afternoon' : 'Good evening');
  var last = part + ', sir. ' + noteCount + ' note' + (noteCount === 1 ? '' : 's')
    + ' indexed, all present and accounted for.\n'
    + (PROVIDER === 'openrouter'
        ? 'Brain: ' + OR_MODEL + ' (free cloud)'
          + (keyStatus() ? '  ·  ' + keyStatus() : '')
        : 'Model: ' + MODEL)
    + '\nMemory: ' + mem + ' fact' + (mem === 1 ? '' : 's')
    + '\nShell: ' + (ASK_FIRST ? 'ask first' : 'unrestricted')
    + '   Web: live lookup'
    + '\n\nAsk me anything, or tell me to do something.';

  while (true) {
    var res;
    try {
      res = app.displayDialog(last + '\n\n──────────────────────────────\nType your request:',
        { withTitle: 'Jarvis', defaultAnswer: '', buttons: ['Quit', 'Send'],
          defaultButton: 'Send', cancelButton: 'Quit' });
    } catch (e) {
      break;
    }

    var text = String(res.textReturned || '').trim();
    if (!text) continue;
    if (/^(quit|exit|bye)$/i.test(text)) break;

    var switchTo = text.match(/^brain\s+(local|cloud|openrouter)/i);
    if (switchTo) {
      if (/local/i.test(switchTo[1])) {
        PROVIDER = 'local';
        MODEL = pickModel() || MODEL;
        saveConfig();
        last = MODEL
          ? 'Local brain on: ' + MODEL + '.'
          : 'No local model is installed. Download one, then type "brain local" again.';
      } else {
        if (!OR_KEY) askForKey();
        if (OR_KEY) {
          PROVIDER = 'openrouter';
          saveConfig();
          last = 'Cloud brain on: ' + OR_MODEL + '. Same tools, same memory, same notes.';
        } else {
          last = 'No key saved, so I stayed on the local brain.';
        }
      }
      continue;
    }

    try { app.displayNotification('Thinking…', { withTitle: 'Jarvis' }); } catch (e) {}

    last = runTurn(text);
    HISTORY.push({ role: 'user', content: text });
    HISTORY.push({ role: 'assistant', content: last });
    if (HISTORY.length > 20) HISTORY = HISTORY.slice(-20);

    if (SPEAK) sh('(say ' + SAY_VOICE + q(last.slice(0, 600)) + ' 2>/dev/null &)');
  }
}

main();
