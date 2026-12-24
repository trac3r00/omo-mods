import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { runnerCommand } from "../runner/cli.js";
import { configPath, readRunnerConfig, remoteSrcDir } from "../runner/config.js";
import { readStatusCache, writeStatusCache } from "../runner/handoffs.js";
import { jobDirectory, readJob } from "../runner/jobs.js";
import { jumpToSession, listPanes, openSpace, readSpaces, runOnRunner, sendPrompt, spaceForSession, spacesPath } from "../runner/launch.js";
import { expandSessionPath, probeRunner } from "../runner/remote.js";
import { runnerHerdr } from "../runner/terminal.js";
export function parseRunnerRequest(raw) {
    // id alone addresses a runner and doubles as the receipt id. runnerId permits unique receipts.
    const runnerId = raw.runnerId ?? raw.id;
    if (typeof runnerId !== "string" || !/^[\w.-]+:[\w.-]+$/.test(runnerId) || runnerId.length > 200)
        throw new Error("Invalid runner id");
    const op = raw.op;
    if (op !== "open" && op !== "message" && op !== "stop" && op !== "pull" && op !== "resume" && op !== "retry" && op !== "log")
        throw new Error("Unsupported runner operation");
    if (op === "message") {
        if (typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > 20_000)
            throw new Error("Runner message needs 1 to 20000 characters");
        return { action: "runner", op, runnerId, text: raw.text };
    }
    return { action: "runner", op, runnerId };
}
function target(dataDir, id) {
    const runner = readRunnerConfig(configPath(dataDir)).runners.find((runner) => id.startsWith(`${runner.name}:`));
    const status = runner && readStatusCache(dataDir)?.statuses.find((status) => status.runner.name === runner.name);
    const session = status?.sessions.find((session) => `${runner?.name}:${session.id}` === id);
    return runner && status && session ? { runner, status, session } : undefined;
}
/** Pull needs a known local counterpart, not a guess based only on the repository's basename. */
export function canPullRunner(dataDir, id, localCwd) {
    const found = target(dataDir, id);
    if (found?.session.cwd.includes("/.omo-jobs/")) {
        if (!found.status.up || found.session.live)
            return false;
        try {
            const job = readJob(dataDir, found.session.id);
            return job.cwd === resolve(localCwd) && job.host === found.runner.name && job.remoteDir === found.session.cwd &&
                !existsSync(join(jobDirectory(dataDir, job.jobId), "released"));
        }
        catch {
            return false;
        }
    }
    return found !== undefined && found.status.up && found.session.cwd === expandSessionPath(`${remoteSrcDir(found.runner)}/${basename(localCwd)}`, found.session);
}
export async function applyRunnerRequest(request, deps) {
    if (request.op === "stop")
        throw new Error("Runner stop is unsupported: the runner module exposes no stop operation");
    const found = target(deps.dataDir, request.runnerId);
    const jobSpace = readSpaces(spacesPath(deps.dataDir)).findLast(s => s.jobId && `${s.runner}:${s.jobId}` === request.runnerId);
    if (jobSpace?.jobId) {
        const id = jobSpace.jobId;
        const released = existsSync(join(jobDirectory(deps.dataDir, id), "released"));
        if (request.op === "retry") {
            if (!released)
                throw new Error("Collect and release the previous job before retry");
            if (!jobSpace.prompt)
                throw new Error("Use runner resume with the collected transcript");
            const job = readJob(deps.dataDir, id);
            const runner = readRunnerConfig(configPath(deps.dataDir)).runners.find(r => r.name === job.host);
            if (!runner || job.cwd !== resolve(deps.cwd))
                throw new Error("Retry needs the original runner and repository");
            await runOnRunner({ runner, repo: job.cwd, prompt: jobSpace.prompt, exec: deps.exec, run: deps.run, spaces: spacesPath(deps.dataDir) });
            return;
        }
        if (request.op === "log" && released)
            return;
        if (request.op === "resume" || (request.op === "message" && jobSpace.prompt))
            throw new Error("A one-shot job cannot accept input or resume in place");
    }
    if (!found && (request.op === "log" || request.op === "retry")) {
        const runner = readRunnerConfig(configPath(deps.dataDir)).runners.find((runner) => request.runnerId.startsWith(`${runner.name}:`));
        const space = runner && readSpaces(spacesPath(deps.dataDir)).findLast((space) => space.runner === runner.name && `${runner.name}:${space.jobId ?? space.sessionId ?? basename(space.remoteDir)}` === request.runnerId);
        if (!runner || !space)
            throw new Error("Runner handoff is not available");
        const status = await probeRunner(runner, deps.exec, deps.now);
        const cached = readStatusCache(deps.dataDir)?.statuses ?? [];
        writeStatusCache(deps.dataDir, [...cached.filter((item) => item.runner.name !== runner.name), status], (deps.now ?? Date.now)());
        if (!status.up || status.error)
            throw new Error(status.error || "Runner host is unreachable");
        if (request.op === "log")
            return;
        const handoff = status.handoffs?.find((item) => item.id === space.handoffId);
        if (handoff?.state === "running" && handoff.alive)
            throw new Error("Runner handoff is still running");
        if (!space.remote)
            throw new Error("This older handoff has no saved launch command; resume its session from the runner switcher");
        const launched = await openSpace({ runner, cwd: deps.cwd, label: `${runner.name}: ${basename(space.remoteDir)} (retry)`, remote: space.remote,
            remoteDir: space.remoteDir, spaces: spacesPath(deps.dataDir), ...(space.sessionId ? { sessionId: space.sessionId } : {}),
            ...(space.prompt ? { prompt: space.prompt } : {}), ...(deps.run ? { run: deps.run } : {}) });
        if (space.prompt)
            await sendPrompt(launched.paneId, space.prompt, deps.run);
        return;
    }
    if (!found)
        throw new Error("Runner session is not available in the status cache");
    const { runner } = found;
    let { status, session } = found;
    if (request.op === "log" || request.op === "retry") {
        const refreshed = await probeRunner(runner, deps.exec, deps.now);
        const cached = readStatusCache(deps.dataDir)?.statuses ?? [];
        // A failed SSH probe must not erase the identity needed for a later retry.
        status = { ...refreshed, sessions: refreshed.up && !refreshed.error ? refreshed.sessions : status.sessions };
        writeStatusCache(deps.dataDir, [...cached.filter((item) => item.runner.name !== runner.name), status], (deps.now ?? Date.now)());
        if (!status.up || status.error)
            throw new Error(status.error || "Runner host is unreachable");
        const current = status.sessions.find((item) => item.id === session.id);
        if (!current)
            throw new Error("Runner session is no longer available");
        session = current;
        if (request.op === "log")
            return;
    }
    if (!status.up)
        throw new Error("Runner host is unreachable");
    const run = deps.run ?? runnerHerdr;
    switch (request.op) {
        case "open":
        case "resume":
        case "retry":
            if (request.op === "resume" && session.live)
                throw new Error("Runner session is already running; use open");
            if (request.op === "retry" && session.live)
                throw new Error("Runner session is still running; retry after it exits");
            await jumpToSession({ runner, session, localCwd: deps.cwd, run: deps.run, spaces: spacesPath(deps.dataDir), ...(request.op === "retry" ? { restart: true } : {}) });
            return;
        case "message": {
            if (!session.live)
                throw new Error("Runner session is not running");
            const space = spaceForSession(readSpaces(spacesPath(deps.dataDir)), await listPanes(run), runner, session);
            if (!space)
                throw new Error("Runner session has no attached Herdr view; open it first");
            await sendPrompt(space.paneId, request.text, run);
            return;
        }
        case "pull": {
            if (!canPullRunner(deps.dataDir, request.runnerId, deps.cwd))
                throw new Error("Runner pull needs this session's known local repository counterpart; use omo-mods runner pull <repo> --to <host>");
            let detail = "";
            const code = await runnerCommand(["pull", deps.cwd, "--to", runner.name, ...(session.cwd.includes("/.omo-jobs/") ? ["--job", session.id] : [])], {
                dataDir: deps.dataDir,
                ...(deps.exec ? { exec: deps.exec } : {}),
                out: (text) => { detail = text; },
            });
            if (code !== 0)
                throw new Error(detail || "Runner pull failed");
            return;
        }
    }
}
