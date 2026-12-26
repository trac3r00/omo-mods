import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";

import { shellParts, type Word } from "./shell-words.ts";

/** One state to judge before a command runs: the direction arguments that select it, and the folder they apply to. */
export interface PublishCheck { readonly folder: string; readonly state: readonly string[] }
/** Where a command runs. `moved` and `created` are the branches an earlier command switched to or made in `repo`. */
interface Place { readonly folder: string; readonly repo?: string; readonly moved?: string | undefined; readonly created?: string | undefined }

const VALUED = /^(?:-C|-c|-R|--(?:git-dir|work-tree|namespace|super-prefix|config-env|attr-source|repo))$/;
const RUNS_TEXT = /(?:^|[\s;&|(\\/"'])(?:(?:ba|z|da|k|fi)?sh|pwsh|powershell|cmd|eval|iex|invoke-expression|xargs|source)(?:\.exe)?(?=$|[\s;&|)"'])/i;
const PRINTS = /^(?:echo|printf|write-(?:host|output))$/;
const SEARCHES = /^(?:gh|e?grep|rg)$/;
const RECORDS = /^(?:commit|tag|notes|log|grep|merge)$/;
const ASSIGNS = /^\w+=/;

const programOf = (word: string): string => (word.split(/[\\/]/).at(-1) ?? "").replace(/\.exe$/i, "").toLowerCase();

function subcommand(words: readonly string[]): { name: string; flags: readonly string[]; args: readonly string[] } {
	let at = 0;
	while (words[at]?.startsWith("-")) at += VALUED.test(words[at] ?? "") ? 2 : 1;
	return { name: words[at] ?? "", flags: words.slice(0, at), args: words.slice(at + 1) };
}

const named = (refs: readonly string[]): string[][] => refs.some((ref) => /[$`("']/.test(ref)) ? [["--committed"]] : refs.map((ref) => ["--ref", ref]);
const current = ({ moved }: Place): string[][] => moved ? named([moved]) : [["--committed"]];

/** A folder above or below the one that switched may be the same repository; any other is judged by its own HEAD. */
function placeIn(folder: string, place: Place): Place {
	const { repo } = place;
	const within = (inner: string, outer: string): boolean => inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : `${outer}${sep}`);
	return repo !== undefined && (within(folder, repo) || within(repo, folder)) ? { ...place, folder } : { folder };
}

/** What `git push` sends; empty when it only deletes. */
function pushed(args: readonly string[], place: Place): string[][] {
	if (args.includes("--mirror")) return [["--mirror"]];
	if (args.includes("--delete") || args.includes("-d")) return [];
	const groups = [...(args.includes("--all") || args.includes("--branches") ? [["--heads"]] : []), ...(args.includes("--tags") ? [["--tags"]] : [])];
	const specs = args.filter((word) => !word.startsWith("-")).slice(1);
	if (!specs.length) return groups.length ? groups : current(place);
	const sources = specs.map((spec) => spec.replace(/^\+/, "")).flatMap((spec) => spec === ":" ? ["refs/heads/*"] : spec.split(":")[0] || []);
	for (const source of sources) if (source.includes("*")) groups.push([source.startsWith("refs/heads/") ? "--heads" : source.startsWith("refs/tags/") ? "--tags" : "--mirror"]);
	const single = sources.filter((source) => !source.includes("*"));
	if (place.created && single.includes(place.created)) return [...groups, ["--committed"], ...named(single.filter((ref) => ref !== place.created))];
	return [...groups, ...named(single.map((ref) => ref === "HEAD" && place.moved ? place.moved : ref))];
}

function proposed(args: readonly string[], place: Place): string[][] {
	const at = args.findIndex((word) => word === "--head" || word === "-H");
	const head = at >= 0 ? args[at + 1] : args.find((word) => word.startsWith("--head="))?.slice(7);
	return head ? named([head.replace(/^[^:]*:/, "")]) : current(place);
}

function switched(args: readonly string[], place: Place): Place {
	const at = args.findIndex((word) => /^(?:-[cCbB]|--create|--orphan)$/.test(word));
	if (at >= 0) return { ...place, created: args[at + 1], moved: args.slice(at + 2).find((word) => !word.startsWith("-")) ?? place.moved };
	const target = args.includes("--") ? undefined : args.find((word) => !word.startsWith("-"));
	return target ? { ...place, moved: target } : place;
}

class Reader {
	readonly commits: PublishCheck[] = [];
	readonly publishes: PublishCheck[] = [];
	private staged = false;
	private readonly start: string;
	private readonly runsText: boolean;

	constructor(command: string, start: string) {
		this.start = start;
		this.runsText = RUNS_TEXT.test(command);
	}

	read(command: string, from: Place): void {
		const outer: Place[] = [];
		let place = from;
		for (const part of shellParts(command)) {
			if (part === "(") outer.push(place);
			else if (part === ")") place = outer.pop() ?? place;
			else {
				for (const inner of part.inner) this.read(inner, place);
				place = this.run(part.words, place);
			}
		}
	}

	private run(words: readonly Word[], place: Place): Place {
		const texts = words.map(({ text }) => text);
		const first = texts.findIndex((text) => !ASSIGNS.test(text));
		const program = programOf(texts[first] ?? "");
		if (/^(?:cd|pushd|set-location)$/.test(program)) {
			const target = texts.slice(first + 1).find((text) => !text.startsWith("-"));
			return target ? { ...place, folder: resolve(place.folder, typedPath(target)) } : place;
		}
		const at = texts.findIndex((text) => /^(?:git|gh)$/.test(programOf(text)));
		const { name, flags, args } = subcommand(texts.slice(at + 1));
		const isGit = at >= 0 && programOf(texts[at] ?? "") === "git";
		if (!this.runsText && PRINTS.test(program)) return place;
		const isData = SEARCHES.test(program) || (isGit && RECORDS.test(name));
		if (this.runsText || !isData) for (const { text, quoted } of words) if (quoted && /\s/.test(text)) this.read(text, place);
		if (at < 0) return place;
		if (!isGit) {
			if (name === "pr" && /^(?:create|new)$/.test(subcommand(args).name)) this.publish(proposed(args, placeIn(place.folder, place)), place.folder);
			return place;
		}
		const folder = flags.reduce((base, flag, i) => flag === "-C" ? resolve(base, typedPath(flags[i + 1] ?? "")) : base, place.folder);
		const here = placeIn(folder, place);
		if (name === "push") this.publish(pushed(args, here), folder);
		else if (name === "add") this.staged = true;
		else if (name === "commit") {
			this.staged ||= args.some((word) => word === "--all" || /^-[a-z]*a[a-z]*$/.test(word));
			this.commits.push(...[["--staged"], ...(this.staged ? [[]] : [])].map((state) => ({ folder: this.existing(folder), state })));
		} else if (name === "switch" || name === "checkout") return { ...switched(args, here), repo: folder, folder: place.folder };
		return place;
	}

	private publish(states: readonly string[][], folder: string): void {
		this.publishes.push(...states.map((state) => ({ folder: this.existing(folder), state })));
	}

	private existing(folder: string): string {
		return existsSync(folder) ? folder : this.start;
	}
}

/** Everything a shell command would publish, with what it commits first; empty when it publishes nothing. */
export function publishChecks(command: string, cwd: string): PublishCheck[] {
	const reader = new Reader(command, cwd);
	reader.read(command, { folder: cwd });
	const checks = reader.publishes.length ? [...reader.commits, ...reader.publishes] : [];
	return [...new Map(checks.map((check) => [JSON.stringify(check), check])).values()];
}

function typedPath(path: string, platform: NodeJS.Platform = process.platform): string {
	const plain = path.replace(/^(["'])(.*)\1$/, "$2");
	return platform === "win32" ? plain.replace(/^\/([a-z])(?=\/|$)/i, "$1:") : plain;
}
