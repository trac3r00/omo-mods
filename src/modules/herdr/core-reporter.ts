import { createHash } from "node:crypto";
import { type CoreBlockKind, osc7501 } from "../../shared/herdr-core.ts";
import { APP_COMMAND, ReporterStore, type SessionRef } from "./reporter.ts";

/** The app name Herdr.app shows (and picks the OmO icon from); terminal herdr still knows OmO as "pi". */
export const CORE_REPORTER_APP = "omo";

export const RESUME_CONTROL = /[\x00-\x1f\x7f-\x9f]/;
const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

// OSC 7577 rev 0.5 (pi-tui/program-resume). Older hosts that leave the token
// to extensions don't necessarily ship pi-tui's encodeProgramResume.
function resumeFrame(fields: string, token: string): string {
	const body = `pid=${process.pid}:time=${Math.floor(Date.now() / 1000)}:${fields}`;
	const mac = createHash("sha256").update(`${body}:${token}`).digest("hex");
	return `\x1b]7577;${body}:mac=${mac}\x1b\\`;
}

/** The kind herdr-core shows for a blocker: the one its event named, else a guess from its id and label. */
export function blockKind(id: string, label: string | undefined, named?: string): CoreBlockKind {
	if (named === "permission" || named === "question" || named === "auth") return named;
	return /permission|approv|allow/i.test(`${id} ${label ?? ""}`) ? "permission" : "question";
}

/**
 * Reports an OmO session's state to herdr-core (Herdr.app, Doriterm, headless hc) as OSC 7501 records written
 * into its own terminal, the way herdr-core reads agent status. It reports the same state as the terminal-herdr
 * reporter; a record is written only when the state changes.
 */
export class CoreReporter extends ReporterStore {
	private readonly write: (sequence: string) => void;
	private last: string | undefined;
	readonly #token: string | undefined;
	private lastResume: string | undefined;

	constructor(write: (sequence: string) => void, token?: string) {
		super();
		this.write = write;
		this.#token = token && /^[A-Za-z0-9_-]{22,64}$/.test(token) ? token : undefined;
	}

	syncResume(ref?: SessionRef, cwd?: string): void {
		if (!this.#token) return;
		const session = ref?.agent_session_path ?? ref?.agent_session_id;
		if (session && !RESUME_CONTROL.test(session) && !(cwd && RESUME_CONTROL.test(cwd))) {
			// The optional cwd field must start with '/'. Windows paths are valid argv elements.
			const dir = cwd?.startsWith("/") ? `:cwd=${base64(cwd)}` : "";
			const fields = `argv=${[APP_COMMAND, "--session", session].map(base64).join(",")}${dir}`;
			if (fields === this.lastResume) return;
			const frame = resumeFrame(fields, this.#token);
			if (Buffer.byteLength(frame) <= 2048) {
				this.write(frame);
				this.lastResume = fields;
				return;
			}
		}
		// Do not leave a previous session armed when its replacement is unreportable.
		if (this.lastResume) this.write(resumeFrame("clear=1", this.#token));
		this.lastResume = undefined;
	}

	sequence(): string {
		const report = this.current();
		const first = this.firstBlocker();
		const kind = report.state === "blocked" && first ? blockKind(first.id, first.label, first.kind) : undefined;
		return osc7501({ state: report.state, app: CORE_REPORTER_APP, ...(kind ? { kind } : {}), ...(report.message ? { msg: report.message } : {}) });
	}

	publish(force = false): void {
		const sequence = this.sequence();
		if (!force && sequence === this.last) return;
		this.last = sequence;
		this.write(sequence);
	}

	clear(): void {
		this.syncResume();
		this.last = osc7501({ state: "clear" });
		this.write(this.last);
	}
}
