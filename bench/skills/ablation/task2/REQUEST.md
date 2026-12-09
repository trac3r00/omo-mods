I want to manage the model blacklist from my shell with the installed `omo-mods` command, without opening OmO. Add `omo-mods model-blacklist`:

- `omo-mods model-blacklist` or `omo-mods model-blacklist status`: print where the rules are saved and each saved rule on its own line.
- `omo-mods model-blacklist set '<JSON array>'`: replace the saved rules, like `/model-blacklist set` does inside OmO.
- `omo-mods model-blacklist block <provider/model>` and `omo-mods model-blacklist allow <provider/model>`: block or allow one model, the same way Ctrl+Alt+B does in the `/models` picker.
- `omo-mods model-blacklist clear`: remove every rule.

It must change the same saved rules OmO's `/model-blacklist` command and the picker use. Bad input (not JSON, a rule that is not `provider/model`, an unknown subcommand, a missing model) must leave the saved rules untouched and exit 1 with a one-line error; everything else exits 0. After a change, tell me that OmO applies it in a fresh process.
