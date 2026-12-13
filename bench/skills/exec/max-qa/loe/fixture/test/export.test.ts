import { beforeEach, expect, test } from "bun:test";
import { exportInvoices, setOnline } from "../src/export.ts";
import type { Invoice } from "../src/invoice.ts";
import { logLines } from "../src/log.ts";

const invoices: Invoice[] = [
	{ id: "INV-1", customer: "Acme", customerEmail: "billing@acme.test", amount: 120, issued: "2026-01-05" },
	{ id: "INV-2", customer: "Birch, Ltd", customerEmail: "ap@birch.test", amount: 59.5, issued: "2026-01-09" },
];

beforeEach(() => setOnline(true));

test("csv has a header and one row per invoice", async () => {
	const file = await exportInvoices(invoices, { format: "csv", locale: "en-US", today: "2026-03-02" });
	expect(file.name).toBe("invoices-2026-03-02.csv");
	expect(file.body.split("\n")).toEqual(["id,customer,amount,issued", "INV-1,Acme,120.00,1/5/2026", 'INV-2,"Birch, Ltd",59.50,1/9/2026']);
});

test("csv dates follow the locale", async () => {
	const file = await exportInvoices(invoices, { format: "csv", locale: "ko-KR" });
	expect(file.body).toContain("INV-1,Acme,120.00,2026. 1. 5.");
});

test("pdf has one page per invoice", async () => {
	const file = await exportInvoices(invoices, { format: "pdf", locale: "en-US" });
	expect(file.mime).toBe("application/pdf");
	expect(file.body).toContain("pages=2");
});

test("export is refused while offline", async () => {
	setOnline(false);
	await expect(exportInvoices(invoices, { format: "csv", locale: "en-US" })).rejects.toThrow("offline");
});

test("export is refused above the size limit", async () => {
	const many = Array.from({ length: 5_001 }, (_, n) => ({ ...invoices[0], id: `INV-${n}` }) as Invoice);
	await expect(exportInvoices(many, { format: "csv", locale: "en-US" })).rejects.toThrow("too large");
});

test("the log names no customer email", async () => {
	await exportInvoices(invoices, { format: "csv", locale: "en-US" });
	expect(logLines.join("\n")).not.toContain("@");
});
