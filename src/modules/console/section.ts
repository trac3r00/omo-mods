import type { ActionContext, HubSection } from "../../hub/hub.ts";
import { changeModules, readModulesConfig, writeModulesConfig } from "../../shared/modules-config.ts";
import { readSetupState, type SetupState } from "./state.ts";
import { saveAnthropicProvider } from "../anthropic/store.ts";
import { loadNativeAnthropic } from "../anthropic/native.ts";

export interface RemoteControl {
	status(): Promise<string>;
	on(): Promise<string>;
	off(): Promise<string>;
}

export interface ConsoleDeps {
	agentDir: string;
	dataDir: string;
	home: string;
	moduleInfo: () => readonly { id: string; description: string }[];
	remote?: () => RemoteControl | undefined;
	exportSetup?: (o: { withCredentials: boolean }) => Promise<{ filename: string; data: Buffer; files: string[] }>;
	importSetup?: (data: Buffer, o: { dryRun: boolean; withCredentials: boolean }) => Promise<{ actions: string[]; applied: boolean }>;
	loadAnthropic?: typeof loadNativeAnthropic;
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function consoleSection(deps: ConsoleDeps): HubSection {
	const state = async (): Promise<SetupState> => {
		const control = deps.remote?.();
		let remoteText = "";
		if (control) {
			try {
				remoteText = await control.status();
			} catch (error) {
				remoteText = message(error);
			}
		}
		let anthropicCatalog: Awaited<ReturnType<NonNullable<ConsoleDeps["loadAnthropic"]>>>["catalog"] | undefined;
		let anthropicLoadError: string | undefined;
		try {
			anthropicCatalog = (await (deps.loadAnthropic ?? loadNativeAnthropic)()).catalog;
		} catch (error) {
			anthropicLoadError = `Anthropic catalog: ${message(error)}`;
		}
		const result = readSetupState({ agentDir: deps.agentDir, home: deps.home, dataDir: deps.dataDir, moduleInfo: deps.moduleInfo(), remoteText, remoteAvailable: control !== undefined, anthropicCatalog });
		if (anthropicLoadError) result.errors.push(anthropicLoadError);
		return result;
	};

	return {
		id: "setup",
		title: "Setup",
		maxBody: 64 * 1024 * 1024,
		state,
		async action(name: string, body: Record<string, unknown>, context?: ActionContext): Promise<unknown> {
			const local = context?.remote === false;
			switch (name) {
				case "anthropic-save": {
					if (!local) throw new Error("Anthropic setup is only allowed on this Mac (localhost)");
					const native = await (deps.loadAnthropic ?? loadNativeAnthropic)();
					const policy = saveAnthropicProvider(deps.agentDir, body, native.catalog);
					const selector = `${policy.id}/${policy.models[0] ?? ""}`;
					return { state: await state(), selector, note: "Reload OmO (/mods reload) to apply, then choose a configured model." };
				}
				case "modules": {
					const words = Array.isArray(body.words) ? body.words.filter((w): w is string => typeof w === "string") : [];
					const ids = deps.moduleInfo().map((m) => m.id);
					writeModulesConfig(deps.dataDir, changeModules(readModulesConfig(deps.dataDir), words, ids));
					return { state: await state(), note: "Reload OmO (/mods reload) to apply" };
				}
				case "remote": {
					const control = deps.remote?.();
					if (!control) throw new Error("remote access is not available");
					const op = body.op;
					if (op === "status") return { text: await control.status() };
					if (op !== "on" && op !== "off") throw new Error("op must be on, off or status");
					if (!local) throw new Error("Turn the tailnet console on or off from this Mac");
					return { text: await (op === "on" ? control.on() : control.off()) };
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
