"""Read-only verification of UUID-addressed vault objects."""

from __future__ import annotations

import hashlib
import json
import os
import re
import stat
import subprocess
import uuid
import warnings
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import Image, UnidentifiedImageError

from madobsidian.config import DEFAULT_CONFIG, ConfigError, ToolsConfig, resolve_vault_directory
from madobsidian.locking import vault_import_lock
from madobsidian.synchronization import sync_artifact
from madobsidian.filenames import filename_problem
from madobsidian.video_previews import _executable, _inspect_video, is_video_filename
from madobsidian.previews import is_registered_image_filename


@dataclass(frozen=True)
class ArchiveProblem:
    object_id: str
    reason: str

    def __str__(self) -> str:
        return f"{self.object_id}: {self.reason}"


@dataclass(frozen=True)
class ScanReport:
    objects: tuple[dict[str, Any], ...]
    problems: tuple[ArchiveProblem, ...]

    @property
    def complete(self) -> bool:
        """Every observed entry passed verification."""
        return not self.problems


MAX_METADATA_BYTES = 1024 * 1024

_SHA256 = re.compile(r"^[0-9a-fA-F]{64}$")
_REQUIRED = {
    "id": str,
    "original_filename": str,
    "original_path": str,
    "extension": str,
    "mime_type": str,
    "sha256": str,
    "imported_at": str,
}


def _hash_file(path: Path) -> str:
    if path.is_symlink():
        raise ValueError("original file is a symbolic link")
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    descriptor = os.open(path, flags)
    digest = hashlib.sha256()
    try:
        with os.fdopen(descriptor, "rb") as stream:
            descriptor = -1
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
    finally:
        if descriptor >= 0:
            os.close(descriptor)
    return digest.hexdigest()


def _validate_metadata(data: Any, directory_id: str) -> str | None:
    if not isinstance(data, dict):
        return "metadata must be a JSON object"
    for field, expected_type in _REQUIRED.items():
        if field not in data:
            return f"metadata is missing required field '{field}'"
        if not isinstance(data[field], expected_type):
            return f"metadata field '{field}' must be a string"
    if not data["mime_type"].strip():
        return "metadata field 'mime_type' must be a non-empty string"
    if "size_bytes" not in data:
        return "metadata is missing required field 'size_bytes'"
    if isinstance(data["size_bytes"], bool) or not isinstance(data["size_bytes"], int):
        return "metadata field 'size_bytes' must be an integer"
    if data["size_bytes"] < 0:
        return "metadata field 'size_bytes' must be nonnegative"
    try:
        parsed_id = uuid.UUID(data["id"])
    except (ValueError, AttributeError):
        return "metadata field 'id' is not a valid UUID"
    if str(parsed_id) != data["id"].lower():
        return "metadata field 'id' must use canonical UUID syntax"
    if data["id"] != directory_id:
        return "metadata ID does not match the object directory name"
    if not _SHA256.fullmatch(data["sha256"]):
        return "metadata field 'sha256' must be exactly 64 hexadecimal characters"
    invalid_filename = filename_problem(data["original_filename"])
    if invalid_filename:
        return invalid_filename
    try:
        timestamp = datetime.fromisoformat(data["imported_at"])
    except ValueError:
        return "metadata field 'imported_at' is not a valid ISO 8601 timestamp"
    if (
        timestamp.tzinfo is None
        or timestamp.utcoffset() != timezone.utc.utcoffset(timestamp)
        or timestamp.isoformat() != data["imported_at"]
        or not data["imported_at"].endswith("+00:00")
    ):
        return "metadata field 'imported_at' must use the canonical UTC ISO 8601 format"
    if data["extension"] != Path(data["original_filename"]).suffix:
        return "metadata field 'extension' does not match original_filename"
    return None


def _scan_object(directory: Path, tools: ToolsConfig) -> dict[str, Any] | ArchiveProblem:
    object_id = directory.name
    if directory.is_symlink():
        return ArchiveProblem(object_id, "object directory is a symbolic link")
    if not directory.is_dir():
        return ArchiveProblem(object_id, "object entry is not a directory")
    journal = directory / "transaction.json"
    if journal.is_symlink():
        return ArchiveProblem(object_id, "transaction.json is a symbolic link")
    if journal.exists():
        return ArchiveProblem(object_id, "unfinished vault import transaction; rerun import to recover")
    metadata_path = directory / "metadata.json"
    try:
        if metadata_path.is_symlink():
            return ArchiveProblem(object_id, "metadata.json is a symbolic link")
        if not metadata_path.is_file():
            return ArchiveProblem(object_id, "metadata.json is missing or is not a regular file")
        flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
        descriptor = os.open(metadata_path, flags)
        try:
            if not stat.S_ISREG(os.fstat(descriptor).st_mode):
                return ArchiveProblem(object_id, "metadata.json is not a regular file")
            with os.fdopen(descriptor, "rb") as stream:
                descriptor = -1
                payload = stream.read(MAX_METADATA_BYTES + 1)
                if len(payload) > MAX_METADATA_BYTES:
                    return ArchiveProblem(object_id, "metadata.json exceeds scan limit")
                data = json.loads(payload.decode("utf-8"))
        finally:
            if descriptor >= 0:
                os.close(descriptor)
    except (OSError, ValueError, RecursionError) as error:
        return ArchiveProblem(object_id, f"cannot read metadata.json: {error}")

    validation_error = _validate_metadata(data, object_id)
    if validation_error:
        return ArchiveProblem(object_id, validation_error)
    filename = data["original_filename"]
    original_path = data["original_path"]
    if original_path not in {f"shared/{filename}", f"originals/{filename}"}:
        return ArchiveProblem(object_id, "original_path must identify original_filename under shared/ or originals/")
    original = directory / original_path
    if original.parent.is_symlink():
        return ArchiveProblem(object_id, "original storage directory is a symbolic link")
    allowed = {"metadata.json", original.parent.name}
    if original.parent.name == "originals":
        allowed.add("previews")
    for entry in directory.iterdir():
        if entry.name not in allowed:
            return ArchiveProblem(object_id, f"unexpected object entry: {entry.name}")
    try:
        if original.is_symlink():
            return ArchiveProblem(object_id, "original file is a symbolic link")
        info = original.lstat()
        if not stat.S_ISREG(info.st_mode):
            return ArchiveProblem(object_id, "original file is missing or is not a regular file")
        if info.st_size != data["size_bytes"]:
            return ArchiveProblem(object_id, "original file size does not match metadata")
        actual_hash = _hash_file(original)
    except FileNotFoundError:
        return ArchiveProblem(object_id, "original file is missing")
    except OSError as error:
        return ArchiveProblem(object_id, f"cannot inspect original file: {error}")
    except ValueError as error:
        return ArchiveProblem(object_id, str(error))
    if actual_hash != data["sha256"].lower():
        return ArchiveProblem(object_id, "original file SHA-256 does not match metadata")
    for entry in original.parent.iterdir():
        if entry.name != filename:
            return ArchiveProblem(object_id, f"unexpected original file: {entry.name}")
    if original.parent.name == "originals":
        preview_error = _validate_expected_preview(directory, original, data, tools)
        if preview_error:
            return ArchiveProblem(object_id, preview_error)
    return data


def _validate_expected_preview(directory: Path, original: Path, metadata: dict[str, Any],
                               tools: ToolsConfig) -> str | None:
    expected: str | None = None
    try:
        with Image.open(original):
            expected = "preview.webp"
    except UnidentifiedImageError as error:
        if is_registered_image_filename(metadata["original_filename"]):
            return f"eligible image original cannot be decoded: {error}"
    except OSError as error:
        if metadata["mime_type"].startswith("image/"):
            return f"eligible image original cannot be decoded: {error}"
    if expected is None and is_video_filename(original.name):
        expected = "preview.mp4"
    previews = directory / "previews"
    if previews.is_symlink():
        return "previews directory is a symbolic link"
    if expected is None:
        return "unexpected previews for this media type" if previews.exists() else None
    preview = previews / expected
    if preview.is_symlink() or not preview.is_file():
        return f"expected preview is missing or unsafe: {expected}"
    for entry in previews.iterdir():
        if entry.name != expected:
            return f"unexpected preview file: {entry.name}"
    if expected == "preview.webp":
        try:
            with Image.open(preview) as image:
                if image.format != "WEBP":
                    return "image preview is not WebP"
                image.verify()
            with Image.open(preview) as image:
                image.load()
        except (OSError, UnidentifiedImageError) as error:
            return f"image preview cannot be decoded: {error}"
        return None
    try:
        ffprobe = _executable("MADOBSIDIAN_FFPROBE", "ffprobe", tools.ffprobe)
        ffmpeg = _executable("MADOBSIDIAN_FFMPEG", "ffmpeg", tools.ffmpeg)
        info = _inspect_video(ffprobe, preview)
        if info is None or info.video.get("codec_name") != "h264":
            return "video preview is not a decodable H.264 video"
        decoded = subprocess.run(
            [ffmpeg, "-hide_banner", "-nostdin", "-xerror", "-v", "error", "-i", str(preview), "-f", "null", "-"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False, timeout=1800,
        )
        if decoded.returncode != 0:
            return f"video preview cannot be decoded (FFmpeg exit {decoded.returncode})"
    except (OSError, ValueError) as error:
        return f"cannot validate video preview: {error}"
    return None


def scan_archive(archive: str | Path, *, objects_directory: str | Path = "objects",
                 tools: ToolsConfig = DEFAULT_CONFIG.tools) -> ScanReport:
    """Validate UUID object directories without modifying the archive."""
    with vault_import_lock(archive):
        return _scan_locked(Path(archive), objects_directory, tools)


def _scan_locked(root: Path, objects_directory: str | Path, tools: ToolsConfig) -> ScanReport:
    if root.is_symlink():
        return ScanReport((), (ArchiveProblem("archive", "archive root is a symbolic link"),))
    try:
        objects_dir = resolve_vault_directory(root, str(objects_directory))
    except ConfigError as error:
        return ScanReport((), (ArchiveProblem("objects", str(error)),))
    if objects_dir == root.resolve():
        return ScanReport((), (ArchiveProblem("objects", "objects_directory cannot be the archive root"),))
    if not objects_dir.exists():
        return ScanReport((), (ArchiveProblem("objects", f"configured objects directory does not exist: {objects_dir}"),))
    if not objects_dir.is_dir():
        return ScanReport((), (ArchiveProblem("objects", "objects path is not a directory"),))

    valid: list[dict[str, Any]] = []
    problems: list[ArchiveProblem] = []
    try:
        with os.scandir(root) as root_entries:
            for entry in root_entries:
                if sync_artifact(entry.name):
                    problems.append(ArchiveProblem("archive", f"synchronization incomplete: {entry.name}"))
        entries = sorted(objects_dir.iterdir())
    except (OSError, MemoryError) as error:
        return ScanReport((), (ArchiveProblem("objects", f"cannot scan objects directory: {error}"),))

    for entry in entries:
        if entry.name.startswith(".incomplete-"):
            problems.append(ArchiveProblem(entry.name, "abandoned importer temporary directory; investigate manually"))
            continue
        try:
            parsed_id = uuid.UUID(entry.name)
        except ValueError:
            problems.append(ArchiveProblem(entry.name, "unexpected entry in objects directory"))
            continue
        if entry.name != str(parsed_id):
            problems.append(ArchiveProblem(entry.name, "object directory name must use canonical lowercase UUID syntax"))
            continue
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                result = _scan_object(entry, tools)
        except (OSError, ValueError, MemoryError, Image.DecompressionBombError, Image.DecompressionBombWarning,
                RuntimeError, subprocess.TimeoutExpired) as error:
            result = ArchiveProblem(entry.name, f"verification incomplete ({type(error).__name__}): {error}")
        if isinstance(result, ArchiveProblem):
            problems.append(result)
        else:
            valid.append(result)
    return ScanReport(tuple(valid), tuple(problems))
