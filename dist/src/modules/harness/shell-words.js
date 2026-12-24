function closing(source, from) {
    let depth = 0, inText = false;
    for (let i = from; i < source.length; i++) {
        if (source[i] === "\\")
            i++;
        else if (inText && source.startsWith("$(", i))
            i = closing(source, i + 1);
        else if (source[i] === '"')
            inText = !inText;
        else if (inText)
            continue;
        else if (source[i] === "'" && source.includes("'", i + 1))
            i = source.indexOf("'", i + 1);
        else if (source[i] === "(")
            depth++;
        else if (source[i] === ")" && --depth === 0)
            return i;
    }
    return source.length;
}
/** Splits a POSIX or PowerShell command line into the commands it runs, without comments and redirections. It expands nothing. */
export function shellParts(source) {
    const parts = [];
    let words = [], inner = [];
    let text, quoted = false, redirected = false;
    const endWord = () => {
        if (text === undefined)
            return;
        if (!redirected)
            words.push({ text, quoted });
        redirected = false;
        text = undefined;
        quoted = false;
    };
    const endCommand = () => {
        endWord();
        redirected = false;
        if (words.length || inner.length)
            parts.push({ words, inner });
        words = [];
        inner = [];
    };
    const substitution = (i) => {
        const end = source.startsWith("$(", i) ? closing(source, i + 1) : source[i] === "`" ? source.indexOf("`", i + 1) : -1;
        if (end < 0)
            return undefined;
        inner.push(source.slice(source[i] === "$" ? i + 2 : i + 1, end));
        text = `${text ?? ""}${source.slice(i, end + 1)}`;
        return end;
    };
    const quote = (open, mark) => {
        text ??= "";
        quoted = true;
        let i = open + 1;
        for (; i < source.length && source[i] !== mark; i++) {
            const nested = mark === '"' ? substitution(i) : undefined;
            if (nested !== undefined)
                i = nested;
            else if (mark === '"' && source[i] === "\\" && source[i + 1] === '"')
                text += source[++i];
            else
                text += source[i];
        }
        return i;
    };
    for (let i = 0; i < source.length; i++) {
        const char = source[i] ?? "", next = source[i + 1] ?? "";
        const replaced = substitution(i);
        if (replaced !== undefined)
            i = replaced;
        else if (char === "\\" && next === "\n")
            i++;
        else if (char === "\\" && /["'\s]/.test(next)) {
            text = `${text ?? ""}${next}`;
            i++;
        }
        else if ((char === "'" || char === '"') && source.includes(char, i + 1))
            i = quote(i, char);
        else if (char === "#" && text === undefined) {
            const end = source.indexOf("\n", i);
            i = end < 0 ? source.length : end - 1;
        }
        else if (char === ">" || char === "<" || (char === "&" && next === ">")) {
            if (/^\d+$/.test(text ?? ""))
                text = undefined;
            endWord();
            const operator = /^(?:&>>?|<<<|<<-?|[<>]{1,2}[&|]?)/.exec(source.slice(i, i + 3))?.[0] ?? char;
            i += operator.length - 1;
            redirected = source[i + 1] !== "(";
        }
        else if (/[;&|\n]/.test(char))
            endCommand();
        else if (char === "(" || char === ")") {
            endCommand();
            parts.push(char);
        }
        else if (/\s/.test(char))
            endWord();
        else
            text = `${text ?? ""}${char}`;
    }
    endCommand();
    return parts;
}
