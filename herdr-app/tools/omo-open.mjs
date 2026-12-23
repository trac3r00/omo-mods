#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const windows = process.platform === "win32";

/** The file an `omo-open:///path:line` link names. Any app or web page can start this, so everything else is refused. */
export function linkedFile(url, platform = process.platform) {
  const encoded = /^omo-open:\/\/(\/[^?#]*)$/i.exec(url)?.[1];
  if (!encoded) throw new Error("Expected omo-open:///<absolute path>");
  const path = decodeURIComponent(encoded);
  if (/[\0-\x1f]/.test(path)) throw new Error("Invalid file path");
  if (platform !== "win32") return path;
  const local = path.slice(1);
  if (!/^[a-z]:[\\/]/i.test(local)) throw new Error("Expected a path on a local drive");
  return local;
}

function herdrApp() {
  const file = windows ? "herdr-app.exe" : "herdr-app";
  const folders = [...(process.env.PATH ?? "").split(delimiter), windows ? join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Programs", "herdr-app") : join(homedir(), ".local", "bin")];
  const found = [process.env.HERDR_APP_BIN_PATH, ...folders.filter(Boolean).map((dir) => join(dir, file))].find((path) => path && existsSync(path));
  if (!found) throw new Error("Herdr.app's herdr-app command was not found");
  return found;
}

/** Herdr delivers a panel command only to a panel that is on screen, so the Files panel is shown first. */
export function openInFiles(file, run = (args) => execFileSync(herdrApp(), args, { stdio: "ignore", timeout: 10_000, windowsHide: true })) {
  run(["do", "layout.select", JSON.stringify({ stack: "panel-body", child: "files" })]);
  run(["do", "layout.show", JSON.stringify({ id: "panel" })]);
  run(["do", `omo-files.open:${file}`]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    openInFiles(linkedFile(process.argv[2] ?? ""));
  } catch (error) {
    console.error(`omo-open: ${error.message}`);
    process.exitCode = 1;
  }
}
