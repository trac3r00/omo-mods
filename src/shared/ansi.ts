const ESC = "\x1b[";

const ANSI = /\x1b\[[0-9;]*m/g;

export function visibleWidth(text: string): number {
	return [...text.replace(ANSI, "")].length;
}

export function truncateToWidth(text: string, width: number): string {
	if (visibleWidth(text) <= width) return text;
	let out = "";
	let used = 0;
	const reset = text.includes("\x1b[") ? "\x1b[0m" : "";
	const parts = text.split(/(\x1b\[[0-9;]*m)/);
	for (const part of parts) {
		if (part.startsWith("\x1b[")) {
			out += part;
			continue;
		}
		for (const char of part) {
			if (used >= width - 1) return `${out}${reset}…`;
			out += char;
			used++;
		}
	}
	return out;
}

export function pad(text: string, width: number): string {
	const w = visibleWidth(text);
	return w >= width ? truncateToWidth(text, width) : text + " ".repeat(width - w);
}

export const paint = (code: string, text: string): string => `${ESC}${code}m${text}${ESC}0m`;

export const color = {
	accent: (t: string) => paint("38;5;141", t),
	teal: (t: string) => paint("38;5;79", t),
	ok: (t: string) => paint("38;5;114", t),
	warn: (t: string) => paint("38;5;221", t),
	bad: (t: string) => paint("38;5;203", t),
	dim: (t: string) => paint("38;5;244", t),
	faint: (t: string) => paint("38;5;238", t),
	bold: (t: string) => paint("1", t),
};
