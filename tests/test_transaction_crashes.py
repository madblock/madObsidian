"""Kill a worker after each of the two filesystem transitions."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from madobsidian import importer


def worker(vault, point):
    boundary = {"source_moved": "_sha256", "object_published": "_finish_notes"}[point]
    with mock.patch.object(importer, boundary, side_effect=lambda *args: os._exit(83)):
        importer.import_vault(vault)


class TransactionCrashTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.vault = Path(temp.name) / "vault"
        self.source = self.vault / "Incoming" / "photo.png"
        self.source.parent.mkdir(parents=True)
        self.source.write_bytes(b"original payload")
        self.note = self.vault / "note.md"
        self.note.write_text("[[photo.png]]")

    def crash(self, point):
        result = subprocess.run([sys.executable, __file__, str(self.vault), "import", point],
                                capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 83, result.stderr)
        self.assertFalse(self.source.exists())
        journal, = self.vault.rglob("transaction.json")
        return journal

    def test_killed_after_move_restores_and_retries_during_normal_import(self):
        journal = self.crash("source_moved")
        staged = journal.parent / "shared" / self.source.name
        before = journal.read_bytes()
        plan = importer.import_vault(self.vault, dry_run=True)
        self.assertEqual(len(plan.recoveries), 1)
        self.assertEqual(plan, [])
        self.assertEqual(staged.read_bytes(), b"original payload")
        self.assertEqual(journal.read_bytes(), before)
        self.assertEqual(self.note.read_text(), "[[photo.png]]")
        row, = importer.import_vault(self.vault)
        self.assertEqual((self.vault / row["target"]).read_bytes(), b"original payload")
        self.assertFalse(journal.parent.exists())
        self.assertFalse((self.vault / "madobsidian_exclusions.json").exists())

    def test_killed_after_publish_finishes_once(self):
        journal = self.crash("object_published")
        original = journal.parent / "shared" / self.source.name
        self.assertEqual(self.note.read_text(), "[[photo.png]]")
        for _ in range(2):
            self.assertEqual(importer.import_vault(self.vault), [])
            self.assertEqual(self.note.read_text(), "[[" + original.relative_to(self.vault).as_posix() + "]]")
            self.assertEqual(original.read_bytes(), b"original payload")
            self.assertEqual(list((self.vault / "objects").iterdir()), [journal.parent])
            self.assertFalse(journal.exists())


if __name__ == "__main__":
    worker(sys.argv[1], sys.argv[3])
