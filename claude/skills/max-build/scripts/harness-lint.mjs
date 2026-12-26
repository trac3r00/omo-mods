import { extname } from "node:path";
import { isCode } from "./harness-core.mjs";

const RUNS_CHECKS = /(?:^|\/)(?:package\.json|Makefile|[Jj]ustfile|lefthook\.ya?ml|\.pre-commit-config\.yaml|\.gitlab-ci\.yml)$|^\.github\/workflows\/|^\.(?:githooks|husky)\//;
const LANGUAGES = [
  {
    name: "JavaScript and TypeScript", extensions: [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"],
    config: /(?:^|\/)(?:eslint\.config\.\w+|\.eslintrc(?:\.\w+)?|\.oxlintrc\.jsonc?|oxlint\.config\.ts|\.?biome\.jsonc?)$/,
    section: { path: /(?:^|\/)bunfig\.toml$/, text: /^\[+lint\b/m },
    command: /\b(?:eslint|oxlint|biome (?:check|ci|lint)|bun lint|deno lint|xo)\b/,
    starter: "`bun lint` where the project runs Bun 1.5+, otherwise oxlint; add no-floating-promises, switch-exhaustiveness-check, no-explicit-any and eqeqeq, and allow no warnings",
  },
  {
    name: "Python", extensions: [".py"],
    config: /(?:^|\/)(?:\.?ruff\.toml|\.flake8|\.?pylintrc)$/,
    section: { path: /(?:^|\/)(?:pyproject\.toml|setup\.cfg|tox\.ini)$/, text: /^\[(?:tool\.(?:ruff|pylint|flake8)|flake8|pylint)\b/m },
    command: /\b(?:ruff|flake8|pylint)\b/,
    starter: "ruff with the E, F, B, UP, RUF and ASYNC rules",
  },
  {
    name: "Go", extensions: [".go"],
    config: /(?:^|\/)\.golangci\.(?:ya?ml|toml|json)$/,
    command: /\b(?:golangci-lint|staticcheck)\b/,
    starter: "golangci-lint with its standard linters, errorlint and exhaustive",
  },
  {
    name: "Rust", extensions: [".rs"],
    config: /(?:^|\/)\.?clippy\.toml$/,
    section: { path: /(?:^|\/)Cargo\.toml$/, text: /^\[(?:workspace\.)?lints\b/m },
    command: /\bcargo clippy\b/,
    starter: "`cargo clippy --all-targets -- -D warnings`",
  },
  {
    name: "Swift", extensions: [".swift"],
    config: /(?:^|\/)\.(?:swiftlint\.yml|swift-format)$/,
    command: /\b(?:swiftlint|swift[- ]format)\b/,
    starter: "`swiftlint --strict`",
  },
];

/** In package.json only what runs counts: a linter that is merely installed lints nothing. */
function commands(path, text) {
  if (!path.endsWith("package.json")) return text;
  try {
    const { scripts, "lint-staged": staged } = JSON.parse(text);
    return JSON.stringify([scripts, staged]);
  } catch (error) {
    if (error instanceof SyntaxError) return "";
    throw error;
  }
}

/** Languages that make up at least a tenth of the code and that no config or check command lints. */
export function unlinted(files) {
  const code = [...files.keys()].filter(isCode);
  return LANGUAGES.flatMap(({ name, extensions, config, section, command, starter }) => {
    const count = code.filter((path) => extensions.includes(extname(path))).length;
    if (!count || count * 10 < code.length) return [];
    const linted = [...files].some(([path, text]) => config.test(path) || (section?.path.test(path) && section.text.test(text)) || (RUNS_CHECKS.test(path) && command.test(commands(path, text))));
    return linted ? [] : [{ language: name, files: count, starter }];
  });
}

export const describeUnlinted = (gap) => `lint: nothing lints the ${gap.files} ${gap.language} file${gap.files === 1 ? "" : "s"} -> propose ${gap.starter}`;
