export interface Contact {
	id: string;
	email: string;
	name: string;
}

function normalize(email: string): string {
	return email.normalize("NFC").trim().toLowerCase();
}

export function findDuplicates(contacts: Contact[]): Contact[][] {
	const byEmail = new Map<string, Contact[]>();
	for (const contact of contacts) {
		const key = normalize(contact.email);
		if (key === "") continue;
		const group = byEmail.get(key);
		if (group) group.push(contact);
		else byEmail.set(key, [contact]);
	}
	return [...byEmail.values()].filter((group) => group.length > 1);
}
