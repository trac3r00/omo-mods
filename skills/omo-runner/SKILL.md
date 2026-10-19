---
name: omo-runner
description: "Hand heavy OmO work (mass-ulw, ulw-research, ulw-loop, hyperplan, more than 3 parallel subagents, or anything over ~20 minutes) from this machine to remote omo-runner hosts, in any repository, and bring results back. Also sets the pool up: asks whether a Proxmox VE host or separate SSH servers are available and registers runners in config-omo-runner.json."
when_to_use: "Use before starting a long or wide workflow in any repo, to check what the runners are doing, to move a running session off this machine, or when the user asks to create, add or fix omo-runner hosts."
version: 1.0.0
license: MIT
metadata:
  agentskills:
    tags: [offload, remote, proxmox, herdr, workflow, infra]
---

# omo-runner

Heavy OmO work runs on remote runners, not on the machine the user is typing on.
The runners use this machine's subscription tokens, delivered by a token broker
the user already runs (or sets up once); this skill never copies tokens by hand.

Everything is driven by `omo-mods runner ...` and one config file,
`config-omo-runner.json` (under OmO's omo-mods data dir; `omo-mods runner setup show`
prints it). Example: [config-omo-runner.example.json](config-omo-runner.example.json).

## 1. Is the pool set up?

```sh
omo-mods runner status
```

- Runners listed and `up`: go to section 3.
- "no runners configured": go to section 2.
- A runner `DOWN`: tell the user which one and continue with the others; do not
  try to repair infrastructure the user did not ask about.

## 2. Setting the pool up (first time, or adding runners)

Ask the user with the question tool before creating anything. One question,
two or three options:

- **Proxmox VE host available** (recommended when they have one: clones are
  cheap, resources are adjustable live). Ask for its SSH alias if unknown.
- **Separate Linux server(s) over SSH** (any Debian/Ubuntu box the user can ssh
  into as a non-root user).
- **Not now** - stop and run the work locally after saying why it is heavy.

Recommend PVE when both exist. Then:

### Provider pve

1. `omo-mods runner setup provider pve`
2. Build or reuse a template CT that already has bun, omo, gh login and the
   token-broker auth: a working runner backed up with
   `vzdump <vmid> --mode suspend --compress zstd --dumpdir <dir>`.
3. For each new runner (VMID = last IP octet is the house convention; check the
   IP is free with `ping -c1`):
   ```sh
   pct restore <vmid> <template.tar.zst> --storage <store> --hostname omo-runner-NN \
     --memory 16384 --swap 2048 --cores 8 --onboot 1 --unprivileged 1 --features nesting=1 \
     --tags omo-runner --net0 "name=eth0,bridge=vmbr0,firewall=1,gw=<gw>,ip=<ip>/<cidr>,type=veth"
   pct start <vmid>
   pct exec <vmid> -- bash -c 'rm -f /etc/ssh/ssh_host_* && dpkg-reconfigure -f noninteractive openssh-server && systemctl restart ssh; rm -f /etc/machine-id /var/lib/dbus/machine-id && systemd-machine-id-setup'
   ```
   Fresh host keys and machine-id matter: clones otherwise collide in
   `known_hosts` and in anything keyed by machine-id.
4. Add an SSH alias on this machine (`Host omo-runner-NN` with the IP, user,
   key, `StrictHostKeyChecking accept-new`), then register it:
   `omo-mods runner setup add omo-runner-NN host=omo-runner-NN ip=<ip> user=<user> vmid=<vmid> cores=8 memGb=16`
5. Add the alias to the token broker's target list and run it once; then
   `omo-mods runner setup check` must show `auth.json present` on every runner.

### Provider ssh

1. `omo-mods runner setup provider ssh`
2. On each server, as the runner user: install bun (`curl -fsSL https://bun.sh/install | bash`),
   Node 24+, `bun install -g omo-ai`, and `gh auth login` for private repos.
3. SSH alias + `setup add` + token-broker target as above; `setup check` must pass.

Record what was created (names, IPs, VMIDs, resources) for the user in plain words.

## 3. Running heavy work there

```sh
omo-mods runner run <repo> "<prompt>" [--to omo-runner-NN] [--name "label"]
```

Picks the runner with the fewest live sessions (then lowest load per core),
syncs HEAD (unpushed commits travel as a bundle), the tracked diff, untracked
files and the repo's `.omo/` state, runs `bun install` when a lockfile exists,
opens a Herdr space whose pane is `ssh -t <runner> omo`, waits for the prompt
and sends your text. Watch with `herdr pane read <pane>`.

To move a session that is already running here: `omo-mods runner resume <repo> <session.jsonl>`.

While it runs, keep the local session free; check progress with
`omo-mods runner status` (shows each session's workflow and last reply) or the
switcher pane (`/runner` inside OmO, or `omo-mods runner switch` in a Herdr pane).

## 4. Bringing results back

```sh
omo-mods runner pull <repo> [--to omo-runner-NN]
```

Copies the runner's `.omo/` back into the repo (research runs, plans, evidence)
and stages code changes for review: `changes.patch`, `untracked.tgz`,
`new-commits.txt`, and the runner's session transcripts (resume locally with
`omo --rebind <file>` from the repo). Read the patch before applying it; the
runner never pushes to origin by itself.

## Gotchas

- A runner session lives as long as its Herdr SSH pane. If the pane drops, the
  transcript is still on the runner: the switcher's Enter re-opens it with
  `omo --session <id>`.
- `omo --print` over plain ssh hangs when stdin stays open; use `</dev/null`.
- Over-subscribed runner (load > cores, under 2 GB free): pick another with
  `--to`; on PVE, `pct set <vmid> --memory ... --cores ...` applies live.
- Runners usually have no sudo, tmux or rsync; the module uses tar over ssh.
