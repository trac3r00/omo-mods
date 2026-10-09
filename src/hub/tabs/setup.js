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
.anth-form{display:grid;gap:var(--s-3);min-width:0}
.anth-field{display:grid;gap:var(--s-1);min-width:0}
.anth-field>label,.anth-label{font:var(--t-label);color:var(--ink-2)}
.anth-field .hint{margin:0;overflow-wrap:anywhere}
.anth-form textarea.field{min-height:calc(var(--hit) * 2);resize:vertical}
.anth-models{max-height:15rem;overflow:auto;padding:0 var(--s-3);border-radius:var(--r-md);background:var(--surface-1);box-shadow:var(--ring)}
.anth-models select{display:block;width:100%;min-height:8rem;padding:var(--s-2) 0;border:0;background:transparent;color:var(--ink);font:var(--t-body)}
.anth-models option{padding:var(--s-1)}
.anth-summary{display:grid;gap:var(--s-2);min-width:0}
.anth-summary .chain{grid-template-columns:minmax(0,8rem) minmax(0,1fr)}
.anth-actions{justify-content:flex-start}
.anth-actions .btn{white-space:normal}
@media(max-width:520px){.anth-summary .chain{grid-template-columns:minmax(0,1fr)}}
`;
const setupUi = { withCred: false, importB64: "", dry: null, busy: false, anthropicDraft: null, anthropicError: "", anthropicNote: "", anthropicEditing: false };

function setupResolve(name, presets) {
  const hit = presets.find((p) => p.name === name);
  return esc(name) + (hit ? ' <span class="faint">(' + esc(hit.model) + (hit.reasoning ? " · " + esc(hit.reasoning) : "") + ")</span>" : "");
}
function setupChains(list, presets) {
  if (!list || !list.length) return '<p class="hint">None configured.</p>';
  return list.map((x) => '<div class="chain"><b>' + esc(x.name) + '</b><span class="c">' + (x.models && x.models.length ? x.models.map((m) => setupResolve(m, presets)).join(" → ") : '<span class="faint">no models</span>') + "</span></div>").join("");
}
function anthropicDefault() {
  return { id: "anthropic-api", baseUrl: "https://api.anthropic.com", keyEnv: "ANTHROPIC_API_KEY", models: ["claude-opus-5-5"], cacheRetention: "short", timeoutMs: 300000, maxRetries: 1, maxRetryDelayMs: 10000, serviceTier: "standard_only", fallbacks: [] };
}
function anthropicInput() {
  const d = setupUi.anthropicDraft || anthropicDefault();
  return { id: d.id, baseUrl: d.baseUrl, keyEnv: d.keyEnv, models: d.models.slice(), cacheRetention: d.cacheRetention, timeoutMs: Number(d.timeoutMs), maxRetries: Number(d.maxRetries), maxRetryDelayMs: Number(d.maxRetryDelayMs), serviceTier: d.serviceTier, fallbacks: d.fallbacks.slice() };
}
function anthropicField(label, name, value, hint, type = "text", attrs = "") {
  return '<div class="anth-field"><label for="anth-' + name + '">' + label + '</label><input class="field" id="anth-' + name + '" name="' + name + '" type="' + type + '" value="' + esc(value) + '" ' + attrs + '><p class="hint">' + hint + "</p></div>";
}
function renderAnthropic(s) {
  const a = s.anthropic || {};
  const policies = Array.isArray(a.policies) ? a.policies : [];
  const selectedId = setupUi.anthropicDraft && setupUi.anthropicDraft.id;
  const selected = policies.find((p) => p.id === selectedId) || policies[0];
  if (!setupUi.anthropicDraft || (!setupUi.anthropicEditing && selected && setupUi.anthropicDraft.id !== selected.id)) {
    setupUi.anthropicDraft = selected ? { ...anthropicDefault(), ...selected, models: (selected.models || []).slice(), fallbacks: (selected.fallbacks || []).slice() } : anthropicDefault();
  }
  const draft = setupUi.anthropicDraft;
  const catalog = Array.isArray(a.catalog) ? a.catalog : [];
  const remoteSummary = policies.length ? '<div class="anth-summary">' + policies.map((p) => '<div class="chain"><b>' + esc(p.id) + '</b><span class="c">' + esc(p.baseUrl) + " · " + esc((p.models || []).join(", ") || "no models") + " · " + esc(p.cacheRetention || "none") + " cache · " + (p.keyPresent ? "key present" : "key missing") + "</span></div>").join("") + "</div>" : '<p class="hint">No managed Anthropic providers.</p>';
  if (REMOTE) return card("Anthropic API provider", "", remoteSummary + '<p class="hint">Configuration changes are available only from localhost.</p>');
  const policySelect = policies.length ? '<div class="anth-field"><label for="anth-policy">Managed policy</label><div class="toolbar"><select class="field" id="anth-policy" data-anth-policy>' + policies.map((p) => '<option value="' + esc(p.id) + '"' + (p.id === draft.id ? " selected" : "") + ">" + esc(p.id) + "</option>").join("") + '</select><button type="button" class="btn" data-anth-edit>Edit selected</button></div></div>' : "";
  const catalogIds = new Set(catalog.map((m) => m.id));
  const chosenInCatalog = draft.models.filter((id) => catalogIds.has(id));
  const explicitModels = draft.models.filter((id) => !catalogIds.has(id)).join(", ");
  const modelEditor = catalog.length ? '<div class="anth-field"><label for="anth-catalog">Models from Anthropic catalog</label><div class="anth-models"><select id="anth-catalog" data-anth-catalog multiple aria-describedby="anth-catalog-hint">' + catalog.map((m) => '<option value="' + esc(m.id) + '"' + (chosenInCatalog.includes(m.id) ? " selected" : "") + ">" + esc(m.name) + " (" + esc(m.id) + ")</option>").join("") + '</select></div><p class="hint" id="anth-catalog-hint">Use Ctrl or Command to select multiple models. Selected model IDs are saved.</p></div>' : "";
  const form = policySelect + '<form class="anth-form" data-anth-form>'
    + anthropicField("Provider ID", "id", draft.id, "New provider ID; managed policy edits retain their ID.")
    + anthropicField("Base URL", "baseUrl", draft.baseUrl, "Anthropic Messages API endpoint.")
    + anthropicField("Key environment variable", "keyEnv", draft.keyEnv, "Only the variable name is stored; no secret value is requested.")
    + modelEditor
    + '<div class="anth-field"><label for="anth-model-ids">Explicit model IDs</label><textarea class="field" id="anth-model-ids" name="modelIds" aria-describedby="anth-model-ids-hint">' + esc(explicitModels) + '</textarea><p class="hint" id="anth-model-ids-hint">Comma-separated IDs not listed in the catalog.</p></div>'
    + '<div class="anth-field"><label for="anth-cache">Prompt cache retention</label><select class="field" id="anth-cache" name="cacheRetention"><option value="none"' + (draft.cacheRetention === "none" ? " selected" : "") + '>None</option><option value="short"' + (draft.cacheRetention === "short" ? " selected" : "") + '>Short (5 minutes)</option><option value="long"' + (draft.cacheRetention === "long" ? " selected" : "") + '>Long (1 hour)</option></select><p class="hint">Five-minute reuse refreshes. One-hour writes cost more and are supported only by the direct Anthropic endpoint.</p></div>'
    + '<details class="disc"><summary>' + icon("chevron", 16, "chev") + "Advanced settings</summary><div class=\"disc-body anth-form\">"
    + anthropicField("Request timeout (ms)", "timeoutMs", draft.timeoutMs, "The global stream-start or idle watchdog may stop a request earlier.", "number", 'min="1" step="1"')
    + anthropicField("Pre-response retries", "maxRetries", draft.maxRetries, "Default: one retry before a response; whole-turn retries remain zero.", "number", 'min="0" step="1"')
    + anthropicField("Maximum retry delay (ms)", "maxRetryDelayMs", draft.maxRetryDelayMs, "Default 10,000 ms. Zero removes the server-directed wait cap.", "number", 'min="0" step="1"')
    + '<div class="anth-field"><label for="anth-tier">Service tier</label><select class="field" id="anth-tier" name="serviceTier"><option value="standard_only"' + (draft.serviceTier === "standard_only" ? " selected" : "") + '>Standard only</option><option value="auto"' + (draft.serviceTier === "auto" ? " selected" : "") + '>Automatic</option></select><p class="hint">Fast mode remains off; it costs more. Existing native compatibility headers are retained for direct Anthropic requests.</p></div>'
    + '<div class="anth-field"><label for="anth-fallbacks">Fallback selectors</label><textarea class="field" id="anth-fallbacks" name="fallbacks" aria-describedby="anth-fallbacks-hint">' + esc(draft.fallbacks.join(", ")) + '</textarea><p class="hint" id="anth-fallbacks-hint">Optional comma-separated provider/model selectors. Empty suppresses inherited fallback chains.</p></div></div></details>'
    + '<div class="toolbar anth-actions"><button type="submit" class="btn primary" data-anth-save' + (setupUi.busy ? ' disabled aria-busy="true"' : "") + ">" + (setupUi.busy ? "Saving…" : "Save provider") + "</button></div></form>"
    + (setupUi.anthropicError ? '<div class="note bad" role="alert">' + esc(setupUi.anthropicError) + "</div>" : "")
    + (setupUi.anthropicNote ? '<div class="note" role="status">' + esc(setupUi.anthropicNote) + "</div>" : "");
  return card("Anthropic API provider", "", form);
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
  const anthropic = renderAnthropic(s);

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
  return "<style>" + SETUP_CSS + "</style>" + screen("Setup", "models, accounts, modules", head + '<div class="grid-2">' + models + providers + "</div>" + anthropic + '<div class="grid-2">' + modsCard + tail + "</div>" + '<div class="grid-2">' + exp + imp + "</div>" + errs);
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
HANDLERS.push(async (d) => {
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
document.addEventListener("input", (e) => {
  const t = e.target;
  if (!t.form || !t.form.matches("[data-anth-form]")) return;
  const d = setupUi.anthropicDraft || (setupUi.anthropicDraft = anthropicDefault());
  setupUi.anthropicEditing = true;
  if (t.name === "modelIds") d.models = [...new Set([...d.models.filter((id) => (state.setup?.anthropic?.catalog || []).some((m) => m.id === id)), ...t.value.split(",").map((x) => x.trim()).filter(Boolean)])];
  else if (t.name === "fallbacks") d.fallbacks = t.value.split(",").map((x) => x.trim()).filter(Boolean);
  else if (t.name && t.name !== "cacheRetention" && t.name !== "serviceTier") d[t.name] = t.value;
  setupUi.anthropicError = "";
});
document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-anth-edit]")) return;
  setupUi.anthropicEditing = true;
  const field = document.querySelector('[data-anth-form] [name="id"]');
  if (field) field.readOnly = true;
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.matches("[data-anth-policy]")) {
    const policy = (state.setup?.anthropic?.policies || []).find((p) => p.id === t.value);
    if (policy) {
      setupUi.anthropicDraft = { ...anthropicDefault(), ...policy, models: (policy.models || []).slice(), fallbacks: (policy.fallbacks || []).slice() };
      setupUi.anthropicEditing = false; setupUi.anthropicError = ""; setupUi.anthropicNote = ""; render();
    }
    return;
  }
  if (t.matches("[data-anth-edit]")) { setupUi.anthropicEditing = true; const f = document.querySelector("[data-anth-form]"); if (f) f.querySelector('[name="id"]').readOnly = true; return; }
  if (t.matches("[data-anth-catalog]")) {
    const extras = (setupUi.anthropicDraft?.models || []).filter((id) => !(state.setup?.anthropic?.catalog || []).some((m) => m.id === id));
    setupUi.anthropicDraft.models = [...new Set([...Array.from(t.selectedOptions, (o) => o.value), ...extras])];
    return;
  }
  if (t.form && t.form.matches("[data-anth-form]")) {
    const d = setupUi.anthropicDraft || (setupUi.anthropicDraft = anthropicDefault());
    setupUi.anthropicEditing = true;
    if (t.name === "cacheRetention" || t.name === "serviceTier") d[t.name] = t.value;
  }
});
document.addEventListener("submit", async (e) => {
  const form = e.target;
  if (!form.matches("[data-anth-form]")) return;
  e.preventDefault();
  if (REMOTE || setupUi.busy) return;
  const d = setupUi.anthropicDraft || (setupUi.anthropicDraft = anthropicDefault());
  const selectedCatalog = Array.from(form.querySelector("[data-anth-catalog]")?.selectedOptions || [], (o) => o.value);
  const explicitModels = form.elements.modelIds.value.split(",").map((x) => x.trim()).filter(Boolean);
  d.models = [...new Set([...selectedCatalog, ...explicitModels])];
  d.fallbacks = form.elements.fallbacks.value.split(",").map((x) => x.trim()).filter(Boolean);
  d.cacheRetention = form.elements.cacheRetention.value;
  d.serviceTier = form.elements.serviceTier.value;
  setupUi.anthropicError = ""; setupUi.anthropicNote = ""; setupUi.busy = true; render();
  try {
    const r = await act("setup", "anthropic-save", anthropicInput());
    const state = r.state || {};
    setupUi.anthropicNote = (r.note ? r.note + " " : "") + "Provider saved. Key " + ((state.anthropic?.policies || []).find((p) => p.id === d.id)?.keyPresent ? "is present." : "presence is not confirmed.") + " Reload OmO (/mods reload) to apply.";
    setupUi.anthropicEditing = false;
  } catch (err) { setupUi.anthropicError = err.message || "Could not save the Anthropic provider."; }
  finally { setupUi.busy = false; render(); }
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
      setupUi.importB64 = b64;
      setupUi.dry = await api("/api/action/setup/import-setup", { base64: b64, dryRun: true, withCredentials: setupUi.withCred });
      render();
    } catch (err) { toast(err.message, { bad: true }); }
  }
});
