import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryArtifactPrompt } from "../src/modules/artifacts/index.ts";
import { handoffAddendum } from "../src/modules/aside/handoff.ts";
import { geminiPrompt } from "../src/modules/gemini/index.ts";
import { plainHandoffTemplate } from "../src/modules/handoff/index.ts";
import { loadProfiles } from "../src/modules/intelligence/profiles.ts";
import { routeRequest } from "../src/modules/tx/index.ts";
import { purpose } from "../src/modules/tx/flow.ts";
import { composeMessage, type TxCatalog, type TxRoute } from "../src/modules/tx/route.ts";

const bytes = Buffer.byteLength;
const sizes: Record<string, number> = {};
const profiles = loadProfiles("/dev/null");
for (const [id, prompt] of profiles) sizes[id] = bytes(prompt);
sizes.artifacts = bytes(temporaryArtifactPrompt(""));
const quote = "> Ask: [the user's original request]";
sizes.handoff = bytes(plainHandoffTemplate(quote)) - bytes(quote);
for (const variant of ["neon", "hydrogen", "carbon"]) {
	sizes[`notes-${variant}`] = bytes(geminiPrompt("", { id: `gemini-4-${variant}` }));
}
sizes.aside = bytes(handoffAddendum({ title: "QA", cwd: "/repo", brief: "Check the form.", recent: "User: No edits." }));

const root = join(import.meta.dir, "../skills");
const catalog: TxCatalog = {
	skills: readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(({ name }) => {
		const source = readFileSync(join(root, name, "SKILL.md"), "utf8");
		const description = /^description:\s*(.+)$/m.exec(source)?.[1];
		if (!description) throw new Error(`Missing skill description: ${name}`);
		return { name, description };
	}).sort((a, b) => a.name.localeCompare(b.name)),
	categories: [{ name: "deep", description: "Trace one mechanism." }],
	connectors: [{ name: "notes", description: "Read notes." }],
};
for (const request of ["Check the form.", "$max-qa Check the form."]) {
	await routeRequest(request, catalog, async prompt => {
		sizes[request.startsWith("$") ? "router-explicit" : "router"] = bytes(prompt);
		return '{"tier":"standard"}';
	});
}
for (const tier of ["quick", "standard", "heavy"] as const) {
	const request = "Check the form.";
	const route: TxRoute = {
		tier, intent: "Verify the form without editing.", via: "model", reason: "",
		skills: [{ name: "max-qa", mode: null }], connectors: ["notes"],
		delegation: tier === "quick" ? [] : [{ part: "Trace submission", category: "deep", parallel: true }],
	};
	sizes[`tx-${tier}`] = bytes(composeMessage(request, route, [], {
		flow: purpose(request), view: "auto", tools: "auto", question: "request_user_input",
	})) - bytes(request);
}
console.log(JSON.stringify(sizes));
console.log(`bytes=${Object.values(sizes).reduce((sum, size) => sum + size, 0)}`);
