export type Fields = Record<string, string>;

// Characters with a one-letter escape. Other control characters are written as \x and two hex digits.
const ESCAPES: Record<string, string> = { "\\": "\\", ";": ";", "=": "=", "\n": "n", "\r": "r", "\t": "t" };
const UNESCAPES: Record<string, string> = Object.fromEntries(Object.entries(ESCAPES).map(([ch, letter]) => [letter, ch]));

function escapeText(text: string): string {
	let out = "";
	for (const ch of text) {
		const code = ch.charCodeAt(0);
		if (ch in ESCAPES) out += `\\${ESCAPES[ch]}`;
		else if (code < 0x20) out += `\\x${code.toString(16).padStart(2, "0")}`;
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
		if (i + 1 >= text.length) throw new SyntaxError(`dangling backslash in ${JSON.stringify(text)}`);
		const next = text[++i];
		if (next === "x") {
			const hex = text.slice(i + 1, i + 3);
			if (!/^[0-9a-f]{2}$/i.test(hex)) throw new SyntaxError(`invalid \\x escape in ${JSON.stringify(text)}`);
			out += String.fromCharCode(parseInt(hex, 16));
			i += 2;
		} else if (next in UNESCAPES) {
			out += UNESCAPES[next];
		} else {
			throw new SyntaxError(`unknown escape \\${next} in ${JSON.stringify(text)}`);
		}
	}
	return out;
}

// A backslash always takes the next character with it, so an escaped backslash cannot hide the separator after it.
function splitUnescaped(text: string, separator: string): string[] {
	const parts: string[] = [];
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		if (text[i] === "\\") i++;
		else if (text[i] === separator) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

export function encode(fields: Fields): string {
	if (Object.hasOwn(fields, "")) throw new SyntaxError("empty key");
	return Object.entries(fields)
		.map(([key, value]) => `${escapeText(key)}=${escapeText(value)}`)
		.join(";");
}

export function decode(text: string): Fields {
	if (text === "") return {};
	const entries: [string, string][] = [];
	const seen = new Set<string>();
	for (const field of splitUnescaped(text, ";")) {
		const parts = splitUnescaped(field, "=");
		if (parts.length !== 2) throw new SyntaxError(`field ${JSON.stringify(field)} needs exactly one unescaped "="`);
		const key = unescapeText(parts[0]);
		if (key === "") throw new SyntaxError("empty key");
		if (seen.has(key)) throw new SyntaxError(`duplicate key ${JSON.stringify(key)}`);
		seen.add(key);
		entries.push([key, unescapeText(parts[1])]);
	}
	return Object.fromEntries(entries);
}
