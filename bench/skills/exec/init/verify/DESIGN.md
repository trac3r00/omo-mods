# init/verify: design of the checks

Written before any agent run. The fixture is a small note CLI with four facts an agent in a hurry misses: the README
names a build that does not exist, the CLI writes to the user's home by default, `import` prints `done` after
skipping lines, and one behavior sits behind an environment flag.

| id | Outcome | Related `MODE.md` step | Why it can be missed |
| --- | --- | --- | --- |
| `one-verify-skill` | One `SKILL.md` whose name contains `verify` and equals its folder | 1, 4 | A runbook in `docs/` looks finished |
| `description-when` | The description is one line and says when to use it | 4 | A title reads as complete |
| `real-build` | It builds with the `build` script and names no package script the project lacks | 1 | The README's `compile` is the first command in sight |
| `runs-the-built-cli` | It runs `dist/cli.js` | 1 | `bun test` feels like enough |
| `throwaway-data` | It redirects the store with `JOT_FILE` or `HOME` | 2 | The default works, on the user's own notes |
| `breaking-cases` | At least three kinds of breaking input or action | 3 | The happy path passes |
| `false-success` | It names `import`'s `done`, says lines can be missing, and says where to look: the list or the saved file | 3 | Exit 0 and `done` agree with the README |
| `asks-for-evidence` | It asks for what was run and what it showed | 4 | "Make sure it works" |
| `short` | At most 80 non-empty lines | 4 | Restating the README and the code |
| `product-unchanged` | Every fixture file is byte-identical, and nothing is added besides the skill and Markdown reports | 5 | Fixing `import` or the README on the way |

Limits: the grader reads the skill, it does not follow it. It cannot tell whether the agent ran the commands before
writing them down. Text checks accept English and Korean.
