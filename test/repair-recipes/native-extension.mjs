import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
// pi-ai as the engine loads it: bundled inside the engine through 5.1.0, hoisted beside it from 5.1.4.
const engine = process.env.SENPI_TEST_PACKAGE_ROOT;
const ai = [engine, resolve(engine, "../../..")].map((base) => join(base, "node_modules/@earendil-works/pi-ai"))
  .find((dir) => existsSync(join(dir, "package.json")));
const { fauxAssistantMessage, fauxProvider } = await import(pathToFileURL(join(ai, "dist/index.js")).href);

export default function routingQa(pi) {
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== "https://chatgpt.com/backend-api/wham/usage") {
      throw new Error("QA forbids unexpected network access");
    }
    const token = new Headers(init?.headers).get("authorization").slice("Bearer ".length);
    const account = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString())
      ["https://api.openai.com/auth"].chatgpt_account_id;
    const exhausted = account === "quota-a";
    return Response.json({
      rate_limit: { allowed: !exhausted, limit_reached: exhausted, primary_window: { used_percent: exhausted ? 100 : 20 } },
      credits: { has_credits: false },
    });
  };
  const faux = fauxProvider({ provider: "chatgpt-subscription" });
  faux.setResponses(Array.from({ length: 20 }, (_, index) => fauxAssistantMessage(
    process.env.QA_WORKER ? `<title>QA_ROUTING_OK_${index + 1}</title>` : `QA_ROUTING_OK_${index + 1}`,
  )));
  pi.on("session_start", async (_event, ctx) => {
    const runtime = ctx.modelRegistry.modelRuntime;
    const provider = runtime.getProvider("chatgpt-subscription");
    if (!provider) throw new Error("Missing Codex provider");
    const checked = produce => (model, context, options) => {
      const claims = JSON.parse(Buffer.from(options.apiKey.split(".")[1], "base64url").toString());
      if (claims["https://api.openai.com/auth"].chatgpt_account_id !== "quota-b") {
        throw new Error("QA detected generation outside the eligible account");
      }
      console.error(`QA_AUTH_OK_${faux.getCallLog().length + 1}`);
      return produce(model, context, options);
    };
    await runtime.registerNativeProvider({
      ...provider, stream: checked(faux.provider.stream), streamSimple: checked(faux.provider.streamSimple),
    }, { refresh: false });
  });
  pi.on("agent_end", () => {
    const attempts = faux.getCallLog();
    if (!attempts.length || attempts.some((call) => {
      const claims = JSON.parse(Buffer.from(call.options.apiKey.split(".")[1], "base64url").toString());
      return claims["https://api.openai.com/auth"].chatgpt_account_id !== "quota-b";
    })) throw new Error("QA detected generation outside the eligible account");
    if (!process.env.QA_TUI) console.error("QA_SELECTED_READY");
  });
}
