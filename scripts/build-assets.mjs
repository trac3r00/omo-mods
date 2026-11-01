import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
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
