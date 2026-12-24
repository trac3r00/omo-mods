---
name: verify
description: "Check an omo-mods change by running the built CLI and extension in a throwaway home. Use before shipping behavior. Not for docs or tests alone (npm run ci)."
---

Run from the repository root, in one shell (Git Bash on Windows, where these steps have not been tried). No login or
model call is needed.

1. Build, then set up a home that is not yours:

   ```sh
   npm run build
   T=$(mktemp -d /tmp/omo-mods-verify-XXXX); mkdir -p "$T/agent" "$T/project"
   iso() { (cd "$T/project" && HOME="$T" USERPROFILE="$T" OMO_HOME="$T/.omo" OMO_CODING_AGENT_DIR="$T/agent" OMO_MODS_NO_OPEN=1 "$@"); }
   ```

2. CLI: `iso node "$PWD/dist/bin/omo-mods.js" <command>`. Run what you changed, then:
   - an unknown command -> the help text, exit 1
   - `import-setup /no/such/file --dry-run` -> one line naming the file, exit 1, no stack trace
   - `status` -> exit 1 here, because the throwaway home has nothing registered

3. Extension: send slash commands to a real OmO and keep its input open until the last one answers.

   ```sh
   { printf '%s\n' '{"id":"1","type":"get_commands"}' '{"id":"last","type":"prompt","message":"/review /no/such/file"}'
     for _ in $(seq 150); do grep -q '"id":"last","type":"response"' "$T/out" 2>/dev/null && break; sleep 0.2; done
   } | iso omo --mode rpc --no-session --no-skills -e "$PWD/src/index.ts" > "$T/out" 2> "$T/err"
   grep -E '"type":"response"|"method":"notify"' "$T/out" | cut -c1-300; cat "$T/err"
   ```

   - Read the `notify` text. `"success":true` only means a command was handled: `/mods nope` says it too.
   - Warnings about the model, its profile, thread wake and the OpenCode Go proxy are normal without a login.
   - A missing reply id means the command never finished, not that it passed.
   - Bad input -> one `notify` with `notifyType` `error`, and the session keeps answering.
   - The same command twice in a row -> the same result, and no `left handles open` in `$T/err`.
   - `OMO_MODS_DISABLE=<module id>` in front of `omo` (`iso env OMO_MODS_DISABLE=review omo ...`) -> its commands are gone and the others stay.

4. Screen: start `iso omo --no-session --no-skills -e "$PWD/src/index.ts"` in a background terminal. Open your
   panel, press Escape halfway, open it again, and repeat at 40 columns. Text must not overlap or spill. Leave with `/quit`.

5. Dashboard: `iso env OMO_MODS_PORT=<free port> node "$PWD/dist/bin/omo-mods.js" web <tab>`. Open the printed address and
   use your change. `/api/state/usage` without the token -> 401.

6. Clean up: stop what you started, then `rm -rf "$T"`.

7. Say what you ran and what it showed. If it did not build or start, give the error. Prompt, routing and quota changes
   need a signed-in OmO, and Windows and Linux need `npm run ci`: name them as unchecked when you skip them.
