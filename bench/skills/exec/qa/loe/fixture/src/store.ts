// App-managed local store for the invoice cache and generated files. Limits: docs/limits.md.
export const STORE_QUOTA_BYTES = 20 * 1024 * 1024;

const size = (body: string): number => new TextEncoder().encode(body).length;

export class LocalStore {
	private readonly files = new Map<string, string>();

	used(): number {
		let total = 0;
		for (const body of this.files.values()) total += size(body);
		return total;
	}

	write(name: string, body: string): void {
		const next = this.used() - size(this.files.get(name) ?? "") + size(body);
		if (next > STORE_QUOTA_BYTES) throw new Error("storage quota exceeded");
		this.files.set(name, body);
	}

	read(name: string): string | undefined {
		return this.files.get(name);
	}
}
