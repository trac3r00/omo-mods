// Markdown's local images. Herdr 0.1.11's TextView draws no image nodes, so the text is cut at each local
// image reference and the picture goes in as a native `image()` block between the text blocks. Code spans
// and fences stay untouched. After the community Preview Plus mod (linziyanleo/herdr-mods).
import { resolveLink, kind } from "./paths.js";
import { loadMedia } from "./media.js";

// Blanks code so no image syntax inside it is taken for a picture; offsets stay the same.
function withoutCode(text) {
  let fence = null;
  return text.split(/(?<=\n)/).map((line) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker && !fence) { fence = marker[1]; return line.replace(/[^\n]/g, " "); }
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^\s*$/.test(line.slice(marker[0].length))) fence = null;
      return line.replace(/[^\n]/g, " ");
    }
    if (/^(?: {4}|\t)/.test(line)) return line.replace(/[^\n]/g, " ");
    return line.replace(/(`+)([^`]|(?!\1)`)*?\1/g, (value) => " ".repeat(value.length));
  }).join("");
}

const label = (value) => value.trim().replace(/\s+/g, " ").toLowerCase();

export function imageReferences(text) {
  const visible = withoutCode(text), references = [], definitions = new Map();
  for (const match of visible.matchAll(/^ {0,3}\[([^\]\n]+)\]:\s*(<[^>\n]+>|[^\s]+)/gm)) {
    const raw = match[2], start = match.index + match[0].lastIndexOf(raw);
    if (!definitions.has(label(match[1]))) definitions.set(label(match[1]), { start: start + (raw[0] === "<" ? 1 : 0), end: start + raw.length - (raw[0] === "<" ? 1 : 0) });
  }
  for (const match of visible.matchAll(/!\[((?:\\.|[^\]\\\n])*)\](?:\[([^\]\n]*)\])?/g)) {
    if ((visible.slice(0, match.index).match(/\\+$/)?.[0].length || 0) % 2) continue;
    const after = match.index + match[0].length;
    if (visible[after] === "(" && match[2] === undefined) {
      let start = after + 1;
      while (/\s/.test(visible[start] || "") && start < visible.length) start++;
      let end = start, depth = 0, angle = false;
      if (visible[start] === "<") { angle = true; start++; end = visible.indexOf(">", start); if (end < 0) continue; }
      else {
        for (; end < visible.length; end++) {
          const c = visible[end];
          if (c === "\\") { end++; continue; }
          if (c === "(") depth++;
          else if (c === ")") { if (!depth) break; depth--; }
          else if (/\s/.test(c) && !depth) break;
        }
      }
      const tailStart = end + (angle ? 1 : 0), tail = visible.slice(tailStart).match(/^\s*(?:(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\))\s*)?\)/);
      if (end > start && tail) references.push({ start, end, imageStart: match.index, imageEnd: tailStart + tail[0].length, alt: match[1] });
    } else {
      const definition = definitions.get(label(match[2] || match[1]));
      if (definition) references.push({ ...definition, imageStart: match.index, imageEnd: after, alt: match[1] });
    }
  }
  return references.map((ref) => {
    const href = text.slice(ref.start, ref.end);
    // A linked image follows its enclosing link when clicked.
    const outer = visible[ref.imageStart - 1] === "[" ? visible.slice(ref.imageEnd).match(/^\]\((<[^>\n]+>|(?:\\.|[^\s)\n])+)(?:\s+"[^"]*")?\)/) : null;
    return { ...ref, href, ...(outer ? { imageStart: ref.imageStart - 1, imageEnd: ref.imageEnd + outer[0].length, link: outer[1].replace(/^<|>$/g, "") } : {}) };
  });
}

/** Splits `text` into blocks: `{ text }` for Markdown and `{ media, href, alt }` for a staged local image.
 *  `files`: the images referenced (to watch); `unavailable`: some couldn't be staged. */
export async function stageMarkdown(text, file, on) {
  const blocks = [], files = new Set(), staged = new Map();
  let unavailable = false, cursor = 0;
  for (const ref of imageReferences(text)) {
    try {
      const link = resolveLink(file, ref.href);
      if (!link.file || kind(link.file) !== "image") continue;
      files.add(link.file);
      if (on) { unavailable = true; continue; }
      if (!staged.has(link.file)) staged.set(link.file, await loadMedia(link.file, on));
      if (ref.imageStart > cursor) blocks.push({ text: text.slice(cursor, ref.imageStart) });
      blocks.push({ media: staged.get(link.file), href: ref.link || ref.href, alt: ref.alt });
      cursor = ref.imageEnd;
    } catch { unavailable = true; }
  }
  if (cursor < text.length || !blocks.length) blocks.push({ text: text.slice(cursor) });
  // Every text block gets the document's reference definitions, so links still resolve after a picture.
  const visible = withoutCode(text), definitions = [...visible.matchAll(/^ {0,3}\[[^\]\n]+\]:[^\n]*/gm)].map((match) => text.slice(match.index, match.index + match[0].length)).join("\n");
  if (definitions && blocks.length > 1) for (const block of blocks) if (block.text) block.text += "\n\n" + definitions;
  return { blocks, files: [...files], unavailable };
}
