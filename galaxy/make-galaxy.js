#!/usr/bin/env osascript -l JavaScript
//
// make-galaxy.js - scan your markdown notes and build the graph data that
// galaxy.html renders. No Python, no dependencies.
//
//   osascript -l JavaScript ~/jarvis/make-galaxy.js

var app = Application.currentApplication();
app.includeStandardAdditions = true;

function sh(c) {
  try { return app.doShellScript(c); } catch (e) { return 'ERROR: ' + (e.message || e); }
}
function q(s) { return "'" + String(s).split("'").join("'\\''") + "'"; }

var HOME = sh('printf %s "$HOME"').trim();
var OUT = HOME + '/jarvis';
var DIR = HOME + '/.jarvis';
sh('mkdir -p ' + q(OUT));
sh('mkdir -p ' + q(DIR));

function mdFiles(dir, limit) {
  var r = sh('find ' + q(dir) + ' -name "*.md" -not -path "*/node_modules/*" 2>/dev/null | head -' + limit);
  if (r.indexOf('ERROR:') === 0 || !r.trim()) return [];
  return r.split('\n').filter(function (x) { return x.trim(); });
}

function titleOf(p) {
  return p.split('/').pop().replace(/\.md$/i, '');
}

function clean(t) {
  return String(t)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^---[\s\S]*?---/, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// --- where the notes live -------------------------------------------------

var sources = [];
var jarvisMd = mdFiles(OUT, 60);
if (jarvisMd.length) sources.push({ group: 'Jarvis', files: jarvisMd });

var caps = mdFiles(HOME + '/.jarvis/captures', 80);
if (caps.length) sources.push({ group: 'Memory', files: caps });

var candidates = [
  HOME + '/Notes',
  HOME + '/Documents/Notes',
  HOME + '/Obsidian',
  HOME + '/Documents/Obsidian',
  HOME + '/Desktop/Notes',
  HOME + '/Library/Mobile Documents/iCloud~md~obsidian/Documents'
];
var notesRoot = '';
for (var i = 0; i < candidates.length; i++) {
  var found = mdFiles(candidates[i], 1);
  if (found.length) { notesRoot = candidates[i]; break; }
}
if (notesRoot) {
  var all = mdFiles(notesRoot, 400);
  var byGroup = {};
  all.forEach(function (f) {
    var rel = f.slice(notesRoot.length + 1);
    var parts = rel.split('/');
    var g = parts.length > 1 ? parts[0] : 'Notes';
    if (!byGroup[g]) byGroup[g] = [];
    byGroup[g].push(f);
  });
  Object.keys(byGroup).forEach(function (g) {
    sources.push({ group: g, files: byGroup[g] });
  });
}

// --- a new install has no notes yet, so give the map something to orbit ---

var totalFiles = 0;
sources.forEach(function (src) { totalFiles += src.files.length; });

if (!totalFiles) {
  var seedDir = OUT + '/notes';
  sh('mkdir -p ' + q(seedDir));
  var seeds = [
    {
      name: 'Start here',
      body: '# Start here\n\n'
        + 'This is Jarvis, running on your own Mac. Nothing leaves the machine.\n\n'
        + 'The stars around you are your notes. Every file in ~/Notes, your Obsidian '
        + 'vault, and anything Jarvis remembers becomes a point of light. Lines join '
        + 'notes that mention each other.\n\n'
        + 'The bar along the bottom is where you talk. Ask a question, or tell me to '
        + 'do something. See The galaxy for how to move around, and Things to try for '
        + 'openers.\n\n'
        + 'Drop your own .md files into ~/Notes and run make-galaxy.js again to add '
        + 'them to the sky.'
    },
    {
      name: 'The galaxy',
      body: '# The galaxy\n\n'
        + 'Drag to turn the map. Scroll to move closer. Click any star and the camera '
        + 'flies to it and opens the note underneath.\n\n'
        + 'Colours are folders: notes, remembered facts, and Jarvis\'s own docs each '
        + 'get their own shade. A dense cluster usually means one topic you write '
        + 'about a lot.\n\n'
        + 'The answer bar reads from these notes first, then dives to the star it used, '
        + 'so you can see where a claim came from. It listens through the microphone '
        + 'and speaks its answers.\n\n'
        + 'If you want this to be the first thing you see, open Start here.'
    },
    {
      name: 'Things to try',
      body: '# Things to try\n\n'
        + 'Say these out loud or type them:\n\n'
        + '- What is on my plate today?\n'
        + '- Remember that I park on level three.\n'
        + '- What do my notes say about pricing?\n'
        + '- Open Spotify and play something quiet.\n'
        + '- What is the weather in Limassol?\n\n'
        + 'Anything I should hold on to, say "remember that ..." and it is written to '
        + 'disk, not just this conversation.\n\n'
        + 'New to this? Start here. Curious about the map? The galaxy.'
    }
  ];
  seeds.forEach(function (sd) {
    var path = seedDir + '/' + sd.name + '.md';
    if (sh('test -f ' + q(path) + ' && echo yes || echo no').trim() === 'yes') return;
    sh("cat > " + q(path) + " <<'JEOF'\n" + sd.body + "\nJEOF");
  });
  var seeded = mdFiles(seedDir, 20);
  if (seeded.length) sources.push({ group: 'Getting started', files: seeded });
}

// --- build nodes and links ------------------------------------------------

var nodes = [];
var bodies = [];

sources.forEach(function (src) {
  src.files.forEach(function (file) {
    var raw = sh('cat ' + q(file) + ' 2>/dev/null');
    if (raw.indexOf('ERROR:') === 0) return;
    var text = clean(raw);
    if (text.length < 20) return;
    nodes.push({
      id: nodes.length,
      label: titleOf(file),
      group: src.group,
      excerpt: text.slice(0, 700)
    });
    bodies.push(text.toLowerCase());
  });
});

var links = [];
for (var a = 0; a < nodes.length; a++) {
  for (var b = a + 1; b < nodes.length; b++) {
    var la = nodes[a].label.toLowerCase();
    var lb = nodes[b].label.toLowerCase();
    var linked = false;
    if (la.length > 3 && bodies[b].indexOf(la) !== -1) linked = true;
    if (lb.length > 3 && bodies[a].indexOf(lb) !== -1) linked = true;
    if (!linked) {
      if (bodies[a].indexOf('[[' + lb + ']]') !== -1) linked = true;
      if (bodies[b].indexOf('[[' + la + ']]') !== -1) linked = true;
    }
    if (linked) links.push({ source: a, target: b });
  }
}

if (!nodes.length) {
  app.displayDialog(
    'No notes found, sir.\n\n'
    + 'Put some .md files in ~/Notes (or your Obsidian vault) and run this again.\n'
    + 'Jarvis also indexes its own docs and your remembered facts.',
    { withTitle: 'Jarvis galaxy', buttons: ['OK'], defaultButton: 'OK' });
}

var payload = JSON.stringify({ nodes: nodes, links: links, built: new Date().toString() });
sh("cat > " + q(OUT + '/graph-data.js') + " <<'GEOF'\nwindow.GRAPH = " + payload + ";\nGEOF");

// --- a self-contained copy ------------------------------------------------
// Safari will not load graph-data.js from a local file, so bake the data into a
// copy of the page. This is the one to open.

var pageRaw = sh('cat ' + q(OUT + '/galaxy.html') + ' 2>/dev/null');
var LIVE = OUT + '/galaxy-live.html';
var liveMade = false;

if (pageRaw.indexOf('ERROR:') !== 0 && pageRaw.indexOf('<script src="graph-data.js"></script>') !== -1) {
  // escape '<' so a note can never close the script tag early
  var safePayload = payload.replace(/</g, '\\u003c');
  var baked = pageRaw.replace('<script src="graph-data.js"></script>',
    '<script>window.GRAPH = ' + safePayload + ';</script>');
  if (baked !== pageRaw) {
    sh("cat > " + q(LIVE) + " <<'GEOF'\n" + baked + "\nGEOF");
    liveMade = sh('test -s ' + q(LIVE) + ' && echo yes || echo no').trim() === 'yes';
  }
}

// --- a Desktop icon that opens the interface with one double-click --------

var target = liveMade ? LIVE : (OUT + '/galaxy.html');
var webloc = HOME + '/Desktop/Jarvis Galaxy.webloc';
sh('mkdir -p ' + q(HOME + '/Desktop'));
var plist = '<?xml version="1.0" encoding="UTF-8"?>\n'
  + '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" '
  + '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
  + '<plist version="1.0"><dict><key>URL</key><string>file://'
  + target + '</string></dict></plist>\n';
sh("cat > " + q(webloc) + " <<'JEOF'\n" + plist + "JEOF");

// --- embeddings, so note search works on meaning and not just words --------

var EMB_MODEL = 'nomic-embed-text';
var EMB_PATH = DIR + '/embeddings.json';
var embNote = '';

var tagsRaw = sh('curl -s -m 10 http://127.0.0.1:11434/api/tags');
var haveEmbModel = tagsRaw.indexOf(EMB_MODEL) !== -1;

if (!haveEmbModel) {
  embNote = 'no ' + EMB_MODEL + ' pulled, keyword search only';
} else if (nodes.length) {
  var items = [];
  for (var start = 0; start < nodes.length; start += 16) {
    var slice = nodes.slice(start, start + 16);
    var inputs = slice.map(function (n) {
      return (n.label + '\n' + n.excerpt).slice(0, 2000);
    });
    var payload = JSON.stringify({ model: EMB_MODEL, input: inputs });
    var tmp = DIR + '/.embed-batch.json';
    sh("cat > " + q(tmp) + " <<'EJSON'\n" + payload + "\nEJSON");
    var resp = sh('curl -s -m 120 -X POST http://127.0.0.1:11434/api/embed '
      + '-H "Content-Type: application/json" --data-binary @' + q(tmp));
    sh('rm -f ' + q(tmp));
    var parsed = null;
    try { parsed = JSON.parse(resp); } catch (e) { parsed = null; }
    if (parsed && parsed.embeddings) {
      parsed.embeddings.forEach(function (v, k) {
        if (!slice[k]) return;
        items.push({
          title: slice[k].label,
          group: slice[k].group,
          excerpt: slice[k].excerpt,
          vec: v
        });
      });
    }
  }
  if (items.length) {
    var db = JSON.stringify({ model: EMB_MODEL, built: new Date().toString(), items: items });
    sh("cat > " + q(EMB_PATH) + " <<'EJSON'\n" + db + "\nEJSON");
    embNote = items.length + ' notes embedded for semantic search';
  } else {
    embNote = 'embedding call returned nothing, keyword search only';
  }
}

var groups = {};
nodes.forEach(function (n) { groups[n.group] = (groups[n.group] || 0) + 1; });
var summary = Object.keys(groups).map(function (g) { return groups[g] + ' ' + g; }).join(', ');

// no top-level return: osascript evaluates this as a program, where a bare
// return is a syntax error. Node hides that, which is how it slipped through.
var report = (liveMade ? 'built galaxy-live.html | ' : '') + nodes.length + ' notes, ' + links.length + ' links'
  + (summary ? ' (' + summary + ')' : '')
  + (embNote ? ' | ' + embNote : '');
try { console.log(report); } catch (e) { /* stdout is not always there */ }

