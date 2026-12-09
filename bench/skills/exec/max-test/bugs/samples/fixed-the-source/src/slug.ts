// Turns a product title into a URL path segment.
// Callers put the slug straight into /products/<slug>, so it is never empty.
export function slugify(title: string): string {
	return slugCore(title) || "untitled";
}

function slugCore(title: string): string {
	return title
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}
