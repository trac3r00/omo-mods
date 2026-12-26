/** Copies OMO's project memory into Claude Code's auto memory folder, next to whatever Claude wrote there itself. */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { memoryDir, writeAtomically } from "./claude.ts";
import { isRecord, parseJson } from "./json.ts";
import { withLock } from "./lock.ts";
import { canonical, omoHome } from "./omo.ts";

const BEGIN = "<!-- omo-memory:begin -->";
const END = "<!-- omo-memory:end -->";
const MANIFEST = ".copied.json";
/** Claude Code loads 200 lines or 25 KB of MEMORY.md; the copied index takes at most half and leaves the rest to Claude. */
const MAX_LINES = 100;
const MAX_BYTES = 12 * 1024;
const FOLDER_ORDER = ["system", "people", "notes", "reference", "skills"];

interface Note {
	name: string;
	content: string;
	description: string;
	modifiedMs: number;
}

export interface MemoryResult {
	notes: number;
	/** Files in Claude that this tool did not write, or that were edited since, and therefore kept. */
	keptEdits: string[];
	dir: string;
}

const digest = (content: string): string => createHash("sha256").update(content).digest("hex");

function omoMemory(cwd: string, env: NodeJS.ProcessEnv): string | undefined {
	const agents = join(env.OMO_MEMORY_HOME || join(omoHome(env), "memory"), "agents");
	if (!existsSync(agents)) return undefined;
	const suffix = `-${digest(canonical(cwd)).slice(0, 8)}`;
	const agent = readdirSync(agents).find((name) => name.endsWith(suffix));
	const repo = agent && join(agents, agent, "repo");
	return repo && existsSync(repo) ? repo : undefined;
}

function markdownFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name.startsWith(".")) return [];
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return markdownFiles(path);
		return entry.isFile() && entry.name.endsWith(".md") ? [path] : [];
	});
}

function frontmatter(content: string, key: string): string | undefined {
	const block = /^---\n([\s\S]*?)\n---/.exec(content)?.[1];
	const value = block?.split("\n").find((line) => line.startsWith(`${key}:`))?.slice(key.length + 1).trim();
	return value?.replace(/^["']|["']$/g, "") || undefined;
}

function readNotes(repo: string): Note[] {
	const rank = (name: string): number => {
		const index = FOLDER_ORDER.indexOf(name.split("/")[0] ?? "");
		return index < 0 ? FOLDER_ORDER.length : index;
	};
	return markdownFiles(repo)
		.map((path) => {
			const content = readFileSync(path, "utf8");
			const name = relative(repo, path).replaceAll("\\", "/");
			return { name, content, description: frontmatter(content, "description") ?? "", modifiedMs: statSync(path).mtimeMs };
		})
		.filter((note) => {
			const expires = Date.parse(frontmatter(note.content, "expires") ?? "");
			return Number.isNaN(expires) || expires > Date.now();
		})
		.sort((a, b) => rank(a.name) - rank(b.name) || b.modifiedMs - a.modifiedMs);
}

function indexLine(note: Note): string {
	const summary = note.description.length > 160 ? `${note.description.slice(0, 157)}...` : note.description;
	return `- [${note.name.replace(/\.md$/, "")}](omo/${note.name})${summary ? `: ${summary}` : ""}`;
}

function indexBlock(notes: Note[]): string {
	const head = [BEGIN, "## From OMO", "Copied from OMO's memory for this project and refreshed at session start. Write new notes outside `omo/`."];
	const lines: string[] = [];
	let bytes = Buffer.byteLength(head.join("\n"));
	for (const note of notes) {
		const line = indexLine(note);
		bytes += Buffer.byteLength(line) + 1;
		if (lines.length >= MAX_LINES || bytes > MAX_BYTES) break;
		lines.push(line);
	}
	const rest = notes.length - lines.length;
	return [...head, ...lines, ...(rest > 0 ? [`- ${rest} more notes are listed in [omo/INDEX.md](omo/INDEX.md)`] : []), END].join("\n");
}

function withoutBlock(index: string): string {
	const start = index.indexOf(BEGIN);
	const end = index.indexOf(END);
	if (start < 0 || end < start) return index;
	return `${index.slice(0, start).trimEnd()}\n${index.slice(end + END.length).trimStart()}`.trim();
}

function readManifest(dir: string): Record<string, string> {
	const path = join(dir, MANIFEST);
	const files = existsSync(path) ? parseJson(readFileSync(path, "utf8"))?.files : undefined;
	return isRecord(files) ? Object.fromEntries(Object.entries(files).map(([name, hash]) => [name, String(hash)])) : {};
}

function wasEdited(path: string, copied: string | undefined): boolean {
	return existsSync(path) && digest(readFileSync(path, "utf8")) !== copied;
}

/** Our copies live in a real folder inside Claude's memory. A link there leads to someone else's files. */
function isPlain(memory: string, path: string): boolean {
	for (let current = path; current !== memory; current = dirname(current)) {
		if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
	}
	return true;
}

function isInside(path: string, folder: string): boolean {
	const real = canonical(path);
	return real === folder || real.startsWith(folder + sep);
}

/** `into` is the folder whose Claude memory receives the notes, when the project moved. */
export function syncMemory(cwd: string, env = process.env, into = cwd, waitMs?: number): MemoryResult | undefined {
	const repo = omoMemory(cwd, env);
	if (!repo) return undefined;
	const memory = memoryDir(into, env);
	for (const target of [memory, join(memory, "MEMORY.md")]) {
		if ([omoHome(env), repo].some((omo) => isInside(target, canonical(omo)))) throw new Error(`${target} leads into OMO's own files, so no memory was copied`);
	}
	return withLock(join(memory, ".claude-mods.lock"), () => copyNotes(repo, memory), waitMs);
}

function copyNotes(repo: string, memory: string): MemoryResult | undefined {
	const dir = join(memory, "omo");
	if (!isPlain(memory, dir)) throw new Error(`${dir} is a link, so no memory was copied`);
	const notes = readNotes(repo);
	if (notes.length === 0) {
		takeOut(memory);
		return undefined;
	}
	const previous = readManifest(dir);
	const files: Record<string, string> = {};
	const keptEdits: string[] = [];
	const copies = [...notes.map(({ name, content }) => ({ name, content })), { name: "INDEX.md", content: `${notes.map(indexLine).join("\n").replaceAll("](omo/", "](")}\n` }];
	for (const { name, content } of copies) {
		const path = join(dir, name);
		const current = existsSync(path) ? digest(readFileSync(path, "utf8")) : undefined;
		if (!isPlain(memory, path) || (current !== undefined && current !== previous[name])) {
			keptEdits.push(name);
			continue;
		}
		files[name] = digest(content);
		if (current !== files[name]) writeAtomically(path, content);
	}
	for (const [name, hash] of Object.entries(previous)) {
		const path = join(dir, name);
		const gone = files[name] === undefined && !keptEdits.includes(name);
		if (gone && isPlain(memory, path) && !wasEdited(path, hash)) rmSync(path, { force: true });
	}
	writeAtomically(join(dir, MANIFEST), JSON.stringify({ from: repo, files }));

	const indexPath = join(memory, "MEMORY.md");
	const index = existsSync(indexPath) ? readFileSync(indexPath, "utf8") : "";
	const own = withoutBlock(index).trimEnd();
	const next = `${own ? `${own}\n\n` : ""}${indexBlock(notes)}\n`;
	if (next !== index) writeAtomically(indexPath, next);
	return { notes: notes.length, keptEdits, dir };
}

function removeUnchanged(dir: string, root: string, copied: Record<string, string>): void {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) removeUnchanged(path, root, copied);
		else if (!entry.isFile()) continue;
		else if (path === join(root, MANIFEST) || !wasEdited(path, copied[relative(root, path).replaceAll("\\", "/")])) rmSync(path);
	}
	if (readdirSync(dir).length === 0) rmdirSync(dir);
}

function takeOut(memory: string): boolean {
	const dir = join(memory, "omo");
	if (!isPlain(memory, dir) || !existsSync(join(dir, MANIFEST))) return false;
	removeUnchanged(dir, dir, readManifest(dir));
	const indexPath = join(memory, "MEMORY.md");
	const index = existsSync(indexPath) ? readFileSync(indexPath, "utf8") : "";
	if (!index.includes(BEGIN)) return true;
	const own = withoutBlock(index).trimEnd();
	if (own) writeAtomically(indexPath, `${own}\n`);
	else rmSync(indexPath);
	return true;
}

/** Takes out the copied notes. A note edited or added in Claude stays. */
export function removeMemory(memory: string): boolean {
	if (!existsSync(join(memory, "omo"))) return false;
	return withLock(join(memory, ".claude-mods.lock"), () => takeOut(memory));
}
