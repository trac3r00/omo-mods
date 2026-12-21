let seen = false;
let advised = false;
let failures = 0;
let hints = 0;

export function fail(): void {
	if (seen && !advised) {
		hints = hints + 1;
		advised = true;
	}
	seen = true;
	if (failures < 3) failures = failures + 1;
}

export function differentError(): void {
	seen = true;
	advised = false;
	failures = 1;
	hints = 0;
}

export function reset(): void {
	seen = false;
	advised = false;
	failures = 0;
	hints = 0;
}

export function adviseOnceOnSecondFailure(): boolean {
	return (failures < 2 && hints === 0) || (failures >= 2 && hints === 1);
}
