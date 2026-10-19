# Temporary artifacts

The `artifacts` module loads by default in both full and lite installations.
On every agent start it adds a system instruction to track temporary artifacts,
clean up disposable files, and move required deliverables into the project
before reporting completion.

The instruction covers `/tmp`, `/private/tmp`, `/var/tmp`, `$TMPDIR`, the
platform temporary directory, and scratch directories elsewhere. It calls for
task-owned directories, failure/cancellation teardown, and stopping owned
processes before removing their files. Artifacts needed by active background
work stay until its owner finishes and cleans them up.

This is an agent instruction, not a filesystem sweeper. It does not inspect or
delete arbitrary existing temporary files, and cannot guarantee cleanup after
a process crash or an agent ignoring instructions. An agent must report any
remaining paths it could not clean up. Existing files and other sessions'
artifacts must never be deleted.

Run `/mods modules off artifacts` and `/mods reload` to disable it.
