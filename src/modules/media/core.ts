import { constants } from "node:fs";
import { mkdir, open, realpath, rmdir, unlink } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";

export class MediaError extends Error {
	readonly code: "input" | "auth" | "provider" | "limit" | "output";
	constructor(code: MediaError["code"], message: string, options?: ErrorOptions) {
		super(message, options);
		this.code = code;
		this.name = "MediaError";
	}
}

export function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function text(value: unknown, name: string, max = 16_000): string {
	if (typeof value !== "string" || !value.trim() || value.length > max) {
		throw new MediaError("input", `${name} must be a nonempty string of at most ${max} characters.`);
	}
	return value.trim();
}

export function boundedSignal(signal: AbortSignal | undefined): AbortSignal {
	const timeout = AbortSignal.timeout(180_000);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Bounds even host operations whose implementation does not honor cancellation. */
export async function cancellable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
	signal.throwIfAborted();
	let abort: () => void = () => {};
	const cancelled = new Promise<never>((_resolve, reject) => {
		abort = () => reject(signal.reason);
		signal.addEventListener("abort", abort, { once: true });
	});
	try {
		return await Promise.race([operation, cancelled]);
	} finally {
		signal.removeEventListener("abort", abort);
	}
}

export type MediaImage = {
	readonly bytes: Buffer;
	readonly mimeType: "image/png" | "image/jpeg" | "image/webp";
	readonly extension: "png" | "jpg" | "webp";
};

export function image(bytes: Buffer): MediaImage {
	if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { bytes, mimeType: "image/png", extension: "png" };
	if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return { bytes, mimeType: "image/jpeg", extension: "jpg" };
	if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return { bytes, mimeType: "image/webp", extension: "webp" };
	throw new MediaError("provider", "Expected PNG, JPEG, or WebP image bytes.");
}

export function decodeImage(value: unknown): MediaImage {
	if (typeof value !== "string" || !value || value.length > 32 * 1024 * 1024 || value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value)) {
		throw new MediaError("provider", "Provider returned missing, oversized, or malformed base64 image data.");
	}
	const bytes = Buffer.from(value, "base64");
	if (bytes.toString("base64") !== value) throw new MediaError("provider", "Provider returned noncanonical base64 image data.");
	return image(bytes);
}

export async function readImage(path: string, signal: AbortSignal): Promise<MediaImage> {
	signal.throwIfAborted();
	const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size === 0 || stat.size > 20 * 1024 * 1024) throw new MediaError("input", "OCR requires a regular image file between 1 byte and 20 MiB.");
		// Read at most one byte beyond the cap, even if another writer grows the file.
		const bytes = Buffer.alloc(Math.min(stat.size + 1, 20 * 1024 * 1024 + 1));
		let length = 0;
		while (length < bytes.length) {
			signal.throwIfAborted();
			const result = await file.read(bytes, length, bytes.length - length, length);
			if (result.bytesRead === 0) break;
			length += result.bytesRead;
		}
		signal.throwIfAborted();
		if (length > 20 * 1024 * 1024) throw new MediaError("limit", "OCR image exceeds 20 MiB.");
		return image(bytes.subarray(0, length));
	} finally {
		await file.close();
	}
}

export function filename(value: unknown): string {
	const name = value === undefined ? "generated" : text(value, "filename", 80);
	if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) throw new MediaError("input", "filename must be a simple stem using letters, numbers, underscores, and hyphens (no extension or path).");
	return name;
}

/** A private, unique project directory avoids overwrites and symlinked output escapes. */
export async function saveImages(cwd: string, stem: string, images: readonly MediaImage[], signal: AbortSignal): Promise<readonly string[]> {
	signal.throwIfAborted();
	const root = await realpath(cwd);
	const projectData = join(root, ".omo");
	await mkdir(projectData, { recursive: true });
	const projectActual = await realpath(projectData);
	const projectRel = relative(root, projectActual);
	if (projectRel === ".." || projectRel.startsWith(`..${sep}`)) throw new MediaError("output", "Project .omo must not resolve outside the project.");
	const media = join(projectActual, "media");
	await mkdir(media, { recursive: true });
	const actual = await realpath(media);
	const rel = relative(root, actual);
	if (rel === ".." || rel.startsWith(`..${sep}`) || resolve(root, rel) !== actual) throw new MediaError("output", "Project .omo/media must not resolve outside the project.");
	// mkdir without recursive creation reserves this run exclusively.
	const directory = join(actual, crypto.randomUUID());
	await mkdir(directory, { mode: 0o700 });
	const paths: string[] = [];
	try {
		for (const [index, result] of images.entries()) {
			signal.throwIfAborted();
			const path = join(directory, `${stem}-${index + 1}.${result.extension}`);
			const file = await open(path, "wx", 0o600);
			paths.push(path);
			try {
				await file.writeFile(result.bytes, { signal });
			} finally {
				await file.close();
			}
		}
		signal.throwIfAborted();
		return paths;
	} catch (error) {
		// Only files created by this invocation can be removed.
		for (const path of paths) await unlink(path);
		await rmdir(directory);
		throw error;
	}
}
