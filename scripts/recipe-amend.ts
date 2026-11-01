// Maintainer tool: append reviewed edits to a repair recipe and keep in-place upgrades working.
//
//   node scripts/recipe-amend.ts ENGINE_VERSION ENGINE_ROOT [--new|--check|--from-head|--check --from-postimage] PATCH.json...
//
// PATCH.json is { "files": [{ "path": "...", "edits": [{ "before": "...", "after": "..." }] }] }.
// New files may instead provide { "path": "...", "content": "...", "edits": [] }.
// The engine applies a file's edits in order to the evolving text, so appended edits are matched
// against the file's current postimage. Every file whose postimage differs from the released recipe
// (git HEAD) gets a `superseded` entry: the released postimage plus the appended edits, which is
// exactly what `repair apply` needs to upgrade an installation repaired by the released recipe.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { aiPathBase, tuiPathBase } from "../src/modules/repair/engine.ts";
import type { RepairFile, RepairRecipe } from "../src/modules/repair/types.ts";

type Edit = { before: string; after: string };
type MutableFile = { path: string; beforeSha256: string | null; afterSha256: string; edits: Edit[]; content?: string; superseded?: { afterSha256: string; edits: Edit[] }[] };
type MutableRecipe = Omit<RepairRecipe, "files" | "scope"> & { scope?: RepairRecipe["scope"]; files: MutableFile[] };

const [version, pristineArg, ...rawArgs] = process.argv.slice(2);
const fromPostimage = rawArgs.includes("--from-postimage");
const stdout = rawArgs.includes("--stdout");
const metadataOnly = rawArgs.includes("--metadata-only");
const scopeIndex = rawArgs.indexOf("--scope");
const ownerIndex = rawArgs.indexOf("--omo-version");
const scope = scopeIndex < 0 ? undefined : rawArgs[scopeIndex + 1];
const owner = ownerIndex < 0 ? undefined : rawArgs[ownerIndex + 1];
assert.ok(scopeIndex < 0 || scope === "account-routing" || scope === "account-management", "--scope requires account-routing or account-management");
assert.ok(ownerIndex < 0 || (owner && !owner.startsWith("--")), "--omo-version requires an exact owner version");
const args = rawArgs.filter((arg, index) => !["--from-postimage", "--stdout", "--metadata-only"].includes(arg)
	&& index !== scopeIndex && index !== scopeIndex + (scopeIndex < 0 ? 0 : 1)
	&& index !== ownerIndex && index !== ownerIndex + (ownerIndex < 0 ? 0 : 1));
const newRecipe = args[0] === "--new";
const portFromRecipe = newRecipe && args[1] === "--from-recipe" ? args[2] : undefined;
const check = args[0] === "--check";
const fromHead = check || args[0] === "--from-head";
const patchPaths = newRecipe ? args.slice(portFromRecipe === undefined ? 1 : 3) : fromHead ? args.slice(1) : args;
assert.ok(version && pristineArg && (patchPaths.length || portFromRecipe || metadataOnly), "Usage: node scripts/recipe-amend.ts ENGINE_VERSION ENGINE_ROOT [--new [--from-recipe ENGINE_VERSION] | --check [--from-postimage] | --from-head] [--scope SCOPE] [--omo-version VERSION] [--stdout] PATCH.json...");
assert.ok(!fromPostimage || check, "--from-postimage requires --check and is read-only");
assert.ok(!metadataOnly || (!newRecipe && !patchPaths.length && !portFromRecipe && scope && !owner), "--metadata-only declares existing coverage without changing owner or payload");
const repo = resolve(import.meta.dirname, "..");
const recipePath = join(repo, "src/modules/repair/recipes", `${version}.ts`);
const pristine = resolve(pristineArg);
const TUI_DIR = "node_modules/@earendil-works/pi-tui";
const TUI = "@earendil-works/pi-tui";
const TUI_FORK = "@code-yeongyu/senpi-tui";
const HEADER = '// Senpi-derived repair data; see ../THIRD_PARTY_NOTICES.md and ./PROVENANCE.md.\nimport type { RepairRecipe } from "../types.ts";\n\nexport const recipe = ';
const FOOTER = " as const satisfies RepairRecipe;\n";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
function parse(source: string): MutableRecipe {
	const start = source.indexOf("export const recipe = ");
	const end = source.lastIndexOf(" as const satisfies RepairRecipe;");
	assert.ok(start >= 0 && end > start, "Unrecognized recipe layout");
	return JSON.parse(source.slice(start + "export const recipe = ".length, end));
}
function apply(text: string, edits: readonly Edit[], label: string): string {
	for (const edit of edits) {
		assert.ok(edit.before.length > 0, `Empty edit: ${label}`);
		assert.equal(text.split(edit.before).length, 2, `Edit must match exactly once: ${label}: ${edit.before.slice(0, 80)}`);
		text = text.replace(edit.before, () => edit.after);
	}
	return text;
}
const omoRoot = [resolve(pristine, "../../.."), resolve(pristine, "../../omo-ai")].find((candidate) =>
	existsSync(join(candidate, "package.json")) && JSON.parse(readFileSync(join(candidate, "package.json"), "utf8")).name === "omo-ai");
function sourcePath(path: string): string {
	if (path.startsWith(`${TUI_DIR}/`)) {
		const base = tuiPathBase(pristine);
		assert.ok(base, `pi-tui is neither nested in nor hoisted beside ${pristine}: ${path}`);
		return join(base, path);
	}
	if (path.startsWith("node_modules/")) {
		const base = aiPathBase(pristine);
		assert.ok(base, `pi-ai is neither nested in nor hoisted beside ${pristine}: ${path}`);
		return join(base, path);
	}
	if (!path.startsWith("plugin/")) return join(pristine, path);
	assert.ok(omoRoot, `No pristine omo-ai package owns ${pristine}: ${path}`);
	return join(omoRoot, path);
}
function relocatedChunkPath(path: string, edits: readonly Edit[]): string {
	if (portFromRecipe === undefined || !path.startsWith("dist/bundle/chunks/") || existsSync(sourcePath(path))) return path;
	const directory = path.slice(0, path.lastIndexOf("/"));
	// Bundler names are `<entry>-<HASH>.js`; only the hash moves between builds.
	const prefix = path.slice(directory.length + 1, path.lastIndexOf("-") + 1);
	const ranked = readdirSync(join(pristine, directory))
		.filter((name) => name.startsWith(prefix) && name.endsWith(".js"))
		.map((name) => {
			const candidate = `${directory}/${name}`;
			const text = readFileSync(sourcePath(candidate), "utf8");
			return { path: candidate, matches: edits.filter((edit) => text.includes(edit.before)).length };
		})
		.sort((left, right) => right.matches - left.matches);
	const best = ranked[0];
	assert.ok(best && best.matches > 0 && best.matches > (ranked[1]?.matches ?? 0), `Cannot uniquely relocate bundle chunk: ${path}`);
	console.error(`Relocated ${path} -> ${best.path} (${best.matches} matching edit anchors)`);
	return best.path;
}
function postimage(file: MutableFile, releasedFile?: RepairFile): string {
	const source = sourcePath(file.path);
	if (fromPostimage && releasedFile) {
		const current = readFileSync(source, "utf8");
		if (file.beforeSha256 !== null && sha(current) === file.beforeSha256) return apply(current, file.edits, file.path);
		const appended = file.edits.slice(releasedFile.edits.length);
		if (sha(current) === releasedFile.afterSha256) return apply(current, appended, file.path);
		const prior = releasedFile.superseded?.find((entry) => entry.afterSha256 === sha(current));
		assert.ok(prior, `Installed bytes are not a reviewed postimage: ${file.path}`);
		const normalized = apply(current, prior.edits, `${file.path} (prior postimage)`);
		assert.equal(sha(normalized), releasedFile.afterSha256, `Prior postimage does not reach the released postimage: ${file.path}`);
		return apply(normalized, appended, file.path);
	}
	if (file.beforeSha256 === null) {
		assert.ok(!existsSync(source) && typeof file.content === "string", `Content contract: ${file.path}`);
		return file.content;
	}
	const original = readFileSync(source, "utf8");
	assert.equal(sha(original), file.beforeSha256, `Pristine preimage mismatch: ${file.path}`);
	return apply(original, file.edits, file.path);
}

const releasedSource = newRecipe ? undefined : execFileSync("git", ["show", `HEAD:src/modules/repair/recipes/${version}.ts`], { cwd: repo, encoding: "utf8" });
if (newRecipe) {
	assert.ok(stdout || !existsSync(recipePath), `Recipe already exists: ${recipePath}`);
	assert.equal(JSON.parse(readFileSync(join(pristine, "package.json"), "utf8")).version, version, "Pristine engine version mismatch");
}
const current: MutableRecipe = newRecipe
	? {
		engineVersion: version,
		aiVersion: JSON.parse(readFileSync(sourcePath("node_modules/@earendil-works/pi-ai/package.json"), "utf8")).version,
		files: [],
	}
	: parse(fromHead ? releasedSource! : readFileSync(recipePath, "utf8"));
assert.equal(current.engineVersion, version);
if (scope === "account-routing" || scope === "account-management") current.scope = scope;
if (portFromRecipe && !current.scope) current.scope = parse(readFileSync(join(repo, "src/modules/repair/recipes", `${portFromRecipe}.ts`), "utf8")).scope;
assert.ok(current.scope === "account-routing" || current.scope === "account-management", "Declare reviewed recipe coverage with --scope");
if (owner) {
	assert.ok(omoRoot && JSON.parse(readFileSync(join(omoRoot, "package.json"), "utf8")).version === owner, "Owner version does not match the supplied installation");
	current.omoVersion = owner;
}
if (metadataOnly) {
	// Coverage migration preserves every previously reviewed hash, edit and upgrade preimage.
	const result = `${HEADER}${JSON.stringify(current, null, 2)}${FOOTER}`;
	if (stdout) process.stdout.write(result);
	else writeFileSync(recipePath, result);
	process.exit(0);
}
const released = newRecipe ? { files: [] as MutableFile[] } : parse(releasedSource!);
const addedPrior = new Map<string, { afterSha256: string; editsBefore: number }[]>();
const recipePatches = portFromRecipe === undefined ? [] : [{
	files: parse(readFileSync(join(repo, "src/modules/repair/recipes", `${portFromRecipe}.ts`), "utf8")).files
		.map(({ path, edits, content }) => ({ path, edits: [...edits], ...(content === undefined ? {} : { content }) })),
}];

for (const patch of [...recipePatches, ...patchPaths.map((patchPath) =>
	JSON.parse(readFileSync(patchPath, "utf8")) as { files: { path: string; edits: Edit[]; content?: string }[] })]) {
	for (const originalChange of patch.files) {
		const change = { ...originalChange, path: relocatedChunkPath(originalChange.path, originalChange.edits) };
		let file = current.files.find((entry) => entry.path === change.path);
		if (!newRecipe && file && file.beforeSha256 !== null && file.edits.length && !released.files.some((entry) => entry.path === change.path)) {
			const previous = addedPrior.get(change.path) ?? [];
			const afterSha256 = sha(postimage(file));
			if (!previous.some((entry) => entry.afterSha256 === afterSha256)) previous.push({ afterSha256, editsBefore: file.edits.length });
			addedPrior.set(change.path, previous);
		}
		if (!file) {
			const source = sourcePath(change.path);
			if (!existsSync(source)) {
				assert.ok(newRecipe && typeof change.content === "string" && change.edits.length === 0, `Missing source requires new-file content: ${change.path}`);
				current.files.push({ path: change.path, beforeSha256: null, afterSha256: "", edits: [], content: change.content });
				continue;
			}
			assert.equal(change.content, undefined, `Content is only valid when adding a new file: ${change.path}`);
			const original = readFileSync(source, "utf8");
			file = { path: change.path, beforeSha256: sha(original), afterSha256: "", edits: [] };
			current.files.push(file);
		}
		assert.equal(change.content, undefined, `Content is only valid when adding a new file: ${file.path}`);
		if (file.beforeSha256 === null) file.content = apply(file.content!, change.edits, `${file.path} (content)`);
		else file.edits.push(...change.edits);
	}
}

if (current.files.some((file) => file.path.startsWith("plugin/"))) {
	current.omoVersion = JSON.parse(readFileSync(join(omoRoot!, "package.json"), "utf8")).version;
}
if (current.files.some((file) => file.path.startsWith(`${TUI_DIR}/`))) {
	const base = tuiPathBase(pristine);
	assert.ok(base, `pi-tui is neither nested in nor hoisted beside ${pristine}`);
	const packageJson = JSON.parse(readFileSync(join(base, TUI_DIR, "package.json"), "utf8"));
	assert.ok([TUI, TUI_FORK].includes(packageJson.name), `Unexpected pi-tui package: ${packageJson.name}`);
	assert.equal(typeof packageJson.version, "string", "pi-tui package has no exact version");
	current.tuiVersion = packageJson.version;
}
for (const file of current.files) {
	const before = released.files.find((entry: RepairFile) => entry.path === file.path);
	const text = postimage(file, before);
	file.afterSha256 = sha(text);
	if (newRecipe) continue;
	if (!before) {
		const priors = addedPrior.get(file.path) ?? [];
		if (priors.length) {
			file.superseded = priors.map((prior) => {
				const upgrade = file.edits.slice(prior.editsBefore);
				assert.equal(sha(apply(postimage({ ...file, edits: file.edits.slice(0, prior.editsBefore) }), upgrade, `${file.path} (upgrade)`)), file.afterSha256,
					`Upgrade does not reach the new postimage: ${file.path}`);
				return { afterSha256: prior.afterSha256, edits: upgrade };
			});
		}
		continue;
	}
	if (before.afterSha256 === file.afterSha256) {
		file.superseded = before.superseded?.map((entry) => ({ afterSha256: entry.afterSha256, edits: [...entry.edits] }));
		continue;
	}
	let upgrade: Edit[];
	if (file.beforeSha256 === null) {
		upgrade = [{ before: before.content!, after: file.content! }];
	} else {
		const prefix = before.edits.length;
		assert.ok(prefix <= file.edits.length && before.edits.every((edit, i) => edit.before === file.edits[i]!.before && edit.after === file.edits[i]!.after),
			`Released edits must stay a prefix so installations can upgrade in place: ${file.path}`);
		upgrade = file.edits.slice(prefix);
	}
	const releasedText = postimage({ ...file, edits: [...before.edits], ...(before.content === undefined ? {} : { content: before.content }) } as MutableFile, before);
	assert.equal(sha(releasedText), before.afterSha256, `Released postimage mismatch: ${file.path}`);
	assert.equal(sha(apply(releasedText, upgrade, `${file.path} (upgrade)`)), file.afterSha256, `Upgrade does not reach the new postimage: ${file.path}`);
	file.superseded = [
		...(before.superseded ?? []).map((entry) => ({ afterSha256: entry.afterSha256, edits: [...entry.edits, ...upgrade] })),
		{ afterSha256: before.afterSha256, edits: upgrade },
	];
}

const result = `${HEADER}${JSON.stringify(current, null, 2)}${FOOTER}`;
if (stdout) {
	process.stdout.write(result);
	process.exit(0);
}
if (check) {
	const existingSource = readFileSync(recipePath, "utf8");
	const existing = parse(existingSource);
	if (sha(JSON.stringify(existing)) !== sha(JSON.stringify(current))) {
		for (const file of current.files) {
			const actual = existing.files.find((entry) => entry.path === file.path);
			if (JSON.stringify(actual) !== JSON.stringify(file)) {
				const base = released.files.find((entry) => entry.path === file.path);
				console.error(`${version} differs: ${file.path}; after ${actual?.afterSha256?.slice(0, 12)} vs ${file.afterSha256.slice(0, 12)}; HEAD after ${base?.afterSha256.slice(0, 12)}; superseded ${actual?.superseded?.length ?? 0} vs ${file.superseded?.length ?? 0}; edits ${actual?.edits?.length ?? 0} vs ${file.edits.length}`);
			}
		}
		assert.equal(sha(JSON.stringify(existing)), sha(JSON.stringify(current)), `Recipe ${version} differs from HEAD plus the supplied patches`);
	}
} else {
	writeFileSync(recipePath, result);
}
for (const file of current.files) {
	console.log(`${version} ${file.path}: ${file.beforeSha256 ?? "absent"} -> ${file.afterSha256}`);
	if (file.superseded) console.log(`${version} ${file.path} superseded: ${file.superseded[0]!.afterSha256} -> ${file.afterSha256}`);
}
console.log(`${version}: ${current.files.length} files ${check ? "verified" : "written"}`);
