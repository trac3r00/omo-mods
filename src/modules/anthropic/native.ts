import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Model, StreamFunction } from "@earendil-works/pi-ai";
import { engineEntryCandidates } from "../../shared/engine.ts";
import { enrichAnthropicCatalog } from "./catalog.ts";

type AnthropicProviderModule = {
	anthropicProvider: () => { getModels: () => Model<"anthropic-messages">[] };
	streamAnthropic?: StreamFunction<"anthropic-messages">;
	streamSimpleAnthropic: StreamFunction<"anthropic-messages">;
};

export type NativeAnthropic = {
	catalog: readonly Model<"anthropic-messages">[];
	stream?: StreamFunction<"anthropic-messages">;
	streamSimple: StreamFunction<"anthropic-messages">;
};

export async function loadNativeEventStreamFactory(): Promise<typeof import("@earendil-works/pi-ai")["createAssistantMessageEventStream"]> {
	const entry = activeEngineEntry() ?? engineEntryCandidates().find((candidate) => existsSync(candidate));
	if (!entry) throw new Error("could not find the OmO engine");
	const require = createRequire(join(dirname(dirname(entry)), "package.json"));
	const root = (require.resolve.paths("@earendil-works/pi-ai") ?? [])
		.map((base) => join(base, "@earendil-works", "pi-ai"))
		.find((candidate) => existsSync(join(candidate, "dist", "utils", "event-stream.js")));
	if (!root) throw new Error("could not find native event stream");
	const module: Pick<typeof import("@earendil-works/pi-ai"), "createAssistantMessageEventStream"> = await import(pathToFileURL(join(root, "dist", "utils", "event-stream.js")).href);
	return module.createAssistantMessageEventStream;
}

export type NativeAnthropicLoader = () => Promise<AnthropicProviderModule>;

function activeEngineEntry(): string | undefined {
	const rootArg = process.argv.find((arg) => arg.startsWith("--engine-root="));
	const rootIndex = process.argv.indexOf("--engine-root");
	const root = process.env.OMO_MODS_ENGINE_ROOT ?? rootArg?.slice("--engine-root=".length) ?? (rootIndex >= 0 ? process.argv[rootIndex + 1] : undefined);
	if (root) {
		const entry = join(root, "dist", "index.js");
		if (existsSync(entry)) return entry;
	}
	const argvEntry = process.argv[1];
	if (argvEntry && existsSync(argvEntry)) {
		let dir = dirname(argvEntry);
		for (let i = 0; i < 12; i++) {
			if (existsSync(join(dir, "package.json"))) {
				try {
					const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: string };
					if (manifest.name === "@code-yeongyu/senpi") {
						const entry = join(dir, "dist", "index.js");
						if (existsSync(entry)) return entry;
					}
				} catch {
					// Not the active engine manifest.
				}
			}
			const parent = dirname(dir);
			if (parent === dir) break;
			dir = parent;
		}
	}
	return undefined;
}

export function createNativeAnthropicLoader(engineEntry?: string): NativeAnthropicLoader {
	const selectedEntry = engineEntry ?? activeEngineEntry() ?? engineEntryCandidates().find((candidate) => existsSync(candidate));
	if (!selectedEntry) throw new Error("could not find the OmO engine (@code-yeongyu/senpi) next to the omo command");
	const engineRoot = dirname(dirname(selectedEntry));
	const engineRequire = createRequire(join(engineRoot, "package.json"));
	const packageRoot = (engineRequire.resolve.paths("@earendil-works/pi-ai") ?? [])
		.map((base) => join(base, "@earendil-works", "pi-ai"))
		.find((root) => existsSync(join(root, "dist", "providers", "anthropic.js")));
	if (!packageRoot) throw new Error("could not find the installed OmO Anthropic provider");
	const providerPath = join(packageRoot, "dist", "providers", "anthropic.js");
	return async () => {
		const provider = await import(pathToFileURL(providerPath).href) as AnthropicProviderModule;
		const { getAnthropicCompat } = await import(pathToFileURL(join(packageRoot, "dist", "utils", "prompt-cache-ttl.js")).href) as {
			getAnthropicCompat: (model: Model<"anthropic-messages">) => { supportsToolReferences: boolean };
		};
		return {
			...provider,
			anthropicProvider: () => ({
				getModels: () => provider.anthropicProvider().getModels().map((model) => ({
					...model,
					compat: { ...model.compat, supportsToolReferences: getAnthropicCompat(model).supportsToolReferences },
				})),
			}),
		};
	};
}

async function loadWith(loader: NativeAnthropicLoader): Promise<NativeAnthropic> {
	const module = await loader();
	return {
		catalog: enrichAnthropicCatalog(module.anthropicProvider().getModels()),
		...(module.streamAnthropic ? { stream: module.streamAnthropic } : {}),
		streamSimple: module.streamSimpleAnthropic,
	};
}

let loading: Promise<NativeAnthropic> | undefined;

export function loadNativeAnthropic(): Promise<NativeAnthropic> {
	loading ??= loadWith(createNativeAnthropicLoader());
	loading.catch(() => (loading = undefined));
	return loading;
}

/** Loads through an injected module loader without sharing the production cache. */
export function loadNativeAnthropicWith(loader: NativeAnthropicLoader): Promise<NativeAnthropic> {
	return loadWith(loader);
}
