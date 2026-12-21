import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const home = process.env.OMO_HOME?.trim() ? resolve(process.env.OMO_HOME) : join(homedir(), ".omo");

export function modelConfigPath(override) {
  if (override) return resolve(override);
  const jsonc = join(home, "omo.jsonc");
  return existsSync(jsonc) ? jsonc : join(home, "omo.json");
}

export function runnerConfigPath(override) {
  const path = override || process.env.OMO_RUNNER_CONFIG;
  const agent = process.env.OMO_CODING_AGENT_DIR ?? process.env.SENPI_CODING_AGENT_DIR ?? join(home, "agent");
  return path ? resolve(path) : join(agent, "omo-mods", "config-omo-runner.json");
}

const aliases = new Map([
  ["writing", "unspecified-low"],
  ["artistry", "visual-engineering"],
  ["ultrabrain", "deep"],
  ["deep-low", "deep"],
  ["deep-high", "deep"],
  ["git", "quick"],
]);

export const categoryName = (name) => aliases.get(name) ?? name;

export function canonicalConfig(config) {
  const native = config?.["[native]"] ?? config?.["[senpi]"];
  const raw = native?.categories ? { ...config.categories, ...native.categories } : config?.categories;
  if (!raw) return config;
  const categories = Object.create(null);
  for (const [key, entry] of Object.entries(raw)) {
    const name = categoryName(key);
    if (!Object.hasOwn(categories, name)) categories[name] = Object.hasOwn(raw, name) ? raw[name] : entry;
  }
  return { ...config, categories, models: { ...config.models, ...native?.models } };
}
