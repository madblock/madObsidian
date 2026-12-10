"""Import files into a local madObsidian archive."""

from __future__ import annotations

import hashlib
import json
import mimetypes
import posixpath
import os
import shutil
import stat
import sys
import uuid
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

from madobsidian.archive import _validate_expected_preview, _validate_metadata
from madobsidian.config import AppConfig, DEFAULT_CONFIG, ToolsConfig, resolve_incoming, resolve_vault_directory
from madobsidian.exclusions import ExclusionsError, exclusion_path, load_exclusions, record_exclusion
from madobsidian.filenames import filename_problem, portable_candidates, storage_name
from madobsidian.markdown import original_link, references
from madobsidian.synchronization import artifact_target, check_siblings, sibling_artifact, sync_artifact
from madobsidian.locking import vault_import_lock
from madobsidian.previews import REGISTERED_IMAGE_EXTENSIONS, generate_preview
from madobsidian.video_previews import VIDEO_EXTENSIONS, generate_video_preview


class ImportBatchResult(list[dict[str, object]]):
    """List-compatible successful/planned rows with explicit batch outcomes."""

    def __init__(self) -> None:
        super().__init__()
        self.recoveries: list[dict[str, object]] = []
        self.skipped: list[dict[str, str]] = []
        self.ignored: list[dict[str, str]] = []
        self.failures: list[dict[str, str | bool]] = []


class ImportError(Exception):
    """Raised when an item cannot be safely imported."""


class RecoveryError(ImportError):
    """The original or pending transaction needs manual attention."""


def _sync_directory(directory: Path) -> None:
    if os.name == "posix":
        descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)


def _rename_exclusive(source: Path, destination: Path) -> None:
    if os.name == "nt":
        source.rename(destination)  # Windows rejects an occupied destination.
        return
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform.startswith("linux") and hasattr(libc, "renameat2"):
        # AT_FDCWD and RENAME_NOREPLACE perform an atomic same-filesystem move.
        result = libc.renameat2(-100, os.fsencode(source), -100, os.fsencode(destination), 1)
    elif sys.platform == "darwin" and hasattr(libc, "renamex_np"):
        result = libc.renamex_np(os.fsencode(source), os.fsencode(destination), 4)
    else:
        raise OSError("Filesystem platform lacks a no-overwrite rename primitive")
    if result != 0:
        number = ctypes.get_errno()
        raise OSError(number, os.strerror(number), destination)


def _media_kind(filename: str) -> str | None:
    suffix = Path(filename.rstrip(" .")).suffix.casefold()
    if suffix in REGISTERED_IMAGE_EXTENSIONS:
        return "image"
    if suffix in VIDEO_EXTENSIONS:
        return "video"
    return None


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _append_import_error(log_path: Path, source: Path | None, error: Exception, *, level: str = "ERROR") -> None:
    timestamp = datetime.now().astimezone().isoformat(timespec="seconds")
    record = {
        "timestamp": timestamp,
        "level": level,
        "source": str(source) if source is not None else None,
        "description": " ".join(str(error).split())[:400],
    }
    try:
        with log_path.open("a", encoding="utf-8", newline="\n") as stream:
            stream.write(json.dumps(record, ensure_ascii=False) + "\n")
    except Exception:
        # Logging must never replace the original import failure.
        pass


def _write_json(path: Path, data: dict[str, object]) -> None:
    temporary = path.with_suffix(".json.tmp")
    stream = temporary.open("x", encoding="utf-8", newline="\n")
    try:
        with stream:
            json.dump(data, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        _rename_exclusive(temporary, path)
        _sync_directory(path.parent)
    finally:
        temporary.unlink(missing_ok=True)


def _preview_name(filename: str) -> str:
    return "preview.mp4" if _media_kind(filename) == "video" else "preview.webp"


def _require_preview(obj: Path, filename: str) -> None:
    path = _safe_relative(obj, "previews/" + _preview_name(filename), label="preview")
    if not path.is_file() or path.stat().st_size == 0:
        raise ImportError(f"Required preview is missing or empty: {path}")


def _import_file(vault: Path, objects: Path, transaction: dict[str, object], config: AppConfig) -> None:
    identifier = transaction["id"]
    source = _safe_relative(vault, transaction["source"], label="source")
    size = transaction["size_bytes"]
    if not _source_present(source, size):
        raise ImportError(f"Incoming file changed since planning: {source}")
    objects.mkdir(parents=True, exist_ok=True)
    obj = objects / identifier
    if obj.exists() or obj.is_symlink():
        raise ImportError(f"Planned object identifier is already in use: {obj}")
    stage = objects / (".incomplete-" + identifier)
    try:
        stage.mkdir()
    except FileExistsError as error:
        raise RecoveryError(f"Staging directory already exists: {stage}") from error
    target = stage / transaction["original_path"]
    try:
        _sync_directory(objects)
        _write_json(stage / "transaction.json", transaction)
        target.parent.mkdir()
        _sync_directory(stage)
        _rename_exclusive(source, target)
        _sync_directory(target.parent)
        _sync_directory(source.parent)
        digest = _sha256(target)
        preview = generate_preview(target, stage / "previews", target.name, size,
                                   image_config=config.images, watermark_config=config.watermark,
                                   small_file_threshold_bytes=config.general.small_file_threshold_bytes)
        if preview is None:
            generate_video_preview(target, stage / "previews", target.name, size, config=config)
        if target.parent.name == "originals":
            _require_preview(stage, target.name)
        if not _source_present(target, size):
            raise ImportError(f"Staged original is missing or has the wrong size: {target}")
        record = {
            "id": identifier, "original_path": transaction["original_path"],
            "original_filename": target.name, "extension": target.suffix,
            "mime_type": mimetypes.guess_type(target.name)[0] or "application/octet-stream",
            "size_bytes": size, "sha256": digest, "imported_at": datetime.now(timezone.utc).isoformat(),
        }
        if target.name != source.name:
            record["source_path"] = transaction["source"]
        _write_json(stage / "metadata.json", record)
        _rename_exclusive(stage, obj)
    except Exception as error:
        try:
            if (stage / "transaction.json").is_file():
                _rollback_stage(vault, stage, transaction)
            else:
                stage.rmdir()  # Only an empty, never-journaled stage can be discarded.
        except Exception as rollback_error:
            raise RecoveryError(f"{error}. Inspect {stage}: {rollback_error}") from rollback_error
        raise
    try:
        _sync_directory(objects)
        _finish_notes(vault, obj, transaction)
    except Exception as error:
        raise RecoveryError(f"Published object {obj} needs finalization: {error}") from error


_INTERNAL_DIRS = {".stversions", ".obsidian", ".stfolder", ".git", ".sttrash"}


def _note_references(vault: Path, objects: Path, incoming: Path):
    by_name = {}

    def fail(error):
        raise error

    for directory, dirs, files in os.walk(vault, onerror=fail):
        parent = Path(directory)
        dirs[:] = sorted(name for name in dirs if name.casefold() not in _INTERNAL_DIRS
                         and not (parent == vault and name.casefold() == ".madobsidian-cache")
                         and not name.startswith(".incomplete-") and parent / name not in (objects, incoming)
                         and not (parent / name).is_symlink())
        for name in sorted(files):
            note = parent / name
            if note.suffix.casefold() != ".md" or note.is_symlink() or not note.is_file():
                continue
            relative = note.relative_to(vault).as_posix()
            _safe_relative(vault, relative, label="Markdown")
            try:
                with note.open(encoding="utf-8", newline="") as stream:
                    text = stream.read()
            except (OSError, UnicodeError) as error:
                raise ImportError(f"Cannot read note {note}: {error}") from error
            newline = "\r\n" if "\r\n" in text else "\n"
            for match in references(text):
                basename = match.target.replace("\\", "/").rsplit("/", 1)[-1]
                key = unicodedata.normalize("NFC", basename)
                by_name.setdefault(key, {}).setdefault(relative, []).append((match, newline))
    return by_name


def _markdown_plan(
    vault: Path,
    filename: str,
    identifier: str,
    is_large: bool,
    *,
    note_references=None,
    eligible_names: list[str] | None = None,
    ambiguities: list[dict[str, object]] | None = None,
    archive_name: str | None = None,
    objects_directory: str = "objects",
    incoming_directory: str = "Incoming",
) -> dict[str, list[dict[str, object]]]:
    """Plan targeted, counted wikilink replacements keyed by note path."""
    changes: dict[str, list[dict[str, object]]] = {}
    incoming_prefix = incoming_directory.strip("/") + "/"
    normalized_incoming_prefix = unicodedata.normalize("NFC", incoming_prefix)
    names = eligible_names if eligible_names is not None else [filename]
    normalized_names: dict[str, list[str]] = {}
    for name in names:
        normalized_names.setdefault(unicodedata.normalize("NFC", Path(name).name), []).append(name)
    preview = _preview_name(filename)
    replacement = f"{objects_directory}/{identifier}/previews/{preview}" if is_large else f"{objects_directory}/{identifier}/shared/{archive_name or Path(filename).name}"
    if note_references is None:
        note_references = _note_references(vault, vault / objects_directory, vault / incoming_directory)
    key = unicodedata.normalize("NFC", Path(filename).name)
    for note_path, matches in note_references.get(key, {}).items():
        counts: dict[tuple[str, str], int] = {}
        for match, newline in matches:
            target_part = match.target
            if match.markdown or target_part.startswith(("./", "../")):
                target_part = posixpath.normpath(posixpath.join(posixpath.dirname(note_path), target_part))
                if not target_part.startswith(incoming_prefix):
                    continue
            normalized_target = unicodedata.normalize("NFC", target_part.replace("\\", "/"))
            selected = False
            if "/" in normalized_target:
                if normalized_target.startswith(normalized_incoming_prefix):
                    possible = [n for n in names if unicodedata.normalize("NFC", f"{incoming_prefix}{n}") == normalized_target]
                    if len(possible) == 1:
                        selected = possible[0] == filename
                    elif len(possible) > 1:
                        raw_exact = [n for n in possible if target_part.replace("\\", "/") == f"{incoming_prefix}{n}"]
                        if len(raw_exact) == 1:
                            selected = raw_exact[0] == filename
                        elif ambiguities is not None and filename == sorted(possible, key=lambda n: (unicodedata.normalize("NFC", n), n))[0]:
                            ambiguities.append({"note": note_path, "reference": match.raw, "candidates": possible})
                # Explicit paths outside Incoming retain the existing exact-path behavior: no match.
            else:
                possible = normalized_names.get(normalized_target, [])
                if len(possible) == 1:
                    selected = possible[0] == filename
                elif len(possible) > 1 and ambiguities is not None:
                    if filename in possible:
                        ambiguities.append({"note": note_path, "reference": match.raw, "candidates": possible})
            if not selected:
                continue
            old_link = match.raw
            new_link = match.render(replacement, note_path)
            if is_large:
                new_link += "\n\n" + original_link(identifier)
            new_link = new_link.replace("\n", newline)
            counts[(old_link, new_link)] = counts.get((old_link, new_link), 0) + 1
        if counts:
            changes[note_path] = [
                {"old": old, "new": new, "count": count}
                for (old, new), count in counts.items()
            ]
    return changes


def _apply_markdown_edits(text: str, edits: list[dict[str, object]], note: str) -> str:
    active = list(references(text))
    replacements = []
    expected_new: dict[str, int] = {}
    for edit in edits:
        old, new, count = edit["old"], edit["new"], edit["count"]
        if not isinstance(old, str) or not isinstance(new, str) or type(count) is not int or count < 1:
            raise ImportError(f"Malformed Markdown edit in transaction for {note}")
        matches = [ref for ref in active if ref.raw == old]
        if len(matches) > count:
            raise ImportError(f"Markdown recovery conflict in {note}: extra reference")
        replacements.extend((ref.start, ref.end, new) for ref in matches)
        expected_new[new] = expected_new.get(new, 0) + count - len(matches)
    for new, count in expected_new.items():
        if sum(text.startswith(new, ref.start) for ref in active) != count:
            raise ImportError(f"Markdown recovery conflict in {note}; references changed since planning")
    updated = text
    for start, end, new in sorted(replacements, reverse=True):
        updated = updated[:start] + new + updated[end:]
    return updated


def _atomic_text(path: Path, value: str, original: str) -> None:
    temporary = path.with_name(path.name + ".madobsidian-tmp")
    if path.is_symlink() or temporary.is_symlink():
        raise ImportError(f"Unsafe Markdown update path: {path}")
    snapshot = original.encode("utf-8")
    if temporary.exists():
        if temporary.read_bytes() != value.encode("utf-8"):
            raise ImportError(f"Conflicting unfinished Markdown update: {temporary}")
        temporary.unlink()
    created = False
    try:
        with temporary.open("x", encoding="utf-8", newline="") as stream:
            created = True
            stream.write(value)
            stream.flush()
            os.fsync(stream.fileno())
        if path.is_symlink() or path.read_bytes() != snapshot:
            raise ImportError(f"Markdown changed while writing: {path}")
        os.replace(temporary, path)
        created = False
        _sync_directory(path.parent)
    finally:
        if created and temporary.exists():
            temporary.unlink()


def _safe_relative(root: Path, value: object, *, label: str) -> Path:
    if not isinstance(value, str) or not value or ("\\" in value and (label != "source" or os.name == "nt")):
        raise ImportError(f"Invalid {label} path in transaction journal")
    relative = Path(value)
    if (relative.is_absolute() or relative.as_posix() != value
            or any(part in {"", ".", ".."} for part in relative.parts)):
        raise ImportError(f"Unsafe {label} path in transaction journal")
    root_resolved = root.resolve()
    candidate = root / relative
    try:
        candidate.resolve(strict=False).relative_to(root_resolved)
    except (OSError, ValueError) as error:
        raise ImportError(f"{label} path escapes its allowed directory") from error
    current = root
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise ImportError(f"{label} path contains a symbolic link: {current}")
    return candidate


def _load_transaction_json(manifest: Path) -> dict[str, object]:
    if manifest.is_symlink() or not manifest.is_file():
        raise ImportError(f"Transaction journal is missing, dangling, or unsafe: {manifest}")
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise ImportError(f"Cannot read recovery journal {manifest}: {error}") from error
    if not isinstance(data, dict):
        raise ImportError(f"Malformed transaction journal: {manifest}")
    return data


def _validate_transaction(data: dict[str, object], vault: Path, object_dir: Path, incoming: Path) -> None:
    if set(data) != {"id", "source", "original_path", "size_bytes", "markdown"}:
        raise ImportError("Malformed transaction journal")
    identifier = data["id"]
    if (not isinstance(identifier, str) or not _is_uuid_name(identifier)
            or object_dir.name not in {identifier, ".incomplete-" + identifier}):
        raise ImportError("Transaction journal UUID does not match its directory")
    if type(data["size_bytes"]) is not int or data["size_bytes"] < 0:
        raise ImportError("Invalid original size in transaction journal")
    source = _safe_relative(vault, data["source"], label="source")
    if not source.is_relative_to(incoming) or source == incoming:
        raise ImportError(
            "Transaction was created with a different incoming_directory; rerun with the configuration used to start it"
        )
    original_path = data["original_path"]
    filename = _safe_relative(object_dir, original_path, label="original").name
    if filename_problem(filename) or not _media_kind(filename):
        raise ImportError("Transaction journal has an invalid archive filename")
    identity = source.relative_to(incoming).as_posix()
    if filename != source.name and filename not in portable_candidates(identity):
        raise ImportError("Archive filename does not correspond to the journaled Incoming source")
    if original_path not in (f"shared/{filename}", f"originals/{filename}"):
        raise ImportError("Invalid original storage path in transaction journal")
    if not isinstance(data["markdown"], dict) or not data["markdown"]:
        raise ImportError("Transaction journal has no intended Markdown changes")
    for note_rel, edits in data["markdown"].items():
        note = _safe_relative(vault, note_rel, label="Markdown")
        if (note.is_relative_to(object_dir.parent) or note.is_relative_to(incoming)
                or any(part.casefold() in _INTERNAL_DIRS or part.startswith(".incomplete-")
                       for part in note.relative_to(vault).parts[:-1])):
            raise ImportError(f"Journal targets a note outside active note directories: {note}")
        if note.suffix.casefold() != ".md" or not isinstance(edits, list) or not edits:
            raise ImportError("Transaction journal contains an invalid Markdown entry")
        seen = set()
        for edit in edits:
            if not isinstance(edit, dict) or set(edit) != {"old", "new", "count"}:
                raise ImportError("Transaction journal contains a malformed Markdown edit")
            if (not isinstance(edit["old"], str) or not isinstance(edit["new"], str)
                    or isinstance(edit["count"], bool) or not isinstance(edit["count"], int)
                    or edit["count"] < 1):
                raise ImportError("Transaction journal contains invalid Markdown edit values")
            if edit["old"] in seen:
                raise ImportError("Duplicate Markdown edit in transaction journal")
            seen.add(edit["old"])
            links = list(references(edit["old"]))
            if len(links) != 1 or links[0].raw != edit["old"]:
                raise ImportError("Transaction edit does not identify one active attachment reference")
            link = links[0]
            raw_target = link.target.replace("\\", "/")
            if link.markdown or raw_target.startswith(("./", "../")):
                raw_target = posixpath.normpath(posixpath.join(posixpath.dirname(note_rel), raw_target))
            expected = source.name if "/" not in raw_target and not link.markdown else data["source"]
            if unicodedata.normalize("NFC", raw_target) != unicodedata.normalize("NFC", expected):
                raise ImportError("Transaction edit refers to a different Incoming source")
            large = original_path.startswith("originals/")
            preview = _preview_name(filename)
            target_path = object_dir.parent.relative_to(vault) / data["id"]
            target_path /= f"previews/{preview}" if large else original_path
            replacement = link.render(target_path.as_posix(), note_rel)
            if large:
                replacement += "\n\n" + original_link(data["id"])
            if edit["new"].replace("\r\n", "\n") != replacement:
                raise ImportError("Transaction edit destination does not match its archive object")


def _regular_file_size(path: Path) -> int | None:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode):
        raise ImportError(f"Expected a regular file: {path}")
    return info.st_size


def _source_present(path: Path, size: int | None) -> bool:
    try:
        actual = _regular_file_size(path)
        return actual is not None and (size is None or actual == size)
    except (OSError, ImportError):
        return False


def _validate_stage_contents(obj: Path, original_path: str) -> None:
    """Only clean payload files the importer creates in an unpublished stage."""
    original = Path(original_path)
    for entry in obj.iterdir():
        if entry.is_symlink():
            raise ImportError(f"Unverifiable staging link: {entry}")
        if entry.name in {"metadata.json", "transaction.json", "metadata.json.tmp"} and entry.is_file():
            continue
        if entry.name == original.parent.name:
            allowed = {original.name}
        elif entry.name == "previews":
            allowed = {"preview.webp", "preview.mp4"}
        elif entry.name.startswith(".video-work-"):
            allowed = {"watermark.png", "preview.mp4"}
        else:
            raise ImportError(f"Unexpected staging entry requires inspection: {entry}")
        if not entry.is_dir() or any(child.name not in allowed or child.is_symlink() or not child.is_file()
                                     for child in entry.iterdir()):
            raise ImportError(f"Unexpected staging contents require inspection: {entry}")


def _rollback_stage(vault: Path, stage: Path, data: dict[str, object], *, dry_run: bool = False) -> None:
    source = _safe_relative(vault, data["source"], label="source")
    target = _safe_relative(stage, data["original_path"], label="original")
    _validate_stage_contents(stage, data["original_path"])
    source_size = _regular_file_size(source)
    staged_size = _regular_file_size(target)
    if source_size is None and staged_size is None:
        raise ImportError(f"Original missing from {source} and {target}")
    for path, size in ((source, source_size), (target, staged_size)):
        if size is not None and size != data["size_bytes"]:
            raise ImportError(f"Unexpected original size at {path}")
    if source_size is not None and staged_size is not None:
        if _sha256(source) != _sha256(target):
            raise ImportError(f"Different originals at {source} and {target}")
    elif staged_size is not None and not dry_run:
        source.parent.mkdir(parents=True, exist_ok=True)
        _rename_exclusive(target, source)
        _sync_directory(source.parent)
        _sync_directory(target.parent)
    if dry_run:
        return
    # Leave the journal until every disposable payload has been cleaned up.
    manifest = stage / "transaction.json"
    for entry in stage.iterdir():
        if entry.is_dir():
            shutil.rmtree(entry)
        elif entry != manifest:
            entry.unlink()
    manifest.unlink()
    stage.rmdir()
    _sync_directory(stage.parent)


def _check_published(obj: Path, data: dict[str, object], tools: ToolsConfig, *, dry_run: bool) -> None:
    metadata_path = _safe_relative(obj, "metadata.json", label="metadata")
    if not metadata_path.is_file():
        raise ImportError(f"Missing published metadata: {metadata_path}")
    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    except (ValueError, RecursionError) as error:
        raise ImportError(f"Cannot read {metadata_path}: {error}") from error
    problem = _validate_metadata(metadata, obj.name)
    if problem:
        raise ImportError(f"{metadata_path}: {problem}")
    target = _safe_relative(obj, data["original_path"], label="original")
    if (metadata["original_path"] != data["original_path"] or metadata["original_filename"] != target.name
            or metadata["size_bytes"] != data["size_bytes"]):
        raise ImportError(f"Published metadata disagrees with journal: {metadata_path}")
    if not _source_present(target, metadata["size_bytes"]):
        raise ImportError(f"Published original is missing or has the wrong size: {target}")
    if target.parent.name == "originals":
        _require_preview(obj, target.name)
        if not dry_run:
            problem = _validate_expected_preview(obj, target, metadata, tools)
            if problem:
                raise ImportError(f"{obj / 'previews' / _preview_name(target.name)}: {problem}")


def _finish_notes(vault: Path, obj: Path, data: dict[str, object], *, dry_run: bool = False) -> None:
    planned: list[tuple[Path, str, str]] = []
    for note_rel, edits in data["markdown"].items():
        note = _safe_relative(vault, note_rel, label="Markdown")
        check_siblings(note, transfers_only=True)
        if not note.is_file():
            raise ImportError(f"Markdown recovery conflict; note is missing: {note}")
        with note.open("r", encoding="utf-8", newline="") as stream:
            original_text = stream.read()
        planned.append((note, original_text, _apply_markdown_edits(original_text, edits, note_rel)))
    if dry_run:
        return
    for note, original, updated in planned:
        if updated != original:
            _atomic_text(note, updated, original)
    (obj / "transaction.json").unlink()
    _sync_directory(obj)


def recover_transactions(vault: str | Path, *, dry_run: bool = False,
                         config: AppConfig | None = None,
                         only_source: str | None = None) -> tuple[list[dict[str, object]], set[str]]:
    """Serialize standalone recovery with imports on this vault."""
    with vault_import_lock(vault):
        root = Path(vault).resolve()
        config = config or DEFAULT_CONFIG
        incoming = resolve_incoming(root, config)
        objects = resolve_vault_directory(root, config.general.objects_directory)
        return _recover_locked(root, incoming, objects, config.tools, dry_run=dry_run, only_source=only_source)


def _recover_locked(root: Path, incoming: Path, objects: Path, tools: ToolsConfig, *, dry_run: bool,
                    only_source: str | None = None) -> tuple[list[dict[str, object]], set[str]]:
    if incoming.is_relative_to(objects) or objects.is_relative_to(incoming):
        raise ImportError("Configured Incoming and objects directories must be separate")
    _reject_pending_transactions_outside(root, objects)
    rows = []
    covered = set()
    if not objects.exists():
        return rows, covered
    for obj in sorted(objects.iterdir()):
        if sync_artifact(obj.name):
            continue
        staging = obj.name.startswith(".incomplete-")
        manifest = obj / "transaction.json"
        if obj.is_symlink():
            if staging or _is_uuid_name(obj.name):
                raise RecoveryError(f"Unsafe object directory: {obj}")
            continue
        if not (staging or manifest.exists() or manifest.is_symlink()):
            continue
        try:
            if staging and not any(obj.iterdir()):
                if only_source is None:
                    if not dry_run:
                        obj.rmdir()
                    rows.append({"id": obj.name, "source": "unknown", "action": "remove empty stage"})
                continue
            data = _load_transaction_json(manifest)
            if only_source is not None and data.get("source") != only_source:
                continue
            _validate_transaction(data, root, obj, incoming)
            check_siblings(obj)
            original = obj / data["original_path"]
            for path in (manifest, obj / "metadata.json", original.parent, original):
                check_siblings(path)
            if staging:
                source = root / data["source"]
                while source != root:
                    check_siblings(source)
                    source = source.parent
            elif data["original_path"].startswith("originals/"):
                check_siblings(obj / "previews")
                check_siblings(obj / "previews" / _preview_name(Path(data["original_path"]).name))
            if staging:
                _rollback_stage(root, obj, data, dry_run=dry_run)
                action = "restore original in Incoming and remove unpublished stage"
            else:
                _check_published(obj, data, tools, dry_run=dry_run)
                _finish_notes(root, obj, data, dry_run=dry_run)
                action = "finish pending Markdown edits and remove journal"
            rows.append({"id": data["id"], "source": data["source"], "action": action})
            if dry_run:
                covered.add(data["source"])
        except Exception as error:
            raise RecoveryError(f"Inspect {obj}: {error}") from error
    return rows, covered


def _is_uuid_name(value: str) -> bool:
    try:
        return str(uuid.UUID(value)) == value
    except ValueError:
        return False


def _reject_pending_transactions_outside(vault: Path, objects: Path) -> None:
    """Avoid starting a second import when a prior objects_directory has a pending transaction."""
    configured_objects = objects.resolve()

    def walk_error(error: OSError) -> None:
        raise ImportError(f"Cannot check for transactions outside the configured objects directory: {error}") from error

    for current_text, directories, files in os.walk(vault, topdown=True, followlinks=False, onerror=walk_error):
        current = Path(current_text)
        if current == configured_objects or configured_objects in current.parents:
            directories.clear()
            continue
        if current.name.startswith(".incomplete-"):
            raise ImportError(
                f"Unfinished staging directory exists outside the configured objects directory: {current}; "
                "restore the configuration used to start that import"
            )
        if _is_uuid_name(current.name) and "transaction.json" in files:
            raise ImportError(
                f"Pending transaction exists outside the configured objects directory: {current}; "
                "restore the configuration used to start that import"
            )
        retained: list[str] = []
        for name in directories:
            child = current / name
            if name.casefold() in _INTERNAL_DIRS:
                continue
            if child.is_symlink():
                if name.startswith(".incomplete-") or _is_uuid_name(name):
                    raise ImportError(f"Unsafe transaction-like directory outside configured objects: {child}")
                continue
            if name.startswith(".incomplete-"):
                raise ImportError(
                    f"Unfinished staging directory exists outside the configured objects directory: {child}; "
                    "restore the configuration used to start that import"
                )
            retained.append(name)
        directories[:] = retained


def import_vault(vault: str | Path, *, dry_run: bool = False,
                 config: AppConfig | None = None) -> ImportBatchResult:
    root = Path(vault)
    if root.is_symlink() or not root.is_dir():
        raise ImportError(f"Vault must be a real directory: {root}")
    with vault_import_lock(root.resolve()):
        root = root.resolve()
        return _import_vault_locked(root, dry_run=dry_run, config=config)


def _import_vault_locked(vault: str | Path, *, dry_run: bool = False,
                         config: AppConfig | None = None) -> ImportBatchResult:
    """Import regular files from a vault's Incoming directory and rewrite notes."""
    root = Path(vault)
    if root.is_symlink() or not root.is_dir():
        raise ImportError(f"Vault must be a real directory: {root}")
    config = config or DEFAULT_CONFIG
    root = root.resolve()
    incoming = resolve_incoming(root, config)
    objects = resolve_vault_directory(root, config.general.objects_directory)
    incoming_relative = incoming.relative_to(root).as_posix()
    objects_relative = objects.relative_to(root).as_posix()
    if not incoming.exists():
        _append_import_error(root.parent / "import.log", incoming,
                             ImportError(f"Incoming directory is missing: {incoming}"), level="WARNING")
    error_log_path = root.parent / "import.log"
    batch = ImportBatchResult()
    exclusions_file = exclusion_path(root)
    try:
        check_siblings(exclusions_file, transfers_only=True)
        exclusions = load_exclusions(exclusions_file)
    except ExclusionsError as error:
        if not dry_run:
            _append_import_error(error_log_path, None, error)
        raise ImportError(str(error)) from error
    try:
        recovery_rows, covered_sources = _recover_locked(root, incoming, objects, config.tools, dry_run=dry_run)
    except Exception as error:
        if not dry_run:
            _append_import_error(error_log_path, None, error)
        raise
    entries = list(incoming.rglob("*"))
    files = sorted((p for p in entries if not p.is_symlink() and p.is_file()), key=lambda p: str(p).casefold())
    affected = {path.with_name(target) for path in entries if (target := artifact_target(path.name))}
    directory = incoming
    while directory != root:
        if sibling_artifact(directory):
            affected.add(incoming)
            break
        directory = directory.parent
    uncovered_files = [p for p in files if p.relative_to(root).as_posix() not in covered_sources]

    def report_failure(source: Path, relative_path: str, size: int | None, error: Exception) -> None:
        reason = " ".join(str(error).split()) or type(error).__name__
        serious = isinstance(error, RecoveryError)
        if not dry_run:
            if not serious and not _source_present(source, size):
                reason += f". Cannot confirm original at {source}"
                serious = True
            if not serious:
                try:
                    record_exclusion(exclusions_file, exclusions, source.relative_to(incoming).as_posix(), reason)
                except ExclusionsError as exclusion_error:
                    reason += f". madobsidian_exclusions.json update failed: {exclusion_error}"
            _append_import_error(error_log_path, source, ImportError(reason))
        batch.failures.append({"source": relative_path, "reason": reason, "serious": serious})

    media_files: list[Path] = []
    file_sizes: dict[Path, int] = {}
    for path in uncovered_files:
        filename = path.relative_to(incoming).as_posix()
        if affected.intersection(path.parents) or any(sync_artifact(part) for part in path.relative_to(incoming).parts):
            affected.add(path)
        if path in affected:
            batch.skipped.append({"source": filename, "reason": "Syncthing conflict or unfinished transfer"})
            continue
        if filename in exclusions:
            batch.ignored.append({
                "source": path.relative_to(incoming).as_posix(),
                "reason": "listed in madobsidian_exclusions.json",
            })
            continue
        size: int | None = None
        if any(part.startswith(".") for part in path.relative_to(incoming).parts):
            batch.skipped.append({"source": path.relative_to(incoming).as_posix(), "reason": "hidden file"})
            continue
        if _media_kind(path.name) is None:
            batch.skipped.append({"source": path.relative_to(incoming).as_posix(), "reason": "unsupported media extension"})
            continue
        source_rel = path.relative_to(root).as_posix()
        try:
            _safe_relative(incoming, filename, label="source")
            size = path.stat().st_size
        except Exception as error:
            report_failure(path, source_rel, size, error)
            continue
        file_sizes[path] = size
        media_files.append(path)

    candidate_names = [p.relative_to(incoming).as_posix() for p in sorted(set(files) | affected)
                       if _media_kind(p.name) and not any(part.startswith(".") for part in p.relative_to(incoming).parts)]
    candidate_plans: dict[Path, dict[str, object]] = {}
    ambiguous_names: set[str] = set()
    occupants = [p.relative_to(incoming).as_posix() for p in files]
    note_references = _note_references(root, objects, incoming) if media_files else {}
    for source in media_files:
        size = file_sizes[source]
        source_rel = source.relative_to(root).as_posix()
        try:
            identifier = str(uuid.uuid4())
            ambiguities: list[dict[str, object]] = []
            archive_name = storage_name(source.relative_to(incoming).as_posix(), occupants)
            if archive_name != source.name:
                occupants.append(archive_name)
            reference_plan = _markdown_plan(
                root, source.relative_to(incoming).as_posix(), identifier,
                size >= config.general.small_file_threshold_bytes,
                eligible_names=candidate_names, note_references=note_references,
                ambiguities=ambiguities,
                archive_name=archive_name,
                objects_directory=objects_relative,
                incoming_directory=incoming_relative,
            )
            candidate_plans[source] = {
                "id": identifier,
                "archive_name": archive_name,
                "changes": reference_plan,
                "ambiguities": ambiguities,
            }
            for ambiguity in ambiguities:
                ambiguous_names.update(ambiguity["candidates"])
        except Exception as error:
            report_failure(source, source_rel, size, error)
            continue
    referenced_files = [
        source for source in media_files
        if source in candidate_plans
        and (candidate_plans[source]["changes"] or source.relative_to(incoming).as_posix() in ambiguous_names)
    ]
    if dry_run:
        batch.recoveries.extend(recovery_rows)
    referenced_set = set(referenced_files)
    for source in media_files:
        if source not in referenced_set and source in candidate_plans:
            batch.skipped.append({"source": source.relative_to(incoming).as_posix(), "reason": "no matching Markdown reference"})
    for source in referenced_files:
        candidate = candidate_plans[source]
        identity = source.relative_to(incoming).as_posix()
        if identity in ambiguous_names:
            others = sorted({name for plan in candidate_plans.values() for issue in plan["ambiguities"]
                             if identity in issue["candidates"] for name in issue["candidates"] if name != identity})
            message = "Ambiguous Markdown reference; conflicts with " + ", ".join(others)
            if not dry_run and not any(incoming / name in affected for name in others):
                try:
                    record_exclusion(exclusions_file, exclusions, identity, message)
                except ExclusionsError as error:
                    _append_import_error(error_log_path, source, error)
                    batch.failures.append({"source": identity, "reason": str(error), "serious": True})
                    continue
            batch.skipped.append({"source": identity, "reason": message})
            continue
        size = file_sizes[source]
        source_rel = source.relative_to(root).as_posix()
        identifier = candidate["id"]
        large = size >= config.general.small_file_threshold_bytes
        folder = "originals" if large else "shared"
        original_path = f"{folder}/{candidate['archive_name']}"
        transaction = {"id": identifier, "source": source_rel, "original_path": original_path,
                       "size_bytes": size, "markdown": candidate["changes"]}
        try:
            if not dry_run:
                _import_file(root, objects, transaction, config)
            batch.append({"id": identifier, "source": source_rel,
                          "target": f"{objects_relative}/{identifier}/{original_path}",
                          "preview": _preview_name(source.name) if large else None,
                          "changes": candidate["changes"], "ambiguities": candidate["ambiguities"],
                          "recovery": False})
        except Exception as error:
            report_failure(source, source_rel, size, error)
    return batch
