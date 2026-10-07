const SETUP_CSS = `
.kv{display:grid;gap:var(--s-2)}
.chain{display:grid;grid-template-columns:minmax(0,9rem) minmax(0,1fr);gap:var(--s-1) var(--s-3);padding:var(--s-2) 0;font:var(--t-caption)}
.chain + .chain{box-shadow:0 -1px 0 var(--line-soft)}
.chain b{font-weight:600;color:var(--ink);overflow-wrap:anywhere}
.chain .c{overflow-wrap:anywhere;color:var(--ink-2)}
@media (max-width:520px){.chain{grid-template-columns:minmax(0,1fr)}}
.prov{padding:var(--s-3) 0;display:grid;gap:var(--s-1)}
.prov + .prov{box-shadow:0 -1px 0 var(--line-soft)}
.prov .nm{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.mod{display:flex;align-items:center;gap:var(--s-3);padding:var(--s-2) 0;min-height:var(--hit)}
.mod + .mod{box-shadow:0 -1px 0 var(--line-soft)}
.mod .tx{flex:1;min-width:0}
.mod .tx b{font:var(--t-body);font-weight:500}
.mod .tx .m{font:var(--t-caption);color:var(--ink-3)}
.mod input{width:22px;height:22px;accent-color:var(--accent-fill);flex:none}
.setup-list{margin:var(--s-2) 0 0;padding-left:var(--s-5);font:var(--t-caption);color:var(--ink-2)}
.setup-list li{overflow-wrap:anywhere;margin:2px 0}
`;
const setupUi = { withCred: false, importB64: "", importName: "", dry: null, busy: false };

function setupResolve(name, presets) {
  const hit = presets.find((p) => p.name === name);
  return esc(name) + (hit ? ' <span class="faint">(' + esc(hit.model) + (hit.reasoning ? " · " + esc(hit.reasoning) : "") + ")</span>" : "");
}
function setupChains(list, presets) {
  if (!list || !list.length) return '<p class="hint">None configured.</p>';
  return list.map((x) => '<div class="chain"><b>' + esc(x.name) + '</b><span class="c">' + (x.models && x.models.length ? x.models.map((m) => setupResolve(m, presets)).join(" → ") : '<span class="faint">no models</span>') + "</span></div>").join("");
}
function renderSetup(s) {
  document.getElementById("age").textContent = "";
  const presets = s.presets || [];
  const d = s.defaults || {};
  const defLine = d.provider || d.model ? esc([d.provider, d.model].filter(Boolean).join("/")) + (d.thinking ? " · " + esc(d.thinking) : "") : '<span class="muted">not set</span>';
  const head = '<div class="card"><div class="card-head"><h2>Default model</h2></div><div class="note" style="margin:0;color:var(--ink)">' + defLine + "</div></div>";

  const presetRows = presets.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Preset</th><th>Model</th></tr></thead><tbody>' + presets.map((p) => "<tr><td>" + esc(p.name) + "</td><td>" + esc(p.model) + (p.reasoning ? ' <span class="meta">' + esc(p.reasoning) + "</span>" : "") + "</td></tr>").join("") + "</tbody></table></div>" : '<p class="hint">No presets.</p>';
  const models = card("Models & roles", "", presetRows
    + '<h3 class="muted" style="font:var(--t-label);margin:var(--s-4) 0 var(--s-1)">Agent roles</h3>' + setupChains(s.agents, presets)
    + '<h3 class="muted" style="font:var(--t-label);margin:var(--s-4) 0 var(--s-1)">Categories</h3>' + setupChains(s.categories, presets)
    + '<p class="hint">Config: ' + esc((s.paths || {}).omoConfig || "unknown") + "</p>");

  const provs = (s.providers || []).map((p) => {
    const accts = p.accounts || [];
    return '<div class="prov"><div class="nm"><b>' + esc(p.id) + "</b>" + chip(p.type || "unknown") + chip(accts.length + (accts.length === 1 ? " account" : " accounts")) + (p.pinned ? chip("pinned: " + p.pinned, "live") : "") + "</div>"
      + (accts.length ? '<div class="toolbar">' + accts.map((a) => chip(a.label || a.name, a.blocked ? "bad" : "")).join("") + "</div>" : "")
      + (accts.some((a) => a.blocked) ? '<div class="note bad" style="margin:0">Blocked: ' + esc(accts.filter((a) => a.blocked).map((a) => a.label || a.name).join(", ")) + "</div>" : "") + "</div>";
  }).join("");
  const customs = (s.customProviders || []).map((c) => '<div class="prov"><div class="nm"><b>' + esc(c.id) + "</b>" + chip(c.api || "custom") + chip(c.models + (c.models === 1 ? " model" : " models")) + chip(c.hasKey ? "key set" : "no key", c.hasKey ? "ok" : "warn") + "</div>" + (c.baseUrl ? '<div class="hint" style="margin:0;overflow-wrap:anywhere">' + esc(c.baseUrl) + "</div>" : "") + "</div>").join("");
  const providers = card("Providers & accounts", "", (provs || '<p class="hint">No providers signed in.</p>') + (customs ? '<h3 class="muted" style="font:var(--t-label);margin:var(--s-4) 0 var(--s-1)">Custom providers</h3>' + customs : "")
    + '<p class="hint">Add accounts with OmO\'s own login (e.g. <code>/login</code> in OmO). The console never shows tokens.</p>');

  const mods = s.modules || { profile: "full", available: [] };
  const modsCard = card("Modules", "", '<div class="seg" role="group" aria-label="Module profile">' + ["full", "lite"].map((p) => '<button type="button" data-mod-profile="' + p + '" aria-pressed="' + (mods.profile === p) + '">' + (p === "full" ? "Full" : "Lite") + "</button>").join("") + "</div>"
    + (mods.available || []).map((m) => '<label class="mod"><span class="tx"><b>' + esc(m.id) + '</b><div class="m">' + esc(m.description || "") + '</div></span><input type="checkbox" data-mod-id="' + esc(m.id) + '"' + (m.enabled ? " checked" : "") + ' aria-label="' + esc(m.id) + '"></label>').join("")
    + '<p class="hint">Changes apply after reload: run /mods reload in OmO.</p>');

  const remote = s.remote || { available: false, text: "" };
  const tail = card("Tailnet", "", '<div class="note" style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere">' + esc(remote.text || (remote.available ? "Status unknown." : "Tailscale not available.")) + "</div>"
    + (REMOTE ? "" : '<div class="toolbar" style="margin-top:var(--s-3)">' + btn("On", 'data-remote="on"' + (remote.available ? "" : " disabled"), "primary") + btn("Off", 'data-remote="off"') + btn("Status", 'data-remote="status"', "ghost") + "</div>"));

  const exp = card("Export setup", "", '<div class="toolbar">' + btn("Export", 'data-setup-export' + (setupUi.busy ? " disabled" : ""), "primary", "download")
    + (REMOTE ? "" : '<label class="check"><input type="checkbox" id="setup-cred"' + (setupUi.withCred ? " checked" : "") + "> Include credentials (auth.json)</label>") + "</div>"
    + (setupUi.exported ? '<p class="hint">' + esc(setupUi.exported.filename) + " · " + kb(setupUi.exported.bytes) + '</p><ul class="setup-list">' + (setupUi.exported.files || []).map((f) => "<li>" + esc(f) + "</li>").join("") + "</ul>" : ""));

  let imp = "";
  if (!REMOTE) {
    imp = card("Import setup", "", '<div class="toolbar"><input type="file" id="setup-file" class="field" accept=".tar.gz,.tgz,application/gzip"></div>'
      + (setupUi.dry ? '<p class="hint">' + (setupUi.dry.applied ? "Applied:" : "Dry run, nothing changed yet:") + '</p><ul class="setup-list">' + (setupUi.dry.actions.length ? setupUi.dry.actions.map((a) => "<li>" + esc(a) + "</li>").join("") : "<li>Nothing to change.</li>") + "</ul>"
        + (setupUi.dry.applied ? "" : '<div class="toolbar" style="margin-top:var(--s-3)">' + btn("Apply", "data-setup-apply", "primary") + "</div>") : '<p class="hint">Pick a .tar.gz exported from another machine. You will see what would change before anything is applied.</p>'));
  }
  const errs = s.errors && s.errors.length ? '<div class="banner warn">' + icon("alert", 18) + '<ul class="setup-list" style="margin:0;padding-left:var(--s-4)">' + s.errors.map((e) => "<li>" + esc(e) + "</li>").join("") + "</ul></div>" : "";
  return "<style>" + SETUP_CSS + "</style>" + screen("Setup", "models, accounts, modules", head + '<div class="grid-2">' + models + providers + "</div>" + '<div class="grid-2">' + modsCard + tail + "</div>" + '<div class="grid-2">' + exp + imp + "</div>" + errs);
}

RENDER.setup = renderSetup;
function setupDownload(r) {
  const bin = atob(r.base64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/gzip" }));
  const a = document.createElement("a");
  a.href = url; a.download = r.filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
HANDLERS.push(async (d, b) => {
  try {
    if (d.modProfile) { const r = await act("setup", "modules", { words: [d.modProfile] }); return toast(r.note || "Reload OmO (/mods reload) to apply"); }
    if (d.remote) { const r = await api("/api/action/setup/remote", { op: d.remote }); await load("setup"); return toast(String(r.text || "").split("\n")[0] || "Done"); }
    if (d.setupExport !== undefined) {
      setupUi.busy = true; render();
      try { const r = await api("/api/action/setup/export-setup", { withCredentials: REMOTE ? false : setupUi.withCred }); setupUi.exported = r; setupDownload(r); toast("Exported " + r.filename); }
      finally { setupUi.busy = false; render(); }
      return;
    }
    if (d.setupApply !== undefined) {
      const r = await api("/api/action/setup/import-setup", { base64: setupUi.importB64, dryRun: false, withCredentials: setupUi.withCred });
      setupUi.dry = r; render(); await load("setup"); return toast("Setup imported. Reload OmO (/mods reload).");
    }
  } catch (e) { toast(e.message, { bad: true }); }
});
document.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "setup-cred") { setupUi.withCred = t.checked; return; }
  if (t.dataset && t.dataset.modId) {
    try { const r = await act("setup", "modules", { words: [t.checked ? "on" : "off", t.dataset.modId] }); toast(r.note || "Reload OmO (/mods reload) to apply"); } catch (err) { render(); }
    return;
  }
  if (t.id === "setup-file" && t.files && t.files[0]) {
    const file = t.files[0];
    try {
      const b64 = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1] || ""); fr.onerror = () => no(new Error("Could not read file")); fr.readAsDataURL(file); });
      setupUi.importB64 = b64; setupUi.importName = file.name;
      setupUi.dry = await api("/api/action/setup/import-setup", { base64: b64, dryRun: true, withCredentials: setupUi.withCred });
      render();
    } catch (err) { toast(err.message, { bad: true }); }
  }
});
