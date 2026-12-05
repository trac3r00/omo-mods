export type Clock = () => number;

interface Entry<V> {
	value: V;
	expiresAt: number;
}

export class TtlCache<V> {
	private readonly entries = new Map<string, Entry<V>>();
	private readonly ttlMs: number;
	private readonly now: Clock;

	constructor(ttlMs: number, now: Clock = () => Date.now()) {
		this.ttlMs = ttlMs;
		this.now = now;
	}

	set(key: string, value: V): void {
		this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
	}

	get(key: string): V | undefined {
		const entry = this.entries.get(key);
		if (!entry) return undefined;
		if (this.now() >= entry.expiresAt) {
			this.entries.delete(key);
			return undefined;
		}
		return entry.value;
	}

	has(key: string): boolean {
		return this.get(key) !== undefined;
	}

	delete(key: string): boolean {
		return this.entries.delete(key);
	}

	get size(): number {
		let live = 0;
		for (const key of [...this.entries.keys()]) if (this.has(key)) live++;
		return live;
	}
}

export function manualClock(start = 0): { now: () => number; advance: (ms: number) => void } {
	let current = start;
	return { now: () => current, advance: (ms) => (current += ms) };
}
