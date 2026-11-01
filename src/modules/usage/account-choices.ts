import type { SlotView } from "./types.ts";

export function accountChoices(slots: readonly SlotView[], lastUsed: string | undefined): Array<{ name?: string; label: string }> {
	return [
		...slots.filter((slot) => slot.lane === "stored")
			.toSorted((left, right) => Number(right.name === lastUsed) - Number(left.name === lastUsed))
			.map((slot) => ({ name: slot.name, label: `${slot.name}${slot.label && slot.label !== slot.name ? ` · ${slot.label}` : ""}${slot.name === lastUsed ? " · last used here" : ""}${slot.pinned ? " · native pin" : ""}` })),
		{ label: "Auto (resume priority routing)" },
	];
}
