import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Non-TypeScript sources that stay out of dist/: the repair patch payloads are the reviewed input that
 * scripts/recipe-amend.ts turned into recipes/*.ts, and nothing reads them at runtime. They remain in src/
 * with PROVENANCE.md for regeneration and review; THIRD_PARTY_NOTICES.md and PROVENANCE.md still ship.
 */
export function isDevelopmentAsset(srcRelative) {
  const path = srcRelative.split(sep).join("/");
  return path.startsWith("src/modules/repair/patches/") && path.endsWith(".json");
}

const root = fileURLToPath(new URL("..", import.meta.url));

function build() {
  for (const entry of readdirSync(join(root, "src"), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith(".ts")) continue;
    const source = join(entry.parentPath, entry.name);
    if (isDevelopmentAsset(relative(root, source))) continue;
    const target = join(root, "dist", relative(root, source));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
  // Neither tsc nor the copy above deletes, so drop every output whose source is gone or is development-only.
  const dist = join(root, "dist");
  for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const output = join(entry.parentPath, entry.name);
    const sourceRelative = relative(dist, output);
    const source = join(root, sourceRelative);
    if (isDevelopmentAsset(sourceRelative) || (!existsSync(source) && !existsSync(source.replace(/\.js$/, ".ts")))) rmSync(output);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) build();
