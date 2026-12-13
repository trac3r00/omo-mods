// Generated from src/internal/fold.js by scripts/build.ts. Do not edit.
// Folds accented Latin letters to their base letter: "é" becomes "e".
export function foldAccents(text) {
	return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}
