import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isRecord } from "../../shared/data.ts";

/** Formats and exclusions adapted from hushout (MIT, see THIRD-PARTY-NOTICES.md). Every pattern has to stay linear on hostile input. */
interface Rule { readonly id: string; readonly re: RegExp; accept?(value: string, name?: string): boolean }

const isPlaceholder = (value: string): boolean => /example|dummy|placeholder|redacted|sentinel|your[-_]|(.)\1{7}|0123456|1234567|abcdefg/i.test(value);
const isReference = (value: string): boolean => /\$[{(]|\{\{|^(?:\$\w+|%\w+%|%\(\w+\)[a-z]|<[^<>]*>)$/.test(value)
	|| /^(?:[A-Za-z_]\w*\.)+[A-Za-z_]\w*$/.test(value)
	|| /^(?:\.{1,2}|~)?\/(?:[\w-]+\/)+[\w.-]+$|^(?:[\w-]+\/)+[\w.-]+\.[A-Za-z]{1,5}$/.test(value);
const isIdentifier = (value: string): boolean => /^[A-Za-z_]+\d{0,3}$/.test(value);
const isCredential = (value: string): boolean => isMixed(value) && !isReference(value) && !isIdentifier(value) && !/^[\d.]+[a-z]{0,2}$/i.test(value);
/** Tools hand out bare `*token` handles, such as OpenCUA's observation_token, that the model has to pass back. */
const isHandle = (name = ""): boolean => /token$/i.test(name) && !/(?:access|refresh|auth|api|bot|bearer|client|session|secret|id)_?token$/i.test(name) && !/^[A-Z][A-Z0-9_]*TOKEN$/.test(name);
const isMixed = (value: string): boolean => /\d/.test(value) && /[A-Za-z]/.test(value);

function isUserAndPassword(encoded: string): boolean {
	const text = Buffer.from(encoded, "base64").toString("utf8");
	return Buffer.from(text, "utf8").toString("base64").replace(/=+$/, "") === encoded.replace(/=+$/, "") && /^[^\s:]*:[\x21-\x7e]+$/.test(text);
}

const RULES: readonly Rule[] = [
	{ id: "private-key", re: /(?<s>-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY(?: BLOCK)?-----(?:(?:(?!-----BEGIN )[\s\S])*?-----END (?:[A-Z0-9]+ )?PRIVATE KEY(?: BLOCK)?-----|(?:(?:\s|\\n)+[A-Za-z0-9+/=]{16,})+))/dg },
	{ id: "anthropic-key", re: /(?<![A-Za-z0-9])(?<s>sk-ant-[A-Za-z0-9_-]{20,})/dg },
	{ id: "openai-key", re: /(?<![A-Za-z0-9])(?<s>sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,})/dg, accept: isMixed },
	{ id: "github-token", re: /(?<![A-Za-z0-9])(?<s>gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/dg },
	{ id: "gitlab-token", re: /(?<![A-Za-z0-9])(?<s>glpat-[A-Za-z0-9_-]{20,})/dg },
	{ id: "npm-token", re: /(?<![A-Za-z0-9])(?<s>npm_[A-Za-z0-9]{36})/dg },
	{ id: "slack-token", re: /(?<![A-Za-z0-9])(?<s>xox[abeoprs]-[A-Za-z0-9-]{10,})/dg, accept: isMixed },
	{ id: "stripe-key", re: /(?<![A-Za-z0-9])(?<s>[rs]k_(?:live|test)_[A-Za-z0-9]{16,})/dg },
	{ id: "google-key", re: /(?<![A-Za-z0-9])(?<s>AIza[0-9A-Za-z_-]{35})/dg },
	{ id: "aws-key-id", re: /(?<![A-Za-z0-9])(?<s>(?:AKIA|ASIA)[0-9A-Z]{16})(?![A-Za-z0-9])/dg },
	{ id: "jwt", re: /(?<![A-Za-z0-9_-])(?<s>eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,})/dg },
	{ id: "basic-auth", re: /(?:\bBasic\s{1,8}|"auth"\s{0,8}:\s{0,8}")(?<s>[A-Za-z0-9+/]{8,1024}={0,2})(?![A-Za-z0-9+/=])/dgi, accept: isUserAndPassword },
	{ id: "auth-header", re: /(?:\bBearer[ \t]{1,8}|(?<![A-Za-z0-9_-])x-(?:[a-z0-9]{1,20}-){0,3}(?:key|token)["']?[ \t]{0,8}:[ \t]{0,8}["']?)(?<s>[A-Za-z0-9_\-.~+/=]{20,1024})(?![A-Za-z0-9_\-.~+/=@:(])/dgi, accept: (value) => isMixed(value) && !isReference(value) },
	{ id: "url-password", re: /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@'"`<>]{0,128}:(?<s>[^\s@'"/`<>]{4,256})@(?=[^\s'"])/dgi, accept: (value) => !isReference(value) && !/^(?:pass(?:word|wd)?|pw|secret|token)$/i.test(value) },
	{
		id: "secret-value",
		re: /(?<![A-Za-z0-9_])(?=(?<name>[A-Za-z0-9_]{1,80}))\k<name>(?<=secret|token|password|passwd|api_?key|private_?key|access_?key|_pat)(?:\\{0,3}["'])?[ \t]{0,8}[:=][ \t]{0,8}(?:\\{0,3}["'])?(?<s>[A-Za-z0-9_\-+/=.]{16,1024})(?![A-Za-z0-9_\-+/=.@:(])/dgi,
		accept: (value, name) => !isHandle(name) && isCredential(value),
	},
	{ id: "password", re: /(?<![A-Za-z0-9_])(?=(?<name>[A-Za-z0-9_]{1,80}))\k<name>(?<=password|passwd)\\{0,3}["']?[ \t]{0,8}[:=][ \t]{0,8}\\{0,3}(?<q>["'])(?<s>[^"'\s\\]{8,256})\\{0,3}\k<q>/dgi, accept: (value) => isMixed(value) && !isReference(value) },
	{ id: "password", re: /^[ \t]*(?:-[ \t]{1,8})?[A-Za-z0-9_.-]{0,80}(?<=password|passwd)[ \t]{0,8}[:=][ \t]{0,8}(?<s>[^\s"'`,;(){}[\]<>]{8,256})[ \t]*$/dgim, accept: isCredential },
];
const SECRET_FIELD = /(?:secret|token|api_?key|private_?key|access_?key|_pat)$/i;
const PASSWORD_FIELD = /(?:password|passwd)$/i;

function fieldRule(name: string, value: string): string | undefined {
	if (/\s/.test(value) || isPlaceholder(value)) return undefined;
	if (PASSWORD_FIELD.test(name)) return value.length >= 8 && !isReference(value) ? "password" : undefined;
	return isCredential(value) && SECRET_FIELD.test(name) && !isHandle(name) && value.length >= 16 ? "secret-value" : undefined;
}

export interface Known { readonly name: string; readonly value: string }

const SECRET_NAME = /KEY|TOKEN|SECRET|PASSW(?:OR)?D|PASSPHRASE|CREDENTIAL|PRIVATE|(?:^|_)(?:PASS|PWD|AUTH|PAT)(?:$|_)/i;
const PUBLIC_NAME = /PUBLIC|PUBLISHABLE|_(?:URL|HOST|PORT|PATH|DIR|FILE|ENV|MODE|LEVEL|ID|SOCK|NAME)$/i;
const ENV_FILE = /^\.env(?:\.(?!(?:.*\.)?(?:example|sample|template|dist|defaults?)$).+)?$/i;
const MAX_ENV_BYTES = 256 * 1024;
const MAX_PARENTS = 6;

const PHRASE_NAME = /(?:SECRET|PASSW(?:OR)?D|PASSPHRASE|(?:^|_)(?:PASS|PWD))(?:_?\d+)?$/i;

/** A short or word-like value, such as `postgres`, would be hidden all over ordinary output. */
function isKnowable({ name, value }: Known): boolean {
	return SECRET_NAME.test(name) && !PUBLIC_NAME.test(name) && value.length >= 8 && (!/\s/.test(value) || PHRASE_NAME.test(name))
		&& (isMixed(value) || value.length >= 20) && !/^(?:[~.]?[/\\]|[A-Za-z]:[/\\]|https?:\/\/[^@]*$)/.test(value) && !isReference(value) && !isPlaceholder(value);
}

function parseEnv(text: string): Known[] {
	return [...text.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_][\w.-]*)[ \t]*=[ \t]*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s#]*))/gm)]
		.map(([, name = "", double, single, bare]) => ({ name, value: double ?? single ?? bare ?? "" }));
}

export class KnownSecrets {
	private readonly files = new Map<string, { stamp: string; values: Known[] }>();
	private readonly own: Known[];
	readonly problems = new Map<string, unknown>();

	constructor(env: NodeJS.ProcessEnv = process.env) {
		this.own = Object.entries(env).map(([name, value]) => ({ name, value: value ?? "" })).filter(isKnowable);
	}

	for(cwd: string): Known[] {
		const found = [...this.own];
		for (let dir = resolve(cwd), depth = 0; depth <= MAX_PARENTS; dir = dirname(dir), depth++) {
			for (const name of this.list(dir)) found.push(...this.read(join(dir, name)));
			if (dirname(dir) === dir) break;
		}
		return [...new Map(found.map((known) => [known.value, known])).values()].sort((a, b) => b.value.length - a.value.length);
	}

	private list(dir: string): string[] {
		try {
			return readdirSync(dir).filter((name) => ENV_FILE.test(name));
		} catch (error) {
			this.problems.set(dir, error);
			return [];
		}
	}

	private read(path: string): Known[] {
		try {
			const info = statSync(path);
			if (!info.isFile() || info.size > MAX_ENV_BYTES) return [];
			const stamp = `${info.mtimeMs}:${info.size}:${info.ino}`;
			const kept = this.files.get(path);
			if (kept?.stamp === stamp) return kept.values;
			const values = parseEnv(readFileSync(path, "utf8")).filter(isKnowable);
			this.files.set(path, { stamp, values });
			return values;
		} catch (error) {
			this.problems.set(path, error);
			return [];
		}
	}
}

const MAX_DEPTH = 100;
const TOO_DEEP = "[omo-mods: nested too deeply to check for secrets]";

export class Redactor {
	readonly markers = new Set<string>();
	private readonly known: readonly Known[];

	constructor(known: readonly Known[] = []) {
		this.known = known;
	}

	private mark(id: string): string {
		const marker = `[REDACTED:${id}]`;
		this.markers.add(marker);
		return marker;
	}

	text(input: string): string {
		let text = input;
		for (const { name, value } of this.known) if (text.includes(value)) text = text.replaceAll(value, () => this.mark(name));
		for (const { id, re, accept } of RULES) {
			let out = "", from = 0;
			for (const match of text.matchAll(re)) {
				const [start, end] = match.indices?.groups?.s ?? [0, 0];
				const value = text.slice(start, end);
				if (value.includes("[REDACTED:") || (id !== "private-key" && isPlaceholder(value)) || (accept && !accept(value, match.groups?.name))) continue;
				out += text.slice(from, start) + this.mark(id);
				from = end;
			}
			if (from) text = out + text.slice(from);
		}
		return text;
	}

	deep<T>(value: T, parents: ReadonlySet<unknown> = new Set()): T {
		if (typeof value === "string") return this.text(value) as T;
		if (typeof value !== "object" || value === null || parents.has(value)) return value;
		if (parents.size >= MAX_DEPTH) return TOO_DEEP as T;
		const path = new Set(parents).add(value);
		if (Array.isArray(value)) {
			const next = value.map((item) => this.deep(item, path));
			return next.some((item, i) => item !== value[i]) ? next as T : value;
		}
		if (!isRecord(value) || (value.type === "image" && typeof value.data === "string")) return value;
		const entries = Object.entries(value).map(([key, child]) => {
			const next = this.deep(child, path);
			const rule = typeof next === "string" && next === child ? fieldRule(key, next) : undefined;
			return [key, rule ? this.mark(rule) : next] as const;
		});
		return entries.some(([key, child]) => child !== value[key]) ? { ...value, ...Object.fromEntries(entries) } as T : value;
	}
}
