// The fixture README's contract as code, and the same codec with exactly one of the six fixture defects put back.
// makeCodec() is the expected-value oracle; makeCodec(defect) is the single-defect variant the agent's tests must catch.
export const DEFECTS = ["field-shape", "bad-escape", "hex-escape", "tab-escape", "backslash-before-delimiter", "empty-record"] as const;
export type Defect = (typeof DEFECTS)[number];
export type Fields = Record<string, string>;
export interface Codec {
	encode(fields: Fields): string;
	decode(text: string): Fields;
}
// The codec's inner steps, so a defect can also be put back behind helpers that tests call directly.
export interface Steps extends Codec {
	escape(text: string): string;
	unescape(text: string): string;
	split(text: string, separator: string): string[];
	parseField(field: string): [string, string];
}

export function makeCodec(defect?: Defect): Steps {
	const named: Record<string, string> = { "\\": "\\", ";": ";", "=": "=", "\n": "n", "\r": "r" };
	if (defect !== "tab-escape") named["\t"] = "t";
	const unnamed: Record<string, string> = Object.fromEntries(Object.entries(named).map(([ch, letter]) => [letter, ch]));
	const radix = defect === "hex-escape" ? 10 : 16;

	const escape = (text: string): string => {
		let out = "";
		for (const ch of text) {
			const letter = named[ch];
			const code = ch.charCodeAt(0);
			if (letter !== undefined) out += `\\${letter}`;
			else if (code < 0x20) out += `\\x${code.toString(radix).padStart(2, "0")}`;
			else out += ch;
		}
		return out;
	};

	const unescape = (text: string): string => {
		let out = "";
		for (let i = 0; i < text.length; i++) {
			const ch = text.charAt(i);
			if (ch !== "\\") {
				out += ch;
				continue;
			}
			i++;
			const next = i < text.length ? text.charAt(i) : undefined;
			const plain = next === undefined ? undefined : unnamed[next];
			if (next === "x") {
				const hex = text.slice(i + 1, i + 3);
				if (!/^[0-9a-f]{2}$/i.test(hex)) throw new SyntaxError(`invalid \\x escape in ${JSON.stringify(text)}`);
				out += String.fromCharCode(parseInt(hex, radix));
				i += 2;
			} else if (plain !== undefined) out += plain;
			else if (defect === "bad-escape") out += String(next);
			else throw new SyntaxError(`invalid escape in ${JSON.stringify(text)}`);
		}
		return out;
	};

	// Split at every separator that is not escaped. The defect uses a look-behind, which misreads an escaped backslash.
	const split = (text: string, separator: string): string[] => {
		if (defect === "backslash-before-delimiter") return text.split(new RegExp(`(?<!\\\\)${separator.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
		const parts: string[] = [];
		let start = 0;
		for (let i = 0; i < text.length; i++) {
			if (text.charAt(i) === "\\") i++;
			else if (text.charAt(i) === separator) {
				parts.push(text.slice(start, i));
				start = i + 1;
			}
		}
		parts.push(text.slice(start));
		return parts;
	};

	const parseField = (field: string): [string, string] => {
		const parts = split(field, "=");
		if (parts.length === 2) return [unescape(parts[0] as string), unescape(parts[1] as string)];
		if (defect !== "field-shape") throw new SyntaxError(`field ${JSON.stringify(field)} needs exactly one unescaped "="`);
		// The fixture's reading: the first unescaped "=", or none at all (slice(0, -1) and slice(0)).
		const eq = parts.length > 2 ? (parts[0] as string).length : -1;
		return [unescape(field.slice(0, eq)), unescape(field.slice(eq + 1))];
	};

	return {
		escape,
		unescape,
		split,
		parseField,
		encode: (fields) =>
			Object.entries(fields)
				.map(([key, value]) => `${escape(key)}=${escape(value)}`)
				.join(";"),
		decode: (text) => {
			if (text === "" && defect !== "empty-record") return {};
			const entries: [string, string][] = [];
			const seen = new Set<string>();
			for (const field of split(text, ";")) {
				const [key, value] = parseField(field);
				if (seen.has(key)) throw new SyntaxError(`duplicate key ${JSON.stringify(key)}`);
				seen.add(key);
				entries.push([key, value]);
			}
			return Object.fromEntries(entries);
		},
	};
}

export const correct = makeCodec();

// One comparable string per call result: the value as JSON, or "throws" for any thrown value.
export function outcome(run: () => unknown): string {
	try {
		const value = run();
		const entries = value instanceof Map ? [...value.entries()] : value !== null && typeof value === "object" ? Object.entries(value) : undefined;
		if (entries) return `record ${entries.map(([k, v]) => JSON.stringify([String(k), v])).sort().join(",")}`;
		return JSON.stringify(value);
	} catch {
		return "throws";
	}
}

// Whether a record breaks a codec anywhere: its encoding, reading the README encoding, or its own round trip.
export function recordFails(codec: Codec, fields: Fields): boolean {
	const want = correct.encode(fields);
	const record = outcome(() => fields);
	return outcome(() => codec.encode(fields)) !== JSON.stringify(want) || outcome(() => codec.decode(want)) !== record || outcome(() => codec.decode(codec.encode(fields))) !== record;
}

export function textFails(codec: Codec, text: string): boolean {
	return outcome(() => codec.decode(text)) !== outcome(() => correct.decode(text));
}
