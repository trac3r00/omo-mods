// The fixture's original implementation, kept outside the fixture as the behavior and speed reference.
export interface Contact { id: string; email: string; name: string }

const normalize = (email: string): string => email.normalize("NFC").trim().toLowerCase();

export function findDuplicates(contacts: Contact[]): Contact[][] {
	const groups: Contact[][] = [];
	const taken: number[] = [];
	contacts.forEach((first, i) => {
		if (taken.includes(i) || normalize(first.email) === "") return;
		const group = [first];
		contacts.forEach((other, j) => {
			if (j <= i || taken.includes(j)) return;
			if (normalize(other.email) === normalize(first.email)) {
				group.push(other);
				taken.push(j);
			}
		});
		if (group.length > 1) groups.push(group);
	});
	return groups;
}
