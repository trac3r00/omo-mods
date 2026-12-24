const chatUI = { chat: null, kind: null, es: null, busy: false, images: [], palette: [], models: [], model: "", filter: "", pick: 0, live: null, liveText: "", liveThinking: "", tools: {}, phase: null, since: 0, thoughtMs: 0, toolName: "" };

const CHAT_CSS = `
#chat-root{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);height:100%;min-height:0}
#chat-root .pane-list{display:flex;flex-direction:column;min-height:0;background:var(--canvas)}
#chat-root .list-top{display:flex;gap:var(--s-2);padding:var(--s-2) var(--s-4) var(--s-3)}
#chat-root .list-top .field-icon{flex:1;min-width:0}
#chat-root .list-rows{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 var(--s-2) calc(var(--s-4) + var(--safe-b))}
#chat-root .group-label{font:var(--t-label);color:var(--ink-3);padding:var(--s-4) var(--s-3) var(--s-1);text-transform:none}
#chat-root .list-rows details.disc > summary{padding:0 var(--s-3);min-height:var(--hit)}
#chat-root .list-rows details.disc > .disc-body{padding:0}
#chat-root .conv{display:none;flex-direction:column;min-height:0;background:var(--canvas)}
#chat-root.open .conv{display:flex}#chat-root.open .pane-list{display:none}
#chat-root .convbar{display:flex;align-items:center;gap:var(--s-2);padding:calc(var(--s-2) + var(--safe-t)) var(--s-2) var(--s-2);box-shadow:0 1px 0 var(--line-soft)}
#chat-root .convbar .ttl{flex:1;min-width:0}
#chat-root .convbar .ttl .t{font:var(--t-heading);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#chat-root .convbar .ttl .m{font:var(--t-caption);color:var(--ink-3);display:flex;align-items:center;gap:6px;overflow:hidden;white-space:nowrap}
#chat-root .convbar .ttl .m span{overflow:hidden;text-overflow:ellipsis}
#chat-root .convbar .ttl .m #chat-state{flex:none;overflow:visible}
#chat-root .model-btn{max-width:42vw;min-height:var(--hit);padding:0 var(--s-2) 0 var(--s-3);gap:var(--s-1);font:var(--t-caption);font-weight:500;color:var(--ink-2)}
#chat-root .model-btn span{overflow:hidden;text-overflow:ellipsis}
#chat-root .msgs{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:var(--s-4) var(--s-4) var(--s-6);display:flex;flex-direction:column;gap:var(--s-5)}
#chat-root .msgs > *{width:100%;max-width:760px;margin-inline:auto}
#chat-root .earlier{align-self:center;width:auto}
#chat-root .msg-u{display:flex;flex-direction:column;align-items:flex-end;gap:var(--s-1)}
#chat-root .msg-u .bubble{max-width:85%;background:var(--surface-2);border-radius:var(--r-lg) var(--r-lg) var(--r-sm) var(--r-lg);padding:var(--s-2) var(--s-4);font:var(--t-prose);white-space:pre-wrap;overflow-wrap:anywhere}
#chat-root .msg-u .meta{font:var(--t-caption);color:var(--ink-3)}
#chat-root .msg-a{display:flex;flex-direction:column;gap:var(--s-2);min-width:0}
#chat-root .enter{animation:msg-in var(--dur-emphasis) var(--ease-emphasis)}
@keyframes msg-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
#chat-root .plan{display:flex;gap:var(--s-2);align-items:flex-start;font:var(--t-caption);color:var(--ink-3)}
#chat-root .plan .ic{margin-top:1px;flex:none}
#chat-root .prose{font:var(--t-prose);color:var(--ink);overflow-wrap:anywhere;min-width:0}
#chat-root .prose > :first-child{margin-top:0}#chat-root .prose > :last-child{margin-bottom:0}
#chat-root .prose p{margin:0 0 var(--s-3)}
#chat-root .prose h1,#chat-root .prose h2,#chat-root .prose h3,#chat-root .prose h4{font:var(--t-heading);margin:var(--s-4) 0 var(--s-2)}
#chat-root .prose h1,#chat-root .prose h2{font-size:17px}
#chat-root .prose ul,#chat-root .prose ol{margin:0 0 var(--s-3);padding-left:1.4em}
#chat-root .prose li{margin:2px 0}
#chat-root .prose blockquote{margin:0 0 var(--s-3);padding:0 var(--s-3);color:var(--ink-2);background:var(--surface-1);border-radius:var(--r-sm)}
#chat-root .prose code{font:var(--t-code);font-size:.88em;background:var(--surface-2);padding:1px 5px;border-radius:6px}
#chat-root .prose pre{margin:0 0 var(--s-3);background:var(--surface-1);border-radius:var(--r-md);padding:var(--s-3);overflow-x:auto;-webkit-overflow-scrolling:touch}
#chat-root .prose pre code{background:none;padding:0;font-size:13px;white-space:pre}
#chat-root .prose .tbl{overflow-x:auto;margin:0 0 var(--s-3)}
#chat-root .prose table{border-collapse:collapse;font:var(--t-caption);min-width:100%}
#chat-root .prose th,#chat-root .prose td{padding:6px 10px;text-align:left;box-shadow:inset 0 -1px 0 var(--line-soft);vertical-align:top}
#chat-root .prose th{color:var(--ink-2);font-weight:600}
#chat-root .prose hr{border:0;height:1px;background:var(--line-soft);margin:var(--s-4) 0}
#chat-root .prose.cursor > :last-child::after{content:"";display:inline-block;width:.5em;height:1em;margin-left:2px;vertical-align:-2px;background:var(--accent);border-radius:2px;animation:fade-pulse 1s ease-in-out infinite}
#chat-root .think-body{font:var(--t-caption);color:var(--ink-2);white-space:pre-wrap;max-height:40vh;overflow-y:auto}
#chat-root .tools .trow{display:flex;align-items:center;gap:var(--s-2);min-height:26px;font:var(--t-code);font-size:12.5px;color:var(--ink-2);overflow:hidden}
#chat-root .tools .trow .a{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink-3)}
#chat-root .tools .trow.bad{color:var(--bad)}
#chat-root .tools .trow .ic{flex:none}
#chat-root .foot{font:var(--t-caption);color:var(--ink-3)}
#chat-root .msg-err{display:flex;gap:var(--s-2);align-items:flex-start;font:var(--t-caption);color:var(--bad);background:var(--bad-tint);padding:var(--s-2) var(--s-3);border-radius:var(--r-md)}
#chat-root .note-row{align-self:center;display:flex;gap:var(--s-2);align-items:center;font:var(--t-caption);color:var(--ink-3);text-align:center;width:auto!important}
#chat-root .note-row.err{color:var(--bad)}
#chat-root .working{display:flex;align-items:center;gap:var(--s-2);font:var(--t-caption);color:var(--ink-2);min-height:24px}
#chat-root .working .ph{color:var(--ink)}
#chat-root .working .tm{font-variant-numeric:tabular-nums;color:var(--ink-3)}
#chat-root .ask{background:var(--surface-1);border-radius:var(--r-lg);padding:var(--s-4);display:flex;flex-direction:column;gap:var(--s-3)}
#chat-root .ask .q{font:var(--t-body)}#chat-root .ask .h{font:var(--t-heading)}
#chat-root .ask .opts{display:flex;flex-wrap:wrap;gap:var(--s-2)}
#chat-root .ask textarea{min-height:88px}
#chat-root .compose{padding:var(--s-2) var(--s-3) calc(var(--s-3) + var(--safe-b));position:relative}
#chat-root .compose-box{max-width:760px;margin:0 auto;background:var(--surface-1);box-shadow:var(--ring);border-radius:var(--r-xl);padding:var(--s-1);display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:end;gap:var(--s-1);transition:box-shadow var(--dur-micro) var(--ease-out)}
#chat-root .compose-box:focus-within{box-shadow:0 0 0 2px var(--focus)}
#chat-root .compose textarea{border:0;background:transparent;box-shadow:none;min-height:40px;max-height:200px;padding:9px var(--s-1);font:var(--t-prose);font-size:16px;line-height:1.4;color:var(--ink);resize:none;outline:none}
#chat-root .compose textarea:focus-visible{outline:none}
#chat-root .compose .btn.icon{border-radius:18px}
#chat-root .compose .attach{color:var(--ink-2)}
#chat-root .compose .noattach{width:var(--s-2)}
#chat-root .swap{display:grid;place-items:center}
#chat-root .swap > *{grid-area:1/1;transition:opacity var(--dur-standard) var(--ease-standard),transform var(--dur-standard) var(--ease-standard),filter var(--dur-standard) var(--ease-standard)}
#chat-root .swap > .off{opacity:0;transform:scale(.94);filter:blur(3px);transition-duration:var(--dur-swap-out);transition-timing-function:var(--ease-out)}
#chat-root .compose .go:disabled{background:var(--surface-3);color:var(--ink-3);opacity:1}
#chat-root .compose .under{max-width:760px;margin:var(--s-1) auto 0;display:flex;gap:var(--s-2);font:var(--t-caption);color:var(--ink-3);min-height:18px;padding:0 var(--s-3)}
#chat-root .thumbs{max-width:760px;margin:0 auto var(--s-2);display:flex;gap:var(--s-2);flex-wrap:wrap}
#chat-root .thumbs:empty{display:none}
#chat-root .thumbs .th{position:relative}
#chat-root .thumbs img{height:56px;width:56px;object-fit:cover;border-radius:var(--r-md);display:block}
#chat-root .thumbs .btn{position:absolute;top:-16px;right:-16px;min-height:var(--hit);width:var(--hit);padding:0;background:transparent;box-shadow:none}
#chat-root .thumbs .btn .ic{width:26px;height:26px;padding:4px;border-radius:50%;background:var(--surface-3)}
#chat-root .ask .pick{display:flex;align-items:flex-start;gap:var(--s-3);min-height:var(--hit);padding:var(--s-2) 0;cursor:pointer}
#chat-root .ask .pick input{width:20px;height:20px;margin-top:2px;accent-color:var(--accent-fill);flex:none}
#chat-root .ask .pick small{display:block;font:var(--t-caption);color:var(--ink-3)}
#chat-root .palette{position:absolute;left:var(--s-3);right:var(--s-3);bottom:100%;max-width:760px;margin:0 auto;max-height:min(320px,45vh);overflow-y:auto;background:var(--surface-2);border-radius:var(--r-lg);box-shadow:var(--shadow-float);padding:var(--s-1)}
#chat-root .palette .pi{display:flex;gap:var(--s-2);align-items:baseline;min-height:var(--hit);padding:var(--s-2) var(--s-3);border-radius:var(--r-md);cursor:pointer}
#chat-root .palette .pi.on,#chat-root .palette .pi:hover{background:var(--wash-2)}
#chat-root .palette b{font:var(--t-code);color:var(--accent-ink);white-space:nowrap}
#chat-root .palette span{font:var(--t-caption);color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#chat-root .conv-empty{margin:auto;padding:var(--s-8) var(--s-4)}
.model-list{display:flex;flex-direction:column;gap:var(--s-1)}
.model-list .grp{font:var(--t-label);color:var(--ink-3);padding:var(--s-3) var(--s-3) var(--s-1)}
body.tab-chat .body{overflow:hidden}
@media (pointer:coarse){#chat-root .compose textarea{min-height:var(--hit)}}
@media (min-width:768px){
  #chat-root{grid-template-columns:300px minmax(0,1fr);gap:0}
  #chat-root .pane-list,#chat-root.open .pane-list{display:flex;box-shadow:1px 0 0 var(--line-soft)}
  #chat-root .conv{display:flex}
  #chat-root .convbar{padding:var(--s-2) var(--s-4)}
  #chat-root .convbar .back{display:none}
  #chat-root .model-btn{max-width:280px}
  #chat-root .msgs{padding:var(--s-6) var(--s-6) var(--s-8)}
  #chat-root .list-top{padding:var(--s-2) var(--s-3) var(--s-3)}
}
@media (prefers-reduced-motion:reduce){
  #chat-root .enter{animation:fade-in var(--dur-standard) linear}
  #chat-root .swap > .off{transform:none;filter:none}
}`;

const SCRATCH = /^(\/private)?\/(var\/folders|tmp)(\/|$)|\/\.tmp-chat(\/|$)|\/\.herdr\/worktrees\//;
const isScratch = (cwd) => SCRATCH.test(cwd || "");
function chatAgo(t) { const s = (Date.now() - t) / 1000; return s < 60 ? "now" : s < 3600 ? Math.round(s / 60) + "m" : s < 86400 ? Math.round(s / 3600) + "h" : Math.round(s / 86400) + "d"; }
function shortPath(p, home) { return home && p.startsWith(home) ? "~" + p.slice(home.length) : p; }
function folderName(p, home) { if (!p) return ""; if (home && p === home) return "Home"; const parts = p.split("/").filter(Boolean); return parts[parts.length - 1] || p; }
function shortModel(m) { return String(m || "").split("/").pop(); }
function clock(t) { return t ? new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""; }
function secsLabel(ms) { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60) + "s"; }

/* Markdown to safe HTML: input is escaped first; only http(s) links are produced. */
function mdInline(s) {
  const codes = [];
  s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
  s = esc(s)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => "<code>" + esc(codes[Number(i)]) + "</code>");
}
function chatMd(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  let html = "", i = 0;
  const isTable = (a, b) => /^\s*\|.*\|\s*$/.test(a || "") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(b || "");
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => mdInline(c.trim()));
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const buf = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++; html += "<pre><code>" + esc(buf.join("\n")) + "</code></pre>"; continue;
    }
    if (!line.trim()) { i++; continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { const n = Math.min(4, h[1].length); html += "<h" + n + ">" + mdInline(h[2]) + "</h" + n + ">"; i++; continue; }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { html += "<hr>"; i++; continue; }
    if (isTable(line, lines[i + 1])) {
      const head = cells(line); i += 2; const body = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) body.push(cells(lines[i++]));
      html += '<div class="tbl"><table><thead><tr>' + head.map((c) => "<th>" + c + "</th>").join("") + "</tr></thead><tbody>" + body.map((r) => "<tr>" + r.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>"; continue;
    }
    if (/^\s*>/.test(line)) { const buf = []; while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, "")); html += "<blockquote>" + chatMd(buf.join("\n")) + "</blockquote>"; continue; }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      const ordered = /\d/.test(li[2]); const items = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m) { items.push(m[3]); i++; continue; }
        if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1] += "\n" + lines[i].trim(); i++; continue; }
        break;
      }
      html += (ordered ? "<ol>" : "<ul>") + items.map((t) => "<li>" + mdInline(t).replace(/\n/g, "<br>") + "</li>").join("") + (ordered ? "</ol>" : "</ul>"); continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^\s*```/.test(lines[i]) && !/^(#{1,6})\s/.test(lines[i]) && !/^(\s*)([-*+]|\d+[.)])\s+/.test(lines[i]) && !/^\s*>/.test(lines[i]) && !isTable(lines[i], lines[i + 1])) buf.push(lines[i++]);
    html += "<p>" + buf.map(mdInline).join("<br>") + "</p>";
  }
  return html;
}

function splitPlan(text) {
  const t = String(text || "");
  const m = /^\s*(I read this as\b[\s\S]*?)(\n\s*\n|$)/i.exec(t);
  if (!m) return { plan: "", body: t };
  return { plan: m[1].trim(), body: t.slice(m[0].length) };
}

function sessionRow(r, home, current) {
  const dot = r.where === "host" ? '<span class="dot live" title="running here"></span>' : r.where === "terminal" ? '<span class="dot ok" title="open in a terminal"></span>' : '<span class="dot hollow"></span>';
  const where = r.where === "terminal" ? chip("terminal", "ok") : r.where === "host" ? chip("running", "live") : "";
  return '<button type="button" class="row-item" data-open="' + esc(r.path) + '"' + (current ? ' aria-current="true"' : "") + ' title="' + esc(shortPath(r.cwd, home)) + '"><span class="lead">' + dot + '</span><span style="min-width:0"><div class="t">' + esc(r.title) + '</div><div class="m">' + esc(chatAgo(r.modified)) + " · " + esc(folderName(r.cwd, home)) + "</div></span>" + where + "</button>";
}

function chatRows(s) {
  const q = chatUI.filter.toLowerCase();
  const all = (s.sessions || []).filter((r) => !q || (r.title + " " + r.cwd).toLowerCase().includes(q));
  if (!all.length) return s.sessions && s.sessions.length ? '<div class="empty-state"><p>No session matches “' + esc(chatUI.filter) + "”.</p></div>" : emptyState("chat", "No sessions yet", "Start a chat in one of your project folders. It keeps running on your Mac when you close this page.", btn("New chat", 'data-chat-new="1"', "primary", "plus"));
  const main = all.filter((r) => !isScratch(r.cwd) || r.where !== "saved");
  const scratch = all.filter((r) => isScratch(r.cwd) && r.where === "saved");
  const live = main.filter((r) => r.where !== "saved"), saved = main.filter((r) => r.where === "saved");
  const rows = (list) => '<div class="rows">' + list.map((r) => sessionRow(r, s.userHome, chatUI.path === r.path)).join("") + "</div>";
  return (live.length ? '<div class="group-label">Active</div>' + rows(live) : "") + (saved.length ? '<div class="group-label">Recent</div>' + rows(saved) : "") + (scratch.length ? disc("Scratch and test sessions · " + scratch.length, rows(scratch), !!q) : "");
}

function chatFolders(s) {
  const seen = new Set(), out = [];
  for (const r of s.sessions || []) if (r.cwd && !isScratch(r.cwd) && !seen.has(r.cwd)) { seen.add(r.cwd); out.push(r.cwd); }
  for (const f of s.folders || []) if (f && !isScratch(f) && !seen.has(f)) { seen.add(f); out.push(f); }
  return out.slice(0, 12);
}

RENDER.chat = (s) => {
  if (s.unavailable) return '<div class="screen">' + emptyState("alert", "Chat is unavailable", s.unavailable) + "</div>";
  const root = document.getElementById("chat-root");
  if (root) { const rows = root.querySelector(".list-rows"); if (rows) replaceKeepingDisclosures(rows, chatRows(s)); return null; }
  setTimeout(() => chatMount(s), 0);
  return '<div id="chat-root" class="' + (chatUI.chat ? "open" : "") + '"><style>' + CHAT_CSS + "</style>"
    + '<div class="pane-list"><div class="list-top"><div class="field-icon">' + icon("search", 18) + '<input id="chat-filter" class="field" type="search" placeholder="Search sessions" aria-label="Search sessions" value="' + esc(chatUI.filter) + '"></div>' + iconBtn("plus", "New chat", 'data-chat-new="1"', "primary") + "</div>"
    + '<div class="list-rows">' + chatRows(s) + "</div></div>"
    + '<div class="conv">' + emptyState("chat", "Pick up where you left off", "Choose a session, or start a new chat in a project folder. Chats run on your Mac and keep going when this page closes.", btn("New chat", 'data-chat-new="1"', "primary", "plus")).replace("empty-state", "empty-state conv-empty") + "</div></div>";
};

function chatNewSheet() {
  const s = state.chat || {};
  const folders = chatFolders(s);
  modal('<h3>New chat</h3><p class="hint" style="margin:0">Pick the folder OmO works in.</p><div class="rows">' + folders.map((f) => '<button type="button" class="row-item" data-new-cwd="' + esc(f) + '"><span class="lead">' + icon("folder", 20) + '</span><span style="min-width:0"><div class="t">' + esc(folderName(f, s.userHome)) + '</div><div class="m">' + esc(shortPath(f, s.userHome)) + "</div></span>" + icon("chevron", 18) + "</button>").join("") + "</div>"
    + disc("Another folder", '<form id="new-other" style="display:flex;gap:8px"><input class="field" id="new-cwd" list="chat-folders" placeholder="' + esc(shortPath(s.userHome || "/Users/you", "") + "/project") + '" autocapitalize="off" autocorrect="off" spellcheck="false"><button class="btn primary" type="submit">Start</button></form><datalist id="chat-folders">' + (s.folders || []).map((f) => '<option value="' + esc(f) + '">').join("") + "</datalist>", !folders.length)
    + '<div class="actions">' + btn("Cancel", 'data-close-modal="1"', "ghost") + "</div>");
  const form = document.getElementById("new-other");
  form.onsubmit = (e) => { e.preventDefault(); let v = document.getElementById("new-cwd").value.trim(); if (v.startsWith("~") && s.userHome) v = s.userHome + v.slice(1); if (v) { closeModal(); chatOpen({ cwd: v }); } };
}

function chatModelSheet() {
  const byProvider = {};
  for (const m of chatUI.models) (byProvider[m.provider] = byProvider[m.provider] || []).push(m);
  const html = Object.keys(byProvider).sort().map((p) => '<div class="grp">' + esc(p) + "</div>" + byProvider[p].map((m) => { const id = p + "/" + m.id, on = id === chatUI.model; return '<button type="button" class="row-item" data-model="' + esc(id) + '"' + (on ? ' aria-current="true"' : "") + '><span class="lead">' + (on ? icon("check", 18, "accent-ink") : "") + '</span><span style="min-width:0"><div class="t">' + esc(m.id) + "</div></span><span></span></button>"; }).join("")).join("");
  modal('<h3>Model</h3><p class="hint" style="margin:0">Applies to this chat from the next message.</p><div class="model-list">' + (html || '<p class="muted">No models are available.</p>') + '</div><div class="actions">' + btn("Close", 'data-close-modal="1"', "ghost") + "</div>");
  const current = document.querySelector('.model-list [aria-current="true"]'); if (current) current.scrollIntoView({ block: "center" });
}

function chatMount() {
  const root = document.getElementById("chat-root");
  if (!root || root.dataset.wired) return;
  root.dataset.wired = "1";
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { chatUI.hiddenAt = Date.now(); return; }
    if (chatUI.chat && chatUI.hiddenAt && Date.now() - chatUI.hiddenAt > 15000) chatReconnect();
  });
  if (window.visualViewport) visualViewport.addEventListener("resize", () => { const l = document.getElementById("chat-msgs"); if (l && document.activeElement && document.activeElement.id === "chat-input") l.scrollTop = l.scrollHeight; });
  if (openOnLoad && !chatUI.chat) {
    const row = ((state.chat || {}).sessions || []).find((r) => r.id === openOnLoad || r.path === openOnLoad);
    if (row) chatOpen({ path: row.path });
  }
  root.addEventListener("input", (e) => {
    if (e.target.id === "chat-filter") { chatUI.filter = e.target.value; root.querySelector(".list-rows").innerHTML = chatRows(state.chat || {}); }
    if (e.target.id === "chat-input") { chatGrow(); chatPalette(); chatStatus(); }
  });
  root.addEventListener("keydown", (e) => {
    if (e.target.id !== "chat-input") return;
    const pal = root.querySelector(".palette");
    if (pal && ["ArrowDown", "ArrowUp", "Tab"].includes(e.key)) { e.preventDefault(); const n = pal.children.length; chatUI.pick = (chatUI.pick + (e.key === "ArrowUp" ? -1 : 1) + n) % n; chatPalette(true); if (e.key === "Tab") chatInsert(chatUI.pick); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (pal) return chatInsert(chatUI.pick); chatSend(); }
    if (e.key === "Escape" && pal) pal.remove();
  });
  root.addEventListener("paste", (e) => { if (e.target.id !== "chat-input") return; for (const item of e.clipboardData.items) if (item.type.startsWith("image/")) { chatAddImage(item.getAsFile()); e.preventDefault(); } });
  root.addEventListener("change", (e) => { if (e.target.id === "chat-file") { for (const f of e.target.files) chatAddImage(f); e.target.value = ""; } });
}

HANDLERS.push(async (d, b) => {
  if (d.closeModal) return closeModal();
  if (d.chatNew) return chatNewSheet();
  if (d.newCwd) { closeModal(); return chatOpen({ cwd: d.newCwd }); }
  if (d.model) { closeModal(); const [provider, ...rest] = d.model.split("/"); try { const r = await chatCall("model", { provider, id: rest.join("/") }); chatUI.model = r.model; const mb = document.getElementById("chat-model-label"); if (mb) mb.textContent = shortModel(r.model); toast("Model: " + shortModel(r.model)); } catch {} return; } // slop-ok: chatCall already shows its error
  if (!document.getElementById("chat-root")) return;
  if (d.open) return chatOpen({ path: d.open });
  if (d.pal !== undefined) return chatInsert(Number(d.pal));
  if (b.id === "chat-go") {
    const input = document.getElementById("chat-input");
    const working = chatUI.busy || chatUI.phase === "sending";
    if (working && !input.value.trim() && !chatUI.images.length) { chatUI.abortPending = true; chatUI.abortSentAt = 0; return chatAbortPending(); }
    return chatSend();
  }
  if (b.id === "chat-attach") return document.getElementById("chat-file").click();
  if (b.id === "chat-model-btn") return chatModelSheet();
  if (b.id === "chat-back") { chatClose(); return; }
  if (b.id === "chat-earlier") return chatEarlier();
  if (d.unthumb !== undefined) { chatUI.images.splice(Number(d.unthumb), 1); chatThumbs(); chatStatus(); return; }
  if (d.retry !== undefined) {
    const bubble = b.closest(".msg-u");
    const request = failedSends.get(bubble);
    if (!request || request.chat !== chatUI.chat) return;
    bubble.remove();
    return chatSend(request);
  }
  if (d.dlgMulti) { const box = b.closest("[data-dialog]"); const answers = {}; for (const q of box.querySelectorAll("[data-q]")) answers[q.dataset.q] = { selected: [...q.querySelectorAll("input:checked")].map((x) => x.value) }; return chatAnswer(d.dlgMulti, JSON.stringify({ answers })); }
  if (d.dlg) return chatAnswer(d.dlg, d.reply);
});
document.addEventListener("click", (ev) => { const p = ev.target.closest(".palette .pi"); if (p) chatInsert(Number(p.dataset.pal)); });

let chatComposeObserver;
function observeChatComposer() {
  chatComposeObserver?.disconnect();
  const compose = document.querySelector("#chat-root .compose");
  if (!compose) return;
  const update = () => document.documentElement.style.setProperty("--chat-compose-h", compose.getBoundingClientRect().height + "px");
  update();
  chatComposeObserver = new ResizeObserver(update);
  chatComposeObserver.observe(compose);
}

function chatClose() {
  const root = document.getElementById("chat-root");
  chatComposeObserver?.disconnect();
  document.documentElement.style.removeProperty("--chat-compose-h");
  root.classList.remove("open");
  document.body.classList.remove("chat-focus");
  setAppHeight();
}

const NETWORK_RETRY_MS = [1500, 3000, 6000, 10000, 12000];

const maybeDelivered = new Set();

async function chatCall(name, body, retried) {
  const request = { chat: chatUI.chat, ...body };
  let uncertain = maybeDelivered.has(request.requestId);
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await api("/api/action/chat/" + name, request);
      chatBanner(false);
      return result;
    } catch (e) {
      if (/fetch|network|load failed/i.test(e.message) && attempt < NETWORK_RETRY_MS.length) {
        chatBanner(true);
        uncertain = true;
        if (request.requestId) maybeDelivered.add(request.requestId);
        await new Promise((r) => setTimeout(r, NETWORK_RETRY_MS[attempt]));
        continue;
      }
      if ((name === "history" || !uncertain) && !retried && request.chat === chatUI.chat && /no longer open/.test(e.message) && chatUI.reopenTarget) { await chatOpen(chatUI.reopenTarget, { quiet: true }); return chatCall(name, { ...body, chat: chatUI.chat }, true); }
      chatBanner(false);
      toast(e.message, { bad: true });
      throw e;
    }
  }
}

const isPhone = () => matchMedia("(max-width:767px)").matches;

function chatBanner(show) { const el = document.getElementById("chat-reconnect"); if (el) el.hidden = !show; }

let chatReconnecting = false;
async function chatReconnect() {
  if (chatReconnecting || !chatUI.reopenTarget) return;
  chatReconnecting = true;
  try { await chatOpen(chatUI.reopenTarget, { quiet: true }); } finally { chatReconnecting = false; }
}

function chatSkeleton() { return '<div class="msgs" aria-busy="true">' + [60, 90, 45].map((w, i) => '<div class="skeleton" style="height:' + (i === 1 ? 72 : 40) + "px;max-width:" + w + '%;' + (i % 2 ? "" : "margin-left:auto;margin-right:0") + '"></div>').join("") + "</div>"; }

function chatConvbar(title, cwd, home, kind) {
  const modelBtn = kind === "host" ? '<button type="button" class="btn ghost model-btn" id="chat-model-btn" aria-label="Model">' + '<span id="chat-model-label">' + esc(shortModel(chatUI.model) || "model") + "</span>" + icon("chevronDown", 16) + "</button>" : "";
  return '<div class="convbar">' + iconBtn("back", "Back to sessions", 'id="chat-back"', "ghost back") + '<div class="ttl"><div class="t">' + esc(title) + '</div><div class="m"><span id="chat-dot" class="dot hollow"></span><span id="chat-state">idle</span><span>·</span><span title="' + esc(cwd) + '">' + esc(folderName(cwd, home)) + "</span></div></div>" + modelBtn + "</div>";
}

async function chatOpen(target, opts = {}) {
  const root = document.getElementById("chat-root");
  const conv = root.querySelector(".conv");
  const draft = opts.quiet && document.getElementById("chat-input") ? document.getElementById("chat-input").value : "";
  const home = (state.chat || {}).userHome;
  const known = ((state.chat || {}).sessions || []).find((r) => target.path && r.path === target.path);
  root.classList.add("open");
  if (isPhone()) document.body.classList.add("chat-focus");
  setAppHeight();
  if (!opts.quiet) conv.innerHTML = chatConvbar(known ? known.title : "New chat", known ? known.cwd : target.cwd || "", home, "none") + chatSkeleton();
  let opened;
  try { opened = await api("/api/action/chat/open", target); } catch (e) {
    if (opts.quiet) { chatBanner(true); return; }
    conv.innerHTML = chatConvbar("Couldn't open this chat", target.cwd || "", home, "none") + '<div class="msgs">' + emptyState("alert", "Couldn't open this chat", e.message, btn("Try again", 'data-open="' + esc(target.path || "") + '"', "primary", "refresh")) + "</div>"; return;
  }
  if (chatUI.es) chatUI.es.close();
  if ((opened.title === "session" || opened.title === "new chat") && (known || (opts.quiet && chatUI.title))) opened.title = known ? known.title : chatUI.title;
  chatUI.title = opened.title;
  Object.assign(chatUI, { chat: opened.chat, kind: opened.kind, path: opened.path, reopenTarget: opened.path ? { path: opened.path } : target, busy: opened.busy, palette: opened.palette, models: opened.models, model: opened.model || "", earlier: opened.earlier || 0, images: opts.quiet ? chatUI.images : [], live: null, liveText: "", liveThinking: "", tools: {}, phase: opened.busy ? "thinking" : null, since: opened.busy ? Date.now() : 0, thoughtMs: 0, toolName: "" });
  const host = opened.kind === "host";
  conv.innerHTML = chatConvbar(opened.title, opened.cwd, home, opened.kind)
    + '<div class="banner warn" id="chat-reconnect" hidden>' + icon("refresh", 16) + "<span>Reconnecting to your Mac…</span></div>"
    + (opened.kind === "terminal" ? '<div class="banner info">' + icon("terminal", 16) + "<span>This session is open in a terminal on your Mac. Messages are typed into it there; Stop interrupts it.</span></div>" : "")
    + '<div class="msgs" id="chat-msgs" role="log" aria-live="off"></div>'
    + '<div class="compose"><div class="thumbs" id="chat-thumbs"></div><div class="compose-box">'
    + (host ? iconBtn("image", "Attach images", 'id="chat-attach"', "ghost attach") + '<input type="file" id="chat-file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>' : '<span class="noattach"></span>')
    + '<label class="sr-only" for="chat-input">Message</label><textarea id="chat-input" rows="1" enterkeyhint="send" placeholder="' + (host ? "Message OmO" : "Message the terminal session") + '"></textarea>'
    + '<button type="button" class="btn primary icon go" id="chat-go" aria-label="Send"><span class="swap"><span class="s-send">' + icon("send", 20) + '</span><span class="s-stop off">' + icon("stop", 20) + "</span></span></button>"
    + '</div><div class="under"><span id="chat-hint"></span><span class="spacer"></span><span id="chat-queue"></span></div></div>';
  observeChatComposer();
  const list = document.getElementById("chat-msgs");
  if (chatUI.earlier > 0) list.insertAdjacentHTML("beforeend", btn("Show earlier messages (" + chatUI.earlier + ")", 'id="chat-earlier"', "ghost sm earlier"));
  list.insertAdjacentHTML("beforeend", opened.messages.map((m) => chatBubble(m)).join(""));
  if (!opened.messages.length && !opened.busy) list.insertAdjacentHTML("beforeend", emptyState("chat", "New chat", "Working in " + shortPath(opened.cwd, home) + ". Ask for anything; type / for commands or $ for skills.").replace("empty-state", "empty-state conv-empty") );
  for (const d of opened.dialogs) chatDialog(d);
  if (opened.busy) chatLive();
  list.scrollTop = list.scrollHeight;
  chatStatus();
  chatThumbs();
  if (draft) { document.getElementById("chat-input").value = draft; chatGrow(); }
  const rows = root.querySelector(".list-rows"); if (rows) replaceKeepingDisclosures(rows, chatRows(state.chat || {}));
  chatUI.es = new EventSource("/api/stream/chat?chat=" + encodeURIComponent(opened.chat) + "&token=" + encodeURIComponent(token));
  chatUI.es.addEventListener("chat", (ev) => { chatBanner(false); chatUI.lastSeen = Date.now(); chatEvent(JSON.parse(ev.data)); });
  chatUI.es.addEventListener("error", (ev) => { if (ev.data) chatReconnect(); else chatBanner(true); });
  if (!isPhone()) document.getElementById("chat-input").focus();
}

async function chatEarlier() {
  const list = document.getElementById("chat-msgs");
  const b = document.getElementById("chat-earlier");
  if (!b) return;
  b.disabled = true;
  try {
    const page = await chatCall("history", { before: chatUI.earlier });
    const height = list.scrollHeight;
    b.remove();
    const html = (page.earlier > 0 ? btn("Show earlier messages (" + page.earlier + ")", 'id="chat-earlier"', "ghost sm earlier") : "") + page.messages.map((m) => chatBubble(m)).join("");
    list.insertAdjacentHTML("afterbegin", html);
    chatUI.earlier = page.earlier;
    list.scrollTop = list.scrollHeight - height;
  } catch { b.disabled = false; }
}

function shortTool(s) { return String(s).replace(/(?:\/[^\s/]+){2,}\/([^\s/]+)/g, "…/$1"); }
function toolRow(t, live) {
  const st = t.done === false || (live && !t.done) ? '<span class="spinner"></span>' : t.bad ? icon("x", 16) : icon("check", 16, "ok-ink");
  return '<div class="trow' + (t.bad ? " bad" : "") + '">' + st + "<span>" + esc(t.name) + "</span>" + (t.summary ? '<span class="a">' + esc(shortTool(t.summary)) + "</span>" : "") + "</div>";
}
function toolGroup(list, live) {
  if (!list.length) return "";
  const rows = list.map((t) => toolRow(t, live)).join("");
  if (live || list.length <= 2) return '<div class="tools">' + rows + "</div>";
  const bad = list.filter((t) => t.bad).length;
  return disc(icon("tool", 16) + "Ran " + list.length + " tools" + (bad ? " · " + bad + " failed" : ""), '<div class="tools">' + rows + "</div>");
}
function thoughtBlock(text, ms, live) {
  if (!text) return "";
  const label = live ? "Thinking" : ms ? "Thought for " + secsLabel(ms) : "Thought";
  return disc(icon("brain", 16) + label, '<div class="think-body">' + esc(text) + "</div>", live && !chatUI.liveText);
}

function chatBubble(m, opts = {}) {
  const enter = opts.enter ? " enter" : "";
  if (m.role === "user") return '<div class="msg-u' + enter + '"><div class="bubble">' + esc(m.text) + "</div>" + (m.images ? '<div class="meta">' + m.images + " image" + (m.images === 1 ? "" : "s") + "</div>" : "") + "</div>";
  if (m.role === "note") return '<div class="note-row' + enter + '">' + icon("alert", 14) + "<span>" + esc(m.text) + "</span></div>";
  if (m.role === "tool") return "";
  const { plan, body } = splitPlan(m.text);
  const tools = toolGroup((opts.tools || m.tools || []).map((t) => Object.assign({ done: true }, t)), false);
  const think = thoughtBlock(m.thinking, opts.thoughtMs, false);
  const bad = m.stopReason === "error" || m.error;
  const aborted = m.stopReason === "aborted";
  if (!body.trim() && !plan && !tools && !think && !bad && !aborted) return "";
  const foot = [m.model ? shortModel(m.model) : "", clock(m.at)].filter(Boolean).join(" · ");
  return '<div class="msg-a' + enter + '">' + (plan ? '<div class="plan">' + icon("route", 15) + "<span>" + esc(plan) + "</span></div>" : "") + think + tools
    + (body.trim() ? '<div class="prose">' + chatMd(body) + "</div>" : "")
    + (bad ? '<div class="msg-err" role="alert">' + icon("alert", 16) + "<span>" + esc(m.error || "The model returned an error.") + "</span></div>" : "")
    + (aborted ? '<div class="foot">Stopped</div>' : "")
    + (foot ? '<div class="foot">' + esc(foot) + "</div>" : "") + "</div>";
}

function phaseLabel() {
  switch (chatUI.phase) {
    case "sending": return "Sending";
    case "tool": return "Running " + (chatUI.toolName || "a tool");
    case "writing": return "Writing";
    default: return "Thinking";
  }
}

function chatStatus() {
  const dot = document.getElementById("chat-dot"), st = document.getElementById("chat-state");
  const working = chatUI.busy || chatUI.phase === "sending";
  if (dot) dot.className = "dot " + (working ? "live" : chatUI.kind === "terminal" ? "ok" : "hollow");
  if (st) st.textContent = working ? phaseLabel() : chatUI.kind === "terminal" ? "in a terminal" : "idle";
  const go = document.getElementById("chat-go"), input = document.getElementById("chat-input"), hint = document.getElementById("chat-hint");
  if (!go || !input) return;
  const hasText = !!input.value.trim() || chatUI.images.length > 0;
  const stop = working && !hasText;
  go.querySelector(".s-send").classList.toggle("off", stop);
  go.querySelector(".s-stop").classList.toggle("off", !stop);
  go.setAttribute("aria-label", stop ? "Stop" : working ? "Steer" : "Send");
  go.title = stop ? "Stop this turn" : working ? "Send now, steering the running turn" : "Send";
  go.disabled = !stop && !hasText;
  if (hint) hint.textContent = working && chatUI.kind === "host" ? (hasText ? "Enter steers the running turn" : "Working · the square button stops it") : chatUI.kind === "host" && !isPhone() && !hasText ? "/ commands · $ skills · paste images" : "";
}

function chatScroll(force) { const l = document.getElementById("chat-msgs"); if (l && (force || l.scrollHeight - l.scrollTop - l.clientHeight < 200)) l.scrollTop = l.scrollHeight; }

function chatLive() {
  const list = document.getElementById("chat-msgs");
  if (!list) return;
  const fresh = !chatUI.live || !chatUI.live.isConnected;
  if (fresh) { list.insertAdjacentHTML("beforeend", '<div class="msg-a live enter" id="chat-live"></div>'); chatUI.live = document.getElementById("chat-live"); }
  const { plan, body } = splitPlan(chatUI.liveText);
  const holdingPlan = !plan && /^\s*I read this as/i.test(chatUI.liveText);
  const tools = Object.values(chatUI.tools);
  const open = chatUI.live.querySelector("details[open]") ? true : null;
  chatUI.live.innerHTML = (plan || holdingPlan ? '<div class="plan">' + icon("route", 15) + "<span>" + esc(plan || chatUI.liveText.trim()) + "</span></div>" : "")
    + thoughtBlock(chatUI.liveThinking, 0, chatUI.phase === "thinking" && !chatUI.liveText)
    + toolGroup(tools, true)
    + (body.trim() && !holdingPlan ? '<div class="prose cursor">' + chatMd(body) + "</div>" : "")
    + '<div class="working" role="status" aria-live="polite"><span class="dot live"></span><span class="ph">' + esc(phaseLabel()) + '</span><span class="tm" aria-hidden="true">·</span><span class="tm" id="chat-timer">' + secsLabel(Date.now() - (chatUI.since || Date.now())) + "</span></div>";
  if (open) { const d = chatUI.live.querySelector("details"); if (d) d.open = true; }
  chatScroll(fresh);
}

setInterval(() => { const t = document.getElementById("chat-timer"); if (t && chatUI.since) t.textContent = secsLabel(Date.now() - chatUI.since); }, 1000);

function chatSettle() {
  if (chatUI.live && chatUI.live.isConnected) {
    const w = chatUI.live.querySelector(".working"); if (w) w.remove();
    const c = chatUI.live.querySelector(".prose.cursor"); if (c) c.classList.remove("cursor");
    if (!chatUI.live.textContent.trim()) chatUI.live.remove(); else chatUI.live.removeAttribute("id");
  }
  chatUI.live = null; chatUI.liveText = ""; chatUI.liveThinking = ""; chatUI.tools = {};
}

function chatAbortPending() {
  if (!chatUI.abortPending || Date.now() - (chatUI.abortSentAt || 0) < 700) return;
  chatUI.abortSentAt = Date.now();
  chatCall("abort", {}).catch(() => {});
}

function chatEvent(e) {
  const list = document.getElementById("chat-msgs");
  if (!list) return;
  switch (e.type) {
    case "hello":
      chatUI.busy = e.busy;
      if (e.busy) { chatUI.since = e.since || chatUI.since || Date.now(); chatUI.phase = e.tool ? "tool" : e.partial ? "writing" : "thinking"; chatUI.toolName = e.tool || ""; chatUI.liveText = e.partial || ""; chatUI.liveThinking = e.thinking || ""; chatLive(); }
      else if (chatUI.phase !== "sending") { chatUI.phase = null; chatSettle(); }
      for (const d of e.dialogs) chatDialog(d);
      break;
    case "busy": chatAbortPending(); chatUI.busy = true; if (!chatUI.since || chatUI.phase !== "sending") chatUI.since = Date.now(); chatUI.phase = "thinking"; chatUI.liveText = ""; chatUI.liveThinking = ""; chatUI.tools = {}; chatUI.thoughtMs = 0; chatLive(); break;
    case "idle": chatUI.busy = false; chatUI.abortPending = false; chatUI.phase = null; chatUI.since = 0; chatSettle(); break;
    case "text": chatAbortPending(); if (chatUI.phase === "thinking" && chatUI.liveThinking && !chatUI.thoughtMs) chatUI.thoughtMs = Date.now() - chatUI.since; chatUI.phase = "writing"; chatUI.liveText += e.delta; chatLive(); break;
    case "thinking": chatAbortPending(); chatUI.phase = "thinking"; chatUI.liveThinking += e.delta; chatLive(); break;
    case "tool-start": chatAbortPending(); chatUI.phase = "tool"; chatUI.toolName = e.name; chatUI.tools[e.id] = { name: e.name, summary: e.summary, done: false }; chatLive(); break;
    case "tool-end": if (chatUI.tools[e.id]) { chatUI.tools[e.id].done = true; chatUI.tools[e.id].bad = e.isError; } chatUI.phase = "thinking"; chatUI.toolName = ""; chatLive(); break;
    case "message": {
      const m = e.message;
      if (m.role === "user") {
        const last = [...list.querySelectorAll(".msg-u")].pop();
        if (last && last.dataset.pending && last.querySelector(".bubble").textContent === m.text) { delete last.dataset.pending; break; }
        list.insertAdjacentHTML("beforeend", chatBubble(m, { enter: true })); chatScroll(true); break;
      }
      if (m.role === "assistant") {
        const tools = Object.values(chatUI.tools);
        const html = chatBubble(m, { tools: tools.length ? tools : undefined, thoughtMs: chatUI.thoughtMs });
        if (chatUI.live && chatUI.live.isConnected) { if (html) chatUI.live.outerHTML = html; else chatUI.live.remove(); }
        else if (html) list.insertAdjacentHTML("beforeend", html.replace('class="msg-a', 'class="msg-a enter'));
        chatUI.live = null; chatUI.liveText = ""; chatUI.liveThinking = ""; chatUI.tools = {}; chatUI.thoughtMs = 0;
        if (chatUI.busy) { chatUI.phase = "thinking"; chatLive(); }
      } else if (m.role === "note") list.insertAdjacentHTML("beforeend", chatBubble(m, { enter: true }));
      chatScroll(); break;
    }
    case "dialog": chatDialog(e.dialog); break;
    case "dialog-closed": { const d = document.querySelector('[data-dialog="' + CSS.escape(e.id) + '"]'); if (d) d.remove(); break; }
    case "notice": list.insertAdjacentHTML("beforeend", '<div class="note-row enter' + (e.level === "error" ? " err" : "") + '">' + icon(e.level === "error" ? "alert" : "check", 14) + "<span>" + esc(e.text) + "</span></div>"); chatScroll(); break;
    case "retry": list.insertAdjacentHTML("beforeend", '<div class="note-row enter">' + icon("refresh", 14) + "<span>Retrying " + e.attempt + "/" + e.maxAttempts + " · " + esc(e.error) + "</span></div>"); chatScroll(); break;
    case "model": chatUI.model = e.model; { const l = document.getElementById("chat-model-label"); if (l) l.textContent = shortModel(e.model); } break;
    case "queue": { const q = document.getElementById("chat-queue"); if (q) q.textContent = e.count ? e.count + " queued" : ""; break; }
  }
  chatStatus();
}

function chatDialog(d) {
  const list = document.getElementById("chat-msgs");
  if (!list || document.querySelector('[data-dialog="' + CSS.escape(d.id) + '"]')) return;
  const b = (reply, label, variant) => '<button type="button" class="btn ' + (variant || "") + '" data-dlg="' + esc(d.id) + '" data-reply="' + esc(JSON.stringify(reply)) + '">' + esc(label) + "</button>";
  let body = "";
  if (d.kind === "confirm") body = '<div class="h">' + esc(d.title) + '</div><div class="q">' + esc(d.message) + '</div><div class="opts">' + b({ confirmed: true }, "Yes", "primary") + b({ confirmed: false }, "No") + "</div>";
  else if (d.kind === "select") body = '<div class="h">' + esc(d.title) + '</div><div class="opts">' + d.options.map((o) => b({ value: o }, o)).join("") + b({ cancelled: true }, "Cancel", "ghost") + "</div>";
  else if (d.kind === "input" || d.kind === "editor") body = '<div class="h">' + esc(d.title) + '</div><textarea class="field" id="dlg-' + esc(d.id) + '" placeholder="' + esc(d.placeholder || "") + '">' + esc(d.value) + '</textarea><div class="opts">' + b({ fromField: true }, "Submit", "primary") + b({ cancelled: true }, "Cancel", "ghost") + "</div>";
  else if (d.kind === "question") {
    const multi = d.questions.length > 1 || d.questions.some((q) => q.multiSelect);
    body = '<div class="foot">OmO is asking</div>' + d.questions.map((q) => '<div class="h">' + esc(q.header || q.question) + '</div><div class="q">' + esc(q.question) + "</div>"
      + (multi ? '<div data-q="' + esc(q.id) + '">' + q.options.map((o) => '<label class="pick"><input type="' + (q.multiSelect ? "checkbox" : "radio") + '" name="q-' + esc(d.id + "-" + q.id) + '" value="' + esc(o.label) + '"><span>' + esc(o.label) + (o.description ? "<small>" + esc(o.description) + "</small>" : "") + "</span></label>").join("") + "</div>"
        : '<div class="opts">' + q.options.map((o) => b({ answers: { [q.id]: { selected: [o.label] } } }, o.label)).join("") + "</div>" + q.options.filter((o) => o.description).map((o) => '<div class="foot"><b>' + esc(o.label) + ":</b> " + esc(o.description) + "</div>").join(""))).join("")
      + '<div class="opts">' + (multi ? '<button type="button" class="btn primary" data-dlg-multi="' + esc(d.id) + '">Submit</button>' : "") + b({ cancelled: true }, "Skip", "ghost") + "</div>";
  }
  list.insertAdjacentHTML("beforeend", '<div class="ask enter" data-dialog="' + esc(d.id) + '">' + body + "</div>");
  chatScroll(true);
}

async function chatAnswer(id, raw) {
  let reply = JSON.parse(raw);
  if (reply.fromField) reply = { value: document.getElementById("dlg-" + id).value };
  try { await chatCall("answer", { id, reply }); const el = document.querySelector('[data-dialog="' + CSS.escape(id) + '"]'); if (el) el.remove(); } catch {} // slop-ok: chatCall already shows its error
}

function chatAddImage(file) {
  if (!file || chatUI.kind !== "host") return;
  if (file.size > 5 * 1024 * 1024) return toast("Images up to 5 MB", { bad: true });
  if (chatUI.images.length >= 4) return toast("Up to 4 images per message", { bad: true });
  const reader = new FileReader();
  reader.onload = () => { chatUI.images.push(reader.result); chatThumbs(); chatStatus(); };
  reader.readAsDataURL(file);
}
function chatThumbs() { const t = document.getElementById("chat-thumbs"); if (t) t.innerHTML = chatUI.images.map((src, i) => '<span class="th"><img src="' + esc(src) + '" alt="Attached image ' + (i + 1) + '">' + iconBtn("x", "Remove image", 'data-unthumb="' + i + '"', "") + "</span>").join(""); }

function chatGrow() { const t = document.getElementById("chat-input"); if (!t) return; t.style.height = "auto"; t.style.height = Math.min(200, t.scrollHeight) + "px"; }

const failedSends = new WeakMap();

async function chatSend(retry) {
  const input = document.getElementById("chat-input");
  const request = retry || { chat: chatUI.chat, requestId: crypto.getRandomValues(new Uint32Array(4)).join("-"), text: input.value.trim(), images: chatUI.images.slice() };
  const { text, images, chat } = request;
  if (!text && !images.length) return;
  if (!retry) { input.value = ""; chatGrow(); chatUI.images = []; chatThumbs(); }
  const list = document.getElementById("chat-msgs");
  const empty = list.querySelector(".conv-empty"); if (empty) empty.remove();
  list.insertAdjacentHTML("beforeend", '<div class="msg-u enter" data-pending="1"><div class="bubble">' + esc(text) + "</div>" + (images.length ? '<div class="meta">' + images.length + " image" + (images.length === 1 ? "" : "s") + "</div>" : "") + "</div>");
  const bubble = list.lastElementChild;
  if (!chatUI.busy) { chatUI.phase = "sending"; chatUI.since = Date.now(); chatUI.liveText = ""; chatUI.liveThinking = ""; chatUI.tools = {}; chatLive(); }
  chatScroll(true);
  chatStatus();
  try { await chatCall("send", request); if (chat === chatUI.chat && chatUI.phase === "sending") { chatUI.phase = "thinking"; chatLive(); chatStatus(); } }
  catch {
    if (chat !== chatUI.chat) return;
    if (chatUI.phase === "sending") { chatUI.phase = null; chatUI.since = 0; chatSettle(); }
    bubble.classList.add("failed"); delete bubble.dataset.pending; failedSends.set(bubble, request);
    bubble.insertAdjacentHTML("beforeend", '<div class="meta bad-ink">Not sent · <button type="button" class="btn ghost sm" data-retry="1">Retry</button></div>');
    chatStatus();
  }
}

function chatPaletteMatches() {
  const input = document.getElementById("chat-input");
  const before = input.value.slice(0, input.selectionStart);
  const m = /(^|\s)([/$])([\w:.-]*)$/.exec(before);
  if (!m || (m[2] === "/" && m[1] !== "")) return null;
  const q = m[3].toLowerCase();
  const kind = m[2] === "$" ? "skill" : null;
  const items = chatUI.palette.map((p, i) => Object.assign({ i }, p)).filter((p) => (kind ? p.kind === "skill" : p.kind !== "skill") && p.name.toLowerCase().includes(q)).slice(0, 40);
  return { items, start: before.length - m[2].length - m[3].length };
}

function chatPalette(keep) {
  const root = document.getElementById("chat-root");
  const old = root.querySelector(".palette");
  const found = chatUI.kind === "host" ? chatPaletteMatches() : null;
  if (!found || !found.items.length) { if (old) old.remove(); return; }
  if (!keep) chatUI.pick = 0;
  chatUI.pick = Math.min(chatUI.pick, found.items.length - 1);
  const html = found.items.map((p, n) => '<div class="pi' + (n === chatUI.pick ? " on" : "") + '" data-pal="' + n + '" role="option" aria-selected="' + (n === chatUI.pick) + '"><b>' + esc(p.kind === "skill" ? "$" + p.name : "/" + p.name) + "</b><span>" + esc(p.description) + "</span></div>").join("");
  if (old) old.innerHTML = html; else root.querySelector(".compose").insertAdjacentHTML("afterbegin", '<div class="palette" role="listbox">' + html + "</div>");
  const on = root.querySelector(".palette .pi.on"); if (on) on.scrollIntoView({ block: "nearest" });
  chatUI.paletteItems = found;
}

function chatInsert(n) {
  const found = chatUI.paletteItems;
  const item = found && found.items[n];
  const input = document.getElementById("chat-input");
  if (!item) return;
  const before = input.value.slice(0, found.start), after = input.value.slice(input.selectionStart);
  input.value = before + item.insert + after;
  const pos = (before + item.insert).length;
  input.setSelectionRange(pos, pos);
  const pal = document.querySelector("#chat-root .palette"); if (pal) pal.remove();
  input.focus();
  chatStatus();
}
