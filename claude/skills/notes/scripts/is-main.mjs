import { realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export async function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  const invokedPath = await realpath(process.argv[1]).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  return invokedPath === await realpath(fileURLToPath(metaUrl));
}
