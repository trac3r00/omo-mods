import { exec, run, setShared, window } from "herdr";
import { absolute, decodeFilePath, resolvePath } from "./paths.js";

/** @param {import("herdr").LinkClick} click */
export async function handleLink({ link, source }) {
  if (link.kind === "url" && /^https?:\/\//i.test(link.url)) {
    const platform = window()?.platform;
    const opener = platform === "windows" ? "explorer.exe" : platform === "linux" ? "xdg-open" : "/usr/bin/open";
    const result = await exec(opener, [link.url], { on: null });
    if (result.code !== 0) throw new Error(result.stderr || `open exited ${result.code}`);
    return "handled";
  }
  let path = link.kind === "file" ? link.path : null;
  if (!path) {
    const uri = /^(?:omo-open|file):\/\/(?:localhost)?(\/[^?#]*)$/i.exec(link.raw);
    if (uri) path = decodeFilePath(uri[1]);
    else if (link.kind === "file" && !/^file:/i.test(link.raw)) {
      path = link.line ? link.raw.replace(/(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:-L?\d+)?)$/, "") : link.raw;
    } else return "pass";
  }
  if (!source.cwd && !absolute(path) && !path.startsWith("~/")) return "pass";
  setShared("omo.files.open", {
    path: resolvePath(path, source.cwd), machine: source.machine,
    line: link.kind === "file" ? link.line ?? null : null,
    column: link.kind === "file" ? link.column ?? null : null, at: Date.now(),
  });
  run("layout.select", { stack: "panel-body", child: "files" });
  run("layout.show", { id: "panel" });
  return "handled";
}
