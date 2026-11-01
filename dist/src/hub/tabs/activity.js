function renderActivity(s) {
  const running = s.tasks.filter((t) => t.state === "running");
  const working = s.agents.filter((a) => a.status === "working").length;
  document.getElementById("age").textContent = running.length + " running · " + working + " agents working";
  const lead = (st) => st === "running" ? '<span class="spinner" aria-label="running"></span>' : st === "queued" ? '<span class="dot hollow" aria-label="queued"></span>' : st === "done" ? icon("check", 18, "ok-ink") : st === "failed" ? icon("x", 18, "bad-ink") : '<span class="dot" aria-label="' + esc(st) + '"></span>';
  const live = s.tasks.filter((t) => t.state !== "stale"), stale = s.tasks.length - live.length;
  const tasks = live.length ? '<div class="rows">' + live.map((t) => {
    const when = t.state === "running" || t.state === "queued" ? dur(s.at - (t.startedAt || t.updatedAt)) : dur(s.at - t.updatedAt) + " ago";
    const quiet = t.state === "running" && s.at - t.updatedAt > 900000;
    return '<div class="row-item static"><span class="lead">' + lead(t.state) + '</span><span style="min-width:0"><div class="t">' + esc(t.summary || t.name) + '</div><div class="m">' + esc([t.name, t.category, t.model].filter(Boolean).join(" · ")) + '</div></span><span class="faint num" style="font:var(--t-caption);text-align:right">' + esc(when) + (quiet ? '<div class="warn-ink">quiet ' + dur(s.at - t.updatedAt) + "</div>" : "") + "</span></div>";
  }).join("") + "</div>" + (stale ? '<p class="hint">' + stale + " stale records from sessions that are gone.</p>" : "") : emptyState("pulse", "Nothing running", "Background tasks started by OmO show up here." + (stale ? " " + stale + " stale records are hidden." : ""));
  const agentLead = (st) => st === "working" ? '<span class="dot live"></span>' : st === "blocked" ? '<span class="dot warn"></span>' : st === "idle" ? '<span class="dot hollow"></span>' : '<span class="dot"></span>';
  const agents = s.herdr ? (s.herdrError ? '<p class="note bad">' + esc(s.herdrError) + "</p>" : "") + (s.agents.length ? '<div class="rows">' + s.agents.map((a) => '<div class="row-item static"><span class="lead">' + agentLead(a.status) + '</span><span style="min-width:0"><div class="t">' + esc(a.title || a.agent) + '</div><div class="m">' + esc(a.agent + " · " + a.paneId) + "</div></span>" + chip(a.status, a.status === "working" ? "live" : a.status === "blocked" ? "warn" : "") + "</div>").join("") + "</div>" : '<p class="hint">No agents detected.</p>') + '<div class="toolbar" style="margin-top:var(--s-3)">' + btn("Open live pane in Herdr", "data-activity-pane", "", "terminal") + "</div>" : emptyState("terminal", "Herdr isn't running", "Run OmO inside Herdr to see sibling agents here.");
  return screen("Activity", running.length + " running · " + working + " agents working", '<div class="grid-2">' + card("Background tasks", running.length + " running", tasks) + card("Agents in Herdr", "", agents) + "</div>");
}

RENDER.activity = renderActivity;
HANDLERS.push(async (d, b) => {
  if (d.activityPane !== undefined) { const r = await act("activity", "pane", {}); return toast(r.created ? "Opened pane " + r.paneId : "Pane " + r.paneId + " is already open"); }
});
