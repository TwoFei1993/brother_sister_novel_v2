"""计划与核对：分块、提交内存估算、执行期余量采样、规格对比表、切块无损自检。"""
from __future__ import annotations

import json
import logging
import shutil
from dataclasses import dataclass
from pathlib import Path

from comfy_client import UPLOAD_FOLDER, UpscaleParams, build_workflow
from gates import Headroom, HeadroomError, free_commit_gb, vram_free_gb
from media import VideoInfo, cut_chunk, frame_digests, probe

log = logging.getLogger("fight-upscale")

MODEL_SLACK_GB = 4.0  # 模型加载等临时占用的提交内存
OUT_COPIES = 1.5      # 输出帧在内存里 bf16、float32 各一份，折合 float32 的 1.5 倍

Chunk = tuple[int, int]  # (起始帧, 帧数)
Row = tuple[str, str, str, bool]  # (项目, 输入, 输出, 是否相符)


class VerifyError(RuntimeError):
    """产物规格与要求不符。"""


def plan_chunks(total: int, per_chunk: int) -> list[Chunk]:
    """按帧数等分，尾块不足一块时保持原样。"""
    return [(start, min(per_chunk, total - start)) for start in range(0, total, per_chunk)]


def estimate_commit_gb(info: VideoInfo, out_w: int, out_h: int, frames: int) -> float:
    """一块要新占的提交内存（GB）：输入帧 + 输出帧两份 + 模型加载余量。"""
    in_bytes = frames * info.width * info.height * 3 * 4
    out_bytes = frames * out_w * out_h * 3 * 4
    return round((MODEL_SLACK_GB * 1024**3 + in_bytes + OUT_COPIES * out_bytes) / 1024**3, 1)


@dataclass
class Lows:
    """任务执行期间每轮轮询采到的最低余量，用来反推这一块实际吃掉多少。"""

    base: Headroom
    commit_gb: float = float("inf")
    vram_gb: float = float("inf")
    noted_at_s: float = -60.0

    def tick(self, waited: float, running: int, pending: int) -> None:
        try:
            self.commit_gb = min(self.commit_gb, free_commit_gb())
        except HeadroomError:  # PowerShell 偶发读不到不影响等待，只少一个采样点
            pass
        vram = vram_free_gb()
        if vram is not None:
            self.vram_gb = min(self.vram_gb, vram)
        if waited - self.noted_at_s >= 60:
            self.noted_at_s = waited
            log.info("  已等 %.0f 秒（队列：执行中 %d，待执行 %d）", waited, running, pending)

    def used(self) -> str:
        """开跑前余量减去执行期最低余量。"""
        text = f"提交内存 {self.base.commit - self.commit_gb:.1f}GB"
        if self.base.vram is not None and self.vram_gb != float("inf"):
            text += f"、显存 {self.base.vram - self.vram_gb:.1f}GB"
        return text


def check_chunk(path: Path, count: int, out_w: int, out_h: int, label: str) -> None:
    got = probe(path)
    if (got.nb_frames, got.width, got.height) != (count, out_w, out_h):
        raise VerifyError(f"{label} 输出规格不符：期望 {count} 帧 {out_w}x{out_h}，实际 {got}")


def compare(
    source: VideoInfo, result: VideoInfo, out_w: int, out_h: int, faststart: bool
) -> list[Row]:
    """输入与输出逐项对比：分辨率放大到目标、H.264 / yuv420p、帧率帧数时长一致、音轨原样、faststart。"""
    tolerance = max(1.0 / float(source.fps), 0.05)
    audio_in = str(source.audio) if source.audio else "无"
    audio_out = str(result.audio) if result.audio else "无"
    return [
        ("分辨率", f"{source.width}x{source.height}", f"{result.width}x{result.height}",
         (result.width, result.height) == (out_w, out_h)),
        ("编码", source.codec, result.codec, result.codec == "h264"),
        ("像素格式", source.pix_fmt, result.pix_fmt, result.pix_fmt == "yuv420p"),
        ("帧率", f"{float(source.fps):g}", f"{float(result.fps):g}", result.fps == source.fps),
        ("帧数", str(source.nb_frames), str(result.nb_frames), result.nb_frames == source.nb_frames),
        ("时长(秒)", f"{source.duration:.3f}", f"{result.duration:.3f}",
         abs(result.duration - source.duration) <= tolerance),
        ("音轨", audio_in, audio_out, audio_out == audio_in),
        ("faststart", "—", "是" if faststart else "否", faststart),
    ]


def print_table(rows: list[Row]) -> None:
    log.info("输出对比（输入 | 输出 | 结论）")
    for name, before, after, ok in rows:
        log.info("  %s | %s | %s | %s", name, before, after, "相符" if ok else "不符")


def dry_run(src: Path, tmp_root: Path, info: VideoInfo, params: UpscaleParams, chunks: list[Chunk]) -> None:
    """不连 ComfyUI：切第一块和最后一块做逐帧 MD5 自检，再打印将要提交的工作流。"""
    work = tmp_root / "fight_upscale_dryrun"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    try:
        samples = chunks[:1] + (chunks[-1:] if chunks[-1] != chunks[0] else [])  # 最后一块走整秒定位路径
        for start, count in samples:
            piece = work / "chunk_dryrun.mp4"
            cut_chunk(src, start, count, piece, info.fps)
            want, got = frame_digests(src, start, count), frame_digests(piece)
            if want != got:
                raise VerifyError(f"切块不无损：帧 {start} 起 {count} 帧，逐帧 MD5 对不上（{len(got)}/{len(want)}）")
            log.info(
                "切块自检通过：帧 %d–%d（%d 帧）与原片逐帧 MD5 一致；%s；%.1f MB",
                start, start + count - 1, count, probe(piece), piece.stat().st_size / 1024**2,
            )
            piece.unlink()
        placeholder = f"{UPLOAD_FOLDER}/<runid>/chunk_0000.mp4"
        workflow = build_workflow(placeholder, placeholder[:-4], params)
        log.info("每块将提交的工作流（以第 1 块为例）：\n%s", json.dumps(workflow, ensure_ascii=False, indent=2))
    finally:
        shutil.rmtree(work, ignore_errors=True)
