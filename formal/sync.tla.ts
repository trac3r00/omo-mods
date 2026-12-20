let scope = "A";
let cached = "none";
let online = true;
let enabled = false;
let shown = "none";
let server = 0;
let local = 0;
let rejected = false;

export function switchProject(): void {
	scope = scope === "A" ? "B" : "A";
	shown = "none";
}

export function toggleRecall(): void {
	enabled = !enabled;
	shown = "none";
}

export function toggleConnection(): void {
	online = !online;
}

export function sync(): void {
	if (online) cached = scope;
}

export function concurrentWrite(): void {
	if (server === 0) server = 1;
}

export function publish(): void {
	if (online && local !== server) {
		rejected = true;
	} else if (online && server === 0) {
		server = 1;
		local = 1;
	}
}

export function rejectedCannotAdvanceLocalRevision(): boolean {
	return !rejected || local === 0;
}

export function prompt(): void {
	if (enabled && cached === scope) shown = cached;
	else shown = "none";
}

export function noCrossProjectRecall(): boolean {
	return shown === "none" || (enabled && shown === scope && shown === cached);
}
