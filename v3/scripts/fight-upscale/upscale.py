"""竖屏短剧成片超分：SeedVR2 2 倍放大，经本机 ComfyUI 逐块处理。

流程：
  1. ffprobe 读输入规格，按帧切块（默认每块 5 秒，尾块不足一块时保持原样）。
  2. 每块开跑前过资源闸门：系统提交内存、磁盘余量、显存余量；不足就等，等不到就带原因退出。
  3. ffmpeg 切出该块（H.264 无损）→ 上传 ComfyUI → 提交工作流 → 轮询 history → 从 output 取回。
  4. 块与块之间用 ffmpeg 流拷贝无损拼接，拼完立刻删掉这一块的中间文件。
  5. 全部块完成后拷回原音轨、moov 挪到文件头，再与输入逐项对比，通过才落成正式文件。
输出：yuv420p / H.264 / +faststart，帧数、时长、帧率与输入一致。

用法（一般经 fight-upscale.sh 调用）：
  python -I -B -X utf8 upscale.py <输入.mp4> <输出.mp4> [--chunk-seconds 5] [可选参数，见 --help]
  --dry-run  只切第一块和最后一块做无损自检并打印工作流 JSON，不连 ComfyUI
  -B 不能省：-I 下本脚本要把自己所在目录加进 sys.path 来 import 同目录模块，-B 免得留下 __pycache__。
ComfyUI 执行失败不自动重试，内存或分配失败的报错原文会原样打进日志。
环境变量：COMFY_URL（默认 http://127.0.0.1:8188）、COMFY_HOME（默认 D:/ComfyUI/ComfyUI）、
FIGHT_UPSCALE_TMP（中间文件目录，默认 D:/ClaudeCache/upscale_tmp）。
"""
from __future__ import annotations

import argparse
import logging
import os
import shutil
import sys
import time
import uuid
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I 不会自动带上脚本目录

from comfy_client import (
    UPLOAD_FOLDER, ComfyClient, ComfyError, ComfyExecutionError, UpscaleParams, build_workflow,
    execution_seconds, resolve_dirs,
)
from gates import GatePolicy, HeadroomError, wait_for_headroom
from media import MediaError, VideoInfo, concat, cut_chunk, has_faststart, mux_audio, probe
from report import Chunk, Lows, VerifyError, check_chunk, compare, dry_run, estimate_commit_gb, plan_chunks, print_table

EXIT_OK, EXIT_USAGE, EXIT_HEADROOM, EXIT_COMFY, EXIT_VERIFY, EXIT_ERROR = 0, 2, 3, 4, 5, 1
POLL_SECONDS = 15.0

log = logging.getLogger("fight-upscale")


class UsageError(RuntimeError):
    """用法或输入不合法。"""


@dataclass(frozen=True)
class Settings:
    """命令行参数落成的配置。"""

    src: Path
    dst: Path
    log: Path
    tmp_root: Path
    comfy_url: str
    comfy_home: Path
    chunk_seconds: float
    scale: int
    batch_size: int
    temporal_overlap: int
    seed: int
    crf: int
    dit_model: str
    vae_model: str
    min_commit_gb: float
    min_disk_gb: float
    min_vram_gb: float
    gate_wait_minutes: float
    gate_poll_seconds: float
    timeout_minutes: float
    dry_run: bool
    force: bool

    def upscale_params(self, info: VideoInfo) -> UpscaleParams:
        """SeedVR2 的 resolution 是目标短边像素，长边按比例跟随。"""
        return UpscaleParams(
            resolution=min(info.width, info.height) * self.scale, batch_size=self.batch_size,
            temporal_overlap=self.temporal_overlap, seed=self.seed, crf=self.crf,
            dit_model=self.dit_model, vae_model=self.vae_model,
        )


@dataclass(frozen=True)
class Run:
    """一次运行的落盘位置。"""

    work: Path  # 本地临时工作目录
    subfolder: str  # ComfyUI input/output 下自用的子目录


def parse_settings(argv: list[str]) -> Settings:
    parser = argparse.ArgumentParser(description="竖屏短剧成片超分：SeedVR2 2 倍放大，经本机 ComfyUI 逐块处理")
    parser.add_argument("src", type=Path, help="输入成片 mp4")
    parser.add_argument("dst", type=Path, help="输出 mp4（已存在则拒绝覆盖）")
    parser.add_argument("--chunk-seconds", type=float, default=5.0, help="每块秒数（默认 5，24fps 约 120 帧）")
    parser.add_argument("--scale", type=int, default=2, help="放大倍数（默认 2）")
    parser.add_argument("--batch-size", type=int, default=5, help="SeedVR2 每批帧数，必须是 4n+1（默认 5）")
    parser.add_argument("--temporal-overlap", type=int, default=0, help="批与批之间重叠混合的帧数（默认 0）")
    parser.add_argument("--crf", type=int, default=14, help="块与成片的 H.264 质量（默认 14）")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--dit-model", default="seedvr2_ema_3b_fp8_e4m3fn.safetensors")
    parser.add_argument("--vae-model", default="ema_vae_fp16.safetensors")
    parser.add_argument("--comfy-url", default=os.environ.get("COMFY_URL", "http://127.0.0.1:8188"))
    parser.add_argument("--comfy-home", type=Path, default=Path(os.environ.get("COMFY_HOME", r"D:\ComfyUI\ComfyUI")))
    parser.add_argument("--tmp-root", type=Path, default=Path(os.environ.get("FIGHT_UPSCALE_TMP", r"D:\ClaudeCache\upscale_tmp")))
    parser.add_argument("--log", type=Path, default=None, help="日志文件（默认 v3/logs/fight-upscale_<时间>.log）")
    parser.add_argument("--min-commit-gb", type=float, default=8.0, help="每块开跑前要求的提交内存余量（默认 8，实际取与按块估算的较大值）")
    parser.add_argument("--min-disk-gb", type=float, default=3.0, help="每块开跑前要求的磁盘余量（默认 3）")
    parser.add_argument("--min-vram-gb", type=float, default=8.0, help="每块开跑前要求的空闲显存（默认 8）")
    parser.add_argument("--gate-wait-minutes", type=float, default=10.0, help="余量不足最多等多久（默认 10 分钟）")
    parser.add_argument("--gate-poll-seconds", type=float, default=30.0, help="余量不足时多久重查一次（默认 30 秒）")
    parser.add_argument("--timeout-minutes", type=float, default=240.0, help="单块在 ComfyUI 里最多等多久，含排队（默认 240 分钟）")
    parser.add_argument("--dry-run", action="store_true", help="只做切块无损自检并打印工作流，不连 ComfyUI")
    parser.add_argument("--force", action="store_true", help="输出已存在时允许覆盖")
    args = parser.parse_args(argv)
    if args.batch_size < 1 or (args.batch_size - 1) % 4:
        parser.error("--batch-size 必须是 4n+1（1/5/9/…）")
    if args.log is None:
        stamp = f"{datetime.now():%Y%m%d_%H%M%S}"
        args.log = Path(__file__).resolve().parents[2] / "logs" / f"fight-upscale_{stamp}.log"
    values = {name: getattr(args, name) for name in Settings.__dataclass_fields__}  # 参数名与字段一一对应
    return Settings(**values)


def setup_logging(log_file: Path) -> None:
    log_file.parent.mkdir(parents=True, exist_ok=True)
    formatter = logging.Formatter("%(asctime)s %(levelname)s %(message)s", "%H:%M:%S")
    for handler in (logging.StreamHandler(sys.stdout), logging.FileHandler(log_file, encoding="utf-8")):
        handler.setFormatter(formatter)
        log.addHandler(handler)
    log.setLevel(logging.INFO)


def run_chunk(
    settings: Settings, client: ComfyClient, policy: GatePolicy, info: VideoInfo, params: UpscaleParams,
    run: Run, index: int, total: int, chunk: Chunk, previous: Path | None,
) -> Path:
    """处理一块：过闸门 → 切分 → 上传 → 提交 → 轮询 → 取回 → 核对 → 拼接。返回新的累积文件。"""
    start, count = chunk
    label, span = f"块 {index + 1}/{total}", f"帧 {start}–{start + count - 1}（{count} 帧）"
    base = wait_for_headroom(policy)  # 每块开跑前先过闸门
    chunk_in, chunk_out = run.work / f"chunk_{index:04d}_in.mp4", run.work / f"chunk_{index:04d}_out.mp4"
    merged, prefix = run.work / f"merged_{index:04d}.mp4", f"{run.subfolder}/chunk_{index:04d}"

    clock = time.perf_counter()
    cut_chunk(settings.src, start, count, chunk_in, info.fps)
    cut_s = time.perf_counter() - clock
    uploaded = client.upload(chunk_in, run.subfolder)
    chunk_in.unlink()  # 上传成功后本地这份就用不着了
    prompt_id = client.submit(build_workflow(uploaded, prefix, params))
    log.info("%s：%s，已提交（prompt_id=%s）", label, span, prompt_id)

    lows = Lows(base=base)
    clock = time.perf_counter()
    entry = client.wait(prompt_id, settings.timeout_minutes * 60, POLL_SECONDS, lows.tick)
    wait_s = time.perf_counter() - clock
    client.take_saved(prefix, chunk_out)
    check_chunk(chunk_out, count, info.width * settings.scale, info.height * settings.scale, label)

    clock = time.perf_counter()
    concat(([previous] if previous else []) + [chunk_out], merged, run.work)
    if previous:
        previous.unlink()
    chunk_out.unlink()  # 拼完立刻删掉这一块的中间文件
    log.info(
        "%s：%s｜切分 %.1fs｜ComfyUI %.1fs（其中执行 %.1fs）｜拼接 %.1fs｜执行期新占用：%s",
        label, span, cut_s, wait_s, execution_seconds(entry), time.perf_counter() - clock, lows.used(),
    )
    return merged


def upscale(settings: Settings, info: VideoInfo, out_w: int, out_h: int, chunks: list[Chunk]) -> int:
    input_dir, output_dir = resolve_dirs(settings.comfy_url, settings.comfy_home)
    if not (input_dir.is_dir() and output_dir.is_dir()):
        raise UsageError(f"ComfyUI 的 input/output 目录不存在：{input_dir}、{output_dir}（可用 COMFY_HOME 或 --comfy-home 指定）")
    client = ComfyClient(settings.comfy_url, input_dir, output_dir)
    missing = client.missing_nodes()
    if missing:
        raise UsageError(f"ComfyUI 缺少节点：{missing}")
    per_chunk = max(count for _, count in chunks)
    policy = GatePolicy(
        need_commit_gb=max(settings.min_commit_gb, estimate_commit_gb(info, out_w, out_h, per_chunk)),
        need_disk_gb=settings.min_disk_gb, need_vram_gb=settings.min_vram_gb,
        disk_paths=(settings.dst.parent, settings.tmp_root, output_dir),
        max_wait_s=settings.gate_wait_minutes * 60, poll_s=settings.gate_poll_seconds,
    )
    log.info(
        "闸门（每块开跑前）：提交内存 ≥%.1fGB、磁盘 ≥%.1fGB、显存 ≥%.1fGB，不足最多等 %g 分钟",
        policy.need_commit_gb, policy.need_disk_gb, policy.need_vram_gb, settings.gate_wait_minutes,
    )
    run_id = f"{datetime.now():%Y%m%d_%H%M%S}_{uuid.uuid4().hex[:6]}"
    run = Run(work=settings.tmp_root / f"fight_upscale_{run_id}", subfolder=f"{UPLOAD_FOLDER}/{run_id}")
    run.work.mkdir()
    params, merged, done = settings.upscale_params(info), None, False
    began = time.perf_counter()
    try:
        for index, chunk in enumerate(chunks):
            merged = run_chunk(settings, client, policy, info, params, run, index, len(chunks), chunk, merged)
        staged = run.work / "final_staged.mp4"
        mux_audio(merged, settings.src, staged, info.audio is not None)
        rows = compare(info, probe(staged), out_w, out_h, has_faststart(staged))
        print_table(rows)
        if not all(ok for *_, ok in rows):
            raise VerifyError("输出规格与要求不符（见上表「不符」项），没有落成正式文件")
        staged.replace(settings.dst)
        done = True
    finally:
        client.cleanup_run(run.subfolder)
        if done:
            shutil.rmtree(run.work, ignore_errors=True)
        else:
            log.error("中间文件留在 %s，排查完可整目录删除", run.work)
    spent = time.perf_counter() - began
    log.info("完成：%s（共 %.1f 秒，约 %.1f 分钟；日志 %s）", settings.dst, spent, spent / 60, settings.log)
    return EXIT_OK


def run(settings: Settings) -> int:
    if not settings.src.is_file():
        raise UsageError(f"找不到输入文件：{settings.src}")
    if settings.dst.exists() and not (settings.force and settings.dst.is_file()):
        raise UsageError(f"输出已存在，不覆盖（要覆盖加 --force）：{settings.dst}")
    settings.dst.parent.mkdir(parents=True, exist_ok=True)
    settings.tmp_root.mkdir(parents=True, exist_ok=True)
    info = probe(settings.src)
    out_w, out_h = info.width * settings.scale, info.height * settings.scale
    per_chunk = max(1, round(float(info.fps) * settings.chunk_seconds))
    chunks = plan_chunks(info.nb_frames, per_chunk)
    log.info("输入：%s", info)
    log.info("计划：%d 块，每块 ≤%d 帧（%g 秒），放大到 %dx%d", len(chunks), per_chunk, settings.chunk_seconds, out_w, out_h)
    if settings.dry_run:
        dry_run(settings.src, settings.tmp_root, info, settings.upscale_params(info), chunks)
        return EXIT_OK
    return upscale(settings, info, out_w, out_h, chunks)


def main(argv: list[str]) -> int:
    settings = parse_settings(argv)
    setup_logging(settings.log)
    try:
        return run(settings)
    except UsageError as error:
        log.error("%s", error)
        return EXIT_USAGE
    except HeadroomError as error:
        log.error("资源余量不足，退出：%s", error)
        return EXIT_HEADROOM
    except ComfyExecutionError as error:
        log.error("ComfyUI 执行失败，不自动重试。报错原文：\n%s", error)
        return EXIT_COMFY
    except (ComfyError, MediaError) as error:
        log.error("%s", error)
        return EXIT_ERROR
    except VerifyError as error:
        log.error("%s", error)
        return EXIT_VERIFY


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
