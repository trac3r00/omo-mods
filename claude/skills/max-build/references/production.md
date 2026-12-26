# Production: a service real people will use

Read when the result will hold accounts, other people's data, money or a public
address. A demo proves the idea. This page asks what happens on the first bad
day. Use only the rows the service has; name the rows you skipped and why.

## 1. Draw the service before the screens

Write one line each, from the code or the user, not from habit:

- who can sign in, and what one user must never see of another
- which record would hurt most to lose or to charge twice
- which outside services it needs, and what the user sees when each is down
- what it costs when idle, with 100 users, and when someone abuses it
- who is told when it breaks, and how they turn the last change back

An empty answer is a decision to take to the user, recommended option first.
Hosting, a paid plan, a domain and deletion of live data are always theirs.

## 2. Gates

A gate passes on the observed result in the last column, not on code that
looks right. Run them against a local or throwaway environment with made-up
data. Never test a gate on live users.

| Area | The usual gap | Passes when you saw |
| --- | --- | --- |
| Access | the page hides a record but the API returns it | user B requests user A's record by ID on every read and write route and is refused |
| Sessions | sign-out only clears the browser | the old session or token is refused by the server after sign-out and password change |
| Secrets | a key in the client bundle, logs or Git history | a search of the built client, the logs of one failing request and `git log -p` finds none; the README names each variable without its value |
| Input | the form validates, the server trusts | the same bad body sent straight to the server is refused with a clear error and no partial write |
| Money and webhooks | a retry charges or grants twice | the same event delivered twice, and two at once, leaves one effect; a bad signature is refused; the amount comes from the server |
| Schema change | old code meets the new table | the previous release still works on the migrated copy, and the migration ran on data shaped like production |
| Backup | a backup nobody restored | a restore into an empty database, with row counts compared and the time it took |
| Outside failure | the spinner that never ends | the provider timed out, refused and returned garbage; the user got an answer and nothing was half saved |
| Abuse and cost | one script empties the budget | repeated sign-up, upload and model calls hit a limit; the provider has a spending cap or alert |
| Errors | the user reports it first | a forced failure reached the place someone reads, with a request ID and without personal data |
| Release | the fix is worse than the bug | the last release was rolled back once, by the written steps |
| Privacy | data kept because nobody decided | export and delete work for one test account, including files, logs policy and third parties |

## 3. Order

Access, secrets and money come before looks. Then backup and rollback, because
they make every later mistake cheaper. Load comes last: measure one real
journey at the expected peak before adding a cache, queue or second server.

Prefer the platform's own auth, database rules, backups and rate limits over
code written here. Check what they do by default; do not assume it.

## 4. Report

List each gate as passed (with the command or screenshot), failed, not
applicable, or not run. A service with a failed access, secrets or money gate
is not ready to publish, whatever else works. Say so in the first line.
