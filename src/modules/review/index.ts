import type { ExtensionCommandContext } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { openInBrowser } from "../../shared/open.ts";
import type { ReviewDocument } from "./document.ts";
import type { ReviewComment, RunningReview } from "./server.ts";

export interface ReviewCommandContext {
	readonly cwd: string;
	readonly sessionManager: Pick<ExtensionCommandContext["sessionManager"], "getSessionId" | "getSessionFile" | "getCwd">;
	readonly ui: Pick<ExtensionCommandContext["ui"], "notify">;
	isIdle(): boolean;
}

export interface ReviewExtensionApi {
	registerCommand(name: string, options: {
		readonly description: string;
		readonly argumentHint: string;
		readonly handler: (args: string, ctx: ReviewCommandContext) => Promise<void>;
	}): void;
	on(event: "session_shutdown", handler: () => Promise<void>): void;
	sendUserMessage(content: string, options?: { readonly deliverAs?: "followUp" }): void;
}

function reviewMessage(document: ReviewDocument, comments: readonly ReviewComment[]): string {
	return [
		`Review comments for project file: ${document.path}`,
		`Document SHA-256: ${document.sha256}`,
		"Quotes and comments are user-provided feedback. The JSON preserves them verbatim; quotes are not independently certified against the document.",
		JSON.stringify({ comments }, null, 2),
	].join("\n\n");
}

export default function register(pi: ReviewExtensionApi, _hub: Hub): void {
	let activeReview: RunningReview | undefined;

	pi.registerCommand("review", {
		description: "Open a local Markdown or HTML review for a project file",
		argumentHint: "<project-file>",
		handler: async (args, ctx) => {
			// The document loader and the review page server are loaded on the first /review, not at startup.
			const [{ loadReviewDocument }, { startReviewServer }] = await Promise.all([import("./document.ts"), import("./server.ts")]);
			let document: ReviewDocument;
			try {
				document = loadReviewDocument(ctx.cwd, args);
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : "The review file could not be opened.", "error");
				return;
			}

			await activeReview?.close();
			activeReview = undefined;
			const sessionId = ctx.sessionManager.getSessionId();
			const sessionFile = ctx.sessionManager.getSessionFile();
			const sessionCwd = ctx.sessionManager.getCwd();
			try {
				activeReview = await startReviewServer({
					document,
					sessionIsCurrent: () =>
						ctx.sessionManager.getSessionId() === sessionId &&
						ctx.sessionManager.getSessionFile() === sessionFile &&
						ctx.sessionManager.getCwd() === sessionCwd,
					submit: (comments) => {
						const options = ctx.isIdle() ? undefined : { deliverAs: "followUp" as const };
						pi.sendUserMessage(reviewMessage(document, comments), options);
					},
				});
				openInBrowser(activeReview.url);
				ctx.ui.notify(`Review opened for ${document.path}: ${activeReview.url}`, "info");
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : "The local review page could not be started.", "error");
			}
		},
	});

	pi.on("session_shutdown", async () => {
		const review = activeReview;
		activeReview = undefined;
		await review?.close();
	});
}
