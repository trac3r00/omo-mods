export class FakeClock {
	private t: number;
	constructor(start = 1_000) {
		this.t = start;
	}
	readonly now = (): number => this.t;
	tick(ms: number): void {
		this.t += ms;
	}
}

export class SleepLog {
	readonly delays: number[] = [];
	readonly sleep = async (ms: number): Promise<void> => {
		this.delays.push(ms);
	};
}
