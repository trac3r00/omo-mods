import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { hasOwnBlock, staticPrompt, type UserText } from "../../shared/prompt.ts";

const POLICY = `<omo-mods-temporary-artifacts>
Track all scratch files and dirs anywhere. Use a unique task directory and finally, traps or teardown even on failure or cancellation. Write or move deliverables into the project, update references and report final paths.
Before completion stop owned processes using scratch. Keep active jobs' inputs until their owner cleans up after use. Delete only this task's disposable files and dirs, never shared or preexisting data. Verify cleanup; list exact leftovers and reasons.
</omo-mods-temporary-artifacts>`;

export function temporaryArtifactPrompt(systemPrompt: string, options?: UserText): string {
	return hasOwnBlock(systemPrompt, POLICY, options) ? systemPrompt : `${systemPrompt}\n\n${POLICY}`;
}

export default function artifactsModule(pi: ExtensionAPI, _hub: Hub): void {
	staticPrompt(pi, temporaryArtifactPrompt);
}
