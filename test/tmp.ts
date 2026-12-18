import { afterEach } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function useTempDir(prefix: string, options: { real?: boolean } = {}): () => string {
	const dirs: string[] = [];
	afterEach(() => {
		for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	});
	return () => {
		const raw = mkdtempSync(join(tmpdir(), prefix));
		const dir = options.real ? realpathSync(raw) : raw;
		dirs.push(dir);
		return dir;
	};
}
