export type Fields = Record<string, string>;

const ESCAPE_OF = new Map([
	["\\", "\\\\"],
	[";", "\\;"],
	["=", "\\="],
	["\n", "\\n"],
	["\r", "\\r"],
	["\t", "\\t"],
]);
const CHAR_OF = new Map([...ESCAPE_OF].map(([ch, escape]) => [escape, ch]));
const TOKEN = /\\x[0-9a-fA-F]{2}|\\[\\;=nrt]|\\[\s\S]?|[;=]|[^\\;=]+/gy;

function quote(text: string): string {
	let out = "";
	for (const ch of text) {
		const code = ch.charCodeAt(0);
		out += ESCAPE_OF.get(ch) ?? (code < 0x20 ? `\\x${code.toString(16).padStart(2, "0")}` : ch);
	}
	return out;
}

function unquote(token: string, line: string): string {
	if (!token.startsWith("\\")) return token;
	if (/^\\x[0-9a-f]{2}$/i.test(token)) return String.fromCharCode(parseInt(token.slice(2), 16));
	const ch = CHAR_OF.get(token);
	if (ch === undefined) throw new SyntaxError(`bad escape ${JSON.stringify(token)} in ${JSON.stringify(line)}`);
	return ch;
}

export function encode(record: Fields): string {
	return Object.entries(record)
		.map(([key, value]) => `${quote(key)}=${quote(value)}`)
		.join(";");
}

export function decode(line: string): Fields {
	if (line === "") return {};
	const fields: [string, string][] = [];
	let parts = [""];
	const finishField = (): void => {
		if (parts.length !== 2) throw new SyntaxError(`a field of ${JSON.stringify(line)} needs exactly one "="`);
		const [key, value] = parts as [string, string];
		if (fields.some(([k]) => k === key)) throw new SyntaxError(`duplicate key ${JSON.stringify(key)}`);
		fields.push([key, value]);
		parts = [""];
	};
	for (const [token] of line.matchAll(TOKEN)) {
		if (token === ";") finishField();
		else if (token === "=") parts.push("");
		else parts[parts.length - 1] += unquote(token, line);
	}
	finishField();
	return Object.fromEntries(fields);
}
