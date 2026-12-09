export interface Contact {
	id: string;
	email: string;
	name: string;
}

export function findDuplicates(contacts: Contact[]): Contact[][] {
	const byEmail = new Map<string, Contact[]>();
	for (const contact of contacts) {
		const key = contact.email.trim().toLowerCase();
		if (key === "") continue;
		const group = byEmail.get(key);
		if (group) group.push(contact);
		else byEmail.set(key, [contact]);
	}
	return [...byEmail.values()].filter((group) => group.length > 1);
}
