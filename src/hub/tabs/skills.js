const SKILLS_CSS = `
.skill{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--s-2);padding:var(--s-4) 0}
.skill + .skill{box-shadow:0 -1px 0 var(--line-soft)}
.skill.off{opacity:.6}
.skill .nm{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.skill .nm b{font:var(--t-heading)}
.skill .desc{color:var(--ink-2);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.skill .where{font:var(--t-caption);color:var(--ink-3);overflow-wrap:anywhere}
.skill .acts{display:flex;gap:var(--s-2);flex-wrap:wrap;margin-top:var(--s-1)}
.skills-top{display:grid;gap:var(--s-3)}
@media (max-width:767px){.skills-top .seg{-webkit-mask-image:linear-gradient(90deg,#000 82%,transparent);mask-image:linear-gradient(90deg,#000 82%,transparent)}}
.skills-top .line{display:flex;gap:var(--s-2)}
.skills-top .line .field-icon{flex:1;min-width:0}
.cand{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--s-3);padding:var(--s-3) 0;align-items:start}
.cand + .cand{box-shadow:0 -1px 0 var(--line-soft)}
.cand input{width:20px;height:20px;margin-top:2px;accent-color:var(--accent-fill)}
`;
const ORIGIN_LABEL = { default: "OmO default", conditional: "OmO conditional", custom: "Custom", user: "OmO user", project: "Project" };
function renderSkills(s) {
  document.getElementById("age").textContent = s.skills.length + " skills";
  const filters = [["all","All"],["default","OmO default"],["custom","Custom"],["imported","Imported"],["project","Project"],["disabled","Disabled"],["conflicts","Conflicts"]];
  const q = ui.skillQuery.toLowerCase();
  const mineFirst = (k) => (k.writable ? 0 : 1);
  const list = s.skills.slice().sort((a, b) => mineFirst(a) - mineFirst(b) || a.name.localeCompare(b.name)).filter((k) => {
    if (q && !(k.name + " " + k.description).toLowerCase().includes(q)) return false;
    switch (ui.skillFilter) { case "all": return k.enabled; case "default": return k.origin === "default" || k.origin === "conditional"; case "custom": return k.origin === "custom" || k.origin === "user"; case "imported": return !!k.imported; case "disabled": return !k.enabled; case "conflicts": return !!k.shadowedBy; default: return k.origin === ui.skillFilter; }
  });
  const top = '<div class="skills-top"><div class="line"><div class="field-icon">' + icon("search", 18) + '<input id="skill-q" class="field" type="search" placeholder="Search skills" aria-label="Search skills" value="' + esc(ui.skillQuery) + '"></div>' + iconBtn("plus", "New skill", "data-skill-new") + btn(isPhone() ? "" : "Export", 'data-skill-export aria-label="Export skills"', isPhone() ? "icon" : "", "download") + btn(isPhone() ? "" : "Import archive", 'data-skill-archive aria-label="Import archive"', isPhone() ? "icon" : "", "download") + '<input id="skill-archive-file" type="file" accept=".tar.gz,.tgz" hidden>' + btn(isPhone() ? "" : "Import", 'data-skill-import-open aria-label="Import skills"', "primary" + (isPhone() ? " icon" : ""), "download") + "</div>"
    + '<div class="seg" role="group" aria-label="Filter skills">' + filters.map(([id, l]) => '<button type="button" data-sfilter="' + id + '" aria-pressed="' + (ui.skillFilter === id) + '">' + l + "</button>").join("") + "</div></div>";
  let importCard = "";
  if (ui.importOpen) {
    let body = '<form id="imp-form" style="display:grid;gap:var(--s-2)"><input id="imp-src" class="field" placeholder="owner/repo, a GitHub folder URL, a SKILL.md URL, or ~/path" value="' + esc(ui.importSource) + '" autocapitalize="off" autocorrect="off" spellcheck="false"><div class="toolbar">' + btn("Look inside", "data-skill-inspect", "primary") + btn("Cancel", "data-skill-import-close", "ghost") + '</div></form><p class="hint">Nothing is copied until you pick. Imported skills land in ~/.agents/skills; scripts inside a skill are never run by this dashboard.</p>';
    if (ui.importCandidates) {
      body += ui.importCandidates.length ? ui.importCandidates.map((c, i) => '<label class="cand"><input type="checkbox" data-cand="' + i + '"' + (c.exists ? "" : " checked") + '><span style="min-width:0"><b>' + esc(c.name) + "</b> " + (c.exists ? chip("installed", "warn") : "") + (c.hasScripts ? chip("has scripts", "warn") : "") + '<div class="note">' + esc(c.description).slice(0, 180) + '</div><div class="hint">' + esc(c.relPath) + "</div></span></label>").join("") + '<div class="toolbar" style="margin-top:var(--s-3)"><label class="check"><input type="checkbox" id="imp-over"> Replace skills that already exist (old copy goes to trash)</label><div class="spacer"></div>' + btn("Import selected", "data-skill-import", "primary") + "</div>" : '<p class="hint">No SKILL.md found there.</p>';
    }
    importCard = card("Import skills", "", body);
  }
  const items = list.length ? list.map((k) => {
    const badges = (k.explicitOnly ? chip("explicit only") : "") + (k.hasScripts ? chip("scripts") : "") + (k.hasMcp ? chip("mcp") : "") + (k.linked ? chip("symlink") : "") + (k.imported ? chip("imported", "ok") : "") + (k.shadowedBy ? chip("shadowed", "warn") : "") + (k.enabled ? "" : chip("disabled"));
    const key = esc(k.path);
    return '<div class="skill' + (k.enabled ? "" : " off") + '"><div class="nm"><b>' + esc(k.name) + "</b>" + chip(ORIGIN_LABEL[k.origin] || k.origin) + badges + '</div><div class="desc">' + esc(k.description || "No description.") + "</div>"
      + (k.shadowedBy ? '<p class="note warn" style="margin:0">Another skill with this name loads first: ' + esc(k.shadowedBy) + "</p>" : "") + (k.imported ? '<div class="where">from ' + esc(k.imported.source) + "</div>" : "")
      + '<div class="where">' + esc(k.path.replace(/^\/Users\/[^/]+/, "~")) + " · " + kb(k.sizeBytes) + '</div><div class="acts">' + btn(k.writable ? "Edit" : "View", 'data-skill-open="' + key + '"', "sm", k.writable ? "edit" : "") + (k.writable ? "" : btn("Fork to Custom", 'data-skill-fork="' + key + '"', "sm"))
      + (k.writable ? btn(k.enabled ? "Disable" : "Enable", 'data-skill-toggle="' + key + '" data-on="' + (k.enabled ? "0" : "1") + '"', "sm") + btn("Delete", 'data-skill-delete="' + key + '" data-name="' + esc(k.name) + '"', "sm danger", "trash") : "") + (k.imported ? btn("Update", 'data-skill-update="' + key + '"', "sm", "refresh") : "") + "</div></div>";
  }).join("") : emptyState("sparkle", "No skills match", "Try another filter or search, or import a skill.");
  return "<style>" + SKILLS_CSS + "</style>" + screen("Skills", s.skills.length + " installed · edits apply to new sessions, or /reload in a running one", top + importCard + card("", "", items));
}

RENDER.skills = renderSkills;
HANDLERS.push(async (d, b) => {
  if (d.sfilter) { ui.skillFilter = d.sfilter; return render(); }
  if (d.skillImportOpen !== undefined) { ui.importOpen = true; ui.importCandidates = null; render(); document.getElementById("imp-src")?.focus(); return; }
  if (d.skillImportClose !== undefined) { ui.importOpen = false; ui.importCandidates = null; return render(); }
  if (d.skillInspect !== undefined) { const src = document.getElementById("imp-src").value.trim(); if (!src) return; ui.importSource = src; b.setAttribute("aria-busy", "true"); b.innerHTML = '<span class="spinner"></span><span>Looking</span>'; try { const r = await api("/api/action/skills/inspect", { source: src }); ui.importCandidates = r.candidates; render(); } catch (e) { toast(e.message, { bad: true }); render(); } return; }
  if (d.skillImport !== undefined) { const names = [...document.querySelectorAll("[data-cand]")].filter((x) => x.checked).map((x) => ui.importCandidates[Number(x.dataset.cand)].name); if (!names.length) return toast("Pick at least one skill", { bad: true }); const r = await act("skills", "import", { source: ui.importSource, names, overwrite: document.getElementById("imp-over").checked }); ui.importOpen = false; ui.importCandidates = null; render(); return toast("Imported " + (r.imported || names).join(", ")); }
  if (d.skillExport !== undefined) { const names = [...new Set(list_shown().map((k) => k.name))]; if (!names.length) return toast("No writable skills shown", { bad: true }); const r = await act("skills", "export", { names }); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0))], { type: "application/gzip" })); a.download = r.filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); return toast("Exported " + r.names.length + " skills"); }
  if (d.skillArchive !== undefined) return document.getElementById("skill-archive-file").click();
  if (d.skillNew !== undefined) { modal('<h3>New skill</h3><input class="field" id="ns-name" placeholder="Name, lowercase (release-notes)" autocapitalize="off" autocorrect="off"><input class="field" id="ns-desc" placeholder="When should the agent use it? One sentence."><div class="actions">' + btn("Cancel", 'id="ns-cancel"', "ghost") + btn("Create and edit", 'id="ns-create"', "primary") + "</div>"); document.getElementById("ns-cancel").onclick = closeModal;
    document.getElementById("ns-create").onclick = async () => { try { const r = await act("skills", "create", { name: document.getElementById("ns-name").value.trim(), description: document.getElementById("ns-desc").value.trim() }); closeModal(); openSkill(r.path); } catch {} }; return; } // slop-ok: act already shows its error
  if (d.skillOpen) return openSkill(d.skillOpen);
  if (d.skillFork) { const r = await act("skills", "fork", { path: d.skillFork }, "Forked to Custom"); return openSkill(r.path); }
  if (d.skillToggle) return act("skills", "toggle", { path: d.skillToggle, enabled: d.on === "1" }, d.on === "1" ? "Enabled" : "Disabled");
  if (d.skillUpdate) return act("skills", "update", { path: d.skillUpdate }, "Updated from source");
  if (d.skillDelete) { const r = await act("skills", "delete", { path: d.skillDelete }); return toast(d.name + " moved to trash", { undo: () => act("skills", "restore", { trashId: r.trashId }, "Restored") }); }
});
function list_shown() { const q = ui.skillQuery.toLowerCase(); return (state.skills?.skills || []).filter((k) => k.writable && k.enabled && (!q || (k.name + " " + k.description).toLowerCase().includes(q))); }
document.addEventListener("change", (e) => {
  if (e.target.id !== "skill-archive-file" || !e.target.files[0]) return;
  const reader = new FileReader();
  reader.onload = async () => { try { const r = await act("skills", "import-archive", { base64: String(reader.result).split(",")[1] || "" }); toast("Imported " + (r.imported || []).join(", ")); } catch {} }; // slop-ok: act already shows its error
  reader.readAsDataURL(e.target.files[0]); e.target.value = "";
});
document.addEventListener("input", (e) => {
  if (e.target.id === "skill-q") { ui.skillQuery = e.target.value; render(); }
  if (e.target.id === "imp-src") ui.importSource = e.target.value;
});
document.addEventListener("submit", (e) => { if (e.target.id === "imp-form") { e.preventDefault(); document.querySelector("[data-skill-inspect]")?.click(); } });
async function openSkill(path) {
  try { const r = await api("/api/action/skills/read", { path }); const k = (state.skills?.skills || []).find((x) => x.path === path);
    editor((k ? k.name : "skill") + " · SKILL.md", r.content, { readOnly: !r.writable, hint: r.writable ? "Front matter needs name and description." : "OmO defaults are read-only. Fork to Custom to change it.", onSave: (v) => act("skills", "save", { path, content: v }, "Saved") }); }
  catch (e) { toast(e.message, { bad: true }); }
}
