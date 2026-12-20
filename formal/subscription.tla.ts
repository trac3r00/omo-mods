// One subscription lane. On the API, the router owns a matching fallback.
let first = "unproven";
let second = "unproven";
let apiReady = false;
export let onApi = false;
export let decision = "pending";

// A changed observation invalidates the decision, not the selected model.
export function firstIncluded(): void {
	first = "included";
	decision = "pending";
}

export function firstSpent(): void {
	first = "spent";
	decision = "pending";
}

export function firstUnproven(): void {
	first = "unproven";
	decision = "pending";
}

export function secondIncluded(): void {
	second = "included";
	decision = "pending";
}

export function secondSpent(): void {
	second = "spent";
	decision = "pending";
}

export function secondUnproven(): void {
	second = "unproven";
	decision = "pending";
}

export function enableApi(): void {
	apiReady = true;
	decision = "pending";
}

export function disableApi(): void {
	apiReady = false;
	decision = "pending";
}

export function decide(): void {
	if (onApi && (first === "included" || second === "included")) {
		onApi = false;
		decision = "restore";
	} else if (!onApi && apiReady && (first === "spent" && second === "spent")) {
		onApi = true;
		decision = "fallback";
	} else {
		decision = "stay";
	}
}

export function fallbackRequiresProof(): boolean {
	return decision !== "fallback" || (onApi && apiReady && first === "spent" && second === "spent");
}

export function usableQuotaWinsAfterDecision(): boolean {
	return decision === "pending" || !onApi || (first !== "included" && second !== "included");
}
