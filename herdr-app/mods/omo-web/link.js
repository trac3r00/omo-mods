// Cmd-clicked web links in terminals open in the Web tab instead of the system browser (doriterm's browser pane is
// its desktop link default too). The link is queued in .run/open.json, which the Web tab watches.
import { appHome, readTextFile, run, writeTextFile } from "herdr";

export async function handleLink(click) {
  if (click.link.kind !== "url") return "pass";
  const path = `${appHome()}/mods/omo-web/.run/open.json`;
  const previous = await readTextFile(path).catch(() => null);
  await writeTextFile(path, JSON.stringify({ url: click.link.url, at: Date.now() }), previous);
  run("layout.select", { stack: "panel-body", child: "web" });
  run("layout.show", { id: "panel" });
  return "handled";
}
