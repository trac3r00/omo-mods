var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { existsSync } from "node:fs";
import { join } from "node:path";
import { herdrAppHome } from "./app-mods.js";
const OPS = ["tabs", "open", "navigate", "back", "forward", "reload", "close", "snapshot", "read", "click", "type", "press", "scroll", "eval", "screenshot", "dialog", "wait", "extensions", "install", "uninstall", "extension"];
/** The engine client Herdr.app's Web tab runs (installed with its mods), loaded only when a call needs it. */
export function webClientPath(home = herdrAppHome()) { return join(home, "mods", "omo-web", "engine", "client.ts"); }
/** Snapshot elements and page text read best as text; everything else as compact JSON. */
export function webResultText(data) {
    const { elements, text, ...rest } = data;
    return [JSON.stringify(rest), typeof elements === "string" && elements ? `elements:\n${elements}` : "", typeof text === "string" && text ? `text:\n${text}` : ""].filter(Boolean).join("\n\n");
}
/**
 * The `web` tool: the agent drives the same live pages as the Web tab in Herdr.app's right panel (a dedicated headless
 * Chromium), so the person sees what it does and can take over. Registered only where that Web tab is installed.
 */
export function registerWebTool(pi, client = webClientPath()) {
    if (!existsSync(client))
        return;
    let call;
    pi.registerTool({
        name: "web", label: "Web tab",
        description: "Use the Web tab in Herdr's right panel (a real browser the person sees). open a url, snapshot to list elements as [ref], then click/type by ref; read for text; screenshot saves a PNG path; dialog answers alert/confirm/prompt; install adds a Chrome extension (Web Store link/id or folder). Pages a site opens become tabs.",
        parameters: { type: "object", properties: {
                op: { type: "string", enum: [...OPS] },
                url: { type: "string" }, tab: { type: "string", description: "Tab id; default the tab shown" },
                ref: { type: "number", description: "Element ref from the last snapshot" }, selector: { type: "string", description: "CSS selector instead of ref" },
                text: { type: "string", description: "type: text to enter; wait: text to wait for; dialog: prompt answer" },
                submit: { type: "boolean" }, clear: { type: "boolean" }, key: { type: "string", description: "press: e.g. enter, escape, cmd+a" },
                expression: { type: "string", description: "eval: JavaScript run in the page" }, dy: { type: "number" }, ms: { type: "number" },
                accept: { type: "boolean" }, full: { type: "boolean", description: "screenshot: whole page" },
                source: { type: "string", description: "install: Chrome Web Store link or id, or an extension folder" },
                id: { type: "string", description: "uninstall/extension: extension id from extensions" }, enabled: { type: "boolean", description: "extension: on or off" },
            }, required: ["op"], additionalProperties: false },
        async execute(_id, params) {
            const { op, ...args } = params;
            try {
                call ??= (await import(__rewriteRelativeImportExtension(client))).callEngine;
                return { content: [{ type: "text", text: webResultText(await call(op, args)) }], details: { op } };
            }
            catch (error) {
                return { content: [{ type: "text", text: `web ${op} failed: ${error instanceof Error ? error.message : String(error)}` }], details: { op }, isError: true };
            }
        },
    });
}
