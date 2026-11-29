"""Focused tests for persistent filename exclusions."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from madobsidian.config import AppConfig
from madobsidian.exclusions import ExclusionsError, exclusion_path, load_exclusions, record_exclusion
from madobsidian.locking import vault_import_lock
from madobsidian.importer import ImportError, import_vault


class ExclusionsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name)
        self.vault = self.base / "vault"
        (self.vault / "Incoming").mkdir(parents=True)
        self.config_file = self.base / "settings" / "config.ini"
        self.config_file.parent.mkdir()
        self.config_file.write_text("[general]\n", encoding="utf-8")
        self.config = AppConfig(config_path=self.config_file)
        self.exclusions_file = exclusion_path(self.vault)

    def add_referenced_file(self, filename: str, contents: bytes = b"file contents") -> Path:
        source = self.vault / "Incoming" / filename
        source.write_bytes(contents)
        (self.vault / "note.md").write_text(f"![[Incoming/{filename}]]", encoding="utf-8")
        return source

    def test_pre_hashing_failure_preserves_source_adds_exclusion_and_ignores_rerun(self) -> None:
        filename = "unreadable-before-hash.jpg"
        original_bytes = b"intact pre-hash bytes"
        source = self.add_referenced_file(filename, original_bytes)
        note = self.vault / "note.md"
        original_note = note.read_text(encoding="utf-8")

        with mock.patch("madobsidian.importer._sha256", side_effect=OSError("simulated read error")):
            first = import_vault(self.vault, config=self.config)

        self.assertEqual(first, [])
        self.assertEqual(len(first.failures), 1)
        self.assertFalse(first.failures[0]["serious"])
        self.assertIn("simulated read error", first.failures[0]["reason"])
        self.assertTrue(source.is_file())
        self.assertEqual(source.read_bytes(), original_bytes)
        self.assertEqual(note.read_text(encoding="utf-8"), original_note)
        self.assertEqual(load_exclusions(self.exclusions_file), {filename: "simulated read error"})
        objects_dir = self.vault / "objects"
        self.assertFalse(objects_dir.exists() and any(objects_dir.iterdir()))

        with mock.patch("madobsidian.importer._sha256", side_effect=AssertionError("excluded file was hashed")), \
                mock.patch("madobsidian.importer.generate_preview", side_effect=AssertionError("preview attempted")), \
                mock.patch("madobsidian.importer.generate_video_preview", side_effect=AssertionError("video preview attempted")):
            rerun = import_vault(self.vault, config=self.config)

        self.assertEqual(rerun, [])
        self.assertEqual(rerun.failures, [])
        self.assertEqual(rerun.ignored, [{"source": filename, "reason": "listed in madobsidian_exclusions.json"}])
        self.assertTrue(source.is_file())
        self.assertEqual(source.read_bytes(), original_bytes)
        self.assertEqual(note.read_text(encoding="utf-8"), original_note)
        self.assertFalse(objects_dir.exists() and any(objects_dir.iterdir()))

    def test_pre_transaction_failure_with_intact_source_adds_exclusion(self) -> None:
        filename = "planning-fail.jpg"
        source = self.add_referenced_file(filename, b"intact original")

        with mock.patch("madobsidian.importer._markdown_plan", side_effect=OSError("planning failed")):
            result = import_vault(self.vault, config=self.config)

        self.assertEqual(len(result.failures), 1)
        self.assertFalse(result.failures[0]["serious"])
        self.assertIn("planning failed", result.failures[0]["reason"])
        self.assertEqual(load_exclusions(self.exclusions_file), {filename: "planning failed"})
        self.assertTrue(source.is_file())
        self.assertEqual(source.read_bytes(), b"intact original")

    def test_failed_import_writes_expected_entry_after_verified_rollback(self) -> None:
        filename = "failed.jpg"
        source = self.add_referenced_file(filename, b"verified original")
        with mock.patch("madobsidian.importer.generate_preview", side_effect=OSError("preview failed")):
            result = import_vault(self.vault, config=self.config)

        self.assertTrue(source.is_file())
        self.assertEqual(source.read_bytes(), b"verified original")
        self.assertEqual(len(result.failures), 1)
        self.assertEqual(load_exclusions(self.exclusions_file), {filename: "preview failed"})
        self.assertEqual((self.vault / "note.md").read_text(encoding="utf-8"), f"![[Incoming/{filename}]]")

    def test_manually_removing_exclusion_reenables_retry_without_stale_entry(self) -> None:
        filename = "retry.jpg"
        source = self.add_referenced_file(filename)
        self.exclusions_file.write_text(json.dumps({filename: "Failed previously"}), encoding="utf-8")
        before = self.exclusions_file.read_bytes()
        self.assertEqual(len(import_vault(self.vault, dry_run=True, config=self.config).ignored), 1)
        self.assertEqual(self.exclusions_file.read_bytes(), before)
        self.assertEqual(len(import_vault(self.vault, config=self.config).ignored), 1)
        self.exclusions_file.write_text("{}", encoding="utf-8")
        with mock.patch("madobsidian.importer.generate_preview", return_value=None), mock.patch(
            "madobsidian.importer.generate_video_preview", return_value=None
        ):
            result = import_vault(self.vault, config=self.config)
        self.assertEqual(len(result), 1)
        self.assertFalse(source.exists())
        self.assertNotIn(filename, load_exclusions(self.exclusions_file))

    def test_failure_after_publication_does_not_add_exclusion(self) -> None:
        filename = "published.jpg"
        source = self.add_referenced_file(filename)
        with mock.patch("madobsidian.importer.generate_preview", return_value=None), mock.patch(
            "madobsidian.importer._atomic_text", side_effect=OSError("note finalization failed")
        ):
            result = import_vault(self.vault, config=self.config)
        self.assertEqual(len(result.failures), 1)
        self.assertTrue(result.failures[0]["serious"])
        self.assertFalse(source.exists())
        self.assertEqual(load_exclusions(self.exclusions_file), {})
        self.assertTrue(list((self.vault / "objects").glob("*/transaction.json")))

    def test_unverifiable_source_does_not_add_exclusion(self) -> None:
        filename = "unverifiable.jpg"
        source = self.add_referenced_file(filename)
        with mock.patch("madobsidian.importer._markdown_plan", side_effect=OSError("planning failed")), mock.patch(
            "madobsidian.importer._source_present", return_value=False
        ):
            result = import_vault(self.vault, config=self.config)
        self.assertEqual(len(result.failures), 1)
        self.assertTrue(result.failures[0]["serious"])
        self.assertTrue(source.exists())
        self.assertFalse(self.exclusions_file.exists())

    def test_failed_exclusions_write_is_reported_after_original_restoration(self) -> None:
        filename = "write-failed.jpg"
        source = self.add_referenced_file(filename)
        with mock.patch("madobsidian.importer.generate_preview", side_effect=OSError("preview failed")), mock.patch(
            "madobsidian.importer.record_exclusion", side_effect=ExclusionsError("disk unavailable")
        ):
            result = import_vault(self.vault, config=self.config)
        self.assertEqual(len(result.failures), 1)
        self.assertIn("madobsidian_exclusions.json update failed", result.failures[0]["reason"])
        self.assertTrue(source.exists())
        self.assertFalse(self.exclusions_file.exists())

    def test_dry_run_does_not_create_or_modify_exclusions_or_vault(self) -> None:
        filename = "dry-run.jpg"
        source = self.add_referenced_file(filename)
        config_before = self.config_file.read_bytes()
        vault_before = {p.relative_to(self.vault): p.read_bytes() for p in self.vault.rglob("*") if p.is_file()}
        result = import_vault(self.vault, dry_run=True, config=self.config)
        vault_after = {p.relative_to(self.vault): p.read_bytes() for p in self.vault.rglob("*") if p.is_file()}
        self.assertEqual(len(result), 1)
        self.assertEqual(vault_before, vault_after)
        self.assertEqual(self.config_file.read_bytes(), config_before)
        self.assertFalse(self.exclusions_file.exists())
        self.assertTrue(source.exists())
        self.assertTrue(list(self.base.glob(".madobsidian-vault-*.lock")))

    def test_ordinary_skips_do_not_create_exclusions(self) -> None:
        hidden = self.vault / "Incoming" / ".hidden.jpg"
        unsupported = self.vault / "Incoming" / "note.txt"
        unreferenced = self.vault / "Incoming" / "unreferenced.jpg"
        hidden.write_bytes(b"hidden")
        unsupported.write_bytes(b"text")
        unreferenced.write_bytes(b"unreferenced")
        (self.vault / "note.md").write_text("No attachment reference", encoding="utf-8")
        result = import_vault(self.vault, config=self.config)
        self.assertEqual(len(result.skipped), 3)
        self.assertEqual(result.ignored, [])
        self.assertFalse(self.exclusions_file.exists())
        self.assertTrue(hidden.exists() and unsupported.exists() and unreferenced.exists())

    def test_json_round_trip_under_vault_lock(self) -> None:
        self.assertEqual(self.exclusions_file, self.vault / "madobsidian_exclusions.json")
        entries = load_exclusions(self.exclusions_file)
        self.assertEqual(entries, {})
        name = "фотографии/cafe\u0301.png"
        reason = "Невозможно открыть изображение"
        with vault_import_lock(self.vault):
            record_exclusion(self.exclusions_file, entries, name, reason)
            record_exclusion(self.exclusions_file, entries, "videos/night.mp4", "FFmpeg failed")
        self.assertEqual(entries, {name: reason, "videos/night.mp4": "FFmpeg failed"})
        raw = self.exclusions_file.read_text(encoding="utf-8")
        self.assertIn(f'\n  "{name}": "{reason}"', raw)
        self.assertEqual(load_exclusions(self.exclusions_file), entries)
        self.assertEqual(len(list(self.base.glob("*.lock"))), 1)

    def test_invalid_exclusions_prevent_import_and_preserve_file(self) -> None:
        source = self.add_referenced_file("malformed.jpg")
        for raw in (b"", b"{broken", b"[]", b'{"x.jpg": {}}', b'{"x.jpg": ""}', b'{"bad": "\xff"}',
                    *(json.dumps({key: "reason"}).encode() for key in
                      ("", "../x", "/x", "x//y", "a/./b", "C:foo", "a\\b"))):
            with self.subTest(raw=raw):
                self.exclusions_file.write_bytes(raw)
                with self.assertRaisesRegex(ImportError, "Cannot read exclusions file"):
                    import_vault(self.vault, config=self.config)
                self.assertEqual(self.exclusions_file.read_bytes(), raw)
                self.assertTrue(source.exists())
                self.assertFalse((self.vault / "objects").exists())

    def test_failed_replacement_preserves_previous_exclusions(self) -> None:
        self.exclusions_file.write_bytes(b'{"one.jpg":"Previous failure"}')
        entries = load_exclusions(self.exclusions_file)
        previous = self.exclusions_file.read_bytes()
        with vault_import_lock(self.vault), mock.patch("madobsidian.exclusions.os.replace",
                                                       side_effect=OSError("disk full")):
            with self.assertRaisesRegex(ExclusionsError, "disk full"):
                record_exclusion(self.exclusions_file, entries, "two.jpg", "New failure")
        self.assertEqual(self.exclusions_file.read_bytes(), previous)
        self.assertNotIn("two.jpg", entries)
        self.assertFalse(list(self.vault.glob("*.tmp")))


if __name__ == "__main__":
    unittest.main()
