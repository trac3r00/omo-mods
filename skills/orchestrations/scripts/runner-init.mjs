import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [chainJSON, target, omo] = process.argv.slice(1);
const chain = JSON.parse(chainJSON);
const source = join(process.env.HOME, ".omo/agent");

function blocked(reason) {
  console.error(`BLOCKED: runner ${reason}`);
  process.exit(1);
}

function builtInProvidersOutsideCPA() {
  const home = resolve(target, "../..");
  let listing;
  try {
    listing = execFileSync(omo, ["--offline", "--no-approve", "--list-models"], {
      cwd: home, timeout: 15000, maxBuffer: 4 * 1024 * 1024, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH, HOME: home, OMO_HOME: join(home, ".omo"), DO_NOT_TRACK: "1",
        OMO_CODING_AGENT_DIR: target, SENPI_CODING_AGENT_DIR: target, PI_CODING_AGENT_DIR: target,
      },
    });
  } catch {
    blocked("could not list the installed OmO providers offline");
  }
  const [header, ...rows] = listing.trim().split(/\r?\n/);
  if (!/^provider\s+model\s+/i.test(header) || !rows.length) blocked("unrecognized OmO model listing");
  return [...new Set(rows.map(row => row.trim().split(/\s+/)[0]).filter(id => id && id !== "cpa"))];
}

let catalog;
try {
  catalog = JSON.parse(readFileSync(join(source, "models.json"), "utf8"));
} catch {
  blocked("needs a readable models.json");
}
const provider = catalog?.providers?.cpa;
if (!Array.isArray(provider?.models) || !provider.baseUrl || provider.disabled || catalog.disabledProviders?.includes("cpa")) {
  blocked("needs an enabled CPA provider");
}
const ids = chain.map(({ id }) => id);
if (provider.headers || provider.credentials || provider.extraBody || provider.hideFreeModels ||
    ids.some(id => provider.modelOverrides?.[id])) {
  blocked("requires CPA model definitions without custom headers, credentials, body or model overrides");
}
const models = ids.map((id) => {
  const matches = provider.models.filter((model) => model?.id === id);
  if (matches.length !== 1 || provider.blacklist?.includes(id) || (provider.whitelist && !provider.whitelist.includes(id))) {
    blocked(`needs one enabled cpa/${id} entry`);
  }
  const model = matches[0];
  if (model.headers || model.apiKey || model.credentials || model.extraBody) blocked(`unsupported private overrides for cpa/${id}`);
  if (!model.api && !provider.api) blocked(`missing API for cpa/${id}`);
  return model;
});

const ref = provider.apiKey;
let apiKey;
if (typeof ref?.$file === "string") {
  const file = ref.$file.startsWith("~/") ? resolve(process.env.HOME, ref.$file.slice(2)) : resolve(source, ref.$file);
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size) blocked("CPA key file is missing or empty");
  apiKey = { $file: file };
} else if (typeof ref?.$env === "string" && process.env[ref.$env]) {
  apiKey = { $env: ref.$env };
} else {
  blocked("needs a CPA $file or $env key reference");
}
function save(file, data) {
  try {
    writeFileSync(join(target, file), JSON.stringify(data), { mode: 0o600, flag: "wx" });
  } catch {
    blocked(`cannot create private ${file}; start a fresh job`);
  }
}
const { api, baseUrl, compat, authHeader, cacheRetention } = provider;
const cpa = { api, baseUrl, compat, authHeader, cacheRetention, apiKey, whitelist: ids, models };
save("models.json", { disabledProviders: builtInProvidersOutsideCPA(), providers: { cpa } });
const routes = chain.map(({ id, effort }) => `cpa/${id}:${effort}`);
const fallbackChains = Object.fromEntries(ids.map((id, i) => [`cpa/${id}`, routes.slice(i + 1)]));
save("settings.json", {
  defaultProvider: "cpa", defaultModel: ids[0], defaultThinkingLevel: chain[0].effort,
  todo: { firstTurnPlan: "off" },
  terminal: { timeoutAction: "kill" },
  retry: { enabled: true, modelFallback: true, fallbackRevertPolicy: "never", fallbackChains },
});
