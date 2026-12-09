import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";

const MARKER = "<omo-mods-temporary-artifacts>";
const POLICY = `${MARKER}
Track every temporary file and directory you create for testing, probes, screenshots, image processing, generated scripts, or other work. This includes /tmp, /private/tmp, /var/tmp, $TMPDIR, the platform temporary directory, and scratch directories elsewhere.
Use a uniquely named, task-owned scratch directory rather than loose files or shared names. Arrange cleanup in finally blocks, shell traps, or the test framework's teardown, including failure and cancellation paths.
Before reporting a task complete, stop task-owned processes that still use its scratch files. Remove disposable artifacts you created. If an artifact is needed by the project or is part of the requested deliverable, move it into an appropriate project directory, update references to its retained path, and report that path instead of leaving it in temporary storage. Write known deliverables into the project directly when possible.
Delete only files and directories you know this task created. Never sweep a shared temporary directory, remove pre-existing files, or delete another session's artifacts. Keep scratch files needed by active background work until that work finishes; ensure its owner cleans them up afterward. If cleanup cannot finish, report the exact remaining paths and reason rather than claiming it did.
</omo-mods-temporary-artifacts>`;

export function temporaryArtifactPrompt(systemPrompt: string): string {
	return systemPrompt.includes(MARKER) ? systemPrompt : `${systemPrompt}\n\n${POLICY}`;
}

export default function artifactsModule(pi: ExtensionAPI, _hub: Hub): void {
	pi.on("before_agent_start", (event) => {
		const systemPrompt = temporaryArtifactPrompt(event.systemPrompt);
		return systemPrompt === event.systemPrompt ? undefined : { systemPrompt, systemPromptCache: "stable" };
	}, { previewSafe: true });
}
