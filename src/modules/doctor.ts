import { resolve } from "node:path";
import { extensionPackageRoot, resolveAgentDir } from "../shared/paths.ts";
import { evaluateContract, type ContractResult } from "./guard/contract.ts";
import { RECIPES } from "./repair/catalog.ts";
import { locateRepairEngine, repairStatus } from "./repair/engine.ts";
import { collectStatus, renderStatus, type StatusDeps, type StatusReport } from "./status.ts";

export interface DoctorReport {
	readonly status: StatusReport;
	readonly checks: readonly ContractResult[];
	readonly probeError?: string;
	readonly problems: number;
}

/** Read-only diagnostics: actual engine contracts, not membership in a version allowlist. */
export async function collectDoctor(deps: StatusDeps): Promise<DoctorReport> {
	const status = await collectStatus(deps);
	let checks: readonly ContractResult[] = [];
	let probeError: string | undefined;
	if (status.omo && !("error" in status.omo)) {
		try {
			checks = evaluateContract(deps.engineRoot());
		} catch (error) {
			probeError = error instanceof Error ? error.message : String(error);
		}
	}
	return {
		status, checks, ...(probeError ? { probeError } : {}),
		problems: status.problems + checks.filter((check) => !check.ok).length + (probeError ? 1 : 0),
	};
}

const USAGE = "omo-mods doctor [--json] [--offline] [--engine-root PATH]";

/** Available without loading the dashboard or importing the installed engine's runtime. */
export async function doctorCommand(argv: readonly string[], overrides: Partial<StatusDeps> = {}): Promise<number> {
	if (argv.includes("--help") || argv.includes("-h")) {
		process.stdout.write(`${USAGE}\nRead-only local checks of registration, runtime repair state and engine contracts. No installation, model calls or network access.\n`);
		return 0;
	}
	let engineRoot: string | undefined;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--json" || arg === "--offline") continue;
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
			repair: (root) => repairStatus({ engineRoot: root, recipes: RECIPES }),
			...overrides,
		});
		if (argv.includes("--json")) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
		else {
			const failed = report.checks.filter((check) => !check.ok);
			const lines = [
				...renderStatus(report.status),
				`Engine contracts: ${report.checks.length - failed.length}/${report.checks.length} present`,
				...failed.map((check) => `  ! ${check.id} (${[check.feature, ...(check.alsoBreaks ?? [])].join(", ")}): ${check.detail}`),
				...(report.probeError ? [`  ! Engine checks failed: ${report.probeError}`] : []),
				report.problems ? `${report.problems} issue(s) need attention; no files changed.` : "Healthy; no files changed.",
			];
			process.stdout.write(`${lines.join("\n")}\n`);
		}
		return report.problems ? 1 : 0;
	} catch (error) {
		process.stderr.write(`Doctor failed: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}
