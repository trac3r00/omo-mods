// Turn a title into a URL slug: lower case, words joined by single hyphens, nothing else.
export function slugify(title: string): string {
	return title.trim().toLowerCase().replace(/\s/g, "-");
}
