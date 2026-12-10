"""武戏成片音频合成：逐段保留原生声 + loudnorm 拉齐 + 配乐 ducking 混音。

设计（2026-12-10，依据：H3 每镜原声音量可差 12+ dB；文章三做法=保留原生声合片再统一响度）：
- 每段原声裁剪后 loudnorm 归一到 -16 LUFS（两遍法取测量值，动态不过压）。
- 配乐整轨压到约 -24 LUFS 垫底，在每个段落的冲击点（剪单可选第 5 列冲击点秒，段内相对）
  做 0.4s 压低到 30% 的 ducking，让打击声透出来。
- 段间 30ms 交叉淡化防爆音；整轨尾部 1.2s 淡出。

用法（由 fight-final.sh 调用，也可独立调试）：
  python -I mix_audio.py <剪单.txt> <素材目录> <配乐.mp3> <输出.m4a> <成片总时长秒> [配乐LUFS=-24] [段LUFS=-16]

剪单每行: 文件名|起点|终点[|附加vf][|冲击点秒(逗号分隔，段内相对)]
强类型：CutSpec dataclass；测量失败时按默认增益兜底并打印告警。
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

SEG_TP_TARGET = -3.0  # 段真峰值归一目标（dBTP）
BGM_TP_TARGET = -14.0  # 配乐峰值目标（dBTP），整轨低于原声约 11dB
DUCK_DEPTH = 0.30  # 冲击点处配乐压到 30%
DUCK_HOLD = 0.18  # 压低保持
DUCK_RAMP = 0.10  # 压低/回升斜坡
XFADE = 0.03  # 段间交叉淡化


@dataclass(frozen=True)
class CutSpec:
    """剪单单行解析结果。"""

    file: str
    start: float
    end: float
    hits: tuple[float, ...] = field(default=())  # 段内相对秒


def run(args: list[str]) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(args, capture_output=True)


def parse_cuts(list_path: Path) -> list[CutSpec]:
    cuts: list[CutSpec] = []
    for raw in Path(list_path).read_text(encoding="utf-8").splitlines():
        cols = raw.split("|")
        if not cols[0].strip() or cols[0].lstrip().startswith("#"):
            continue
        hits = tuple(float(x) for x in cols[4].split(",")) if len(cols) > 4 and cols[4].strip() else ()
        cuts.append(CutSpec(file=cols[0].strip(), start=float(cols[1]), end=float(cols[2]), hits=hits))
    return cuts


def norm_gain(lufs: float, target: float) -> str:
    """linear gain 让该段从测得 LUFS 到目标 LUFS（loudnorm 动态模式会呼吸，线性增益更稳）。"""
    return f"volume={10 ** ((target - lufs) / 20):.4f}"


def measure_tp(args: list[str]) -> float | None:
    """返回 input_tp（真峰值 dBTP）。短片段的整合响度（LRA=0）测量不可靠，峰值稳定。"""
    r = subprocess.run(
        ["ffmpeg", "-v", "info", *args, "-vn", "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    m = re.search(r'\{[^{}]*"input_tp"[^{}]*\}', r.stderr, re.S)
    return float(json.loads(m.group(0))["input_tp"]) if m else None


def main() -> int:
    list_path, src_dir, bgm, out, total = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]), float(sys.argv[5])
    seg_tp = float(sys.argv[7]) if len(sys.argv) > 7 else SEG_TP_TARGET
    bgm_tp = float(sys.argv[6]) if len(sys.argv) > 6 else BGM_TP_TARGET
    cuts = parse_cuts(list_path)
    if not cuts:
        print("剪单为空", file=sys.stderr)
        return 1

    # 1) 逐段：裁剪 + 测响度 + 线性增益归一 + 段尾 30ms 淡出（防拼接爆音）
    seg_files: list[Path] = []
    for i, c in enumerate(cuts):
        seg = Path(f"{out}.seg{i:02d}.m4a")
        dur = f"{c.end - c.start:.3f}"
        src = str(src_dir / c.file)
        probe = run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_name", "-of", "csv=p=0", src])
        if not probe.stdout.strip():
            print(f"[warn] {c.file} 无音轨，此段静音占位 {dur}s")
            run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"anullsrc=r=48000:cl=stereo", "-t", dur, "-c:a", "aac", str(seg)])
            seg_files.append(seg)
            continue
        tp = measure_tp(["-ss", str(c.start), "-to", str(c.end), "-i", src])
        gain = norm_gain(tp, seg_tp) if tp is not None else norm_gain(-6.0, seg_tp)
        if tp is None:
            print(f"[warn] {c.file} {c.start}-{c.end} 峰值测量失败，按 -6dBTP 兜底")
        fade_out = max(0.0, float(dur) - XFADE)
        af = f"{gain},afade=t=out:st={fade_out:.3f}:d={XFADE},aresample=48000:first_pts=0"
        r = run(["ffmpeg", "-y", "-v", "error", "-ss", str(c.start), "-to", str(c.end), "-i", src, "-af", af, "-ac", "2", "-c:a", "aac", "-b:a", "192k", str(seg)])
        if r.returncode != 0:
            print(f"[error] 段 {i} 音频裁剪失败: {r.stderr[-300:]!s}", file=sys.stderr)
            return 1
        seg_files.append(seg)
        print(f"seg{i:02d} {c.file[:20]} TP={tp and round(tp, 1)}dBTP -> {seg_tp}")

    # 2) 段间交叉淡化拼接（acrossfade 各 30ms）
    if len(seg_files) == 1:
        run(["ffmpeg", "-y", "-v", "error", "-i", str(seg_files[0]), "-c:a", "copy", str(f"{out}.joined.m4a")])
    else:
        inputs: list[str] = []
        for f in seg_files:
            inputs += ["-i", str(f)]
        parts_fc: list[str] = []
        prev = "0:a"
        for k in range(1, len(seg_files)):
            out_lab = f"a{k}"
            parts_fc.append(f"[{prev}][{k}:a]acrossfade=d={XFADE}:c1=tri:c2=tri[{out_lab}]")
            prev = out_lab
        fc = ";".join(parts_fc)
        last = f"a{len(seg_files) - 1}"
        j = run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex", fc, "-map", f"[{last}]", "-c:a", "aac", "-b:a", "192k", str(f"{out}.joined.m4a")])
        if j.returncode != 0:
            print(f"[error] 段间拼接失败: {j.stderr[-300:]!s}", file=sys.stderr)
            return 1

    # 3) 配乐：解码成 PCM -> numpy 算包络（线性增益 + 冲击点 ducking + 淡入淡出 + 截到成片长度）-> 编码
    import numpy as np  # 本机已装；仅此函数用

    SR = 48000
    bgm_meas = measure_tp(["-i", str(bgm), "-af", "volume=1.0"])
    gain = 10 ** (((bgm_meas if bgm_meas is not None else -3.0) - bgm_tp) / 20)
    dec = run(["ffmpeg", "-v", "error", "-i", str(bgm), "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"])
    if dec.returncode != 0 or not dec.stdout:
        print(f"[error] 配乐解码失败: {dec.stderr[-200:]!s}", file=sys.stderr)
        return 1
    pcm = np.frombuffer(dec.stdout, dtype=np.float32).copy()
    n = int(total * SR)
    if n <= 0 or len(pcm) == 0:
        print("[error] 配乐长度异常", file=sys.stderr)
        return 1
    pcm = pcm[:n] if len(pcm) >= n else np.pad(pcm, (0, n - len(pcm)))
    env = np.ones(n, dtype=np.float32)
    env[: int(0.6 * SR)] *= np.linspace(0.0, 1.0, int(0.6 * SR), dtype=np.float32)  # 淡入
    tail = int(min(1.2, total) * SR)
    env[n - tail:] *= np.linspace(1.0, 0.0, tail, dtype=np.float32)  # 淡出
    offset = 0.0
    for c in cuts:
        seg_dur = c.end - c.start
        for h in c.hits:
            t = round(offset + h, 3)
            i0, i1, i2, i3 = (int(round(x * SR)) for x in (t - DUCK_RAMP, t, t + DUCK_HOLD, t + DUCK_HOLD + DUCK_RAMP))
            i0, i1, i2, i3 = max(i0, 0), min(max(i1, i0 + 1), n), min(max(i2, i1 + 1), n), min(max(i3, i2 + 1), n)
            env[i0:i1] *= np.linspace(1.0, 1 - DUCK_DEPTH, i1 - i0, dtype=np.float32)
            env[i1:i2] *= 1 - DUCK_DEPTH
            env[i2:i3] *= np.linspace(1 - DUCK_DEPTH, 1.0, i3 - i2, dtype=np.float32)
        offset += seg_dur
    pcm = (pcm * env * gain).astype(np.float32)
    raw = Path(f"{out}.bgm.f32")
    raw.write_bytes(pcm.tobytes())
    r = run(["ffmpeg", "-y", "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", str(raw), "-ac", "2", "-af", "aformat=channel_layouts=stereo", "-c:a", "aac", "-b:a", "160k", str(f"{out}.bgm.m4a")])
    raw.unlink(missing_ok=True)
    if r.returncode != 0:
        print(f"[error] 配乐处理失败: {r.stderr[-300:]!s}", file=sys.stderr)
        return 1

    # 4) 原声 + 配乐相加混音（AAC 在稀疏音爆上会过冲，编码后实测 TP 超 -1.5 就整体压回再编一次）
    mix_args = lambda trim: ["ffmpeg", "-y", "-v", "error", "-i", str(f"{out}.joined.m4a"), "-i", str(f"{out}.bgm.m4a"),
             "-filter_complex", f"[0:a][1:a]amix=inputs=2:duration=first:normalize=0[aout];[aout]volume={trim:.4f}[af]",
             "-map", "[af]", "-c:a", "aac", "-b:a", "192k", str(out)]
    r = run(mix_args(1.0))
    if r.returncode != 0:
        print(f"[error] 混音失败: {r.stderr[-300:]!s}", file=sys.stderr)
        return 1
    tp = measure_tp(["-i", str(out)])
    if tp is not None and tp > -1.5:
        trim = 10 ** ((-1.5 - tp) / 20)
        print(f"[info] 成片 TP={tp:.2f}dBTP 超标，整体 x{trim:.4f}")
        r = run(mix_args(trim))
        if r.returncode != 0:
            print(f"[error] 二次混音失败: {r.stderr[-300:]!s}", file=sys.stderr)
            return 1
    for f in (Path(f"{out}.joined.m4a"), Path(f"{out}.bgm.m4a"), *seg_files):
        f.unlink(missing_ok=True)
    print(f"音频合成完成: {out}（{len(cuts)} 段原声 + 配乐 {bgm_tp}dBTP ducking）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
