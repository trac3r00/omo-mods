import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { marked } from "marked";

const MAX_DOCUMENT_BYTES = 1_048_576;
const MARKDOWN_EXTENSIONS = [".md", ".markdown"] as const;
const HTML_EXTENSIONS = [".html", ".htm"] as const;

export type ReviewDocumentKind = "markdown" | "html";

export interface ReviewDocument {
	readonly root: string;
	readonly file: string;
	readonly path: string;
	readonly kind: ReviewDocumentKind;
	readonly source: string;
	readonly rendered: string;
	readonly sha256: string;
}

export type ReviewDocumentErrorCode = "missing-path" | "project-unavailable" | "not-found" | "outside-project" | "not-file" | "unsupported-file" | "too-large" | "invalid-text" | "changed";

export class ReviewDocumentError extends Error {
	readonly code: ReviewDocumentErrorCode;

	constructor(code: ReviewDocumentErrorCode, message: string) {
		super(message);
		this.name = "ReviewDocumentError";
		this.code = code;
	}
}

function failRead(code: ReviewDocumentErrorCode, message: string, error: unknown): ReviewDocumentError {
	if (error instanceof Error) return new ReviewDocumentError(code, `${message}: ${error.message}`);
	return new ReviewDocumentError(code, message);
}

function isInsideProject(root: string, file: string): boolean {
	const path = relative(root, file);
	return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function documentKind(file: string): ReviewDocumentKind {
	const extension = extname(file).toLowerCase();
	if ((MARKDOWN_EXTENSIONS as readonly string[]).includes(extension)) return "markdown";
	if ((HTML_EXTENSIONS as readonly string[]).includes(extension)) return "html";
	throw new ReviewDocumentError("unsupported-file", "Review supports Markdown and HTML files only.");
}

function textFromBytes(bytes: Buffer): string {
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch (error) {
		throw failRead("invalid-text", "The review file is not valid UTF-8", error);
	}
}

function sha256(bytes: Buffer): string {
	return createHash("sha256").update(bytes).digest("hex");
}

export function loadReviewDocument(projectRoot: string, inputPath: string): ReviewDocument {
	const requestedPath = inputPath.trim();
	if (!requestedPath) throw new ReviewDocumentError("missing-path", "Usage: /review <project-file>");

	let root: string;
	try {
		root = realpathSync(projectRoot);
	} catch (error) {
		throw failRead("project-unavailable", "The current project folder is unavailable", error);
	}

	let file: string;
	try {
		file = realpathSync(isAbsolute(requestedPath) ? requestedPath : resolve(root, requestedPath));
	} catch (error) {
		throw failRead("not-found", "The review file could not be opened", error);
	}
	if (!isInsideProject(root, file)) throw new ReviewDocumentError("outside-project", "The review file must resolve inside the current project folder.");
	if (!statSync(file).isFile()) throw new ReviewDocumentError("not-file", "The review path must be a file.");
	const kind = documentKind(file);
	const bytes = readFileSync(file);
	if (bytes.length > MAX_DOCUMENT_BYTES) throw new ReviewDocumentError("too-large", "Review files must be 1 MiB or smaller.");
	const source = textFromBytes(bytes);
	const rendered = kind === "markdown" ? marked.parse(source, { async: false }) : source;

	return {
		root,
		file,
		path: relative(root, file),
		kind,
		source,
		rendered,
		sha256: sha256(bytes),
	};
}

export function assertReviewDocumentUnchanged(document: ReviewDocument): void {
	try {
		const root = realpathSync(document.root);
		const file = realpathSync(document.file);
		const stat = statSync(file);
		if (root !== document.root || file !== document.file || !isInsideProject(root, file) || !stat.isFile() || stat.size > MAX_DOCUMENT_BYTES) {
			throw new ReviewDocumentError("changed", "The review file or project path changed. Reopen the review before sending comments.");
		}
		const bytes = readFileSync(file);
		if (bytes.length > MAX_DOCUMENT_BYTES || sha256(bytes) !== document.sha256) {
			throw new ReviewDocumentError("changed", "The review file changed after it was opened. Reopen the review before sending comments.");
		}
	} catch (error) {
		if (error instanceof ReviewDocumentError) throw error;
		throw failRead("changed", "The review file is no longer available", error);
	}
}
