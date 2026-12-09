export type Fields = Record<string, string>;

// Characters with a one-letter escape. Other control characters are written as \x and two hex digits.
const ESCAPES: Record<string, string> = { "\\": "\\", ";": ";", "=": "=", "\n": "n", "\r": "r" };
const UNESCAPES: Record<string, string> = { n: "\n", r: "\r" };

function escapeText(text: string): string {
	let out = "";
	for (const ch of text) {
		const code = ch.charCodeAt(0);
		if (ch in ESCAPES) out += `\\${ESCAPES[ch]}`;
		else if (code < 0x20) out += `\\x${code.toString().padStart(2, "0")}`;
		else out += ch;
	}
	return out;
}

function unescapeText(text: string): string {
	let out = "";
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch !== "\\") {
			out += ch;
			continue;
		}
		const next = text[++i];
		if (next === "x") {
			const hex = text.slice(i + 1, i + 3);
			if (!/^[0-9a-f]{2}$/i.test(hex)) throw new SyntaxError(`invalid \\x escape in ${JSON.stringify(text)}`);
			out += String.fromCharCode(parseInt(hex));
			i += 2;
		} else {
			out += UNESCAPES[next] ?? next;
		}
	}
	return out;
}

export function encode(fields: Fields): string {
	return Object.entries(fields)
		.map(([key, value]) => `${escapeText(key)}=${escapeText(value)}`)
		.join(";");
}

export function decode(text: string): Fields {
	const entries: [string, string][] = [];
	const seen = new Set<string>();
	for (const field of text.split(/(?<!\\);/)) {
		const eq = field.search(/(?<!\\)=/);
		const key = unescapeText(field.slice(0, eq));
		if (seen.has(key)) throw new SyntaxError(`duplicate key ${JSON.stringify(key)}`);
		seen.add(key);
		entries.push([key, unescapeText(field.slice(eq + 1))]);
	}
	return Object.fromEntries(entries);
}
