"""Real FFmpeg video-preview integration tests using temporary media only."""

from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import struct
import subprocess
import tempfile
import unittest
from dataclasses import replace
from fractions import Fraction
from pathlib import Path
from unittest import mock

from PIL import ImageDraw

from madobsidian.archive import scan_archive
from madobsidian.config import DEFAULT_CONFIG
from madobsidian.importer import import_vault
from madobsidian.video_previews import (
    VIDEO_PREVIEW_THRESHOLD_BYTES,
    VideoInfo,
    VideoPreviewError,
    _inspect_video,
    _probe_video_ticks,
    _watermark_timing,
)
from test_importer import import_fixture


class FrameTimelineTests(unittest.TestCase):
    def _ticks(self, output: str) -> list[int]:
        process = mock.Mock(stdout=io.StringIO(output))
        process.wait.return_value = 0
        with mock.patch("madobsidian.video_previews.subprocess.Popen", return_value=process):
            return _probe_video_ticks("ffprobe", Path("fixture.mp4"))

    def test_side_data_and_blank_line_are_part_of_one_decoded_frame(self) -> None:
        ticks = self._ticks(
            "frame|best_effort_timestamp=0|side_data|side_data_type=H.26[45] User Data Unregistered SEI message\n"
            "\nframe|best_effort_timestamp=100\nframe|best_effort_timestamp=300\n"
        )
        self.assertEqual(ticks, [0, 100, 300])

    def test_frame_with_missing_or_invalid_timestamp_still_fails(self) -> None:
        for frame in ("frame|", "frame|best_effort_timestamp=N/A", "frame|best_effort_timestamp=invalid"):
            with self.subTest(frame=frame), self.assertRaisesRegex(VideoPreviewError, r"1 frame\(s\).*fixture.mp4"):
                self._ticks(f"frame|best_effort_timestamp=0\n\n{frame}\nframe|best_effort_timestamp=300\n")

    def test_missing_stream_duration_reuses_watermark_timestamps(self) -> None:
        info = VideoInfo({}, None, Fraction(1, 1000), None, 80, 60)
        with mock.patch("madobsidian.video_previews._probe_video_ticks", return_value=[10, 110, 310]) as probe:
            duration, fps = _watermark_timing("ffprobe", Path("fixture.mkv"), info)
        probe.assert_called_once_with("ffprobe", Path("fixture.mkv"))
        self.assertEqual(duration, Fraction(1, 2))
        self.assertEqual(fps, 6)


class VideoPreviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.ffmpeg = os.environ.get("MADOBSIDIAN_FFMPEG") or shutil.which("ffmpeg")
        cls.ffprobe = os.environ.get("MADOBSIDIAN_FFPROBE") or shutil.which("ffprobe")
        if not cls.ffmpeg:
            raise unittest.SkipTest("FFmpeg is unavailable; set MADOBSIDIAN_FFMPEG or add ffmpeg to PATH")
        if not cls.ffprobe:
            raise unittest.SkipTest("ffprobe is unavailable; set MADOBSIDIAN_FFPROBE or add ffprobe to PATH")
        encoders = subprocess.run(
            [cls.ffmpeg, "-hide_banner", "-encoders"], capture_output=True, text=True, check=False
        )
        if encoders.returncode or "libx264" not in encoders.stdout:
            raise unittest.SkipTest("Installed FFmpeg does not provide the libx264 encoder")

    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.archive = self.root / "archive"
        self.tool_env = mock.patch.dict(
            os.environ,
            {"MADOBSIDIAN_FFMPEG": str(self.ffmpeg), "MADOBSIDIAN_FFPROBE": str(self.ffprobe)},
        )
        self.tool_env.start()
        self.addCleanup(self.tool_env.stop)

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def _run_ffmpeg(self, arguments: list[str]) -> None:
        result = subprocess.run(
            [self.ffmpeg, "-hide_banner", "-loglevel", "error", "-y", *arguments],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr[-2500:])


    def _make_cfr(self, name: str, *, audio: bool, delayed_audio: bool = False, duration: int = 2,) -> Path:
        source = self.root / name
        arguments = ["-f", "lavfi", "-i", f"testsrc2=size=640x360:rate=10:duration={duration}"]

        if audio:
            if delayed_audio:
                arguments.extend(["-itsoffset", "0.5"])
            arguments.extend([
                "-f", "lavfi",
                "-i", f"sine=frequency=440:sample_rate=48000:duration={duration}",
            ])

        arguments.extend(["-map", "0:v:0"])
        if audio:
            arguments.extend(["-map", "1:a:0"])

        arguments.extend([
            "-c:v", "libx264",
            "-preset", "medium",
            "-bf", "3",
            "-g", "50",
            "-crf", "32",
            "-pix_fmt", "yuv420p",
        ])

        if audio:
            arguments.extend(["-c:a", "aac", "-shortest"])

        arguments.append(str(source))
        self._run_ffmpeg(arguments)
        return source


    def _make_vfr(self, name: str = "irregular-vfr.mp4") -> Path:
        source = self.root / name
        arguments = [
            "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=10:duration=1.2",
            "-vf", "setpts='if(lt(N,6),N*0.1/TB,0.6/TB+(N-6)*0.2/TB)'",
            "-fps_mode:v", "passthrough", "-enc_time_base:v", "1:1000",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "32", "-pix_fmt", "yuv420p",
            str(source),
        ]
        self._run_ffmpeg(arguments)
        return source

    def _pad_mp4_to(self, path: Path, target_size: int) -> None:
        current_size = path.stat().st_size
        free_box_size = target_size - current_size
        self.assertGreaterEqual(free_box_size, 8, "generated fixture is too large to pad to threshold")
        with path.open("ab") as stream:
            stream.write(struct.pack(">I", free_box_size))
            stream.write(b"free")
            stream.write(b"\0" * (free_box_size - 8))
        self.assertEqual(path.stat().st_size, target_size)

    def _probe(self, path: Path) -> dict:
        result = subprocess.run(
            [self.ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr[-2500:])
        return json.loads(result.stdout)

    def _import_one(self, source: Path):
        batch = import_fixture(source, self.archive)
        self.assertEqual(
            len(batch), 1,
            f"{source.name}: failures={batch.failures}, skipped={batch.skipped}, ignored={batch.ignored}",
        )
        return batch[0]

    def _object_preview(self, result, name: str = "preview.mp4") -> Path:
        path = self.archive / "objects" / result["id"] / "previews" / name
        self.assertTrue(path.is_file(), f"Successful import is missing its preview: {path}")
        return path

    def test_cfr_video_with_audio_generates_full_h264_aac_watermarked_preview(self) -> None:
        source = self._make_cfr("Клип-cfr.mp4", audio=True)
        source_streams = self._probe(source)["streams"]
        source_video = next(s for s in source_streams if s["codec_type"] == "video")
        self.assertGreater(source_video["has_b_frames"], 0)
        self._pad_mp4_to(source, VIDEO_PREVIEW_THRESHOLD_BYTES)
        original_bytes = source.read_bytes()
        original_hash = hashlib.sha256(original_bytes).hexdigest()
        rendered_text: list[str] = []
        original_draw_text = ImageDraw.ImageDraw.text

        def capture_text(draw, xy, text, *args, **kwargs):
            rendered_text.append(str(text))
            return original_draw_text(draw, xy, text, *args, **kwargs)

        with mock.patch.object(ImageDraw.ImageDraw, "text", capture_text):
            result = self._import_one(source)
        object_dir = self.archive / "objects" / result["id"]
        preview = self._object_preview(result)
        self.assertTrue(preview.is_file())
        streams = self._probe(preview)["streams"]
        self.assertEqual(streams[0]["codec_name"], "h264")
        self.assertEqual(streams[0]["codec_type"], "video")
        self.assertLessEqual(max(streams[0]["width"], streams[0]["height"]), 400)
        self.assertEqual(next(s for s in streams if s["codec_type"] == "audio")["codec_name"], "aac")
        text = "".join(rendered_text)
        self.assertIn("Клип-cfr.mp4", text)
        self.assertIn("0.3 MB", text)
        self.assertIn("640×360", text)
        self.assertIn("00:00:02.00", text)
        self.assertEqual(source.read_bytes(), original_bytes)
        self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), original_hash)
        self.assertEqual((object_dir / "originals" / source.name).read_bytes(), original_bytes)

    def test_silent_cfr_video_generates_preview_without_audio(self) -> None:
        source = self._make_cfr("silent.mp4", audio=False)
        self._pad_mp4_to(source, VIDEO_PREVIEW_THRESHOLD_BYTES)
        result = self._import_one(source)
        streams = self._probe(self._object_preview(result))["streams"]
        self.assertEqual([stream["codec_type"] for stream in streams], ["video"])

    def test_vfr_preview_preserves_actual_output_intervals_and_marks_average_fps(self) -> None:
        source = self._make_vfr()
        self._pad_mp4_to(source, VIDEO_PREVIEW_THRESHOLD_BYTES)
        original = _inspect_video(self.ffprobe, source)
        self.assertIsNotNone(original)
        source_times = self._frame_times(source, "v:0", original.video_time_base)
        intervals = [b - a for a, b in zip(source_times, source_times[1:])]
        self.assertGreater(len(set(intervals)), 1)

        rendered_text: list[str] = []
        original_draw_text = ImageDraw.ImageDraw.text

        def capture_text(draw, xy, text, *args, **kwargs):
            rendered_text.append(str(text))
            return original_draw_text(draw, xy, text, *args, **kwargs)

        with mock.patch.object(ImageDraw.ImageDraw, "text", capture_text):
            result = self._import_one(source)
        output = self._object_preview(result)
        output_info = _inspect_video(self.ffprobe, output)
        output_times = self._frame_times(output, "v:0", output_info.video_time_base)
        self.assertEqual(len(output_times), len(source_times))
        tolerance = max(Fraction(1, 1000), original.video_time_base + output_info.video_time_base)
        for source_interval, start, end in zip(intervals, output_times, output_times[1:]):
            output_interval = end - start
            self.assertLessEqual(abs(source_interval - output_interval), tolerance)
        self.assertIn(f"{float(len(source_times) / original.presentation_duration):.2f} FPS avg", " ".join(rendered_text))

    def _frame_times(self, path: Path, selector: str, time_base: Fraction) -> list[Fraction]:
        frames = json.loads(subprocess.check_output([
            self.ffprobe, "-v", "error", "-select_streams", selector, "-show_frames",
            "-show_entries", "frame=best_effort_timestamp", "-of", "json", str(path),
        ]))["frames"]
        return [int(frame["best_effort_timestamp"]) * time_base for frame in frames]

    def test_delayed_audio_start_offset_and_duration_are_preserved(self) -> None:
        source = self._make_cfr("delayed-audio.mp4", audio=True, delayed_audio=True)
        self._pad_mp4_to(source, VIDEO_PREVIEW_THRESHOLD_BYTES)
        source_probe = self._probe(source)
        source_video = next(s for s in source_probe["streams"] if s["codec_type"] == "video")
        source_audio = next(s for s in source_probe["streams"] if s["codec_type"] == "audio")
        source_video_times = self._frame_times(
            source, "v:0", _probe_fraction(source_video["time_base"])
        )
        source_audio_times = self._frame_times(
            source, "a:0", _probe_fraction(source_audio["time_base"])
        )
        source_offset = source_audio_times[0] - source_video_times[0]

        result = self._import_one(source)
        output = self._object_preview(result)
        output_probe = self._probe(output)
        output_video = next(s for s in output_probe["streams"] if s["codec_type"] == "video")
        output_audio = next(s for s in output_probe["streams"] if s["codec_type"] == "audio")
        output_video_times = self._frame_times(
            output, "v:0", _probe_fraction(output_video["time_base"])
        )
        output_audio_times = self._frame_times(
            output, "a:0", _probe_fraction(output_audio["time_base"])
        )
        output_offset = output_audio_times[0] - output_video_times[0]
        output_offset_tolerance = max(
            Fraction(1024, int(output_audio.get("sample_rate", 48000))),
            _probe_fraction(source_video["time_base"])
            + _probe_fraction(source_audio["time_base"])
            + _probe_fraction(output_video["time_base"])
            + _probe_fraction(output_audio["time_base"]),
        )
        self.assertGreater(source_offset, Fraction(2, 5))
        self.assertLessEqual(abs(source_offset - output_offset), output_offset_tolerance)
        source_video_duration = _stream_duration_for_test(source_video)
        output_video_duration = _stream_duration_for_test(output_video)
        self.assertLessEqual(abs(source_video_duration - output_video_duration), Fraction(1, 20))
        self.assertLessEqual(
            abs(_stream_duration_for_test(source_audio) - _stream_duration_for_test(output_audio)),
            Fraction(1, 20),
        )
        source_container_duration = _probe_fraction(source_probe["format"]["duration"])
        output_container_duration = _probe_fraction(output_probe["format"]["duration"])
        self.assertLessEqual(abs(source_container_duration - output_container_duration), Fraction(1, 20))

    def test_below_threshold_video_has_no_preview(self) -> None:
        source = self._make_cfr("small.mp4", audio=False)
        self.assertLess(source.stat().st_size, VIDEO_PREVIEW_THRESHOLD_BYTES)
        result = self._import_one(source)
        self.assertFalse((self.archive / "objects" / result["id"] / "previews").exists())

    def test_exact_threshold_video_gets_preview(self) -> None:
        source = self._make_cfr("threshold.mp4", audio=False)
        self._pad_mp4_to(source, VIDEO_PREVIEW_THRESHOLD_BYTES)
        self.assertEqual(source.stat().st_size, 256_000)
        incoming = self.archive / "Incoming"
        incoming.mkdir(parents=True)
        source.rename(incoming / source.name)
        (self.archive / "note.md").write_text("[[threshold.mp4]]")
        config = replace(DEFAULT_CONFIG, watermark=replace(DEFAULT_CONFIG.watermark, enabled=False))
        with mock.patch("madobsidian.video_previews._probe_video_ticks") as scan_frames:
            result, = import_vault(self.archive, config=config)
            with mock.patch.dict(os.environ, {"MADOBSIDIAN_FFMPEG": str(self.root / "absent-ffmpeg")}):
                self.assertEqual(scan_archive(self.archive).problems, ())
            scan_frames.assert_not_called()
        preview = self._object_preview(result)
        preview.write_bytes(b"invalid video")
        report = scan_archive(self.archive)
        self.assertIn("cannot validate video preview", report.problems[0].reason)
        self.assertEqual(preview.read_bytes(), b"invalid video")

    def test_large_nonvideo_input_has_no_video_preview(self) -> None:
        source = self.root / "not-video.bin"
        source.write_bytes(b"not a video" + b"\0" * (VIDEO_PREVIEW_THRESHOLD_BYTES - len(b"not a video")))
        batch = import_fixture(source, self.archive)
        self.assertEqual(len(batch), 0)
        self.assertEqual(batch.skipped[0]["reason"], "unsupported media extension")
        self.assertFalse((self.archive / "objects").exists())

    def test_ffprobe_failure_aborts_import_and_cleans_temporary_object(self) -> None:
        source = self._make_cfr("probe-failure.mp4", audio=False)
        self._pad_mp4_to(source, VIDEO_PREVIEW_THRESHOLD_BYTES)
        with mock.patch.dict(os.environ, {"MADOBSIDIAN_FFPROBE": str(self.root / "missing-ffprobe.exe")}):
            batch = import_fixture(source, self.archive)
            self.assertEqual(len(batch.failures), 1)
            self.assertFalse(batch.failures[0]["serious"])
        self.assertEqual(list((self.archive / "objects").iterdir()), [])

    def test_missing_output_audio_rolls_back_after_successful_encode(self) -> None:
        source = self._make_cfr("missing-audio.mp4", audio=True)
        self._pad_mp4_to(source, VIDEO_PREVIEW_THRESHOLD_BYTES)
        run = subprocess.run

        def omit_audio(command, *args, **kwargs):
            if Path(command[0]) == Path(self.ffmpeg):
                command = [*command[:-1], "-an", command[-1]]
            return run(command, *args, **kwargs)

        with mock.patch("madobsidian.video_previews.subprocess.run", side_effect=omit_audio):
            batch = import_fixture(source, self.archive)
        failure, = batch.failures
        self.assertIn("audio presence differs from the source", failure["reason"])
        self.assertEqual(list((self.archive / "objects").iterdir()), [])
        self.assertEqual((self.archive / "Incoming" / source.name).read_bytes(), source.read_bytes())
        self.assertEqual((self.archive / "test-note.md").read_text(), f"[[{source.name}]]")
        exclusions = json.loads((self.archive / "madobsidian_exclusions.json").read_bytes())
        self.assertEqual(exclusions[source.name], failure["reason"])

    def test_ffmpeg_failure_aborts_import_and_cleans_temporary_object(self) -> None:
        source = self._make_cfr("encode-failure.mp4", audio=False)
        self._pad_mp4_to(source, VIDEO_PREVIEW_THRESHOLD_BYTES)
        actual_run = subprocess.run

        def fail_ffmpeg(command, *args, **kwargs):
            if Path(command[0]) == Path(self.ffmpeg):
                return subprocess.CompletedProcess(command, 1, "", "simulated FFmpeg failure")
            return actual_run(command, *args, **kwargs)

        with mock.patch("madobsidian.video_previews.subprocess.run", side_effect=fail_ffmpeg):
            batch = import_fixture(source, self.archive)
            self.assertEqual(len(batch.failures), 1)
            self.assertIn("simulated FFmpeg failure", batch.failures[0]["reason"])
            self.assertFalse(batch.failures[0]["serious"])
        self.assertEqual(list((self.archive / "objects").iterdir()), [])

    def test_rotated_video_preview_uses_display_dimensions(self) -> None:
        source = self._make_cfr("rotated-video.mp4", audio=True, duration=10)

        rotated = self.root / "rotated-video-tagged.mp4"
        help_text = subprocess.check_output([self.ffmpeg, "-hide_banner", "-h", "full"], encoding="utf-8")
        if "-display_rotation" in help_text:
            arguments = ["-display_rotation:v:0", "90", "-i", str(source)]
        else:
            # FFmpeg 5.1 writes MP4 display matrices through stream metadata on remux.
            arguments = ["-i", str(source), "-metadata:s:v:0", "rotate=90"]
        self._run_ffmpeg([*arguments, "-c", "copy", str(rotated)])

        source_info = self._probe(rotated)
        video_stream = next(
            stream for stream in source_info["streams"]
            if stream["codec_type"] == "video"
        )
        self.assertEqual((video_stream["width"], video_stream["height"]), (640, 360))
        rotations = [item.get("rotation") for item in video_stream.get("side_data_list", [])]
        self.assertIn(90, rotations, f"Fixture has no 90-degree display matrix: {video_stream}")

        self.assertGreaterEqual(
            rotated.stat().st_size,
            VIDEO_PREVIEW_THRESHOLD_BYTES,
        )
        original_bytes = rotated.read_bytes()
        source.unlink()

        captured_text: list[str] = []
        original_draw_text = ImageDraw.ImageDraw.text

        def capture_text(draw, xy, text, *args, **kwargs):
            captured_text.append(str(text))
            return original_draw_text(draw, xy, text, *args, **kwargs)

        with mock.patch.object(ImageDraw.ImageDraw, "text", capture_text):
            result = self._import_one(rotated)


        output = self._object_preview(result)
        output_info = _inspect_video(self.ffprobe, output)

        self.assertEqual(
            (output_info.display_width, output_info.display_height),
            (226, 400),
        )
        self.assertIn("360×640", " ".join(captured_text))
        self.assertEqual(rotated.read_bytes(), original_bytes)


def _probe_fraction(value: str) -> Fraction:
    return Fraction(value)


def _stream_duration_for_test(stream: dict) -> Fraction:
    time_base = _probe_fraction(stream["time_base"])
    if stream.get("duration_ts") not in (None, "N/A"):
        return Fraction(int(stream["duration_ts"])) * time_base
    return _probe_fraction(stream["duration"])



if __name__ == "__main__":
    unittest.main()
