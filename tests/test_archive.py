"""Archive verification tests using disposable temporary archives."""

import contextlib
import hashlib
import io
import json
import os
import tempfile
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image

from madobsidian.archive import scan_archive
from madobsidian.cli import main


class ArchiveTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.archive = self.root / "archive"
        self.objects = self.archive / "objects"
        self.objects.mkdir(parents=True)

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def add_object(self, content: bytes = b"archive bytes", **changes) -> tuple[Path, dict]:
        identifier = str(uuid.uuid4())
        directory = self.objects / identifier
        (directory / "shared").mkdir(parents=True)
        original = directory / "shared" / "original.multi.part.bin"
        original.write_bytes(content)
        metadata = {
            "id": identifier,
            "original_filename": original.name,
            "original_path": original.relative_to(directory).as_posix(),
            "extension": ".bin",
            "mime_type": "application/octet-stream",
            "size_bytes": len(content),
            "sha256": hashlib.sha256(content).hexdigest(),
            "imported_at": datetime.now(timezone.utc).isoformat(),
        }
        metadata.update(changes)
        (directory / "metadata.json").write_text(json.dumps(metadata), encoding="utf-8")
        return directory, metadata

    def test_valid_archive_verifies(self) -> None:
        _, metadata = self.add_object()
        report = scan_archive(self.archive)
        self.assertEqual(report.objects, (metadata,))
        self.assertEqual(report.problems, ())

    def test_cli_verify_is_read_only(self) -> None:
        self.add_object()
        index = self.archive / "index.json"
        index.write_text('{"objects":[{"metadata":{"id":"absent"}}]}', encoding="utf-8")
        before = {str(p.relative_to(self.archive)): p.read_bytes() for p in self.archive.rglob("*") if p.is_file()}
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            result = main(["verify", str(self.archive)])
        after = {str(p.relative_to(self.archive)): p.read_bytes() for p in self.archive.rglob("*") if p.is_file()}
        self.assertEqual(result, 0)
        self.assertIn("Verified 1 object(s)", stdout.getvalue())
        self.assertEqual(stderr.getvalue(), "")
        self.assertEqual(before, after)

    def test_cli_verify_returns_nonzero_and_reports_problem(self) -> None:
        directory, _ = self.add_object()
        (directory / "metadata.json").write_text("{bad", encoding="utf-8")
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            result = main(["verify", str(self.archive)])
        self.assertEqual(result, 1)
        self.assertIn(directory.name, stderr.getvalue())

    def test_invalid_json_and_missing_required_field_are_reported(self) -> None:
        first, _ = self.add_object()
        second, metadata = self.add_object()
        (first / "metadata.json").write_text("{not json", encoding="utf-8")
        del metadata["original_path"]
        (second / "metadata.json").write_text(json.dumps(metadata), encoding="utf-8")
        report = scan_archive(self.archive)
        self.assertEqual(len(report.objects), 0)
        self.assertEqual(len(report.problems), 2)
        self.assertTrue(any("cannot read metadata" in problem.reason for problem in report.problems))
        self.assertTrue(any("original_path" in problem.reason for problem in report.problems))

    def test_invalid_uuid_and_directory_metadata_id_mismatch(self) -> None:
        wrong_id_dir, _ = self.add_object(id="not-a-uuid")
        mismatch_dir, _ = self.add_object(id=str(uuid.uuid4()))
        invalid_dir = self.objects / "not-a-uuid"
        invalid_dir.mkdir()
        report = scan_archive(self.archive)
        self.assertEqual(len(report.objects), 0)
        self.assertEqual(len(report.problems), 3)
        self.assertFalse(report.complete)
        self.assertTrue(any(p.object_id == invalid_dir.name for p in report.problems))
        self.assertTrue(any("not a valid UUID" in p.reason for p in report.problems))
        self.assertTrue(any("does not match" in p.reason for p in report.problems))
        self.assertTrue(wrong_id_dir.exists())
        self.assertTrue(mismatch_dir.exists())

    def test_invalid_size_hash_timestamp_and_field_types(self) -> None:
        cases = [
            ("size_bytes", -1, "nonnegative"),
            ("size_bytes", True, "integer"),
            ("sha256", "a" * 63, "64 hexadecimal"),
            ("imported_at", "yesterday", "ISO 8601"),
            ("imported_at", "2024-01-01T00:00:00", "UTC"),
            ("extension", 4, "must be a string"),
        ]
        for field, value, expected in cases:
            with self.subTest(field=field, value=value):
                directory, _ = self.add_object(**{field: value})
                report = scan_archive(self.archive)
                reason = next(p.reason for p in report.problems if p.object_id == directory.name)
                self.assertIn(expected, reason)

    def test_canonical_timestamp_is_accepted_and_alternatives_rejected(self) -> None:
        accepted = "2024-01-02T03:04:05.123456+00:00"
        directory, _ = self.add_object(imported_at=accepted)
        self.assertEqual(scan_archive(self.archive).problems, ())
        for timestamp in (
            "2024-01-02T03:04:05.123456+01:00",
            "2024-01-02T03:04:05.123456Z",
            "2024-01-02 03:04:05.123456+00:00",
        ):
            with self.subTest(timestamp=timestamp):
                data = json.loads((directory / "metadata.json").read_text(encoding="utf-8"))
                data["imported_at"] = timestamp
                (directory / "metadata.json").write_text(json.dumps(data), encoding="utf-8")
                report = scan_archive(self.archive)
                self.assertTrue(any("canonical UTC" in p.reason for p in report.problems))

    def test_extension_and_mime_type_consistency(self) -> None:
        for changes, expected in (
            ({"extension": ".jpg"}, "does not match original_filename"),
            ({"mime_type": ""}, "non-empty string"),
            ({"mime_type": "   "}, "non-empty string"),
        ):
            with self.subTest(changes=changes):
                directory, _ = self.add_object(**changes)
                report = scan_archive(self.archive)
                reason = next(p.reason for p in report.problems if p.object_id == directory.name)
                self.assertIn(expected, reason)

    def test_case_insensitive_reserved_metadata_filename_is_rejected(self) -> None:
        directory, _ = self.add_object(original_filename="METADATA.JSON")
        report = scan_archive(self.archive)
        self.assertTrue(any(p.object_id == directory.name and "reserved metadata.json" in p.reason
                            for p in report.problems))

    def test_noncanonical_uuid_directory_is_reported(self) -> None:
        directory = self.objects / str(uuid.uuid4()).upper()
        directory.mkdir()
        report = scan_archive(self.archive)
        self.assertTrue(any(p.object_id == directory.name and "canonical lowercase UUID" in p.reason
                            for p in report.problems))

    def test_uuid_shaped_noncanonical_directory_is_reported(self) -> None:
        identifier = str(uuid.uuid4())
        directory = self.objects / ("{" + identifier + "}")
        directory.mkdir()
        report = scan_archive(self.archive)
        self.assertTrue(any(p.object_id == directory.name and "canonical lowercase UUID" in p.reason
                            for p in report.problems))

    def test_uuid_named_object_directory_symlink_is_not_followed(self) -> None:
        outside = self.root / "outside-object"
        outside.mkdir()
        (outside / "marker").write_text("outside", encoding="utf-8")
        link = self.objects / str(uuid.uuid4())
        try:
            os.symlink(outside, link, target_is_directory=True)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Cannot create object-directory symlink in this environment: {error}")
        report = scan_archive(self.archive)
        self.assertFalse(report.objects)
        self.assertTrue(any(p.object_id == link.name and "symbolic link" in p.reason for p in report.problems))
        self.assertEqual((outside / "marker").read_text(encoding="utf-8"), "outside")

    def test_objects_directory_symlink_is_not_followed(self) -> None:
        self.objects.rmdir()
        outside = self.root / "outside-objects"
        outside.mkdir()
        (outside / "marker").write_text("outside", encoding="utf-8")
        try:
            os.symlink(outside, self.objects, target_is_directory=True)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Cannot create objects-directory symlink in this environment: {error}")
        report = scan_archive(self.archive)
        self.assertFalse(report.objects)
        self.assertTrue(any(p.object_id == "objects" and "symbolic link" in p.reason for p in report.problems))
        self.assertEqual((outside / "marker").read_text(encoding="utf-8"), "outside")

    def test_path_traversal_and_separator_filenames_are_rejected(self) -> None:
        for filename in ("../outside.txt", "a/child.txt", r"a\child.txt", ".", "..", "C:outside.txt"):
            directory, _ = self.add_object(original_filename=filename)
            report = scan_archive(self.archive)
            self.assertTrue(any(p.object_id == directory.name and "filename" in p.reason for p in report.problems))

    def test_filename_with_embedded_double_dots_is_accepted(self) -> None:
        directory, _ = self.add_object(original_filename="safe..name.txt")
        (directory / "shared/original.multi.part.bin").rename(directory / "shared/safe..name.txt")
        metadata_path = directory / "metadata.json"
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        metadata["original_path"] = "shared/safe..name.txt"
        metadata["extension"] = ".txt"
        metadata_path.write_text(json.dumps(metadata), encoding="utf-8")
        report = scan_archive(self.archive)
        self.assertEqual(len(report.objects), 1)
        self.assertEqual(report.problems, ())

    def test_missing_original_modified_original_and_size_mismatch(self) -> None:
        missing, _ = self.add_object()
        (missing / "shared/original.multi.part.bin").unlink()
        modified, _ = self.add_object(b"initial")
        (modified / "shared/original.multi.part.bin").write_bytes(b"changed")
        size_mismatch, metadata = self.add_object(b"size")
        metadata["size_bytes"] += 1
        (size_mismatch / "metadata.json").write_text(json.dumps(metadata), encoding="utf-8")
        report = scan_archive(self.archive)
        reasons = {problem.object_id: problem.reason for problem in report.problems}
        self.assertIn("missing", reasons[missing.name])
        self.assertIn("SHA-256", reasons[modified.name])
        self.assertIn("size", reasons[size_mismatch.name])

    def test_original_file_symlink_is_reported_without_following(self) -> None:
        outside = self.root / "outside.bin"
        outside.write_bytes(b"outside")
        directory, metadata = self.add_object(b"inside")
        original = directory / metadata["original_path"]
        original.unlink()
        try:
            os.symlink(outside, original)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Could not create symbolic link on this Windows/filesystem setup: {error}")
        report = scan_archive(self.archive)
        self.assertTrue(any(p.object_id == directory.name and "symbolic link" in p.reason for p in report.problems))
        self.assertEqual(outside.read_bytes(), b"outside")

    def test_metadata_symlink_is_reported_without_following(self) -> None:
        directory, _ = self.add_object()
        external_metadata = self.root / "external.json"
        external_metadata.write_text("{}", encoding="utf-8")
        metadata_path = directory / "metadata.json"
        metadata_path.unlink()
        try:
            os.symlink(external_metadata, metadata_path)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Could not create symbolic link on this Windows/filesystem setup: {error}")
        report = scan_archive(self.archive)
        self.assertTrue(any(p.object_id == directory.name and "metadata.json is a symbolic link" in p.reason
                            for p in report.problems))
        self.assertEqual(external_metadata.read_text(encoding="utf-8"), "{}")

    def test_incomplete_directory_is_reported_and_other_objects_scanned(self) -> None:
        self.add_object()
        (self.objects / ".incomplete-abandoned").mkdir()
        report = scan_archive(self.archive)
        self.assertEqual(len(report.objects), 1)
        self.assertTrue(any("abandoned importer temporary" in p.reason for p in report.problems))

    def test_valid_objects_reported_even_when_another_is_invalid(self) -> None:
        good, _ = self.add_object()
        bad, _ = self.add_object()
        (bad / "metadata.json").write_text("{}", encoding="utf-8")
        report = scan_archive(self.archive)
        self.assertEqual([obj["id"] for obj in report.objects], [good.name])
        self.assertEqual(len(report.problems), 1)

    def test_missing_configured_objects_directory(self) -> None:
        report = scan_archive(self.archive, objects_directory="incorrect")
        self.assertTrue(any("configured objects directory does not exist" in p.reason for p in report.problems))

    def test_original_path_requires_current_layout_and_exact_filename(self) -> None:
        for path in ("original.multi.part.bin", "../original.multi.part.bin", "shared/other.bin",
                     "originals/nested/original.multi.part.bin", "shared\\original.multi.part.bin"):
            with self.subTest(path=path):
                directory, _ = self.add_object(original_path=path)
                report = scan_archive(self.archive)
                self.assertTrue(any(p.object_id == directory.name and "original_path" in p.reason
                                    for p in report.problems))

    def test_corrupt_registered_image_is_rejected_as_eligible_image(self) -> None:
        identifier = str(uuid.uuid4())
        directory = self.objects / identifier
        (directory / "originals").mkdir(parents=True)
        original = directory / "originals" / "corrupt.jpg"
        original.write_bytes(b"not a JPEG" + b"\0" * (256_000 - len(b"not a JPEG")))
        content = original.read_bytes()
        metadata = {
            "id": identifier, "original_filename": original.name, "original_path": "originals/corrupt.jpg",
            "extension": ".jpg", "mime_type": "image/jpeg", "size_bytes": len(content),
            "sha256": hashlib.sha256(content).hexdigest(), "imported_at": datetime.now(timezone.utc).isoformat(),
        }
        (directory / "metadata.json").write_text(json.dumps(metadata), encoding="utf-8")
        report = scan_archive(self.archive)
        self.assertTrue(any("eligible image original cannot be decoded" in p.reason for p in report.problems))

    def test_unrelated_root_files_are_ignored(self) -> None:
        self.add_object()
        (self.archive / "notes.txt").write_text("ignored", encoding="utf-8")
        (self.archive / "odd-directory").mkdir()
        report = scan_archive(self.archive)
        self.assertEqual(len(report.objects), 1)
        self.assertEqual(report.problems, ())

    def test_archived_image_requires_a_decodable_preview(self) -> None:
        identifier = str(uuid.uuid4())
        directory = self.objects / identifier
        (directory / "originals").mkdir(parents=True)
        original = directory / "originals" / "large.png"
        Image.new("RGB", (64, 64), (10, 20, 30)).save(original, format="PNG")
        with original.open("ab") as stream:
            stream.write(b"\0" * (256_000 - original.stat().st_size))
        content = original.read_bytes()
        metadata = {
            "id": identifier, "original_filename": original.name, "original_path": "originals/large.png",
            "extension": ".png", "mime_type": "image/png", "size_bytes": len(content),
            "sha256": hashlib.sha256(content).hexdigest(), "imported_at": datetime.now(timezone.utc).isoformat(),
        }
        (directory / "metadata.json").write_text(json.dumps(metadata), encoding="utf-8")
        (directory / "previews").mkdir()
        Image.new("RGB", (32, 32), (30, 20, 10)).save(directory / "previews" / "preview.webp", format="WEBP")
        self.assertEqual(scan_archive(self.archive).problems, ())
        (directory / "previews" / "preview.webp").unlink()
        report = scan_archive(self.archive)
        self.assertTrue(any("expected preview is missing" in p.reason for p in report.problems))
        (directory / "previews" / "preview.webp").write_bytes(b"not webp")
        self.assertTrue(any("cannot be decoded" in p.reason for p in scan_archive(self.archive).problems))

    def test_threshold_only_affects_new_imports(self) -> None:
        incoming = self.archive / "Incoming"
        incoming.mkdir()
        config = self.root / "custom.ini"
        with contextlib.redirect_stdout(io.StringIO()):
            for filename, threshold, storage in (("small.png", 10000, "shared"), ("large.png", 1, "originals")):
                Image.new("RGB", (32, 32)).save(incoming / filename)
                (self.archive / "note.md").write_text(f"[[{filename}]]", encoding="utf-8")
                config.write_text(f"[general]\nsmall_file_threshold_bytes = {threshold}\nobjects_directory = Media\n")
                self.assertEqual(main(["import", str(self.archive), "--config", str(config)]), 0)
                self.assertEqual(len(list(self.archive.glob(f"Media/*/{storage}/{filename}"))), 1)
                self.assertEqual(main(["verify", str(self.archive), "--config", str(config)]), 0)
            config.write_text("[general]\nsmall_file_threshold_bytes = 10000\nobjects_directory = Media\n")
            self.assertEqual(main(["verify", str(self.archive), "--config", str(config)]), 0)
            preview, = self.archive.glob("Media/*/previews/preview.webp")
            preview.unlink()
            errors = io.StringIO()
            with contextlib.redirect_stderr(errors):
                self.assertEqual(main(["verify", str(self.archive), "--config", str(config)]), 1)
            self.assertIn("expected preview is missing", errors.getvalue())

    def test_pending_published_transaction_is_reported_and_preserved(self) -> None:
        directory, _ = self.add_object()
        journal = directory / "transaction.json"
        journal.write_bytes(b"unfinished")
        report = scan_archive(self.archive)
        self.assertFalse(report.objects)
        self.assertIn("unfinished vault import transaction", report.problems[0].reason)
        self.assertEqual(journal.read_bytes(), b"unfinished")

    def test_dangling_transaction_journal_symlink_is_reported(self) -> None:
        directory, _ = self.add_object()
        journal = directory / "transaction.json"
        try:
            os.symlink(self.root / "does-not-exist.json", journal)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f"Cannot create dangling symlink in this environment: {error}")
        report = scan_archive(self.archive)
        self.assertFalse(report.objects)
        self.assertTrue(any("transaction.json is a symbolic link" in p.reason for p in report.problems))


if __name__ == "__main__":
    unittest.main()
