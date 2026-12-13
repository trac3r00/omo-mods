// Builds dist/ from src/: every .js file under src/ is copied under a generated-file banner.
//   bun run build              writes dist/
//   bun scripts/build.ts <dir> writes the same files to <dir> (absolute, or relative to the project root)
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const src = join(root, "src");
const out = resolve(root, process.argv[2] ?? "dist");
if (!relative(out, src).startsWith("..")) throw new Error(`refusing to build into ${out}: it contains src/`);

function sources(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return sources(path);
		return entry.name.endsWith(".js") ? [path] : [];
	});
}

rmSync(out, { recursive: true, force: true });
for (const file of sources(src).sort()) {
	const rel = relative(src, file);
	mkdirSync(dirname(join(out, rel)), { recursive: true });
	writeFileSync(join(out, rel), `// Generated from src/${rel} by scripts/build.ts. Do not edit.\n${readFileSync(file, "utf8")}`);
}
console.log(`built ${relative(root, out) || out}`);
