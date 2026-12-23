// Pictures and PDF pages for the preview. GPUI draws images from a path under the app home, so a picture is
// staged into this mod's `.cache/` (a hidden folder: writes there don't reload the mod) and a PDF page is
// rendered there as a PNG. slop-ok: constraint of the GPUI host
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

export const LINUX_MEDIA = String.raw`
import glob, hashlib, json, os, re, shutil, struct, subprocess, sys, tempfile

def run(*args):
    return subprocess.run(args, capture_output=True, text=True, errors='replace', timeout=25)

def png_size(data):
    return struct.unpack('>II', data[16:24])

def pdf_page(source, page, work):
    out = os.path.join(work, 'page')
    if shutil.which('pdftoppm') and shutil.which('pdfinfo'):
        count = re.search(r'^Pages:\s+(\d+)', run('pdfinfo', source).stdout, re.M)
        if not count: sys.exit('This PDF is locked or cannot be read.')
        pages = int(count[1])
        if not pages: sys.exit('This PDF has no pages.')
        page = max(1, min(pages, page))
        size = re.search(r'size:\s+([\d.]+) x ([\d.]+)', run('pdfinfo', '-f', str(page), '-l', str(page), source).stdout)
        side = round(min(2 * max(float(size[1]), float(size[2])), 2048)) if size else 2048
        done = run('pdftoppm', '-f', str(page), '-l', str(page), '-singlefile', '-png', '-scale-to', str(side), source, out)
    elif shutil.which('mutool'):
        count = run('mutool', 'show', source, 'trailer/Root/Pages/Count').stdout.strip()
        if not count.isdigit(): sys.exit('This PDF is locked or cannot be read.')
        pages = int(count)
        if not pages: sys.exit('This PDF has no pages.')
        page = max(1, min(pages, page))
        done = run('mutool', 'draw', '-q', '-r', '144', '-w', '2048', '-h', '2048', '-o', out + '.png', source, str(page))
    else:
        sys.exit('PDF previews need pdftoppm or mutool. Install poppler-utils (or mupdf-tools).')
    if done.returncode or not os.path.exists(out + '.png'): sys.exit('This PDF is locked or cannot be read.')
    with open(out + '.png', 'rb') as handle:
        return handle.read(), pages, page

def converted(source, ext, work):
    heic = ext in ('heic', 'heif')
    tools = [t for t in (['heif-convert'] if heic else []) + ['magick', 'convert'] if shutil.which(t)]
    if not tools:
        sys.exit('Install libheif-examples (heif-convert) or imagemagick to preview HEIC images.' if heic
                 else 'Install imagemagick to preview ' + ext.upper() + ' images.')
    copy = os.path.join(work, 'input.' + ext)
    shutil.copyfile(source, copy)
    for tool in tools:
        out = os.path.join(work, 'output.png')
        done = run(tool, copy, out) if tool == 'heif-convert' else run(tool, copy + '[0]', 'png:' + out)
        made = sorted(glob.glob(os.path.join(glob.escape(work), 'output*.png')))
        if not done.returncode and made:
            with open(made[0], 'rb') as handle:
                return handle.read()
    sys.exit('This image cannot be decoded. ' + ('Install libheif-examples to preview HEIC images.' if heic
             else 'Check that imagemagick supports ' + ext.upper() + '.'))

def dimensions(source, ext):
    with open(source, 'rb') as handle:
        data = handle.read(1024 * 1024)
    if ext == 'svg':
        text = data.decode('utf-8-sig')
        box = re.search(r'\bviewBox\s*=\s*[\x22\x27]([^\x22\x27]+)', text, re.I)
        box = [float(n) for n in re.split(r'[ ,]+', box[1].strip())] if box else [0, 0, 300, 150]
        def dimension(key, fallback):
            match = re.search(r'\b' + key + r'\s*=\s*[\x22\x27]([\d.]+)(?:px)?[\x22\x27]', text, re.I)
            return float(match[1]) if match else fallback
        return dimension('width', box[2]), dimension('height', box[3])
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return png_size(data)
    if data.startswith(b'GIF8'):
        return struct.unpack('<HH', data[6:10])
    if data.startswith(b'BM'):
        width, height = struct.unpack('<ii', data[18:26])
        return width, abs(height)
    if data.startswith(b'\xff\xd8'):
        i = 2
        while i < len(data):
            if data[i] != 255: i += 1; continue
            while data[i] == 255: i += 1
            marker = data[i]; i += 1
            if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7: continue
            size = int.from_bytes(data[i:i+2], 'big')
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                height, width = struct.unpack('>HH', data[i+3:i+7])
                return width, height
            if size < 2: raise ValueError('Invalid JPEG')
            i += size
        raise ValueError('Cannot read JPEG dimensions')
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        if data[12:16] == b'VP8X':
            return 1 + int.from_bytes(data[24:27], 'little'), 1 + int.from_bytes(data[27:30], 'little')
        if data[12:16] == b'VP8L':
            bits = int.from_bytes(data[21:25], 'little')
            return (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1
        width, height = struct.unpack('<HH', data[26:30])
        return width & 0x3fff, height & 0x3fff
    raise ValueError('This image format cannot be decoded')

def main():
    source, cache, page, mode, prefix, keep, evict_at = sys.argv[1:8]
    page, keep, evict_at = int(page), int(keep), int(evict_at)
    if not os.path.isfile(source): sys.exit('This file is no longer available or cannot be read.')
    stat = os.stat(source)
    signature = source + ':' + str(stat.st_mtime_ns) + ':' + str(stat.st_size)
    ext = source.rsplit('.', 1)[-1].lower()
    data, pages, suffix = None, 1, ''
    with tempfile.TemporaryDirectory() as work:
        if mode == 'pdf':
            data, pages, page = pdf_page(source, page, work)
            suffix = '-page-' + str(page)
        elif mode == 'convert':
            data = converted(source, ext, work)
    if data is None:
        width, height = dimensions(source, ext)
    else:
        width, height = png_size(data)
        ext = 'png'
    if width <= 0 or height <= 0: sys.exit('This file has invalid image dimensions.')
    os.makedirs(cache, exist_ok=True)
    name = hashlib.sha256(os.fsencode(signature)).hexdigest() + suffix + '.' + ext
    destination = os.path.join(cache, name)
    if not os.path.exists(destination):
        fd, temporary = tempfile.mkstemp(dir=cache)
        os.close(fd)
        try:
            if data is None:
                shutil.copyfile(source, temporary)
            else:
                with open(temporary, 'wb') as handle:
                    handle.write(data)
            os.replace(temporary, destination)
        finally:
            if os.path.exists(temporary): os.unlink(temporary)
    items = [entry for entry in os.scandir(cache) if entry.is_file()]
    if len(items) > evict_at:
        for entry in sorted(items, key=lambda e: e.stat().st_mtime)[:len(items) - keep]:
            if entry.name != name: os.unlink(entry.path)
    print(json.dumps(dict(path=prefix + '/' + name, width=width, height=height, pages=pages, page=page)))

try:
    main()
except Exception as error:
    sys.exit(str(error))
`;

export const WINDOWS_MEDIA = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
  $source = [IO.Path]::GetFullPath($source)
  $cache = [IO.Path]::GetFullPath($cache)
  if (![IO.File]::Exists($source)) { throw 'This file is no longer available or cannot be read.' }
  $info = [IO.FileInfo]::new($source)
  $signature = $source + ':' + $info.LastWriteTimeUtc.Ticks + ':' + $info.Length
  $hash = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($signature))
  $stamp = [BitConverter]::ToString($hash).Replace('-', '').ToLowerInvariant()
  $ext = [IO.Path]::GetExtension($source).TrimStart('.').ToLowerInvariant()
  $pages = 1
  $data = $null
  $suffix = ''
  if ($mode -eq 'pdf') {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
    $null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
    $methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
    $asResult = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1' } | Select-Object -First 1
    $asDone = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
    $file = [IO.File]::OpenRead($source)
    try {
      try {
        $loading = [Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync([IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($file))
        $document = $asResult.MakeGenericMethod([Windows.Data.Pdf.PdfDocument]).Invoke($null, @($loading)).GetAwaiter().GetResult()
      } catch { throw 'This PDF is locked or cannot be read.' }
      $pages = [int]$document.PageCount
      if (!$pages) { throw 'This PDF has no pages.' }
      $page = [Math]::Max(1, [Math]::Min($pages, $page))
      $sheet = $document.GetPage($page - 1)
      $wide = $sheet.Size.Width * 0.75
      $high = $sheet.Size.Height * 0.75
      $scale = [Math]::Min(2, 2048 / [Math]::Max($wide, $high))
      $options = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
      $options.DestinationWidth = [uint32][Math]::Round($wide * $scale)
      $options.DestinationHeight = [uint32][Math]::Round($high * $scale)
      $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
      $null = $asDone.Invoke($null, @($sheet.RenderToStreamAsync($stream, $options))).GetAwaiter().GetResult()
      $stream.Seek(0)
      $memory = [IO.MemoryStream]::new()
      [IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream).CopyTo($memory)
      $data = $memory.ToArray()
    } finally { $file.Dispose() }
    $suffix = '-page-' + $page
  } elseif ($ext -eq 'svg') {
    $text = [IO.File]::ReadAllText($source)
    $box = [regex]::Match($text, '(?i)\bviewBox\s*=\s*[\x22\x27]\s*([-\d.e+]+)[ ,]+([-\d.e+]+)[ ,]+([\d.e+]+)[ ,]+([\d.e+]+)')
    $w = [regex]::Match($text, '(?i)\bwidth\s*=\s*[\x22\x27]([\d.]+)(?:px)?[\x22\x27]')
    $h = [regex]::Match($text, '(?i)\bheight\s*=\s*[\x22\x27]([\d.]+)(?:px)?[\x22\x27]')
    $width = if ($w.Success) { [double]$w.Groups[1].Value } elseif ($box.Success) { [double]$box.Groups[3].Value } else { 300 }
    $height = if ($h.Success) { [double]$h.Groups[1].Value } elseif ($box.Success) { [double]$box.Groups[4].Value } else { 150 }
  } elseif ($mode -eq 'image' -and $ext -eq 'webp') {
    $head = New-Object byte[] 30
    $file = [IO.File]::OpenRead($source)
    try { $read = $file.Read($head, 0, 30) } finally { $file.Dispose() }
    $kind = [Text.Encoding]::ASCII.GetString($head, 12, 4)
    if ($read -lt 30 -or [Text.Encoding]::ASCII.GetString($head, 8, 4) -ne 'WEBP') { throw 'This image cannot be decoded.' }
    if ($kind -eq 'VP8X') {
      $width = 1 + $head[24] + 256 * $head[25] + 65536 * $head[26]
      $height = 1 + $head[27] + 256 * $head[28] + 65536 * $head[29]
    } elseif ($kind -eq 'VP8L') {
      $bits = [BitConverter]::ToUInt32($head, 21)
      $width = ($bits -band 0x3fff) + 1
      $height = (($bits -shr 14) -band 0x3fff) + 1
    } else {
      $width = [BitConverter]::ToUInt16($head, 26) -band 0x3fff
      $height = [BitConverter]::ToUInt16($head, 28) -band 0x3fff
    }
  } else {
    Add-Type -AssemblyName PresentationCore
    $file = [IO.File]::OpenRead($source)
    try {
      try {
        $decoder = [Windows.Media.Imaging.BitmapDecoder]::Create($file, [Windows.Media.Imaging.BitmapCreateOptions]::PreservePixelFormat, [Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
        $frame = $decoder.Frames[0]
        $width = $frame.PixelWidth
        $height = $frame.PixelHeight
        if ($mode -eq 'convert') {
          $encoder = [Windows.Media.Imaging.PngBitmapEncoder]::new()
          $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($frame))
          $memory = [IO.MemoryStream]::new()
          $encoder.Save($memory)
          $data = $memory.ToArray()
          $ext = 'png'
        }
      } catch {
        if ($ext -eq 'heic' -or $ext -eq 'heif') { throw 'Windows cannot decode this HEIC image. Install HEIF Image Extensions and HEVC Video Extensions from the Microsoft Store.' }
        if ($ext -eq 'icns') { throw 'Windows cannot decode ICNS images. Use Open to view this file.' }
        throw 'This image cannot be decoded.'
      }
    } finally { $file.Dispose() }
  }
  if ($mode -eq 'pdf') {
    $width = 16777216 * $data[16] + 65536 * $data[17] + 256 * $data[18] + $data[19]
    $height = 16777216 * $data[20] + 65536 * $data[21] + 256 * $data[22] + $data[23]
    $ext = 'png'
  }
  if (!($width -gt 0 -and $height -gt 0)) { throw 'This file has invalid image dimensions.' }
  $null = [IO.Directory]::CreateDirectory($cache)
  $name = $stamp + $suffix + '.' + $ext
  $destination = [IO.Path]::Combine($cache, $name)
  if (![IO.File]::Exists($destination)) {
    $temporary = $destination + '.' + [Guid]::NewGuid().ToString('N')
    if ($data) { [IO.File]::WriteAllBytes($temporary, $data) } else { [IO.File]::Copy($source, $temporary) }
    try { [IO.File]::Move($temporary, $destination) } catch {
      [IO.File]::Delete($temporary)
      if (![IO.File]::Exists($destination)) { throw 'Cannot finish the preview cache.' }
    }
  }
  $items = @([IO.DirectoryInfo]::new($cache).GetFiles())
  if ($items.Count -gt $evictAt) {
    $items | Sort-Object LastWriteTimeUtc | Select-Object -First ($items.Count - $keep) | Where-Object { $_.FullName -ne $destination } | ForEach-Object { try { $_.Delete() } catch [IO.IOException] {} }
  }
  @{ path = $prefix + '/' + $name; width = $width; height = $height; pages = $pages; page = $page } | ConvertTo-Json -Compress
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
`;

// PowerShell reparses everything after -Command, so data reaches the script only URI-encoded. slop-ok: vendor behavior
export const encoded = (value) => `[Uri]::UnescapeDataString('${encodeURIComponent(value).replaceAll("'", "%27")}')`;
export const powershell = (script) => exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);

/** Stages `file` (an image, or page `page` of a PDF) and answers `{ path, width, height, pages, page }`,
 *  `path` relative to the app home for `image()`. Local files only. */
export async function loadMedia(file, on, page = 1, type = "image") {
  if (on) throw new Error("Image and PDF previews are only available for files on this machine.");
  const platform = window()?.platform;
  const cache = `${appHome()}/${CACHE}`;
  const mode = type === "pdf" ? "pdf" : CONVERTED.has(extension(file)) ? "convert" : "image";
  const args = [file, cache, String(page), mode, CACHE, String(KEEP), String(EVICT_AT)];
  const result = platform === "macos"
    ? await exec("osascript", ["-l", "JavaScript", "-e", MAC_MEDIA, ...args])
    : platform === "windows"
      ? await powershell(`$source=${encoded(file)}; $cache=${encoded(cache)}; $page=${Number(page)}; $mode='${mode}'; $prefix='${CACHE}'; $keep=${KEEP}; $evictAt=${EVICT_AT}\n${WINDOWS_MEDIA}`)
      : await exec("python3", ["-c", LINUX_MEDIA, ...args]);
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
    ? await powershell(`$ErrorActionPreference='Stop'; Invoke-Item -LiteralPath (${encoded(file)})`)
    : await exec(platform === "macos" ? "open" : "xdg-open", [file]);
  if (result.code !== 0) throw new Error("The system application could not open this file.");
}
