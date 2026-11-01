# Anthropic native provider removal scope

Remove the separate managed `anthropic-api` mod while retaining the host's
native Anthropic API and Claude subscription providers. Existing user
credentials and configuration files are preserved, not migrated or deleted.

## Included behavior

- Remove managed module registration, implementation and obsolete tests.
- Remove the managed Setup editor and special bundle import/export handling.
- Remove the subscription-to-paid-API fallback and its usage configuration.
- Verify native multiple-account listing, pin precedence, eligible fallback
  and full native catalog exposure using isolated fixtures.
- Verify native API login, credential rotation and cache request contracts
  without a live provider request.
- Rebuild tracked distribution and run compiler, full Bun suite and shipped CLI.

## Delivery boundary

This PR changes omo-mods only. Login menu, duplicate-key and account-naming
enhancements are pending in a companion upstream senpi PR; they are not code
shipped by omo-mods and are not claimed to be installed. The coordinator will
add that PR link separately and owns publication and the final gate review.

Unrelated Go/proxy routing, guard header hooks and project-sessions skill edits
are excluded. Installed host files, live auth and the source checkout are not
modified. No replacement provider, secret store or host monkeypatch is added.

## Evidence

The preparation receipt is retained at `.qa/anthropic-removal/receipt.md`
(local-ignore delivery evidence, not release documentation). It records the
exact host, commands, outcomes, changed paths and any baseline failures.
Historical managed-provider reports are marked historical and are not evidence
that native enhancements were delivered.
