import { health } from "./health.ts";

export const ALERT_KINDS = ["blocked", "done", "paused", "stopped", "switch", "stall", "freeze", "incident", "cap", "backlog", "busy", "idle", "window", "test"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export interface Alert {
	kind: AlertKind;
	title: string;
	body: string;
	at: number;
	urgent?: boolean;
	sessionId?: string;
	sessionFile?: string;
	entryId?: string;
	cwd?: string;
	link?: string;
}

type Listener = (alert: Alert) => void;

const listeners = new Set<Listener>();

export function isAlertKind(value: string): value is AlertKind {
	return (ALERT_KINDS as readonly string[]).includes(value);
}

export function onAlert(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function emitAlert(alert: Omit<Alert, "at">): void {
	const full: Alert = { ...alert, at: Date.now() };
	for (const listener of listeners) {
		try {
			listener(full);
		} catch (error) {
			health.recordError(`alert ${alert.kind}`, error);
		}
	}
}
