// Paths and links, with no herdr import: what a file is (markdown, image, pdf, text), where a Markdown link
// points, and how big a picture is at a zoom. After the community Preview Plus mod (linziyanleo/herdr-mods).
const IMAGES = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"]);
// Formats GPUI can't decode: the staging step re-encodes them as PNG.
export const CONVERTED = new Set(["tiff", "tif", "heic", "heif", "icns"]);

/** @param {string} path */
export const windowsPath = (path) => /^(?:[a-z]:[\\/]|\\\\|\/\/)/i.test(path);
/** @param {string} path */
export const pathKey = (path) => windowsPath(path) ? path.toLowerCase() : path;

export function normalize(path) {
  const source = windowsPath(path) ? path.replaceAll("\\", "/").replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\/(?=[a-z]:\/)/i, "") : path;
  const prefix = source.startsWith("//") ? "//" : source.startsWith("/") ? "/" : /^[a-z]:\//i.test(source) ? source.slice(0, 3) : "";
  const floor = prefix === "//" ? 2 : 0; // The UNC server and share form the root.
  const parts = [];
  for (const part of source.slice(prefix.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length > floor && parts.at(-1) !== "..") parts.pop();
    else if (part !== ".." || !prefix) parts.push(part);
  }
  return prefix + parts.join("/") || ".";
}

export const absolute = (path) => /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path);
export const basename = (path) => normalize(path).split("/").pop() || path;
export function dirname(path) {
  const value = normalize(path), index = value.lastIndexOf("/");
  if (/^\/\/[^/]+\/[^/]+$/.test(value)) return value;
  return index === 0 ? "/" : index === 2 && value[1] === ":" ? value.slice(0, 3) : index < 0 ? "." : value.slice(0, index);
}
export const join = (base, path) => normalize(absolute(path) ? path : `${base.replace(/\/$/, "")}/${path}`);
// A file reference as programs print them, `path:line[:column]`, without the punctuation that may trail it.
export function reference(value) {
  const clean = value.trim().replace(/[.,;:!?)\]}>'"`]+$/, "");
  const hint = clean.match(/:(\d+)(?::(\d+))?$/);
  return { path: hint ? clean.slice(0, hint.index) : clean, line: hint ? Number(hint[1]) : null, column: hint?.[2] ? Number(hint[2]) : null };
}
// Absolute and home-relative paths stand; anything else is taken from `cwd`.
export function resolvePath(path, cwd) {
  if (windowsPath(path)) return normalize(path);
  if (path.startsWith("~\\") && windowsPath(cwd)) return path.replaceAll("\\", "/");
  return absolute(path) || path.startsWith("~/") ? path : join(cwd, path);
}

// file:///C:/... and omo-open:///C%3A/... have a URI slash before the drive.
/** @param {string} path */
export const decodeFilePath = (path) => decodeURIComponent(path).replace(/^\/(?=[a-z]:[\\/])/i, "");
export const extension = (path) => { const name = basename(path); return name.includes(".") ? name.split(".").pop().toLowerCase() : ""; };
export function kind(path) {
  const ext = extension(path);
  if (IMAGES.has(ext) || CONVERTED.has(ext)) return "image";
  if (ext === "pdf") return "pdf";
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown";
  return "text";
}

// Where a Markdown link goes: the web, nowhere (a fragment), or a file beside the one that links to it.
export function resolveLink(file, href) {
  const raw = href.trim();
  const link = raw.startsWith("\\\\") ? raw : raw.replace(/\\([\\`*{}\[\]()#+.!_> -])/g, "$1");
  if (/^https?:\/\//i.test(link)) return { url: link };
  if (link.startsWith("//")) return { url: `https:${link}` };
  if (!link || link.startsWith("#")) return { anchor: true };
  if (/^[a-z][a-z\d+.-]*:/i.test(link) && !/^[a-z]:[\\/]/i.test(link) && !link.startsWith("file:///")) throw new Error("This link type cannot be opened here.");
  let path = link.replace(/[?#].*$/, "").replace(/^file:\/\//, "");
  try { path = link.startsWith("file:///") ? decodeFilePath(path) : decodeURIComponent(path); } catch { throw new Error("This link contains an invalid file path."); }
  return { file: join(dirname(file), path) };
}

// A picture's size on screen: at `zoom`, or fitted to the viewport (less its padding). Pictures that are
// smaller than the viewport stay at their own size when `shrinkOnly`; a rendered PDF page always fills it.
export function fitSize(width, height, viewport, zoom, shrinkOnly = false, padding = 28) {
  let scale = zoom;
  if (scale === null) {
    scale = Math.min(Math.max(1, viewport.width - padding) / width, Math.max(1, viewport.height - padding) / height);
    if (shrinkOnly) scale = Math.min(1, scale);
  }
  return { width: Math.max(1, width * scale), height: Math.max(1, height * scale), scale };
}
