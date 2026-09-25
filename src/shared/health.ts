import { errorText } from "../modules/usage/util.ts";

export type Feature = "steering" | "server-pause" | "control" | "herdr" | "aside" | "aside-app";

export interface FeatureCheck {
	feature: Feature;
	ok: boolean;
	detail: string;
}

export interface BackgroundError {
	scope: string;
	message: string;
	at: number;
}

export class Health {
	private readonly checks = new Map<Feature, FeatureCheck>();
	private readonly errors: BackgroundError[] = [];

	set(feature: Feature, ok: boolean, detail: string): void {
		this.checks.set(feature, { feature, ok, detail });
	}

	/** Unchecked features are enabled: the guard only ever switches off what it proved broken. */
	enabled(feature: Feature): boolean {
		return this.checks.get(feature)?.ok !== false;
	}

	failures(): FeatureCheck[] {
		return [...this.checks.values()].filter((check) => !check.ok);
	}

	all(): FeatureCheck[] {
		return [...this.checks.values()];
	}

	recordError(scope: string, error: unknown, now = Date.now()): void {
		this.errors.push({ scope, message: errorText(error), at: now });
		if (this.errors.length > 20) this.errors.shift();
	}

	recentErrors(): readonly BackgroundError[] {
		return this.errors;
	}

	statusText(): string | undefined {
		const off = this.failures().map((check) => check.feature);
		if (off.length === 0) return undefined;
		return `ext ⚠ ${off.join(", ")} off`;
	}

	reset(): void {
		this.checks.clear();
		this.errors.length = 0;
	}
}

export const health = new Health();
