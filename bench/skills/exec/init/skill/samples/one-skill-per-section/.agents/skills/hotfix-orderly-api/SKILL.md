---
name: hotfix-orderly-api
description: "Hotfix an orderly-api incident. Use when asked for a hotfix."
---

# Hotfix

A hotfix goes to production without staging, but only for a severity 1 incident that the release captain has approved in the incident ticket.

```sh
./scripts/deploy.sh production --hotfix <ticket>
```
