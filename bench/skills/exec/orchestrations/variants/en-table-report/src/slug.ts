export function slugify(title: string): string {
	const words = title.toLowerCase().replace(/['’]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
	return words.join("-");
}
