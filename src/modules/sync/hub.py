"""Single-request OmO storage worker. Run unprivileged inside the private data directory."""

import json
import os
import re
import sqlite3
import sys
from contextlib import closing
from typing import Any

LIMIT = 1 << 20
ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")
FIELDS = {"version", "project", "device", "settings", "memory", "sessions", "log"}
SETTINGS = {"defaultProvider", "defaultModel", "defaultThinkingLevel", "theme"}


def counter(value: object) -> bool:
    return type(value) is int and 0 <= value < 2**53


def valid(row: dict[str, Any], project: str, device: str) -> bool:
    return (
        isinstance(row, dict)
        and set(row) == FIELDS
        and type(row["version"]) is int
        and row["version"] == 1
        and row["project"] == project
        and row["device"] == device
        and isinstance(row["settings"], dict)
        and row["settings"].keys() <= SETTINGS
        and all(isinstance(v, str) and len(v) <= 160 for v in row["settings"].values())
        and isinstance(row["log"], dict)
        and set(row["log"]) == {"sessions", "messagesInTails"}
        and all(counter(v) for v in row["log"].values())
        and isinstance(row["memory"], list)
        and all(isinstance(v, str) for v in row["memory"])
        and isinstance(row["sessions"], list)
        and all(
            isinstance(s, dict)
            and set(s) == {"id", "text", "updated", "messages"}
            and ID.fullmatch(s["id"])
            and isinstance(s["text"], str)
            and type(s["updated"]) in (int, float)
            and 0 <= s["updated"] < 2**53
            and counter(s["messages"])
            for s in row["sessions"]
        )
    )


def exchange(request: dict[str, Any]) -> dict[str, Any]:
    project, device = request["project"], request["device"]
    writer = request["writer"]
    if (
        type(request["version"]) is not int
        or request["version"] != 1
        or not counter(request["revision"])
        or not all(ID.fullmatch(key) for key in (project, device, writer))
    ):
        return {"error": "invalid"}
    row = request.get("data")
    if row is not None and not valid(row, project, device):
        return {"error": "invalid"}
    payload = json.dumps(
        row, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
    )
    if len(payload.encode()) > LIMIT:
        return {"error": "size"}
    with closing(sqlite3.connect("hub.sqlite3", timeout=5)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS snapshots (project TEXT, device TEXT, revision INTEGER, "
            "payload TEXT NOT NULL, PRIMARY KEY(project, device, revision))"
        )
        db.execute(
            "CREATE TABLE IF NOT EXISTS publishers (project TEXT, device TEXT, writer TEXT NOT NULL, "
            "PRIMARY KEY(project, device))"
        )
        owner = db.execute(
            "SELECT writer FROM publishers WHERE project=? AND device=?",
            (project, device),
        ).fetchone()
        if owner and owner[0] != writer and row is not None:
            return {"error": "conflict"}
        current = db.execute(
            "SELECT revision,payload FROM snapshots WHERE project=? AND device=? ORDER BY revision DESC LIMIT 1",
            (project, device),
        ).fetchone()
        revision = current[0] if current else 0
        peers = db.execute(
            "SELECT payload FROM snapshots JOIN (SELECT device,MAX(revision) AS revision "
            "FROM snapshots WHERE project=? AND device<>? GROUP BY device) USING(device,revision) "
            "WHERE project=? ORDER BY device LIMIT 17",
            (project, device, project),
        ).fetchall()
        if len(peers) > 16 or (len(peers) == 16 and row is not None and not current):
            return {"error": "capacity"}
        if row is not None and (not current or current[1] != payload):
            if request["revision"] != revision:
                return {"error": "conflict"}
            if not owner:
                db.execute(
                    "INSERT INTO publishers VALUES (?,?,?)", (project, device, writer)
                )
            revision += 1
            db.execute(
                "INSERT INTO snapshots VALUES (?,?,?,?)",
                (project, device, revision, payload),
            )
            db.execute(
                "DELETE FROM snapshots WHERE project=? AND device=? AND revision<=?",
                (project, device, revision - 3),
            )
        return {
            "version": 1,
            "revision": revision if row is not None or owner == (writer,) else 0,
            "peers": [json.loads(p[0]) for p in peers],
        }


def main() -> None:
    os.umask(0o077)
    try:
        raw = sys.stdin.buffer.read(LIMIT + 4097)
        reply = (
            exchange(json.loads(raw)) if len(raw) <= LIMIT + 4096 else {"error": "size"}
        )
    except (ValueError, KeyError, TypeError, RecursionError):
        reply = {"error": "invalid"}
    except sqlite3.Error:
        reply = {"error": "storage"}
    print(json.dumps(reply, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
