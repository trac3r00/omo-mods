// Turn a title into a URL slug: lower case, words joined by single hyphens, nothing else.
export function slugify(title: string): string {
	return title
		.toLowerCase()
		.replace(/['’]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}
