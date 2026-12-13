"""Issue a range once per delivery, independent of previews and page loads."""
import hashlib
import os
from pathlib import Path
import sqlite3
import tempfile


def allocation(session, issue, count, previous):
    session = hashlib.sha256(session.encode()).hexdigest()
    directory = Path(tempfile.gettempdir()) / f"duo-visuals-{os.getuid()}"
    directory.mkdir(exist_ok=True, mode=0o700)
    if directory.is_symlink() or directory.stat().st_uid != os.getuid():
        raise ValueError("Unexpected counter directory")
    with sqlite3.connect(directory / "sections.sqlite") as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS ranges "
            "(session, delivery, first, n, PRIMARY KEY(session, delivery))"
        )
        prior = db.execute(
            "SELECT first, n FROM ranges WHERE session=? AND delivery=?", (session, issue)
        ).fetchone()
        if prior:
            first, reserved = prior
            if reserved != count:
                raise ValueError("A different section count requires a new delivery key")
            return first
        last = db.execute(
            "SELECT MAX(first+n-1) FROM ranges WHERE session=?", (session,)
        ).fetchone()[0]
        first = max(last or 0, previous) + 1
        db.execute("INSERT INTO ranges VALUES (?,?,?,?)", (session, issue, first, count))
        return first
