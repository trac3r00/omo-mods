# Daybreak

The `daybreak` module is enabled in full and lite profiles. It adds
`gpt-daybreak-blue-latest` and `gpt-daybreak-red-latest` to the `openai` and
`chatgpt-subscription` catalogs when missing. Existing model definitions,
credentials, account rotation, and native transports are preserved. Reload
with `/mods reload` after installing the change.

Select the alias under the provider for your approved access path: OpenAI API
uses an API project key; ChatGPT Subscription uses the signed-in Codex account.
The module sends `access_programs.cyber` as `daybreak_blue` or `daybreak_red`
for the corresponding alias. Ordinary models are left unchanged. It does not
probe entitlements or send background inference requests.

Catalog visibility means the client supports the model, not that the account
has approval. OpenAI checks both model and program access on the request.
Blue approval does not imply Red approval. Use the approved organization,
workspace, and API project, with access enabled by its administrator.
An access rejection is returned by the native transport, not retried as
standard safeguards by this module.

On older hosts, subscription aliases use a conservative 272,000-token input
budget and 128,000-token output limit rather than assuming API context limits.
Shipped or user-configured metadata takes precedence.

## Missing entries on another machine

The upstream subscription catalog can omit Daybreak even when the OpenAI API
catalog includes it. A manual entry in one machine's `~/.omo/agent/models.json`
does not propagate to another machine. This module removes that dependency;
it does not copy credentials or grant provider approval.

References, checked October 19, 2026:

- [Daybreak overview](https://help.openai.com/en/articles/20001258-trusted-access-for-cyber)
- [Responses API access programs](https://developers.openai.com/api/docs/guides/daybreak)
- [Blue model](https://developers.openai.com/api/docs/models/gpt-daybreak-blue-latest)
- [Red model](https://developers.openai.com/api/docs/models/gpt-daybreak-red-latest)
