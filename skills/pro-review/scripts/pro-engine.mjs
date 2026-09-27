#!/usr/bin/env node
// OmO Pro Review - ChatGPT-Pro engine.
// Builds (plan) or runs (run) the guarded browser invocation that reaches the
// web-only Pro tier for one brief. Zero dependencies beyond the pinned transport.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { hazardReason, isOutside, PRO_MODEL, readManifestSafe, repoLinkOnPath, sha256, show, validateBrief } from "./handoff.mjs";
import { prepareInvocation } from "./oracle-guard.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const GUARD = join(here, "oracle-guard.mjs");
const ORACLE_PACKAGE = "@steipete/oracle";
const ORACLE_VERSION = "0.21.1";
const ORACLE_HOME = join(os.homedir(), ".oracle");
const PROFILE_DIR = join(ORACLE_HOME, "browser-profile");

function pinnedCliIn(packageRoot) {
  try {
    const info = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
    const cli = join(packageRoot, "dist/bin/oracle-cli.js");
    return info.name === ORACLE_PACKAGE && info.version === ORACLE_VERSION && existsSync(cli) ? cli : null;
  } catch {
    return null;
  }
}

/**
 * Locate the pinned transport: PRO_REVIEW_ORACLE_CLI, then the npx cache, then
 * the global npm root. The guard re-validates name, version and layout.
 */
export function resolveOracleCli(env = process.env, cwd = process.cwd()) {
  if (env.PRO_REVIEW_ORACLE_CLI) {
    if (!isAbsolute(env.PRO_REVIEW_ORACLE_CLI)) throw new Error("pro-review engine: PRO_REVIEW_ORACLE_CLI must be an absolute path");
    return env.PRO_REVIEW_ORACLE_CLI;
  }
  const home = env.HOME || env.USERPROFILE || os.homedir();
  // npm runs from the user's home, so a reviewed project's .npmrc can never pick
  // the executable transport; candidates inside the working project are refused too.
  const npm = (args) => {
    const result = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", args,
      { encoding: "utf8", env, cwd: home, timeout: 15000, shell: process.platform === "win32" });
    return result.status === 0 ? result.stdout.trim() : "";
  };
  let projectReal;
  try { projectReal = realpathSync(cwd); } catch { projectReal = undefined; }
  const inProject = (path) => {
    if (!projectReal || projectReal === realpathSync(home)) return false;
    try { return !isOutside(relative(projectReal, realpathSync(path))); } catch { return true; }
  };
  const defaultCache = process.platform === "win32" && env.LOCALAPPDATA ? join(env.LOCALAPPDATA, "npm-cache") : join(home, ".npm");
  // npm's effective cache: explicit env (either case), then npm's own config, then the platform default.
  const caches = [env.NPM_CONFIG_CACHE, env.npm_config_cache, npm(["config", "get", "cache"]), defaultCache]
    .filter((cache, index, all) => cache && isAbsolute(cache) && all.indexOf(cache) === index);
  const roots = [];
  for (const cache of caches) {
    try {
      for (const entry of readdirSync(join(cache, "_npx"))) roots.push(join(cache, "_npx", entry, "node_modules", ORACLE_PACKAGE));
    } catch { /* no npx cache there */ }
  }
  const globalRoot = npm(["root", "-g"]);
  if (globalRoot) roots.push(join(globalRoot, ORACLE_PACKAGE));
  for (const root of roots) {
    const cli = pinnedCliIn(root);
    if (cli && !inProject(cli)) return cli;
  }
  throw new Error("pro-review engine: " + ORACLE_PACKAGE + "@" + ORACLE_VERSION + " not found; install it with `npx -y " +
    ORACLE_PACKAGE + "@" + ORACLE_VERSION + " --version` or set PRO_REVIEW_ORACLE_CLI to its dist/bin/oracle-cli.js");
}

const SWITCHES = new Set(["preview", "prompt-only", "keep-browser", "harvest"]);
const VALUES = new Set(["manifest", "brief", "report", "pass", "slug", "timeout", "session"]);
function parseArgs(list) {
  const flags = {};
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index];
    if (!token.startsWith("--")) throw new Error("pro-review engine: unexpected argument " + token);
    const key = token.slice(2);
    if (SWITCHES.has(key)) { flags[key] = true; continue; }
    if (!VALUES.has(key)) throw new Error("pro-review engine: unknown option --" + key);
    const value = list[index + 1];
    if (value === undefined || value.startsWith("--") || value === "") throw new Error("pro-review engine: --" + key + " requires a value");
    flags[key] = value;
    index += 1;
  }
  if (flags.pass !== undefined && !/^[1-9]\d*$/.test(flags.pass)) throw new Error("pro-review engine: --pass must be a positive integer");
  if (flags.timeout !== undefined && !/^\d+(ms|s|m|h)$/.test(flags.timeout)) throw new Error("pro-review engine: --timeout must look like 20m, 90s or 1h");
  return flags;
}

/**
 * Load a handoff manifest for one pass and re-validate every scoped file against
 * the plan: canonical containment, the shared path policy, regular-file type,
 * and the recorded content hash. Returns the verified bytes so the upload is a
 * snapshot of exactly what was approved, never a re-read of mutable paths.
 */
export function fromManifest(manifestPath, pass = 1) {
  const fail = (reason) => { throw new Error("pro-review engine: " + reason); };
  let manifest;
  try { manifest = readManifestSafe(manifestPath); } catch (error) { fail(error.message.replace(/^pro-review engine: /, "")); }
  if (manifest.engine?.mode !== "pro") {
    fail("manifest engine mode is " + (manifest.engine?.mode ?? "unknown") + ", not pro; use the client engine for that handoff");
  }
  if (manifest.engine.model !== undefined && manifest.engine.model !== PRO_MODEL) fail("manifest model " + manifest.engine.model + " is not the pinned " + PRO_MODEL);
  if (typeof manifest.repo !== "string" || !isAbsolute(manifest.repo)) fail("manifest repo must be an absolute path");
  const index = pass - 1;
  const scopePass = manifest.scope?.passes?.[index];
  if (!Array.isArray(scopePass) || scopePass.length === 0) fail("manifest has no pass " + pass);
  const rootReal = realpathSync(manifest.repo);
  // Before reading any dependent file: no repository link may redirect the
  // manifest, the brief or the report since planning.
  for (const path of [manifestPath, manifest.paths?.briefs?.[index], manifest.paths?.reports?.[index] ?? manifest.paths?.report]) {
    if (typeof path !== "string") continue;
    const redirect = repoLinkOnPath(path, rootReal);
    if (redirect) fail("a link inside the repository now redirects the handoff (" + redirect + "); re-plan into a real directory");
  }
  const verified = scopePass.map((file) => {
    const rel = file?.path;
    if (typeof rel !== "string" || isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) fail("manifest path is not a plain repository-relative path: " + rel);
    if (typeof file.sha256 !== "string") fail("manifest predates content binding; re-plan the handoff");
    const policy = hazardReason(rel);
    if (policy) fail(rel + " is excluded by the path policy (" + policy + ")");
    let real;
    try { real = realpathSync(join(manifest.repo, rel)); } catch { fail(rel + " is missing or a dangling link"); }
    const canonicalRel = relative(rootReal, real).split(sep).join("/");
    if (canonicalRel === "" || isOutside(canonicalRel)) fail(rel + " now resolves outside the trusted root");
    const canonicalPolicy = hazardReason(canonicalRel);
    if (canonicalPolicy) fail(rel + " now resolves to an excluded path (" + canonicalPolicy + ")");
    if (!statSync(real).isFile()) fail(rel + " is not a regular file");
    const bytes = readFileSync(real);
    if (sha256(bytes) !== file.sha256) fail(rel + " changed since the handoff was planned; re-plan to approve the new content");
    return { path: rel, bytes };
  });
  // The brief becomes the prompt: it must be the regular file the plan wrote,
  // beside the manifest, with the bytes the plan recorded.
  let bound;
  try { bound = validateBrief(manifestPath, index); } catch (error) { fail(error.message); }
  const report = manifest.paths.reports?.[index] ?? manifest.paths.report;
  const files = verified.map((file) => join(manifest.repo, file.path));
  return { brief: bound.brief, prompt: bound.text, report, files, verified, rootReal, question: manifest.question, index };
}

/**
 * Write the verified bytes as ONE glob-safe text bundle in a private directory.
 * Repository filenames never reach the transport's pattern interface (a literal
 * `src/{a,b}.ts` would be brace-expanded and silently dropped); each file is
 * introduced by a `===== FILE: <path> =====` line. Nothing survives a failure.
 */
export function snapshot(verified) {
  const dir = mkdtempSync(join(os.tmpdir(), "pro-review-upload-"));
  try {
    chmodSync(dir, 0o700);
    const bundle = join(dir, "pro-review-bundle.txt");
    const parts = verified.map((file) => Buffer.concat([Buffer.from("===== FILE: " + file.path + " =====\n", "utf8"), file.bytes, Buffer.from("\n", "utf8")]));
    writeFileSync(bundle, Buffer.concat(parts), { flag: "wx", mode: 0o600 });
    return { dir, files: [bundle] };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

export function buildInvocation({ brief, prompt: verifiedPrompt, report, writeOutput, files = [], mode = "submit", slug, timeout = "20m", inputTimeout = "5m", keepBrowser = false }) {
  if (verifiedPrompt === undefined && (!brief || !existsSync(brief))) throw new Error("pro-review engine: brief file not found: " + brief);
  if (mode === "submit") {
    // lstat, not existsSync: a dangling link at the report path is an existing entry.
    let occupied = true;
    try { lstatSync(report); } catch { occupied = false; }
    if (occupied) throw new Error("pro-review engine: refusing to overwrite an existing report (or link) at " + report);
    const parent = lstatSync(dirname(resolve(report)));
    if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error("pro-review engine: the report directory must be a real directory: " + dirname(resolve(report)));
  }
  const prompt = verifiedPrompt ?? readFileSync(brief, "utf8");
  // Guard-level arguments: MODE first, then only the documented options.
  const guardArgs = [mode, "--prompt", prompt, "--files-report"];
  // The browser reviewer has no tools: every scoped file must ride as an upload.
  let largest = 0;
  for (const file of files) {
    if (!existsSync(file)) throw new Error("pro-review engine: scoped file missing: " + file);
    largest = Math.max(largest, statSync(file).size);
    guardArgs.push("--file", file);
  }
  // The single bundle can exceed the transport's 1 MiB per-file default even when
  // every repository file is small: size the transport limit to the real bundle.
  if (files.length > 0) guardArgs.push("--max-file-size-bytes", String(Math.max(1048576, largest + 1)));
  if (mode === "submit") {
    // The transport writes only to a private file; `run` publishes it with exclusive create.
    guardArgs.push("--write-output", resolve(writeOutput ?? report), "--browser-timeout", timeout,
      "--browser-input-timeout", inputTimeout, "--slug", slug ?? "omo pro review");
  }
  if (keepBrowser) guardArgs.push("--browser-keep-browser");
  const oracleCli = resolveOracleCli();
  const prepared = prepareInvocation({
    cli: oracleCli, home: ORACLE_HOME, profile: PROFILE_DIR, args: guardArgs, cwd: process.cwd(),
  });
  return {
    guard: GUARD,
    oracleCli,
    oracleHome: ORACLE_HOME,
    profileDir: PROFILE_DIR,
    args: prepared.args,
    guardArgs,
    env: prepared.env,
    promptChars: prompt.length,
    report: resolve(report),
    engine: { browser: true, model: "gpt-6-pro", thinkingTime: "pro", transport: "oracle-0.21.1" },
  };
}

/**
 * Publish a private reply to the report path with exclusive create. On ANY failure
 * (a link now on the path, an existing report, an unwritable directory) the reply
 * is copied to its own private directory first, so the caller can delete the upload.
 */
/**
 * Make `report` appear only fully written: write a private temp file in the same
 * directory, then hard-link it into place. link() is atomic and fails with EEXIST
 * rather than replacing anything; the temp file is always removed.
 */
export function publishAtomically(bytes, report) {
  const temp = join(dirname(report), ".pro-review-publish-" + randomBytes(6).toString("hex") + ".tmp");
  try {
    writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
    linkSync(temp, report);
  } finally {
    try { unlinkSync(temp); } catch { /* never created */ }
  }
}
export function publishReply(privateReply, report, root) {
  const keep = (reason) => {
    try {
      const dir = mkdtempSync(join(os.tmpdir(), "pro-review-reply-"));
      chmodSync(dir, 0o700);
      writeFileSync(join(dir, "reply.md"), readFileSync(privateReply), { flag: "wx", mode: 0o600 });
      return { ok: false, reason, kept: join(dir, "reply.md") };
    } catch {
      // The backup itself failed: tell the caller to retain the original reply.
      return { ok: false, reason, kept: privateReply, retained: true };
    }
  };
  try {
    const redirect = root && repoLinkOnPath(report, root);
    if (redirect) return keep("a link inside the repository now redirects the report (" + redirect + ")");
    publishAtomically(readFileSync(privateReply), report);
    return { ok: true };
  } catch (error) {
    return keep("could not publish the report (" + (error?.code ?? "error") + ")");
  }
}

/**
 * Settle a finished transport run. Publish only after a successful exit; on a
 * failed or killed exit, preserve any reply already written instead of letting
 * the upload cleanup delete it. `retain` asks the caller to keep the upload dir.
 */
export function finishRun({ status, privateReply, report, root }) {
  // An empty file is what a harvest of a still-thinking tab writes: no answer yet, never a report.
  const hasReply = Boolean(privateReply && existsSync(privateReply) && readFileSync(privateReply, "utf8").trim().length > 0);
  if (status === 0) {
    if (!hasReply) return { code: 0 };
    const published = publishReply(privateReply, report, root);
    if (published.ok) return { code: 0 };
    return { code: 2, kept: published.kept, retain: Boolean(published.retained), message: published.reason + "; reply kept at " + published.kept };
  }
  const code = typeof status === "number" && status !== 0 ? status : 1;
  if (!hasReply) return { code };
  try {
    const dir = mkdtempSync(join(os.tmpdir(), "pro-review-reply-"));
    chmodSync(dir, 0o700);
    writeFileSync(join(dir, "reply.md"), readFileSync(privateReply), { flag: "wx", mode: 0o600 });
    return { code, kept: join(dir, "reply.md"), message: "the transport exited with a failure; its reply is kept at " + join(dir, "reply.md") };
  } catch {
    return { code, kept: privateReply, retain: true, message: "the transport exited with a failure; its reply is kept at " + privateReply };
  }
}

/**
 * Turn the transport's failure text into the action a person must take. The
 * "model selector button" error has two causes: a signed-out profile (the
 * transport's login check passes on a stale cookie and the anonymous page has
 * no composer) or a composer the pinned transport's selector no longer matches.
 */
export function explainTransportFailure(stderr) {
  if (/Unable to locate the ChatGPT model selector button/.test(stderr)) {
    return "two causes produce this: the ChatGPT profile is signed out (the anonymous page has no composer), or ChatGPT's composer changed and the pinned transport's selector no longer matches it. Check the compatibility status in references/pro-engine.md first; if the transport is current, sign in once (rerun with --keep-browser, log in in the Chrome window it keeps open, then retry without the flag).";
  }
  if (/needs_login|not signed in|login required/i.test(stderr)) {
    return "the ChatGPT profile needs a sign-in: rerun with --keep-browser, log in in the Chrome window it keeps open, then retry without the flag.";
  }
  return undefined;
}

/** Publish only after our pre-submit inspection confirmed the live picker. */
export function modelEvidence(sessionId, home = ORACLE_HOME) {
  if (!sessionId) return { ok: false, reason: "the transport reported no session id, so the composer's model label cannot be checked" };
  let meta;
  try { meta = JSON.parse(readFileSync(join(home, "sessions", sessionId, "meta.json"), "utf8")); } catch {
    return { ok: false, reason: "saved session " + sessionId + " has no readable metadata to prove the composer model" };
  }
  const selected = meta.browser?.modelSelection;
  if (meta.model !== PRO_MODEL || meta.mode !== "browser" ||
      selected?.source !== "chatgpt-model-picker" ||
      !/^(?:GPT[- ]?)?6\s*Pro$/i.test(selected.resolvedLabel ?? "")) {
    return { ok: false, reason: "session " + sessionId + " has no recorded exact GPT-6 Pro picker selection" };
  }
  const labels = [meta?.browser?.modelSelection?.resolvedLabel, meta?.browser?.thinkingSelection?.resolvedLabel, meta?.browser?.harvest?.currentModelLabel]
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter(Boolean);
  const label = labels.join(" / ") || "GPT-6 Latest + Pro effort (pre-submit picker)";
  return { ok: true, label, status: meta.browser.modelSelection?.status ?? "observed" };
}

export function sessionPromptPreview(sessionId, home = ORACLE_HOME) {
  try {
    const meta = JSON.parse(readFileSync(join(home, "sessions", sessionId, "meta.json"), "utf8"));
    const preview = typeof meta?.promptPreview === "string" ? meta.promptPreview.replace(/\s+/g, " ").trim().replace(/(\.{3}|…)$/, "") : "";
    return preview.length >= 20 ? preview.slice(0, 120) : undefined;
  } catch {
    return undefined;
  }
}

export function sessionIdFrom(stderr) {
  return /Reattach via: oracle session (\S+)/.exec(stderr ?? "")?.[1];
}

function runGuard(invocation) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath,
      [GUARD, "--oracle-cli", invocation.oracleCli, "--oracle-home", ORACLE_HOME, "--profile-dir", PROFILE_DIR, ...invocation.guardArgs],
      { cwd: process.cwd(), env: invocation.env, stdio: ["inherit", "inherit", "pipe"] });
    let stderr = "";
    let settled = false;
    const settle = (status) => { if (!settled) { settled = true; done({ status, stderr }); } };
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; process.stderr.write(chunk); });
    child.on("error", fail);
    // Settle on exit with a short drain: a descendant holding the stderr pipe must not keep `run` alive.
    child.on("exit", (status) => setTimeout(() => settle(status), 2000).unref());
    child.on("close", (status) => settle(status));
  });
}

export function recoverTarget(flags, cwd = process.cwd()) {
  if (typeof flags.session !== "string") throw new Error("pro-review engine: recover needs --session <saved session ID> (see the transport's 'Reattach via:' line or `status`)");
  if (typeof flags.manifest === "string") {
    const manifestPath = resolve(flags.manifest);
    const manifest = readManifestSafe(manifestPath);
    if (manifest.engine?.mode !== "pro") throw new Error("pro-review engine: manifest engine mode is " + (manifest.engine?.mode ?? "unknown") + ", not pro");
    if (typeof manifest.repo !== "string" || !isAbsolute(manifest.repo)) throw new Error("pro-review engine: manifest repo must be an absolute path");
    const index = Number(flags.pass ?? 1) - 1;
    const report = manifest.paths?.reports?.[index] ?? manifest.paths?.report;
    if (typeof report !== "string") throw new Error("pro-review engine: manifest has no report path for pass " + (index + 1));
    const root = realpathSync(manifest.repo);
    for (const path of [manifestPath, report]) {
      const redirect = repoLinkOnPath(path, root);
      if (redirect) throw new Error("pro-review engine: a link inside the repository redirects the handoff (" + redirect + ")");
    }
    // The saved session must be the one this brief started: its stored prompt preview has to open the bound brief.
    const preview = sessionPromptPreview(flags.session);
    if (preview !== undefined) {
      const brief = validateBrief(manifestPath, index).text.replace(/\s+/g, " ").trim();
      if (!brief.startsWith(preview)) throw new Error("pro-review engine: session " + flags.session + " was started with a different prompt than this manifest's brief; recover it with the manifest it belongs to");
    }
    return { report: resolve(report), root };
  }
  if (flags["prompt-only"] !== true || typeof flags.report !== "string") throw new Error("pro-review engine: recover needs --manifest FILE, or --prompt-only --report FILE");
  const root = realpathSync(cwd);
  const redirect = repoLinkOnPath(resolve(flags.report), root);
  if (redirect) throw new Error("pro-review engine: a link inside the working directory redirects the report (" + redirect + ")");
  return { report: resolve(flags.report), root };
}

/**
 * Recover a run whose CLI died (Esc in the pane, a closed terminal, a killed
 * monitor) but whose detached transport worker and Chrome kept going: reattach
 * to the saved session, wait for (or re-read, with --harvest) the answer, and
 * publish it to the report path exactly like `run` does. Never resubmits.
 */
function recover(flags) {
  let target;
  try {
    target = recoverTarget(flags);
    let occupied = true;
    try { lstatSync(target.report); } catch { occupied = false; }
    if (occupied) throw new Error("pro-review engine: refusing to overwrite an existing report (or link) at " + target.report);
  } catch (error) {
    console.error(show(error.message));
    return 2;
  }
  const dir = mkdtempSync(join(os.tmpdir(), "pro-review-recover-"));
  chmodSync(dir, 0o700);
  const privateReply = join(dir, "reply.md");
  let retain = false;
  try {
    const child = spawnSync(process.execPath,
      [GUARD, "--oracle-cli", resolveOracleCli(), "--oracle-home", ORACLE_HOME, "--profile-dir", PROFILE_DIR,
        "session", flags.session, "--write-output", privateReply, flags.harvest === true ? "--harvest" : "--live", "--hide-prompt"],
      { cwd: process.cwd(), env: process.env, stdio: "inherit" });
    const answered = existsSync(privateReply) && readFileSync(privateReply, "utf8").trim().length > 0;
    if (child.status === 0 && !answered) {
      console.error(show("pro-review engine: the session has no answer yet; run recover again once ChatGPT finishes (or with --harvest to re-read the tab)"));
      return 4;
    }
    const evidence = child.status === 0 ? modelEvidence(flags.session) : undefined;
    const result = finishRun({ status: evidence && !evidence.ok ? 3 : child.status, privateReply, report: target.report, root: target.root });
    if (result.retain) retain = true;
    if (evidence && !evidence.ok) console.error(show("pro-review engine: " + evidence.reason + "; the reply was not published as a Pro report"));
    else if (evidence) console.error(show("pro-review engine: composer evidence: " + evidence.label));
    if (result.message) console.error(show("pro-review engine: " + result.message));
    return result.code;
  } finally {
    if (!retain) rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  let flags;
  try {
    flags = parseArgs(rest);
  } catch (error) {
    console.error(show(error.message));
    return 2;
  }
  if (command === "recover") return recover(flags);
  if (command !== "plan" && command !== "run") {
    console.error("usage: pro-engine.mjs plan|run --manifest FILE [--pass N] [--preview] [--keep-browser] [--slug TEXT] [--timeout 20m]\n" +
      "       pro-engine.mjs plan|run --prompt-only --brief FILE --report FILE [--slug TEXT] [--timeout 20m]\n" +
      "       pro-engine.mjs recover --session ID (--manifest FILE [--pass N] | --prompt-only --report FILE) [--harvest]");
    return 2;
  }
  let invocation;
  let upload;
  let publishRoot;
  let retainReply = false;
  try {
    if (typeof flags.manifest !== "string" && flags["prompt-only"] !== true) {
      throw new Error("pro-review engine: --brief alone would upload no files; pass --manifest <file>, or --prompt-only for a prompt-only review");
    }
    if (typeof flags.manifest === "string") {
      const pass = Number(flags.pass ?? 1);
      const loaded = fromManifest(resolve(flags.manifest), pass);
      // Small scopes travel inline: ChatGPT's current file tiles do not always
      // expose an exact ready send button. Both routes use the same verified
      // manifest bytes; large scopes still use the guarded attachment snapshot.
      const inline = loaded.verified.reduce((size, file) => size + file.bytes.length, Buffer.byteLength(loaded.prompt)) <= 16384;
      if (command === "run") {
        if (inline) {
          upload = { dir: mkdtempSync(join(os.tmpdir(), "pro-review-upload-")), files: [] };
          chmodSync(upload.dir, 0o700);
        } else upload = snapshot(loaded.verified);
      }
      const prompt = inline && command === "run"
        ? loaded.prompt + "\n\nThe scoped file content follows inline (not as an attachment):\n\n" +
          loaded.verified.map((file) => "===== FILE: " + file.path + " =====\n" + file.bytes.toString("utf8")).join("\n\n")
        : loaded.prompt;
      publishRoot = loaded.rootReal;
      invocation = buildInvocation({
        brief: loaded.brief, prompt, report: loaded.report, files: upload ? upload.files : loaded.files,
        writeOutput: upload ? join(upload.dir, "reply.md") : undefined,
        mode: flags.preview ? "preview" : "submit",
        slug: typeof flags.slug === "string" ? flags.slug : "omo pro review pass " + pass,
        timeout: typeof flags.timeout === "string" ? flags.timeout : "20m",
        keepBrowser: flags["keep-browser"] === true,
      });
    } else {
      // Prompt-only keeps the same filesystem protections, with the working
      // directory as the trusted root: the brief must be a regular non-link file
      // outside the path policy, and no repository link may sit on either path.
      if (typeof flags.brief !== "string" || typeof flags.report !== "string") throw new Error("pro-review engine: --prompt-only needs --brief FILE and --report FILE");
      const root = realpathSync(process.cwd());
      const briefPath = resolve(flags.brief);
      let briefStats;
      try { briefStats = lstatSync(briefPath); } catch { throw new Error("pro-review engine: brief file not found: " + briefPath); }
      if (!briefStats.isFile() || briefStats.size > 1 << 20) throw new Error("pro-review engine: the brief must be a regular file (not a link): " + briefPath);
      // The path policy applies wherever the brief lives, on the requested and canonical path.
      for (const absolute of [briefPath, realpathSync(briefPath)]) {
        const reason = hazardReason(absolute.split(sep).filter(Boolean).join("/"));
        if (reason) throw new Error("pro-review engine: the brief is excluded by the path policy (" + reason + ")");
      }
      for (const path of [briefPath, resolve(flags.report)]) {
        const redirect = repoLinkOnPath(path, root);
        if (redirect) throw new Error("pro-review engine: a link inside the working directory redirects " + path + " (" + redirect + ")");
      }
      publishRoot = root;
      if (command === "run") { upload = { dir: mkdtempSync(join(os.tmpdir(), "pro-review-upload-")), files: [] }; chmodSync(upload.dir, 0o700); }
      invocation = buildInvocation({
        brief: briefPath, prompt: readFileSync(briefPath, "utf8"), report: flags.report, mode: flags.preview ? "preview" : "submit",
        writeOutput: upload ? join(upload.dir, "reply.md") : undefined,
        slug: typeof flags.slug === "string" ? flags.slug : undefined,
        timeout: typeof flags.timeout === "string" ? flags.timeout : "20m",
        keepBrowser: flags["keep-browser"] === true,
      });
    }
  } catch (error) {
    if (upload) rmSync(upload.dir, { recursive: true, force: true });
    console.error(show(error.message));
    return 2;
  }
  if (command === "plan") {
    // Show the invocation shape, never the prompt body.
    const { env, ...visible } = invocation;
    const redact = (list) => list.map((value, index) => (list[index - 1] === "--prompt"
      ? "<prompt: " + value.length + " chars, sha256 " + sha256(Buffer.from(value, "utf8")).slice(0, 12) + ">" : value));
    console.log(JSON.stringify({ ...visible, args: redact(visible.args), guardArgs: redact(visible.guardArgs), envKeys: Object.keys(env).length }, null, 2));
    return 0;
  }
  try {
    // stderr streams through live (the transport's progress and its "Reattach via:" line must be
    // visible while the run is alive, not after it exits) and is captured for the diagnostics below.
    let child;
    try { child = await runGuard(invocation); } catch (error) {
      console.error(show("pro-review engine: could not start the guard (" + (error?.message ?? error) + ")"));
      return 2;
    }
    // A reply is published as a Pro report only with the composer evidence behind it.
    const evidence = child.status === 0 ? modelEvidence(sessionIdFrom(child.stderr)) : undefined;
    const result = finishRun({ status: evidence && !evidence.ok ? 3 : child.status, privateReply: upload ? join(upload.dir, "reply.md") : undefined,
      report: invocation.report, root: publishRoot });
    if (result.retain) retainReply = true;
    if (evidence && !evidence.ok) console.error(show("pro-review engine: " + evidence.reason + "; the reply was not published as a Pro report"));
    else if (evidence) console.error(show("pro-review engine: composer evidence: " + evidence.label + " (" + evidence.status + ")"));
    if (result.message) console.error(show("pro-review engine: " + result.message));
    const advice = explainTransportFailure(child.stderr ?? "");
    if (result.code !== 0 && advice) console.error(show("pro-review engine: " + advice));
    return result.code;
  } finally {
    // Keep the private reply when neither publication nor its backup succeeded.
    if (upload && retainReply) for (const file of upload.files) rmSync(file, { force: true });
    else if (upload) rmSync(upload.dir, { recursive: true, force: true });
  }
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main());
