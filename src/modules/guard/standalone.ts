import { execFile } from "node:child_process";
import { stat, open } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";
import { health } from "../../shared/health.ts";
import type { StandaloneOmo } from "../../shared/paths.ts";
import type { EngineVersions } from "./seams.ts";
import { CONTRACT, type ContractItem, type ContractResult } from "./contract.ts";

const run = promisify(execFile);

export const STANDALONE_REPAIR = "Not applicable: this OmO is one compiled binary, which runtime repairs and engine hotfixes cannot change.";

/** Minifying keeps property names and strings but not parameters or local names, so these are what a compiled engine can be checked for. */
const NEEDLES: Readonly<Record<string, string>> = {
	"seam:no-turn-retry": '"senpi:no-turn-retry:"',
	"seam:message-end-replace": ".emitMessageEnd(",
	"seam:credential-pool-loader": ".loadCredentialPool(",
	"seam:rotation-slot-listing": "listRotationSlots",
	"seam:slot-health-writes": ".mutateSlotState(",
	"seam:deliver-as": "deliverAs",
	"seam:registry-stream-simple": ".streamSimple(",
	"seam:fallback-chains": ".getRawFallbackChains(",
	"seam:session-branch": ".getBranch(",
	"ctx:effectiveServiceTier": "effectiveServiceTier",
	"export:RpcClient": "RpcClient",
	"export:SessionManager": "SessionManager",
	"export:SettingsManager": "SettingsManager",
	"export:prompt-presets": "buildDynamicSystemPrompt",
	"export:matchesKey": "matchesKey",
	"registry:getAuth": ".getAuth(",
	"registry:prepareRequest": ".prepareRequest(",
};

function needleOf({ id, kind }: ContractItem): string | undefined {
	const name = id.slice(id.indexOf(":") + 1);
	return NEEDLES[id] ?? (kind === "event" ? `"${name}"` : kind === "ctx" ? `${name}(` : undefined);
}

const CHECKS: ReadonlyArray<{ item: ContractItem; needle: string }> = CONTRACT.flatMap((item) => {
	const needle = needleOf(item);
	return needle ? [{ item, needle }] : [];
});

const CHUNK = 8 * 1024 * 1024;
const OVERLAP = 128;

/** Which of `needles` the file lacks. Read in chunks: the binary is over 200 MB and a session may be starting. */
async function missingFrom(path: string, needles: readonly string[]): Promise<Set<string>> {
	const missing = new Set(needles);
	const file = await open(path);
	try {
		const buffer = Buffer.allocUnsafe(OVERLAP + CHUNK);
		let kept = 0;
		for (let position = 0; missing.size > 0;) {
			const { bytesRead } = await file.read(buffer, kept, CHUNK, position);
			if (bytesRead === 0) break;
			const text = buffer.subarray(0, kept + bytesRead);
			for (const needle of missing) if (text.includes(needle)) missing.delete(needle);
			position += bytesRead;
			kept = Math.min(OVERLAP, text.length);
			text.copy(buffer, 0, text.length - kept);
		}
	} finally {
		await file.close();
	}
	return missing;
}

const omoBinary = (omo: Pick<StandaloneOmo, "root">): string => join(omo.root, process.platform === "win32" ? "omo.exe" : "omo");

/** The contract items a compiled OmO can be checked for, by the names left in its binary. */
export async function probeStandalone(omo: Pick<StandaloneOmo, "root">): Promise<ContractResult[]> {
	const missing = await missingFrom(omoBinary(omo), CHECKS.map(({ needle }) => needle));
	return CHECKS.map(({ item, needle }) => ({ ...item, ok: !missing.has(needle), detail: missing.has(needle) ? `${needle} is not in the omo binary` : "present" }));
}

/** probeStandalone, read once per installed binary and kept in `dataDir`. */
export async function standaloneContract(omo: StandaloneOmo, dataDir: string): Promise<ContractResult[]> {
	const path = join(dataDir, "guard-standalone.json");
	const { size, mtimeMs } = await stat(omoBinary(omo));
	const stamp = JSON.stringify([omo.version, size, mtimeMs, CHECKS.map(({ needle }) => needle)]);
	const saved = readJson<unknown>(path, undefined);
	if (isRecord(saved) && saved.stamp === stamp && Array.isArray(saved.missing)) {
		const missing = new Map(saved.missing.filter(isRecord).map(({ id, detail }) => [id, String(detail)]));
		return CHECKS.map(({ item }) => ({ ...item, ok: !missing.has(item.id), detail: missing.get(item.id) ?? "present" }));
	}
	const results = await probeStandalone(omo);
	writeJsonAtomic(path, { stamp, missing: results.filter(({ ok }) => !ok).map(({ id, detail }) => ({ id, detail })) });
	return results;
}

/** Asking the binary for its engine starts it, so a session that has nothing to report skips that. */
export async function standaloneVersions(omo: StandaloneOmo, failing: boolean): Promise<EngineVersions> {
	return { senpi: (failing ? await standaloneEngineVersion(omo) : undefined) ?? omo.version, omo: omo.version };
}

/** The engine build inside a standalone OmO, which only the binary itself says; undefined when it cannot run or names none. */
export async function standaloneEngineVersion(omo: Pick<StandaloneOmo, "command">): Promise<string | undefined> {
	const { BUN_BE_BUN: _asBun, ...env } = process.env;
	const answer = await run(omo.command, ["--version"], { timeout: 15_000, env }).then(({ stdout }) => stdout, (error: unknown) => {
		health.recordError("standalone OmO version", error);
		return "";
	});
	return /\bsenpi (\d[\w.-]*)/.exec(answer)?.[1];
}
