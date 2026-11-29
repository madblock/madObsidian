"""Process-level tests for non-blocking vault coordination."""

import contextlib
import io
import multiprocessing
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from madobsidian.cli import main
from madobsidian.importer import import_vault, recover_transactions
from madobsidian.locking import VaultBusyError, vault_lock_path


def _interrupted_import(vault, started, finish):
    def hold_lock(*args, **kwargs):
        started.set()
        finish.wait(timeout=20)
        os._exit(23)

    with mock.patch("madobsidian.importer._import_vault_locked", side_effect=hold_lock):
        import_vault(vault)


class ImportLockTests(unittest.TestCase):
    def test_busy_import_skips_and_next_import_succeeds_after_owner_exits(self):
        context = multiprocessing.get_context("spawn")
        with tempfile.TemporaryDirectory() as directory:
            vault = Path(directory) / "vault"
            source = vault / "Incoming" / "one.jpg"
            source.parent.mkdir(parents=True)
            source.write_bytes(b"original")
            note = vault / "note.md"
            note.write_text("[[one.jpg]]", encoding="utf-8")
            started, finish = context.Event(), context.Event()
            holder = context.Process(target=_interrupted_import, args=(vault, started, finish))
            holder.start()
            try:
                self.assertTrue(started.wait(timeout=10))
                output, errors = io.StringIO(), io.StringIO()
                with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
                    self.assertEqual(main(["import", str(vault)]), 0)
                    self.assertEqual(main(["verify", str(vault)]), 1)
                    self.assertEqual(main(["status", str(vault)]), 0)
                self.assertIn("Import skipped: another madObsidian operation is running", output.getvalue())
                self.assertIn("Verification skipped", errors.getvalue())
                with self.assertRaises(VaultBusyError):
                    recover_transactions(vault)
                self.assertEqual(source.read_bytes(), b"original")
                self.assertEqual(note.read_text(encoding="utf-8"), "[[one.jpg]]")
                self.assertFalse((vault / "objects").exists())
                self.assertTrue(holder.is_alive())
            finally:
                finish.set()
                holder.join(10)
                if holder.is_alive():
                    holder.terminate()
                    holder.join()
            self.assertEqual(holder.exitcode, 23)
            self.assertTrue(vault_lock_path(vault).is_file())
            row, = import_vault(vault)
            self.assertEqual((vault / row["target"]).read_bytes(), b"original")
            self.assertFalse(source.exists())

    def test_lock_open_failure_is_reported_as_an_error(self):
        with tempfile.TemporaryDirectory() as directory:
            vault = Path(directory) / "vault"
            vault.mkdir()
            lock = vault_lock_path(vault)
            self.assertEqual(lock.parent, vault.parent.resolve())
            lock.mkdir()
            errors = io.StringIO()
            with contextlib.redirect_stderr(errors):
                self.assertEqual(main(["import", str(vault)]), 1)
            self.assertIn("Import failed", errors.getvalue())
            self.assertNotIn("skipped", errors.getvalue())
            self.assertFalse(list(vault.iterdir()))


if __name__ == "__main__":
    unittest.main()
