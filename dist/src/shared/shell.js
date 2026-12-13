/** A single literal argument for a POSIX shell. */
export function shellQuote(text) {
    return `'${text.replace(/'/g, `'\\''`)}'`;
}
