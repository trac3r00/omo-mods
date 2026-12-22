import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkModel, loadModels, loadPlan, MANIFEST, selectedModels } from "../src/modules/intelligence/formal.ts";
import { verify } from "../src/modules/intelligence/unified-tla.ts";

const root = mkdtempSync(join(tmpdir(), "react-tla-"));
try {
	const model = "formal/Gate.tla";
	const composed = "formal/LatestRequest.tla";
	const put = (path: string, text: string) => writeFileSync(join(root, path), text);
	mkdirSync(join(root, "formal"));
	put(MANIFEST, JSON.stringify({ [model]: ["Gate.tsx"], [composed]: ["Results.tsx"] }));
	put("formal/Gate.cfg", "SPECIFICATION Spec\nCHECK_DEADLOCK FALSE\nINVARIANT Safe\n");
	assert.deepEqual(selectedModels(loadModels(root), ["formal/Gate.cfg"]), [model]);
	const source = String.raw`---- MODULE Gate ----
VARIABLES ready, screen
Boundary == INSTANCE SuspenseContract WITH Identities <- {1}, observation <- screen
Fallback == [view |-> "fallback", identity |-> 1]
Init == ready = FALSE /\ screen = Fallback
Settle == ~ready /\ ready' = TRUE /\ UNCHANGED screen
Reveal == screen = Fallback /\ ready
          /\ screen' = [view |-> "content", identity |-> 1] /\ UNCHANGED ready
Next == Settle \/ Reveal
Spec == Init /\ [][Next]_<<ready, screen>>
Safe == screen.view = "content" => Boundary!ShowContent(Fallback, screen, ready, 1)
====
`;
	put(model, source);
	const safe = await checkModel(model, { root });
	assert.equal(safe.status, "bounded", safe.detail);
	console.log(safe.status, safe.detail);
	put(model, source.replace("Fallback /\\ ready", "Fallback /\\ TRUE"));
	const fault = await checkModel(model, { root });
	assert.equal(fault.status, "violation", fault.detail);
	assert.match(fault.detail, /Invariant Safe is violated/);
	assert.match(fault.detail, /State 2:/);
	console.log(fault.status, fault.detail);
	put("formal/Gate.cfg", "SPECIFICATION Missing\n");
	const invalid = await checkModel(model, { root });
	assert.equal(invalid.status, "inconclusive", invalid.detail);
	console.log(invalid.status, "invalid configuration");

	put("formal/LatestRequest.cfg", "SPECIFICATION Spec\nCHECK_DEADLOCK FALSE\nINVARIANT LatestVisible\n");
	assert.deepEqual(selectedModels(loadModels(root), ["Results.tsx"]), [composed]);
	const requests = String.raw`---- MODULE LatestRequest ----
EXTENDS Naturals
VARIABLES latest, pending, response, screen, visible
Boundary == INSTANCE SuspenseContract WITH Identities <- {1}, observation <- screen
Init == /\ latest = 0 /\ pending = {} /\ response = 0
        /\ screen = Boundary!Empty /\ visible = 0
Issue == /\ latest < 2 /\ latest' = latest + 1
         /\ pending' = pending \cup {latest'}
         /\ screen' = Boundary!Placeholder(screen)
         /\ UNCHANGED <<response, visible>>
Respond(id) ==
    /\ latest = 2 /\ id \in pending
    /\ pending' = pending \ {id} /\ response' = id /\ UNCHANGED latest
    /\ IF id = latest
       THEN /\ screen' = Boundary!Content(1)
            /\ Boundary!ShowContent(screen, screen', latest \notin pending', 1)
            /\ visible' = id
       ELSE /\ UNCHANGED visible /\ screen' = screen /\ Boundary!Wait(screen, screen')
Next == Issue \/ \E id \in pending : Respond(id)
Spec == Init /\ [][Next]_<<latest, pending, response, screen, visible>>
LatestVisible == latest = 0 \/
    Boundary!Outcome(IF latest \in pending THEN "pending" ELSE "fulfilled",
                     latest, screen.view, visible)
====
`;
	put(composed, requests);
	const ordered = await checkModel(composed, { root });
	assert.equal(ordered.status, "bounded", ordered.detail);
	console.log(composed, ordered.status, ordered.detail);

	const queue = "formal/requests.tla.ts";
	put(queue, `export let latest = 0;
export function issue(): void { if (latest < 2) latest = latest + 1; }
export function boundedRequests(): boolean { return latest <= 2; }
`);
	put(model, source);
	put("formal/Gate.cfg", "SPECIFICATION Spec\nCHECK_DEADLOCK FALSE\nINVARIANT Safe\n");
	put(MANIFEST, JSON.stringify({
		[queue]: ["queue.ts"],
		[model]: ["Gate.tsx"],
		[composed]: { property: "LatestVisible", sources: ["Results.tsx"], combines: [queue, model] },
	}));
	const plan = loadPlan(root);
	const mixed = await verify(plan, { root, changed: ["queue.ts", "formal/Gate.cfg", "Results.tsx"] });
	assert.equal(mixed?.status, "bounded", mixed?.text);
	assert.deepEqual(mixed.rows.map(row => row.model), [queue, model, composed]);
	console.log(mixed.text);

	put(composed, requests.replace("IF id = latest", String.raw`IF latest \notin pending'`));
	const broken = await verify(plan, { root, changed: ["queue.ts"] });
	assert.equal(broken?.status, "violation", broken?.text);
	const stale = broken.rows.find(row => row.model === composed);
	assert.ok(stale);
	assert.equal(stale.status, "violation", stale.detail);
	assert.match(stale.detail, /Invariant LatestVisible is violated/);
	console.log(composed, stale.status, stale.detail);

	const responses = Array.from(stale.detail.matchAll(/\bresponse = ([12])\b/g), ([, id]) => Number(id));
	assert.deepEqual(responses, [2, 1]);
	const latest = 2;
	let visible = 0;
	for (const id of responses) {
		if (id === latest) visible = id;
		assert.equal(visible, latest);
	}
	assert.notEqual(responses.at(-1), visible);
	console.log("replay", responses, "latest visible", visible);
} finally {
	rmSync(root, { recursive: true, force: true });
}
