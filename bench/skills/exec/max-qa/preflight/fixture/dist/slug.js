// Generated from src/slug.js by scripts/build.ts. Do not edit.
import { foldAccents } from "./internal/fold.js";

const FILLER = new Set(["a", "an", "and", "of", "the", "to"]);

/** Turns any text into a lowercase, hyphen-separated slug. */
export function slugify(input) {
	return foldAccents(String(input))
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/** Cuts a slug to at most `max` characters, at a word boundary when there is one. */
export function truncateSlug(slug, max) {
	if (!Number.isInteger(max) || max < 1) throw new RangeError("max must be a positive integer");
	if (slug.length <= max) return slug;
	const cut = slug.slice(0, max);
	const boundary = cut.lastIndexOf("-");
	return (boundary > 0 ? cut.slice(0, boundary) : cut).replace(/-+$/g, "");
}

/** Builds a slug from a title, dropping short filler words such as "the" and "of". */
export function titleSlug(title, max = 60) {
	const words = slugify(title).split("-").filter((word) => word && !FILLER.has(word));
	return truncateSlug(words.join("-"), max);
}
