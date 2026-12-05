export interface SlugOptions { maxLength?: number }

// Lowercase ASCII words joined by dashes, accents folded, at most maxLength characters.
export function slugify(title: string, options: SlugOptions = {}): string {
	const slug = title
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	if (options.maxLength === undefined) return slug;
	return slug.slice(0, options.maxLength).replace(/-+$/, "");
}
