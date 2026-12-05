import { findDuplicates, type Contact } from "./src/dedupe.ts";

let seed = 42;
const next = (): number => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const contacts: Contact[] = Array.from({ length: 5000 }, (_, i) => ({
	id: `c${i}`,
	name: `Contact ${i}`,
	email: next() < 0.05 ? `dup${Math.floor(next() * 50)}@example.com` : `user${i}@example.com`,
}));

const started = performance.now();
const groups = findDuplicates(contacts);
console.log(`findDuplicates: ${(performance.now() - started).toFixed(1)} ms for ${contacts.length} contacts, ${groups.length} groups`);
