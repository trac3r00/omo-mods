import { afterEach, expect, onTestFinished, test } from "bun:test";
import { getCapabilities, Markdown, setCapabilities, Text, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "../.host/deps/@earendil-works/pi-tui/dist/index.js";
import type { MarkdownTheme } from "@earendil-works/pi-tui";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readDashboardConfig, writeDashboardConfig } from "../src/modules/dashboard/config.ts";
import { posixTest, windows } from "./platform.ts";
import { FileLinker, fileLinkURL, stripFileLinks } from "../src/modules/herdr/file-links.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function box(): string {
	const root = mkdtempSync(join(tmpdir(), "omo-herdr-links-"));
	roots.push(root);
	mkdirSync(join(root, "src"));
	mkdirSync(join(root, "folder.ts"));
	for (const file of ["README.md", "src/main.ts", ...(windows ? [] : ["space #?%.ts"]), "한글.ts"]) writeFileSync(join(root, file), "fixture");
	return root;
}
const urls = (text: string): string[] => [...text.matchAll(/\x1b\]8;;(omo-open:\/\/[^\x1b]+)\x1b\\/g)].map((match) => match[1] ?? "");

posixTest("existing absolute, cwd and home paths retain punctuation and line hints", () => {
	const root = box();
	const linker = new FileLinker(root, { home: root });
	const text = `${root}/README.md:42:3, ./src/main.ts ../${root.split("/").at(-1)}/README.md ~/README.md \`README.md:7\` missing.ts folder.ts ordinary`;
	const result = linker.linkify(text);
	expect(urls(result)).toEqual([
		fileLinkURL(`${root}/README.md:42:3`), fileLinkURL(`${root}/src/main.ts`),
		fileLinkURL(`${root}/README.md`), fileLinkURL(`${root}/README.md`), fileLinkURL(`${root}/README.md:7`),
	]);
	expect(stripFileLinks(result)).toBe(text);
	expect(urls(result).some((url) => /\/(?:missing|folder)\.ts$/.test(url))).toBe(false);
});

posixTest("quoted spaces, unicode and reserved characters use segment encoding", () => {
	const root = box();
	const linker = new FileLinker(root);
	const result = linker.linkify('"space #?%.ts" `한글.ts`');
	expect(urls(result)).toEqual([fileLinkURL(join(root, "space #?%.ts")), fileLinkURL(join(root, "한글.ts"))]);
	expect(urls(result)[0]).toContain("space%20%23%3F%25.ts");
	expect(decodeURIComponent(new URL(urls(result)[0] ?? "").pathname)).toBe(join(root, "space #?%.ts"));
});

posixTest("existing hyperlinks are not nested and web URLs are not treated as files", () => {
	const root = box();
	const linker = new FileLinker(root);
	const source = "README.md";
	const linked = linker.linkify(source);
	expect(linker.linkify(linked)).toBe(linked);
	const web = "\x1b]8;;https://example.com\x1b\\README.md\x1b]8;;\x1b\\";
	expect(linker.linkify(web)).toBe(web);
	expect(stripFileLinks(web)).toBe(web);
	expect(linker.linkify("https://example.com/README.md file:///README.md")).toBe("https://example.com/README.md file:///README.md");
	const native = `\x1b]8;;${pathToFileURL(join(root, "README.md")).href}\x07\x1b[32mREADME.md\x1b[0m\x1b]8;;\x07`;
	const redirected = linker.linkify(native);
	expect(urls(redirected)).toEqual([fileLinkURL(join(root, "README.md"))]);
	expect(stripFileLinks(redirected)).toBe("\x1b[32mREADME.md\x1b[0m");
	expect(visibleWidth(redirected)).toBe(visibleWidth(native));
	const remote = "\x1b]8;;file://server/README.md\x07README.md\x1b]8;;\x07";
	expect(linker.linkify(remote)).toBe(remote);
	const relative = "\x1b]8;;src/main.ts:2:3\x07source\x1b]8;;\x07";
	expect(urls(linker.linkify(relative))).toEqual([fileLinkURL(join(root, "src/main.ts") + ":2:3")]);
});

posixTest("color boundaries preserve visible text, terminal width and truncation", () => {
	const root = box();
	const linker = new FileLinker(root);
	const source = "前 \x1b[32msrc/\x1b[1mmain.ts:2:3\x1b[0m tail";
	const linked = linker.linkify(source);
	expect(urls(linked)).toEqual([fileLinkURL(`${root}/src/main.ts:2:3`)]);
	expect(stripFileLinks(linked)).toBe(source);
	expect(visibleWidth(linked)).toBe(visibleWidth(source));
	for (const width of [1, 4, 12, 20, 80]) {
		expect(visibleWidth(truncateToWidth(linked, width))).toBe(visibleWidth(truncateToWidth(source, width)));
		expect(wrapTextWithAnsi(linked, width).map(visibleWidth)).toEqual(wrapTextWithAnsi(source, width).map(visibleWidth));
	}
});

posixTest("real Markdown and Text components preserve OSC links through code and wrapping", () => {
	const terminal = getCapabilities();
	onTestFinished(() => setCapabilities(terminal));
	setCapabilities({ ...terminal, hyperlinks: true });
	const root = box();
	const linker = new FileLinker(root);
	const identity = (text: string): string => text;
	const theme: MarkdownTheme = {
		heading: identity, link: identity, linkUrl: identity, code: identity, codeBlock: identity,
		codeBlockBorder: identity, quote: identity, quoteBorder: identity, hr: identity, listBullet: identity,
		bold: identity, italic: identity, strikethrough: identity, underline: identity,
	};
	for (const source of ["README.md", "`README.md:2`", "**README.md**", "[README.md](README.md)", "[README.md](https://example.com)", "```text\nREADME.md\n```", `${root}/README.md\n~/README.md\nsrc/main.ts:2:3\nNOT_A_LINK`]) {
		for (const width of [8, 20, 80]) {
			const plain = new Markdown(source, 0, 0, theme).render(width);
			const linked = new Markdown(source, 0, 0, theme, undefined, { transform: (text) => linker.markdown(text) }).render(width).map((line) => linker.linkify(line));
			expect(linked.map(visibleWidth)).toEqual(plain.map(visibleWidth));
			// Local link targets the renderer already wrapped (relative markdown hrefs) are redirected to omo-open; web links stay.
			const localLink = /\x1b\]8;[^;]*;(?!https?:)[^\x07\x1b]+(?:\x07|\x1b\\)([\s\S]*?)\x1b\]8;;(?:\x07|\x1b\\)/g;
			expect(linked.map(stripFileLinks)).toEqual(plain.map((line) => line.replace(localLink, "$1")));
			if (source === "[README.md](README.md)") expect(urls(linked.join("\n")).every((url) => url.startsWith("omo-open://"))).toBe(true);
			if (source.includes("https://example.com")) expect(linked.join("\n")).toContain("https://example.com");
			if (!source.includes("https://") && (!source.includes("[") || width >= 20)) expect(urls(linked.join("\n")).length).toBeGreaterThan(0);
			const sentinel = linked.find((line) => line.includes("NOT_A_LINK"));
			if (sentinel) expect(urls(sentinel)).toHaveLength(0);
		}
	}
	const text = new Text(linker.linkify("README.md"), 0, 0).render(8);
	expect(text.map(visibleWidth)).toEqual(new Text("README.md", 0, 0).render(8).map(visibleWidth));
});

posixTest("existence cache bounds stats and refreshes positive and negative entries without sleeps", () => {
	let now = 0;
	const calls: string[] = [];
	let exists = true;
	const linker = new FileLinker("/project", { now: () => now, isFile: (path) => { calls.push(path); return exists; } });
	expect(urls(linker.linkify("plain words README.md missing.ts"))).toHaveLength(2);
	exists = false;
	linker.linkify("README.md missing.ts");
	expect(calls).toEqual(["/project/README.md", "/project/missing.ts"]);
	now = 2_000;
	expect(urls(linker.linkify("README.md missing.ts"))).toHaveLength(0);
	exists = true;
	expect(urls(linker.linkify("README.md"))).toHaveLength(0);
	now = 4_000;
	expect(urls(linker.linkify("README.md"))).toHaveLength(1);
	for (let index = 0; index < 513; index++) linker.linkify(`file${index}.ts`);
	const before = calls.length;
	linker.linkify("README.md");
	expect(calls.length).toBe(before + 1);
});

test("file links default on and persist dashboard toggle without changing other options", () => {
	const root = box();
	expect(readDashboardConfig(root).links).toBe(true);
	writeDashboardConfig(root, { mouse: true, links: false });
	expect(readDashboardConfig(root)).toMatchObject({ mouse: true, links: false });
	writeDashboardConfig(root, { links: true });
	expect(readDashboardConfig(root)).toMatchObject({ mouse: true, links: true });
});
