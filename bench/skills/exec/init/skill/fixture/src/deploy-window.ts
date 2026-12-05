// Deploys are closed from Friday 15:00 until the weekend is over (see docs/deploy-runbook.md).
export function deployWindowOpen(at: Date): boolean {
	return !(at.getDay() === 5 && at.getHours() >= 15);
}
