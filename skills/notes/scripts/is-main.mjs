import { realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// True when the module at metaUrl is the script node was invoked with.
export async function isMain(metaUrl) {
  const invokedPath = process.argv[1] ? await realpath(process.argv[1]).catch(() => null) : null;
  return invokedPath === await realpath(fileURLToPath(metaUrl));
}
