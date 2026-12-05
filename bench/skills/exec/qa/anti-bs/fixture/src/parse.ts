export interface Entry {
	date: string;
	category: string;
	note: string;
	amount: number;
}

const HEADER = "date,category,note,amount";

// Splits one CSV line into fields. A field wrapped in double quotes may contain commas.
function splitLine(line: string): string[] {
	const fields: string[] = [];
	let field = "";
	let quoted = false;
	for (const char of line) {
		if (char === '"') quoted = !quoted;
		else if (char === "," && !quoted) {
			fields.push(field);
			field = "";
		} else field += char;
	}
	fields.push(field);
	return fields;
}

export function parseCsv(text: string): Entry[] {
	const lines = text.split(/\r?\n/);
	const header = splitLine(lines[0] ?? "").map((name) => name.trim().toLowerCase()).join(",");
	if (header !== HEADER) throw new Error(`unexpected header: ${lines[0] ?? ""}`);
	const entries: Entry[] = [];
	lines.slice(1).forEach((line, index) => {
		if (line.trim() === "") return;
		const [date = "", category = "", note = "", amount = ""] = splitLine(line);
		const value = Number(amount);
		if (amount.trim() === "" || Number.isNaN(value)) throw new Error(`line ${index + 2}: invalid amount "${amount}"`);
		entries.push({ date: date.trim(), category: category.trim(), note, amount: value });
	});
	return entries;
}
