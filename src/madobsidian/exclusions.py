"""Shared Incoming-relative paths and the reasons their imports failed."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path, PureWindowsPath


class ExclusionsError(OSError):
    """The shared exclusions file could not be read or updated safely."""


def exclusion_path(vault_root: Path) -> Path:
    return vault_root / "madobsidian_exclusions.json"


def _check_path(path: Path) -> None:
    if path.is_symlink():
        raise ExclusionsError(f"Exclusions file is a symbolic link: {path}")
    conflict = next(path.parent.glob(f"{path.stem}.sync-conflict-*{path.suffix}"), None)
    if conflict:
        raise ExclusionsError(f"Syncthing conflict requires manual resolution: {conflict}")


def _validate_entry(filename: str, reason: object) -> None:
    if (PureWindowsPath(filename).drive or "\\" in filename or "\0" in filename
            or any(part in {"", ".", ".."} for part in filename.split("/"))):
        raise ValueError(f"invalid Incoming-relative path {filename!r}")
    if not isinstance(reason, str) or not reason.strip():
        raise ValueError(f"expected a nonempty failure reason for {filename!r}")
    # JSON escapes can represent lone surrogates even in a UTF-8 file.
    filename.encode("utf-8")
    reason.encode("utf-8")


def load_exclusions(path: Path) -> dict[str, str]:
    _check_path(path)
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(entries, dict):
            raise ValueError("expected a JSON object mapping paths to failure reasons")
        for filename, reason in entries.items():
            _validate_entry(filename, reason)
        return entries
    except FileNotFoundError:
        return {}
    except (OSError, ValueError, RecursionError) as error:
        raise ExclusionsError(f"Cannot read exclusions file {path}: {error}") from error


def record_exclusion(path: Path, entries: dict[str, str], filename: str, reason: str) -> None:
    """Persist a failure while the caller holds the vault lock."""
    if filename in entries:
        return
    temporary = None
    try:
        _validate_entry(filename, reason)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n", dir=path.parent,
                                         prefix=f".{path.stem}-", suffix=".tmp", delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(entries | {filename: reason}, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        _check_path(path)
        os.replace(temporary, path)
        temporary = None
        entries[filename] = reason
    except (OSError, ValueError) as error:
        raise ExclusionsError(f"Cannot update exclusions file {path}: {error}") from error
    finally:
        if temporary is not None:
            try:
                temporary.unlink(missing_ok=True)
            except OSError:
                pass  # Preserve the write error if temporary file cleanup also fails.
