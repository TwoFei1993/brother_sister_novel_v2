"""ffmpeg / ffprobe 封装：探测规格、按帧切块（无损）、无损拼接、拷回原音轨、faststart 检查。

ffmpeg / ffprobe 是 Windows 程序，传给它们的路径必须是 Windows 风格（Path 直接 str() 即可）。
"""
from __future__ import annotations

import json
import logging
import subprocess
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path

log = logging.getLogger("fight-upscale")

STREAM_FIELDS = "codec_type,codec_name,width,height,pix_fmt,r_frame_rate,nb_frames,duration,sample_rate,channels"


class MediaError(RuntimeError):
    """ffmpeg / ffprobe 调用失败。"""


@dataclass(frozen=True)
class AudioInfo:
    """一条音轨的规格。"""

    codec: str
    sample_rate: int
    channels: int

    def __str__(self) -> str:
        return f"{self.codec} {self.sample_rate}Hz {self.channels}ch"


@dataclass(frozen=True)
class VideoInfo:
    """一条成片的规格（视频流 + 第一条音轨）。"""

    width: int
    height: int
    fps: Fraction
    nb_frames: int
    duration: float
    codec: str
    pix_fmt: str
    audio: AudioInfo | None

    def __str__(self) -> str:
        audio = f"，音轨 {self.audio}" if self.audio else "，无音轨"
        return (
            f"{self.width}x{self.height} {float(self.fps):g}fps {self.nb_frames}帧 "
            f"{self.duration:.3f}s {self.codec}/{self.pix_fmt}{audio}"
        )


def run_tool(args: list[str]) -> str:
    proc = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        raise MediaError(f"{args[0]} 失败({proc.returncode})：{(proc.stderr or '').strip()[-600:]}")
    return proc.stdout


def probe(path: Path) -> VideoInfo:
    """读视频流和第一条音轨的规格；容器没写帧数时逐帧数一遍。"""
    report = json.loads(run_tool([
        "ffprobe", "-v", "error", "-show_entries", f"stream={STREAM_FIELDS}",
        "-show_entries", "format=duration", "-of", "json", str(path),
    ]))
    streams = report.get("streams", [])
    video = next((item for item in streams if item.get("codec_type") == "video"), None)
    if video is None:
        raise MediaError(f"{path.name} 里没有视频流")
    audio = next((item for item in streams if item.get("codec_type") == "audio"), None)
    nb_frames = int(video.get("nb_frames") or 0)
    if nb_frames <= 0:
        counted = run_tool([
            "ffprobe", "-v", "error", "-select_streams", "v:0", "-count_frames",
            "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", str(path),
        ])
        nb_frames = int(counted.strip())
    try:
        fps = Fraction(video["r_frame_rate"])
    except (KeyError, ZeroDivisionError) as error:
        raise MediaError(f"{path.name} 读不到有效帧率（r_frame_rate={video.get('r_frame_rate')}）") from error
    duration = float(video.get("duration") or report.get("format", {}).get("duration") or 0.0)
    return VideoInfo(
        width=int(video["width"]), height=int(video["height"]), fps=fps, nb_frames=nb_frames,
        duration=duration, codec=str(video["codec_name"]), pix_fmt=str(video.get("pix_fmt") or ""),
        audio=AudioInfo(str(audio["codec_name"]), int(audio["sample_rate"]), int(audio["channels"]))
        if audio else None,
    )


def cut_chunk(src: Path, start: int, count: int, dest: Path, fps: Fraction) -> None:
    """切出第 start 帧起共 count 帧：H.264 无损（qp 0）、不带音轨、像素值原样。

    整数帧率时先按整秒粗定位，免得每块都从头解码；余下的帧用 trim 按帧数精确截取。
    """
    seek: list[str] = []
    head = start
    if fps.denominator == 1 and start >= fps.numerator:
        whole, head = divmod(start, fps.numerator)
        seek = ["-ss", str(whole)]
    run_tool([
        "ffmpeg", "-y", "-v", "error", *seek, "-i", str(src),
        "-vf", f"trim=start_frame={head}:end_frame={head + count},setpts=PTS-STARTPTS",
        "-fps_mode", "passthrough", "-an",
        "-c:v", "libx264", "-qp", "0", "-preset", "veryfast", "-pix_fmt", "yuv420p", str(dest),
    ])


def frame_digests(path: Path, start: int | None = None, count: int | None = None) -> list[str]:
    """解码后每一帧的 MD5，用来证明切块没有改动任何像素。"""
    args = ["ffmpeg", "-v", "error", "-i", str(path)]
    if start is not None and count is not None:
        args += [
            "-vf", f"trim=start_frame={start}:end_frame={start + count},setpts=PTS-STARTPTS",
            "-fps_mode", "passthrough",
        ]
    out = run_tool([*args, "-an", "-f", "framemd5", "-"])
    return [line.split(",")[-2].strip() for line in out.splitlines() if line and not line.startswith("#")]


def concat(parts: list[Path], dest: Path, work: Path) -> None:
    """把若干同规格的块无损拼成一个文件（流拷贝，不重编码）。"""
    listing = work / "concat_list.txt"
    listing.write_text("".join(f"file '{part.as_posix()}'\n" for part in parts), encoding="utf-8")
    run_tool([
        "ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(listing),
        "-c", "copy", "-movflags", "+faststart", str(dest),
    ])


def mux_audio(video: Path, source: Path, dest: Path, has_audio: bool) -> None:
    """视频流原样拷贝，音轨从原片拷回（拷不动就转 AAC），清掉容器元数据，moov 挪到文件头。"""
    maps = ["-map", "0:v:0", *(["-map", "1:a:0"] if has_audio else [])]
    base = ["ffmpeg", "-y", "-v", "error", "-i", str(video), "-i", str(source), *maps]
    tail = ["-map_metadata", "-1", "-movflags", "+faststart", str(dest)]
    try:
        run_tool([*base, "-c", "copy", *tail])
    except MediaError:
        if not has_audio:
            raise
        log.warning("音轨无法原样拷回，改转 AAC：%s", source.name)
        run_tool([*base, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", *tail])


def has_faststart(path: Path) -> bool:
    """moov 盒子在 mdat 前面才算 faststart。"""
    with path.open("rb") as handle:
        head = handle.read(1 << 20)
    moov, mdat = head.find(b"moov"), head.find(b"mdat")
    return moov != -1 and (mdat == -1 or moov < mdat)
