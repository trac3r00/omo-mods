import { statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { slashPath } from "../../shared/paths.js";
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|_[^\x1b]*(?:\x1b\\))/g;
const TOKENS = /(["'`])([^"'`\r\n]+)\1|[^\s<>"'`(){}\[\]\x00-\x1f]+/g;
export function fileLinkURL(path) {
    const slashed = slashPath(path);
    return `omo-open://${slashed.startsWith("/") ? "" : "/"}${slashed.split("/").map(encodeURIComponent).join("/")}`;
}
/** Only remove our links; leave web links and every byte of visible/styled text intact. */
export function stripFileLinks(text) {
    let own = false;
    return text.replace(/\x1b\]8;[^;]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/g, (sequence, url) => {
        if (url) {
            own = url.startsWith("omo-open://");
            return own ? "" : sequence;
        }
        const remove = own;
        own = false;
        return remove ? "" : sequence;
    });
}
/** Markdown parses the backslash in ST as a source escape. Use BEL until parsing is finished. */
export function canonicalFileLinks(text) {
    let own = false;
    return text.replace(/\x1b\]8;[^;]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/g, (sequence, url) => {
        if (url)
            own = url.startsWith("omo-open://");
        const result = own ? sequence.replace(/(?:\x07|\x1b\\)$/, "\x1b\\") : sequence;
        if (!url)
            own = false;
        return result;
    });
}
/** Bounded positive/negative cache: stat only filename candidates, never ordinary words. */
export class FileLinker {
    cache = new Map();
    cwd;
    options;
    windows = process.platform === "win32";
    constructor(cwd, options = {}) {
        this.cwd = cwd;
        this.options = options;
    }
    exists(path) {
        const now = (this.options.now ?? Date.now)();
        const cached = this.cache.get(path);
        if (cached && now - cached.at < 2_000)
            return cached.file;
        let file = false;
        try {
            file = this.options.isFile ? this.options.isFile(path) : statSync(path).isFile();
        }
        catch {
            // Missing, inaccessible and no longer mounted paths remain plain text.
        }
        const oldest = this.cache.keys().next().value;
        if (this.cache.size >= 512 && oldest !== undefined)
            this.cache.delete(oldest);
        this.cache.set(path, { at: now, file });
        return file;
    }
    markdown(text) {
        // OSC contains "]": injecting it into a Markdown label/destination changes the parse.
        // Decorate those messages after rendering instead, preserving the author's links.
        return text.includes("[") ? text : this.linkify(text, "\x07");
    }
    linkify(text, terminator = "\x1b\\") {
        // Tool headers use file://; Markdown links can use relative paths. Preserve web targets.
        text = text.replace(/(\x1b\]8;[^;]*;)([^\x07\x1b]+)(\x07|\x1b\\)/g, (sequence, open, target, end) => {
            try {
                let path = target;
                if (target.startsWith("file://")) {
                    const url = new URL(target);
                    if (url.search || url.hash)
                        return sequence;
                    path = fileURLToPath(url);
                }
                else if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(target))
                    return sequence;
                const hint = /:\d+(?::\d+)?$/.exec(path)?.[0] ?? "";
                if (hint)
                    path = path.slice(0, -hint.length);
                const absolute = path.startsWith("~/") ? join(this.options.home ?? homedir(), path.slice(2)) : resolve(this.cwd, path);
                if (/(?:^|\/)[^/]+\.[\p{L}\p{N}_-]+$/u.test(path) && this.exists(absolute))
                    return `${open}${fileLinkURL(absolute + hint)}${end}`;
            }
            catch {
                // Nonlocal or malformed file URLs keep their existing target.
            }
            return sequence;
        });
        text = canonicalFileLinks(text);
        if (!text.includes("."))
            return text;
        // Match visible text across SGR color boundaries, retaining exact byte offsets.
        let visible = "";
        const starts = [];
        const ends = [];
        const linked = [];
        let offset = 0;
        let inLink = false;
        for (const escape of text.matchAll(ANSI)) {
            const index = escape.index;
            for (; offset < index; offset++) {
                starts.push(offset);
                ends.push(offset + 1);
                linked.push(inLink);
                visible += text[offset];
            }
            const hyperlink = /^\x1b\]8;[^;]*;([^\x07\x1b]*)/.exec(escape[0]);
            if (hyperlink)
                inLink = Boolean(hyperlink[1]);
            offset += escape[0].length;
        }
        for (; offset < text.length; offset++) {
            starts.push(offset);
            ends.push(offset + 1);
            linked.push(inLink);
            visible += text[offset];
        }
        const replacements = [];
        for (const match of visible.matchAll(TOKENS)) {
            const quoted = match[2] !== undefined;
            let candidate = match[2] ?? match[0];
            let start = match.index + (quoted ? 1 : 0);
            const emphasis = quoted ? null : /^(\*{1,3}|_{1,3}|~~)(.+)\1$/.exec(candidate);
            if (emphasis?.[1] && emphasis[2]) {
                start += emphasis[1].length;
                candidate = emphasis[2];
            }
            candidate = candidate.replace(/[.,;:!?]+$/, "");
            if (!candidate || /(?:^[a-z][a-z\d+.-]*:\/\/|[=<>])/i.test(candidate) || (!this.windows && candidate.includes("\\")))
                continue;
            const hint = /:\d+(?::\d+)?$/.exec(candidate)?.[0] ?? "";
            const written = hint ? candidate.slice(0, -hint.length) : candidate;
            const path = this.windows ? written.replaceAll("\\", "/") : written;
            if (!/(?:^|\/)[^/]+\.[\p{L}\p{N}_-]+$/u.test(path))
                continue;
            if (linked.slice(start, start + candidate.length).some(Boolean))
                continue;
            const absolute = path.startsWith("~/") ? join(this.options.home ?? homedir(), path.slice(2)) : isAbsolute(path) ? path : resolve(this.cwd, path);
            if (!this.exists(absolute))
                continue;
            const byteStart = starts[start];
            const byteEnd = ends[start + candidate.length - 1];
            if (byteStart !== undefined && byteEnd !== undefined)
                replacements.push({ start: byteStart, end: byteEnd, url: fileLinkURL(absolute + hint) });
        }
        for (const { start, end, url } of replacements.reverse()) {
            text = `${text.slice(0, start)}\x1b]8;;${url}${terminator}${text.slice(start, end)}\x1b]8;;${terminator}${text.slice(end)}`;
        }
        return text;
    }
}
