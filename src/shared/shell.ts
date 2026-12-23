/** A single literal argument for a POSIX shell. */
export function shellQuote(text: string): string {
	return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** The same for a path on another host, where a leading `~` still means that host's home. */
export function quoteRemotePath(path: string): string {
	return path === "~" ? '"$HOME"' : path.startsWith("~/") ? `"$HOME"/${shellQuote(path.slice(2))}` : shellQuote(path);
}
