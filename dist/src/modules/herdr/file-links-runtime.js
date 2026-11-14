import { existsSync } from "node:fs";
import { inHerdrCore } from "../../shared/herdr-core.js";
import { FileLinker, stripFileLinks } from "./file-links.js";
import { linkHandlerPath, linkHandlerRegistered } from "./link-handler.js";
/**
 * The official transformer covers assistant Markdown before wrapping. Built-in tools have no
 * global renderer API: wrap only the exported presentation components, never transcript data.
 * inHerdrCore excludes shared RPC hosts, so this process has one terminal/cwd/config owner.
 */
export class HerdrFileLinks {
    linker;
    enabled = true;
    registered = false;
    checkedAt = 0;
    installed = false;
    tui;
    ui;
    restores = [];
    constructor(pi) {
        pi.registerMarkdownTransformer((markdown, context) => {
            const linker = this.linker;
            return context.messageType !== "user" && this.active() && linker ? linker.markdown(markdown) : markdown;
        });
    }
    active() {
        if (!this.enabled || !this.registered || !inHerdrCore())
            return false;
        if (Date.now() - this.checkedAt >= 2_000) {
            this.checkedAt = Date.now();
            this.installed = existsSync(linkHandlerPath());
        }
        return this.installed;
    }
    async start(ctx, enabled) {
        this.enabled = enabled;
        if (ctx.mode !== "tui" || !inHerdrCore())
            return;
        if (!enabled && !this.restores.length)
            return;
        this.linker = new FileLinker(ctx.cwd);
        this.registered = await linkHandlerRegistered();
        this.installed = this.registered;
        this.checkedAt = Date.now();
        if (!this.registered && !this.restores.length)
            return;
        if (!this.restores.length) {
            const { Text, Markdown } = await import("@earendil-works/pi-tui");
            for (const prototype of [Text.prototype, Markdown.prototype]) {
                const original = prototype.render;
                const self = this;
                const wrapped = function (width) {
                    const linker = self.linker;
                    const active = self.active();
                    return original.call(this, width).map((line) => active && linker ? linker.linkify(line) : stripFileLinks(line));
                };
                prototype.render = wrapped;
                this.restores.push(() => { if (prototype.render === wrapped)
                    prototype.render = original; });
            }
            // Capture the public TUI so toggles invalidate retained Markdown and tool-card caches.
            this.ui = ctx.ui;
            ctx.ui.setWidget("omo-file-links", (tui) => {
                this.tui = tui;
                return { render: () => [], invalidate: () => { } };
            });
        }
        this.tui?.invalidate();
        this.tui?.requestRender();
    }
    stop() {
        this.enabled = false;
        this.tui?.invalidate();
        for (const restore of this.restores.splice(0).reverse())
            restore();
        this.ui?.setWidget("omo-file-links", undefined);
        this.ui = undefined;
        this.tui = undefined;
        this.linker = undefined;
    }
}
