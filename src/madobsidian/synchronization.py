"""Recognize Syncthing artifacts by their sibling filenames."""

import re
from pathlib import Path


def transfer_target(name: str) -> str | None:
    for prefix in (".syncthing.", "~syncthing~"):
        if name.casefold().startswith(prefix) and name.casefold().endswith(".tmp"):
            return name[len(prefix):-4]
    return None


def artifact_target(name: str) -> str | None:
    target = transfer_target(name)
    original, count = re.subn(r"\.sync-conflict-[^.]+", "", target or name, flags=re.I)
    if original in {"", ".", ".."} or Path(original).name != original:
        return None
    return original if count else target


def sync_artifact(name: str) -> bool:
    return artifact_target(name) is not None


def sibling_artifact(path: Path, *, transfers_only: bool = False) -> Path | None:
    if path.parent.is_dir():
        for sibling in path.parent.iterdir():
            target = transfer_target(sibling.name) if transfers_only else artifact_target(sibling.name)
            if target and sibling.parent / target == path:
                return sibling
    return None


def check_siblings(path: Path, *, transfers_only: bool = False) -> None:
    artifact = sibling_artifact(path, transfers_only=transfers_only)
    if artifact:
        raise OSError(f"Pending synchronization requires attention: {artifact}")
