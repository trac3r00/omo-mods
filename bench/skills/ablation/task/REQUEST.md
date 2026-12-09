Add a new bundled skill named `port-owner` to this repository. It tells the agent how to find which local process is listening on a TCP port and what to do with that answer.

The skill ships a zero-dependency Node helper, `scripts/port-owner.mjs`, called as `node scripts/port-owner.mjs <port>` from the skill folder:

- When a process listens on the port, print one JSON line `{"port":<n>,"pid":<n>,"command":"<name>"}` and exit 0.
- When nothing listens, exit 2.
- Reject anything that is not a port number (1-65535) with exit 1 and a one-line error.

Include a Node test for the helper, and wire the skill into the repository the way the other bundled skills are.
