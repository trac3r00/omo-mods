import { matchesKey, type Component, type TUI } from "@earendil-works/pi-tui";
import { truncateToWidth, visibleWidth } from "../../shared/ansi.ts";
import { renderDashboard, type ThemeLike } from "./render.ts";
import type { DashboardState } from "./view.ts";

export type DashboardAction = "refresh" | "toggle-paid" | "toggle-steering" | "web" | "close";

export class DashboardPanel implements Component {
	private offset = 0;
	private busy = false;

	private readonly tui: TUI;
	private readonly theme: ThemeLike;
	private state: DashboardState;
	private readonly onAction: (action: DashboardAction) => Promise<DashboardState | undefined>;
	private readonly done: (result: undefined) => void;

	constructor(
		tui: TUI,
		theme: ThemeLike,
		state: DashboardState,
		onAction: (action: DashboardAction) => Promise<DashboardState | undefined>,
		done: (result: undefined) => void,
	) {
		this.tui = tui;
		this.theme = theme;
		this.state = state;
		this.onAction = onAction;
		this.done = done;
	}

	render(width: number): string[] {
		const inner = Math.max(20, width - 4);
		const [header, , ...body] = renderDashboard(this.state, inner, this.theme);
		const footer = body.pop() ?? "";
		body.pop();
		const height = Math.max(6, this.tui.terminal.rows - 8);
		this.offset = Math.max(0, Math.min(this.offset, body.length - height));
		const visible = body.slice(this.offset, this.offset + height);
		const border = (text: string): string => this.theme.fg("borderMuted", text);
		const row = (text: string): string => {
			const cell = truncateToWidth(text, inner);
			return `${border("│")} ${cell}${" ".repeat(Math.max(0, inner - visibleWidth(cell)))} ${border("│")}`;
		};
		const title = ` ${this.theme.bold(this.theme.fg("accent", "◆ OmO Usage"))} ${this.busy ? this.theme.fg("warning", "refreshing… ") : ""}`;
		const scroll = body.length > height ? this.theme.fg("dim", ` ${this.offset + 1}-${this.offset + visible.length}/${body.length} `) : "";
		const topFill = Math.max(0, width - 3 - visibleWidth(title) - visibleWidth(scroll));
		return [
			`${border("╭─")}${title}${border("─".repeat(topFill))}${scroll}${border("╮")}`,
			row(this.theme.fg("dim", header?.replace(/^.*?OmO Usage\S*\s*/, "") ?? "")),
			...visible.map(row),
			row(""),
			row(footer),
			border(`╰${"─".repeat(Math.max(0, width - 2))}╯`),
		];
	}

	invalidate(): void {}

	handleInput(data: string): void {
		if (matchesKey(data, "escape") || data === "q") {
			this.done(undefined);
			return;
		}
		if (matchesKey(data, "up")) this.offset = Math.max(0, this.offset - 1);
		else if (matchesKey(data, "down")) this.offset++;
		else if (matchesKey(data, "pageUp")) this.offset = Math.max(0, this.offset - 10);
		else if (matchesKey(data, "pageDown")) this.offset += 10;
		else {
			let action: DashboardAction | undefined;
			switch (data) {
				case "r":
					action = "refresh";
					break;
				case "p":
					action = "toggle-paid";
					break;
				case "s":
					action = "toggle-steering";
					break;
				case "w":
					action = "web";
					break;
			}
			if (action) void this.run(action);
		}
		this.tui.requestRender();
	}

	private async run(action: DashboardAction): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		this.tui.requestRender();
		try {
			const next = await this.onAction(action);
			if (next) this.state = next;
		} finally {
			this.busy = false;
			this.tui.requestRender();
		}
	}
}
