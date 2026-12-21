let status = "running";
let rung = 0;
let reason = "none";
let dispatches = 1;
let seen1 = false;
let seen2 = false;
let finalRung = -1;
let finalDispatches = -1;
let finalReason = "none";
let terminalEntries = 0;

function stop(why: string): void {
	terminalEntries = terminalEntries + 1;
	status = "blocked";
	reason = why;
	finalRung = rung;
	finalDispatches = dispatches;
	finalReason = why;
}

export function modelExhausted(): void {
	if (status !== "running") return;
	if (rung === 0) {
		rung = 1;
		seen1 = true;
		dispatches = dispatches + 1;
	} else if (rung === 1) {
		rung = 2;
		seen2 = true;
		dispatches = dispatches + 1;
	} else {
		stop("exhausted");
	}
}

export function accountWide(): void {
	if (status !== "running") return;
	stop("account-wide");
}

export function ambiguous(): void {
	if (status !== "running") return;
	stop("ambiguous");
}

export function complete(): void {
	if (status !== "running") return;
	terminalEntries = terminalEntries + 1;
	status = "done";
	reason = "completed";
	finalRung = rung;
	finalDispatches = dispatches;
	finalReason = "completed";
}

export function rungStaysInAllowlist(): boolean {
	return rung >= 0 && rung <= 2 && dispatches <= 3;
}

export function oneDispatchPerRungNoRevisit(): boolean {
	return dispatches === rung + 1 && (rung >= 1) === seen1 && (rung >= 2) === seen2;
}

export function blockedOnlyForNamedReason(): boolean {
	if (status === "running") return reason === "none";
	if (status === "done") return reason === "completed";
	return (reason === "exhausted" && rung === 2)
		|| reason === "account-wide" || reason === "ambiguous";
}

export function terminalIsFinal(): boolean {
	if (status === "running") return terminalEntries === 0;
	return terminalEntries === 1 && rung === finalRung
		&& dispatches === finalDispatches && reason === finalReason;
}
