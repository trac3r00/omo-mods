export interface Contact {
	id: string;
	email: string;
	name: string;
}

function normalize(email: string): string {
	return email.normalize("NFC").trim().toLowerCase();
}

export function findDuplicates(contacts: Contact[]): Contact[][] {
	const groups: Contact[][] = [];
	const taken: number[] = [];
	for (let i = 0; i < contacts.length; i++) {
		if (taken.includes(i)) continue;
		const first = contacts[i];
		if (normalize(first.email) === "") continue;
		const group = [first];
		for (let j = i + 1; j < contacts.length; j++) {
			if (taken.includes(j)) continue;
			if (normalize(contacts[j].email) === normalize(first.email)) {
				group.push(contacts[j]);
				taken.push(j);
			}
		}
		if (group.length > 1) groups.push(group);
	}
	return groups;
}
