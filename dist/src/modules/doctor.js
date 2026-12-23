import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { extensionPackageRoot, installedStandaloneOmo, resolveAgentDir } from "../shared/paths.js";
import { evaluateContract } from "./guard/contract.js";
import { probeStandalone } from "./guard/standalone.js";
import { locateRepairEngine } from "./repair/engine.js";
import { collectStatus, renderStatus } from "./status.js";
/** Read-only diagnostics: actual engine contracts, not membership in a version allowlist. */
export async function collectDoctor(deps) {
    let root;
    const standalone = deps.standalone?.();
    const status = await collectStatus({
        ...deps,
        standalone: () => standalone,
        engineRoot: () => {
            const path = deps.engineRoot();
            if (!existsSync(join(path, "package.json")))
                throw new Error(`No engine package.json in ${path}; check --engine-root`);
            root = realpathSync(path);
            return root;
        },
    });
    let checks = [];
    let probeError;
    if (standalone) {
        try {
            checks = await probeStandalone(standalone);
        }
        catch (error) {
            probeError = error instanceof Error ? error.message : String(error);
        }
    }
    else if (root && status.omo && !("error" in status.omo)) {
        try {
            checks = evaluateContract(root);
        }
        catch (error) {
            probeError = error instanceof Error ? error.message : String(error);
        }
    }
    return {
        status, checks, ...(probeError ? { probeError } : {}),
        problems: status.problems + checks.filter((check) => !check.ok).length + (probeError ? 1 : 0),
    };
}
const USAGE = "omo-mods doctor [--json] [--offline] [--engine-root PATH] | doctor --fleet [--json] | doctor --host-facts --json";
/** Available without loading the dashboard or importing the installed engine's runtime. */
export async function doctorCommand(argv, overrides = {}) {
    if (argv.includes("--help") || argv.includes("-h")) {
        process.stdout.write(`${USAGE}\nRead-only local checks of registration, runtime repair state and engine contracts. No installation, model calls or network access.\n--fleet runs the same host facts on every machine hc machine ls reaches and reports where they differ.\n`);
        return 0;
    }
    if (argv.includes("--host-facts") || argv.includes("--fleet")) {
        const { collectFleet, collectHostFacts, compareFleet, renderFleet } = await import("./fleet.js");
        if (argv.includes("--host-facts")) {
            process.stdout.write(`${JSON.stringify(await collectHostFacts())}\n`);
            return 0;
        }
        const rows = await collectFleet();
        const findings = compareFleet(rows);
        process.stdout.write(argv.includes("--json") ? `${JSON.stringify({ rows, findings }, null, 2)}\n` : `${renderFleet(rows, findings).join("\n")}\n`);
        return findings.length ? 1 : 0;
    }
    let engineRoot;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--json" || arg === "--offline")
            continue;
        if (arg === "--engine-root" && argv[i + 1] && !argv[i + 1]?.startsWith("--")) {
            engineRoot = resolve(argv[++i] ?? "");
            continue;
        }
        process.stderr.write(`${USAGE}\n`);
        return 2;
    }
    try {
        const report = await collectDoctor({
            root: extensionPackageRoot(), agentDir: resolveAgentDir(),
            engineRoot: () => engineRoot ?? locateRepairEngine(),
            ...(engineRoot ? {} : { standalone: installedStandaloneOmo }),
            ...overrides,
        });
        if (argv.includes("--json"))
            process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        else {
            const failed = report.checks.filter((check) => !check.ok);
            const lines = [
                ...renderStatus(report.status),
                ...(report.checks.length ? [`Engine contracts: ${report.checks.length - failed.length}/${report.checks.length} present`] : []),
                ...failed.map((check) => `  ! ${check.id} (${[check.feature, ...(check.alsoBreaks ?? [])].join(", ")}): ${check.detail}`),
                ...(report.probeError ? [`  ! Engine checks failed: ${report.probeError}`] : []),
                report.problems ? "No files changed." : "Healthy; no files changed.",
            ];
            process.stdout.write(`${lines.join("\n")}\n`);
        }
        return report.problems ? 1 : 0;
    }
    catch (error) {
        process.stderr.write(`Doctor failed: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
