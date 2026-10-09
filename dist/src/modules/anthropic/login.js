import { parseAnthropicSetup } from "./config.js";
import { readAnthropicPolicies, saveAnthropicProvider } from "./store.js";
function defaultModel(catalog, preferred) {
    const model = catalog.find(({ id }) => id === preferred)
        ?? catalog.find(({ id }) => id === "claude-opus-5-5")
        ?? catalog[0];
    if (!model)
        throw new Error("The native Anthropic catalog is empty");
    return model;
}
async function prompt(interaction, value) {
    interaction.signal?.throwIfAborted();
    const answer = await interaction.prompt(value);
    interaction.signal?.throwIfAborted();
    return answer;
}
export async function loginAnthropicApiKey(options) {
    const existing = readAnthropicPolicies(options.agentDir).find(({ id }) => id === options.providerId);
    const mode = await prompt(options.interaction, {
        type: "select",
        message: "Anthropic API setup",
        options: existing
            ? [
                { id: "current", label: "Keep current settings" },
                { id: "customize", label: "Customize" },
            ]
            : [
                { id: "defaults", label: "Use defaults" },
                { id: "customize", label: "Customize" },
            ],
    });
    let input;
    switch (mode) {
        case "current":
            if (!existing)
                throw new Error(`Unexpected Anthropic setup choice: ${mode}`);
            input = existing;
            break;
        case "defaults":
            if (existing)
                throw new Error(`Unexpected Anthropic setup choice: ${mode}`);
            input = parseAnthropicSetup({
                id: options.providerId,
                models: [defaultModel(options.catalog).id],
            });
            break;
        case "customize": {
            const preferred = defaultModel(options.catalog, existing?.models[0]);
            const baseUrl = await prompt(options.interaction, {
                type: "text",
                message: "Anthropic API base URL",
                placeholder: existing?.baseUrl ?? "https://api.anthropic.com",
            });
            const model = await prompt(options.interaction, {
                type: "select",
                message: "Default Anthropic model",
                options: options.catalog.map(({ id, name }) => ({ id, label: name })),
            });
            const cacheRetention = await prompt(options.interaction, {
                type: "select",
                message: "Prompt cache retention",
                options: [
                    { id: "none", label: "None" },
                    { id: "short", label: "Short (5 minutes)" },
                    { id: "long", label: "Long (1 hour)" },
                ],
            });
            input = parseAnthropicSetup({
                ...(existing ?? {}),
                id: options.providerId,
                baseUrl: baseUrl || existing?.baseUrl,
                models: [model || preferred.id],
                cacheRetention,
            });
            break;
        }
        default:
            throw new Error(`Unexpected Anthropic setup choice: ${mode}`);
    }
    const key = await prompt(options.interaction, {
        type: "secret",
        message: "Enter Anthropic API key",
    });
    if (key.trim() === "")
        throw new Error("Anthropic API key must not be empty");
    const policy = saveAnthropicProvider(options.agentDir, input, options.catalog);
    return { policy, credential: { type: "api_key", key } };
}
