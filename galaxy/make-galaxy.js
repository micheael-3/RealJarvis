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

return nodes.length + ' notes, ' + links.length + ' links' + (summary ? ' (' + summary + ')' : '')
  + (embNote ? ' | ' + embNote : '');

