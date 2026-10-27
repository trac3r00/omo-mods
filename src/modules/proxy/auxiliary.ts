import type { ExtensionContext } from "@code-yeongyu/senpi";

type Runtime = ExtensionContext["modelRegistry"]["modelRuntime"];
const installed = new WeakSet<Runtime>();

/** Native compaction uses stream; normal agent turns use streamSimple. */
export function installGoAuxiliaryPolicy(runtime: Runtime): void {
	if (installed.has(runtime)) return;
	const original = runtime.stream.bind(runtime);
	runtime.stream = (model, context, options) => {
		if (model.provider !== "opencode-go" || model.api !== "openai-completions" ||
			!model.baseUrl.startsWith("http://127.0.0.1:") || !options) return original(model, context, options);
		return original(model, context, Object.assign({}, options, {
			headers: { ...options?.headers, "x-omo-go-timeout-profile": "auxiliary" },
		}));
	};
	installed.add(runtime);
}
