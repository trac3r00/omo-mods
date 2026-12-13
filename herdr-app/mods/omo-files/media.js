// Pictures and PDF pages for the preview. GPUI draws images from a path under the app home, so a picture is
// staged into this mod's `.cache/` (a hidden folder: writes there don't reload the mod) and a PDF page is
// rendered there as a PNG. On macOS one `osascript` JavaScript does both with Foundation, AppKit and PDFKit;
// elsewhere Python 3 stages images and PDFs have no preview. File paths travel as arguments, never in code.
// After the community Preview Plus mod (linziyanleo/herdr-mods).
import { exec, appHome, window } from "herdr";
import { extension, CONVERTED } from "./paths.js";

const CACHE = "mods/omo-files/.cache";
const KEEP = 300, EVICT_AT = 400;

export const MAC_MEDIA = String.raw`
ObjC.import('Foundation');
ObjC.import('AppKit');
function run(args) {
  var source = args[0], cache = args[1], pageNumber = Number(args[2]), mode = args[3], prefix = args[4], keep = Number(args[5]), evictAt = Number(args[6]);
  var fm = $.NSFileManager.defaultManager;
  var attrs = fm.attributesOfItemAtPathError($(source), null);
  if (!attrs) throw new Error('This file is no longer available or cannot be read.');
  var signature = source + ':' + ObjC.unwrap(attrs.objectForKey($.NSFileModificationDate).timeIntervalSince1970) + ':' + ObjC.unwrap(attrs.objectForKey($.NSFileSize));
  var hash1 = 2166136261, hash2 = 5381;
  for (var i = 0; i < signature.length; i++) { hash1 = Math.imul(hash1 ^ signature.charCodeAt(i), 16777619); hash2 = Math.imul(hash2, 33) ^ signature.charCodeAt(i); }
  var stamp = (hash1 >>> 0).toString(16) + '-' + (hash2 >>> 0).toString(16);
  var ext = source.split('.').pop().toLowerCase(), width, height, pages = 1, data = null;
  if (mode === 'pdf') {
    ObjC.import('PDFKit');
    var document = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath($(source)));
    if (!document || document.isLocked) throw new Error('This PDF is locked or cannot be read.');
    pages = Number(document.pageCount);
    if (!pages) throw new Error('This PDF has no pages.');
    pageNumber = Math.max(1, Math.min(pages, pageNumber));
    var page = document.pageAtIndex(pageNumber - 1), bounds = page.boundsForBox(0);
    width = bounds.size.width; height = bounds.size.height;
    var scale = Math.min(2, 2048 / Math.max(width, height));
    var bitmap = page.thumbnailOfSizeForBox($.NSMakeSize(width * scale, height * scale), 0);
    var rep = $.NSBitmapImageRep.imageRepWithData(bitmap.TIFFRepresentation);
    width = Number(rep.pixelsWide); height = Number(rep.pixelsHigh);
    data = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
    ext = 'png';
  } else if (ext === 'svg') {
    var text = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError($(source), $.NSUTF8StringEncoding, null));
    var box = text.match(/\bviewBox\s*=\s*['"]\s*([-\d.e+]+)[ ,]+([-\d.e+]+)[ ,]+([\d.e+]+)[ ,]+([\d.e+]+)\s*['"]/i);
    var w = text.match(/\bwidth\s*=\s*['"]([\d.]+)(?:px)?['"]/i), h = text.match(/\bheight\s*=\s*['"]([\d.]+)(?:px)?['"]/i);
    width = w ? Number(w[1]) : box ? Number(box[3]) : 300;
    height = h ? Number(h[1]) : box ? Number(box[4]) : 150;
  } else {
    var picture = $.NSImage.alloc.initWithContentsOfFile($(source));
    if (!picture) throw new Error('This image cannot be decoded.');
    var first = picture.representations.objectAtIndex(0);
    width = Number(first.pixelsWide) || picture.size.width;
    height = Number(first.pixelsHigh) || picture.size.height;
    if (mode === 'convert') {
      var converted = $.NSBitmapImageRep.imageRepWithData(picture.TIFFRepresentation);
      width = Number(converted.pixelsWide); height = Number(converted.pixelsHigh);
      data = converted.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
      ext = 'png';
    }
  }
  if (!(width > 0 && height > 0)) throw new Error('This file has invalid image dimensions.');
  if (!fm.createDirectoryAtPathWithIntermediateDirectoriesAttributesError($(cache), true, $(), null)) throw new Error('Cannot create the preview cache.');
  var name = stamp + (mode === 'pdf' ? '-page-' + pageNumber : '') + '.' + ext, destination = cache + '/' + name;
  if (!fm.fileExistsAtPath($(destination))) {
    var temporary = destination + '.' + ObjC.unwrap($.NSUUID.UUID.UUIDString);
    var written = data ? data.writeToFileAtomically($(temporary), true) : fm.copyItemAtPathToPathError($(source), $(temporary), null);
    if (!written) throw new Error('Cannot write the preview cache.');
    if (!fm.moveItemAtPathToPathError($(temporary), $(destination), null)) {
      fm.removeItemAtPathError($(temporary), null);
      if (!fm.fileExistsAtPath($(destination))) throw new Error('Cannot finish the preview cache.');
    }
  }
  var listing = fm.contentsOfDirectoryAtPathError($(cache), null);
  if (listing && Number(listing.count) > evictAt) {
    var items = [];
    for (var k = 0; k < Number(listing.count); k++) {
      var full = cache + '/' + ObjC.unwrap(listing.objectAtIndex(k)), a = fm.attributesOfItemAtPathError($(full), null);
      items.push({ path: full, at: a ? ObjC.unwrap(a.objectForKey($.NSFileModificationDate).timeIntervalSince1970) : 0 });
    }
    items.sort(function (p, q) { return p.at - q.at; });
    for (var m = 0; m < items.length - keep; m++) if (items[m].path !== destination) fm.removeItemAtPathError($(items[m].path), null);
  }
  return JSON.stringify({ path: prefix + '/' + name, width: width, height: height, pages: pages, page: pageNumber });
}`;

export const PYTHON_IMAGE = String.raw`
import hashlib, json, os, re, shutil, struct, sys, tempfile
source, cache, prefix = sys.argv[1:4]
stat = os.stat(source)
signature = source + ':' + str(stat.st_mtime_ns) + ':' + str(stat.st_size)
ext = source.rsplit('.', 1)[-1].lower()
with open(source, 'rb') as handle:
    data = handle.read(1024 * 1024)
if ext == 'svg':
    text = data.decode('utf-8-sig')
    box = re.search(r'\bviewBox\s*=\s*[\x22\x27]([^\x22\x27]+)', text, re.I)
    box = [float(n) for n in re.split(r'[ ,]+', box[1].strip())] if box else [0, 0, 300, 150]
    def dimension(key, fallback):
        match = re.search(r'\b' + key + r'\s*=\s*[\x22\x27]([\d.]+)(?:px)?[\x22\x27]', text, re.I)
        return float(match[1]) if match else fallback
    width, height = dimension('width', box[2]), dimension('height', box[3])
elif data.startswith(b'\x89PNG\r\n\x1a\n'):
    width, height = struct.unpack('>II', data[16:24])
elif data.startswith(b'GIF8'):
    width, height = struct.unpack('<HH', data[6:10])
elif data.startswith(b'BM'):
    width, height = struct.unpack('<ii', data[18:26]); height = abs(height)
elif data.startswith(b'\xff\xd8'):
    i = 2
    while i < len(data):
        if data[i] != 255: i += 1; continue
        while data[i] == 255: i += 1
        marker = data[i]; i += 1
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7: continue
        size = int.from_bytes(data[i:i+2], 'big')
        if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            height, width = struct.unpack('>HH', data[i+3:i+7]); break
        if size < 2: raise ValueError('Invalid JPEG')
        i += size
    else: raise ValueError('Cannot read JPEG dimensions')
elif data[:4] == b'RIFF' and data[8:12] == b'WEBP':
    if data[12:16] == b'VP8X':
        width, height = 1 + int.from_bytes(data[24:27], 'little'), 1 + int.from_bytes(data[27:30], 'little')
    elif data[12:16] == b'VP8L':
        bits = int.from_bytes(data[21:25], 'little'); width, height = (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1
    else:
        width, height = struct.unpack('<HH', data[26:30]); width &= 0x3fff; height &= 0x3fff
else: raise ValueError('This image format cannot be decoded')
if width <= 0 or height <= 0: raise ValueError('Invalid image dimensions')
os.makedirs(cache, exist_ok=True)
name = hashlib.sha256(signature.encode()).hexdigest() + '.' + ext
destination = os.path.join(cache, name)
if not os.path.exists(destination):
    fd, temporary = tempfile.mkstemp(dir=cache)
    os.close(fd)
    try:
        shutil.copyfile(source, temporary)
        os.replace(temporary, destination)
    finally:
        if os.path.exists(temporary): os.unlink(temporary)
print(json.dumps(dict(path=prefix + '/' + name, width=width, height=height, pages=1, page=1)))
`;

/** Stages `file` (an image, or page `page` of a PDF) and answers `{ path, width, height, pages, page }`,
 *  `path` relative to the app home for `image()`. Local files only. */
export async function loadMedia(file, on, page = 1, type = "image") {
  if (on) throw new Error("Image and PDF previews are only available for files on this machine.");
  const platform = window()?.platform;
  if (type === "pdf" && platform !== "macos") throw new Error("PDF previews need macOS (PDFKit). Use Open to view this file.");
  const cache = `${appHome()}/${CACHE}`;
  const mode = type === "pdf" ? "pdf" : CONVERTED.has(extension(file)) ? "convert" : "image";
  if (mode === "convert" && platform !== "macos") throw new Error("This image format can only be previewed on macOS. Use Open to view it.");
  const result = platform === "macos"
    ? await exec("osascript", ["-l", "JavaScript", "-e", MAC_MEDIA, file, cache, String(page), mode, CACHE, String(KEEP), String(EVICT_AT)])
    : await exec(platform === "windows" ? "python" : "python3", ["-c", PYTHON_IMAGE, file, cache, CACHE]);
  if (result.code !== 0) throw new Error(result.stderr.trim().replace(/^.*Error: /, "") || "Cannot preview this file.");
  const media = JSON.parse(result.stdout.trim());
  if (!media.path?.startsWith(`${CACHE}/`) || !(media.width > 0 && media.height > 0 && media.pages > 0)) throw new Error("The preview returned invalid data.");
  return media;
}

/** Opens a local file in the system's application for it. */
export async function openFile(file, on) {
  if (on) throw new Error("Open is only available for files on this machine.");
  const platform = window()?.platform;
  const result = platform === "windows"
    ? await exec("explorer.exe", [file.replaceAll("/", "\\")])
    : await exec(platform === "macos" ? "open" : "xdg-open", [file]);
  if (result.code !== 0) throw new Error("The system application could not open this file.");
}
