// Which repository the panel shows, and how to run git in it: the focused pane's folder (or `props.folder`
// for a pane), on its machine; a checkout whose config says core.bare=true keeps its files beside .git, so
// git needs the work tree named on every call (`pre`).
import { exec, focused, panes, props, spaces } from "herdr";

export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];

export function location() {
  const p = props();
  if (typeof p?.folder === "string") return { cwd: p.folder, on: p.on ?? null };
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((x) => x.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}

export const git = (args, cwd, on) => exec("git", args, { cwd, on }).then((r) => (r.code === 0 ? r.stdout : null), () => null);

/** `{ top, pre }` for the repository at `cwd`, or null outside one. */
export async function resolveRepo(cwd, on) {
  const top = (await git(["rev-parse", "--show-toplevel"], cwd, on))?.trim();
  if (top) return { top, pre: [] };
  const gitDir = (await git(["rev-parse", "--absolute-git-dir"], cwd, on))?.trim();
  const bare = (await git(["config", "--get", "core.bare"], cwd, on))?.trim() === "true";
  if (!gitDir || !bare || !gitDir.endsWith("/.git")) return null;
  const root = gitDir.slice(0, -"/.git".length);
  return { top: root, pre: ["--work-tree", root] };
}
