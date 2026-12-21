var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx, extraExtensions, ignoreCase) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        if (extraExtensions) {
            for (var extension in extraExtensions) {
                var suffix = path.slice(-extension.length);
                if (suffix === extension || ignoreCase && suffix.toLowerCase() === extension.toLowerCase()) {
                    var output = extraExtensions[extension];
                    return output === extension ? path : path.slice(0, -extension.length) + output;
                }
            }
        }
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
export function userTexts({ appendSystemPrompt, contextFiles = [] }) {
    return [appendSystemPrompt, ...contextFiles.map((file) => file.content)].filter((text) => !!text);
}
const occurrences = (text, part) => text.split(part).length - 1;
export function hasOwnBlock(prompt, block, options) {
    if (!prompt.includes(block))
        return false;
    if (!options)
        return prompt.endsWith(block);
    const quoted = userTexts(options).reduce((sum, text) => sum + (prompt.includes(text) ? occurrences(text, block) : 0), 0);
    return occurrences(prompt, block) > quoted;
}
// Only the extension loader resolves this package. A tsconfig path would override it under Bun.
const PRESETS = "@code-yeongyu/senpi/prompt-presets";
let native;
export function nativePresets() {
    return native ??= import(__rewriteRelativeImportExtension(PRESETS)).catch(() => undefined);
}
export function staticPrompt(pi, transform) {
    pi.on("before_agent_start", (event) => {
        const systemPrompt = transform(event.systemPrompt, event.systemPromptOptions);
        return systemPrompt === event.systemPrompt ? undefined : { systemPrompt, systemPromptCache: "stable" };
    }, { previewSafe: true });
}
