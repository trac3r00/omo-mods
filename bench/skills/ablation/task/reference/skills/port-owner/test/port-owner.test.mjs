import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(new URL("../scripts/port-owner.mjs", import.meta.url));
const run = (arg) => spawnSync(process.execPath, [script, arg], { encoding: "utf8" });

test("reports the listening process, then exit 2 once it closes", async () => {
	const server = createServer();
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	const { port } = server.address();
	const busy = run(String(port));
	assert.equal(busy.status, 0);
	assert.deepEqual({ ...JSON.parse(busy.stdout), command: "x" }, { port, pid: process.pid, command: "x" });
	await new Promise((done) => server.close(done));
	assert.equal(run(String(port)).status, 2);
});

test("rejects anything that is not a port with exit 1", () => {
	for (const arg of ["abc", "0", "65536", "1.5"]) assert.equal(run(arg).status, 1, arg);
});
