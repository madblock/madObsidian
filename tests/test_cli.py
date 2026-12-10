"""Tests for the madObsidian command-line interface."""

import contextlib
import io
import tempfile
import unittest
from pathlib import Path

from madobsidian import __version__
from madobsidian.cli import main


class CliTests(unittest.TestCase):
    def test_version(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output), self.assertRaises(SystemExit) as exit_info:
            main(["--version"])
        self.assertEqual(exit_info.exception.code, 0)
        self.assertEqual(output.getvalue().strip(), f"madObsidian {__version__}")

    def test_status(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            result = main(["status"])
        self.assertEqual(result, 0)
        for field in (f"madObsidian {__version__}", "Configuration:", "ffmpeg:", "ffprobe:", "Vault: unspecified"):
            self.assertIn(field, output.getvalue())

    def test_help(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output), self.assertRaises(SystemExit) as exit_info:
            main(["--help"])
        self.assertEqual(exit_info.exception.code, 0)
        self.assertIn("usage: madObsidian", output.getvalue())
        self.assertIn("status", output.getvalue())
        self.assertNotIn("rebuild-index", output.getvalue())

    def test_import_command(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            incoming = root / "Incoming"
            incoming.mkdir()
            (root / "note.md").write_text("[[item.png]]", encoding="utf-8")
            source = incoming / "item.png"
            source.write_text("content", encoding="utf-8")
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                result = main(["import", str(root)])
            self.assertEqual(result, 0)
            self.assertIn("Imported 1 file(s);", output.getvalue())


if __name__ == "__main__":
    unittest.main()
