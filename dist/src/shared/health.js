import { errorText } from "../modules/usage/util.js";
export class Health {
    checks = new Map();
    errors = [];
    set(feature, ok, detail) {
        this.checks.set(feature, { feature, ok, detail });
    }
    /** Unchecked features are enabled: the guard only ever switches off what it proved broken. */
    enabled(feature) {
        return this.checks.get(feature)?.ok !== false;
    }
    failures() {
        return [...this.checks.values()].filter((check) => !check.ok);
    }
    all() {
        return [...this.checks.values()];
    }
    recordError(scope, error, now = Date.now()) {
        this.errors.push({ scope, message: errorText(error), at: now });
        if (this.errors.length > 20)
            this.errors.shift();
    }
    recentErrors() {
        return this.errors;
    }
    statusText() {
        const off = this.failures().map((check) => check.feature);
        if (off.length === 0)
            return undefined;
        return `ext ⚠ ${off.join(", ")} off`;
    }
    reset() {
        this.checks.clear();
        this.errors.length = 0;
    }
}
export const health = new Health();
