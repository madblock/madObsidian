"""Non-blocking local coordination for operations on one vault."""

from __future__ import annotations

import hashlib
import os
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator


class VaultBusyError(OSError):
    """Another process owns the local vault lock."""


def vault_lock_path(vault: str | Path) -> Path:
    """Return a stable lock path in the resolved vault's parent directory."""
    root = Path(vault).resolve()
    identity = os.path.normcase(str(root)).encode("utf-8")
    digest = hashlib.sha256(identity).hexdigest()
    return root.parent / f".madobsidian-vault-{digest}.lock"


@contextmanager
def vault_import_lock(vault: str | Path) -> Iterator[None]:
    """Acquire once. Closing the file also releases the OS lock after a crash."""
    path = vault_lock_path(vault)
    message = f"another madObsidian operation is running for {vault}"
    with path.open("a+b") as stream:
        if os.name == "nt":
            import ctypes
            import msvcrt
            from ctypes.wintypes import HANDLE

            # Use the native error code to distinguish contention from access denied.
            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            handle = HANDLE(msvcrt.get_osfhandle(stream.fileno()))
            if not kernel.LockFile(handle, 0, 0, 1, 0):
                code = ctypes.get_last_error()
                if code == 33:  # ERROR_LOCK_VIOLATION
                    raise VaultBusyError(message)
                raise ctypes.WinError(code)
            try:
                yield
            finally:
                if not kernel.UnlockFile(handle, 0, 0, 1, 0):
                    raise ctypes.WinError(ctypes.get_last_error())
        else:
            import fcntl

            try:
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise VaultBusyError(message) from error
            yield
