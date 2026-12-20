let phase = "idle";
let resumes = 0;
let cancelled = false;

export function request(): void {
	phase = "working";
	resumes = 0;
	cancelled = false;
}

export function abort(): void {
	phase = "idle";
	cancelled = true;
}

export function settle(): void {
	phase = "idle";
}

export function unfinished(): void {
	if (phase === "working" && resumes === 0) {
		phase = "resuming";
		resumes = resumes + 1;
	} else {
		phase = "idle";
	}
}

export function onlyOneResumeBeforeNewInput(): boolean {
	return resumes <= 1 && (phase !== "resuming" || (resumes === 1 && !cancelled));
}
