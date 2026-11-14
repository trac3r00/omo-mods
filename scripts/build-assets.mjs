import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
for (const entry of readdirSync(join(root, "src"), { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || entry.name.endsWith(".ts")) continue;
  const source = join(entry.parentPath, entry.name);
  const target = join(root, "dist", source.slice(root.length));
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
}
// Neither tsc nor the copy above deletes, so drop every output whose source is gone.
const dist = join(root, "dist");
for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const output = join(entry.parentPath, entry.name);
  const source = join(root, output.slice(dist.length + 1));
  if (!existsSync(source) && !existsSync(source.replace(/\.js$/, ".ts"))) rmSync(output);
}
