import type { ActionContext, HubSection } from "../../hub/hub.ts";
import { changeModules, readModulesConfig, writeModulesConfig } from "../../shared/modules-config.ts";
import { readSetupState, type SetupState } from "./state.ts";

export interface ConsoleDeps {
	agentDir: string;
	dataDir: string;
	home: string;
	moduleInfo: () => readonly { id: string; description: string }[];
	exportSetup?: (o: { withCredentials: boolean }) => Promise<{ filename: string; data: Buffer; files: string[] }>;
	importSetup?: (data: Buffer, o: { dryRun: boolean; withCredentials: boolean }) => Promise<{ actions: string[]; applied: boolean }>;
}

export function consoleSection(deps: ConsoleDeps): HubSection {
	const state = async (): Promise<SetupState> => readSetupState({ agentDir: deps.agentDir, home: deps.home, dataDir: deps.dataDir, moduleInfo: deps.moduleInfo() });

	return {
		id: "setup",
		title: "Setup",
		maxBody: 64 * 1024 * 1024,
		state,
		async action(name: string, body: Record<string, unknown>, context?: ActionContext): Promise<unknown> {
			const local = context?.remote === false;
			switch (name) {
				case "modules": {
					const words = Array.isArray(body.words) ? body.words.filter((w): w is string => typeof w === "string") : [];
					const ids = deps.moduleInfo().map((m) => m.id);
					const backup = writeModulesConfig(deps.dataDir, changeModules(readModulesConfig(deps.dataDir), words, ids));
					return { state: await state(), note: `Reload OmO (/mods reload) to apply${backup ? `; the broken modules.json was kept as ${backup}` : ""}` };
				}
				case "export-setup": {
					const withCredentials = body.withCredentials === true;
					if (withCredentials && !local) throw new Error("Credentials are only exported on this Mac (localhost)");
					if (!deps.exportSetup) throw new Error("setup export is not available");
					const result = await deps.exportSetup({ withCredentials });
					return { filename: result.filename, base64: result.data.toString("base64"), bytes: result.data.length, files: result.files };
				}
				case "import-setup": {
					if (!local) throw new Error("Setup import is only allowed on this Mac (localhost)");
					if (!deps.importSetup) throw new Error("setup import is not available");
					if (typeof body.base64 !== "string" || body.base64 === "") throw new Error("base64 is required");
					return deps.importSetup(Buffer.from(body.base64, "base64"), { dryRun: body.dryRun === true, withCredentials: body.withCredentials === true });
				}
				default:
					throw new Error(`unknown action ${name}`);
			}
		},
	};
}
