# Pool setup

Use only for a requested setup or host change. Inspect `omo-mods runner setup show`
and the [example config](../config-omo-runner.example.json). Confirm the provider,
target and resources before provisioning. Reuse existing hosts where possible.
Keep skills and MCPs off the runners. Do not copy credentials by hand.

## Proxmox VE

1. `omo-mods runner setup provider pve`. Use the owner's PVE alias, storage,
   network and allocated VMID/IP; check inventory and address allocation before
   restoring. A silent ping does not establish a free address.
2. Use a sanitized template with Bun, OmO and gh. For a new CT, adapt the resource
   values and network to the approved host:
   ```sh
   pct restore <vmid> <template.tar.zst> --storage <store> --hostname omo-runner-NN \
     --memory 16384 --swap 2048 --cores 8 --onboot 1 --unprivileged 1 --features nesting=1 \
     --tags omo-runner --net0 "name=eth0,bridge=vmbr0,firewall=1,gw=<gw>,ip=<ip>/<cidr>,type=veth"
   pct start <vmid>
   ```
3. Verify unique SSH host keys and machine ID before use. On a **new clone only**
   if the template did not regenerate them:
   ```sh
   pct exec <vmid> -- bash -c 'rm -f /etc/ssh/ssh_host_* && dpkg-reconfigure -f noninteractive openssh-server && systemctl restart ssh; rm -f /etc/machine-id /var/lib/dbus/machine-id && systemd-machine-id-setup'
   ```

## Existing Linux servers

`omo-mods runner setup provider ssh`. Use a non-root SSH account. Check Bun,
Node, OmO and gh under that account. For an authorized install, use the official
Bun installer and `bun install -g omo-ai`. Use `gh auth login` for private repos.

## Register and verify

Verify the SSH host key, configure the alias and user on the coordinator, then
register it. Omit `vmid` for SSH. Optional `omo=PATH` and `srcDir=PATH` override
the remote binary and repository root.

```sh
omo-mods runner setup add omo-runner-NN host=omo-runner-NN ip=<ip> user=<user> vmid=<vmid> cores=8 memGb=16
omo-mods runner setup show
```

Check the saved entry: unknown keys are ignored and reusing a name replaces
the entry. Provision the worker's `~/.omo/agent/models.json` with the `cpa`
provider, a broker-managed `$file` or `$env` API key reference and the three
IDs listed by `omo-mods runner policy`. Do not copy a coordinator's key.
Use a CPA key restricted to those IDs for server-side enforcement. The job's
filtered catalog is not a security boundary for shell commands.

Update `omo-mods` and its bundled orchestration skill together on each coordinator.
The coordinator sends the policy on each new job; no background runner service
or shared model-list sync is needed. Existing jobs are unchanged. Run
`omo-mods runner setup check`; inspect each SSH, OmO, Bun, gh and `runner ready`
result. This checks configuration, not inference or balance. Verify the host in
`omo-mods runner status --json`. Report names, IPs, VMIDs, resources and any
missing prerequisites. Do not repair unrelated hosts.
