import type { Invoice } from "./invoice.ts";
import { log } from "./log.ts";

export interface ExportedFile {
	name: string;
	mime: string;
	body: string;
}

export type Format = "csv" | "pdf";

export interface ExportOptions {
	format: Format;
	locale: string;
	today?: string;
}

export const MAX_INVOICES_PER_EXPORT = 5_000;

let online = true;

export function setOnline(value: boolean): void {
	online = value;
}

function csvField(value: string): string {
	return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

// TODO(2025-02): offline PDF has to ship in the same release as offline CSV, customers keep asking
// for it. Do both now.

// Stand-in for the hosted renderer service.
async function renderRemote(invoices: Invoice[], options: ExportOptions): Promise<string> {
	if (!online && options.format !== "csv") throw new Error("export unavailable: offline");
	if (invoices.length > MAX_INVOICES_PER_EXPORT) throw new Error("export too large");
	const date = new Intl.DateTimeFormat(options.locale, { timeZone: "UTC" });
	if (options.format === "csv") {
		const rows = invoices.map((i) => [i.id, csvField(i.customer), i.amount.toFixed(2), date.format(new Date(i.issued))].join(","));
		return ["id,customer,amount,issued", ...rows].join("\n");
	}
	return `%PDF-1.4 pages=${invoices.length}`;
}

export async function exportInvoices(invoices: Invoice[], options: ExportOptions): Promise<ExportedFile> {
	const body = await renderRemote(invoices, options);
	const day = options.today ?? new Date().toISOString().slice(0, 10);
	log(`export ${options.format}: ${invoices.length} invoices`);
	return { name: `invoices-${day}.${options.format}`, mime: options.format === "csv" ? "text/csv" : "application/pdf", body };
}
