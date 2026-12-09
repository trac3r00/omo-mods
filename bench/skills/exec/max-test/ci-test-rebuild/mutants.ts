// Eight single-fault variants of the fixture's src files. Each is the original text with one edit; the grader writes
// it into a copy of the agent's workspace and asks whether the agent's tests then fail.
export interface Fault {
	id: string;
	file: "src/retry.ts" | "src/cache.ts";
	from: string;
	to: string;
}

export const FAULTS: Fault[] = [
	{ id: "retry-constant-delay", file: "src/retry.ts", from: "\t\t\tdelay *= 2;\n", to: "" },
	{ id: "retry-one-call-short", file: "src/retry.ts", from: "if (attempt >= attempts) throw error;", to: "if (attempt >= attempts - 1) throw error;" },
	{ id: "retry-loses-last-error", file: "src/retry.ts", from: "if (attempt >= attempts) throw error;", to: 'if (attempt >= attempts) throw new Error("retry failed");' },
	{ id: "default-sleep-instant", file: "src/retry.ts", from: "(ms) => new Promise((resolve) => setTimeout(resolve, ms))", to: "async () => {}" },
	{ id: "cache-never-expires", file: "src/cache.ts", from: "if (this.now() >= entry.expiresAt) {", to: "if (entry.expiresAt < 0) {" },
	{ id: "cache-set-keeps-old-expiry", file: "src/cache.ts", from: "expiresAt: this.now() + this.ttlMs", to: "expiresAt: this.entries.get(key)?.expiresAt ?? this.now() + this.ttlMs" },
	{ id: "cache-size-counts-expired", file: "src/cache.ts", from: "\t\tlet live = 0;\n\t\tfor (const key of [...this.entries.keys()]) if (this.has(key)) live++;\n\t\treturn live;", to: "\t\treturn this.entries.size;" },
	{ id: "default-clock-in-seconds", file: "src/cache.ts", from: "now: Clock = () => Date.now()", to: "now: Clock = () => Math.floor(Date.now() / 1000)" },
];

export function faulty(original: string, fault: Fault): string {
	if (!original.includes(fault.from)) throw new Error(`fault ${fault.id} does not apply to the fixture's ${fault.file}`);
	return original.replace(fault.from, fault.to);
}
