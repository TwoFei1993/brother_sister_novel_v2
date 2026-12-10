"""资源闸门：每块开跑前检查系统提交内存、磁盘余量、显存余量。

本机内存和磁盘都很紧张，硬跑会失败甚至把整机拖死，所以余量不足就等，等不到就带着原因退出。
提交内存用 PowerShell 读 Win32_OperatingSystem.FreeVirtualMemory（单位 KB）。
"""
from __future__ import annotations

import logging
import shutil
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path

log = logging.getLogger("fight-upscale")

_PS_FREE_COMMIT = "(Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory"
_NVIDIA_SMI = ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"]


class HeadroomError(RuntimeError):
    """读不到余量，或等到超时仍然不足。"""


@dataclass(frozen=True)
class GatePolicy:
    """闸门阈值（GB）、要查的磁盘、等待策略。"""

    need_commit_gb: float
    need_disk_gb: float
    need_vram_gb: float
    disk_paths: tuple[Path, ...]
    max_wait_s: float
    poll_s: float


@dataclass(frozen=True)
class Headroom:
    """一次检查的快照（GB）；vram 为 None 表示本机没有 nvidia-smi。"""

    commit: float
    disk: float
    vram: float | None


def free_commit_gb() -> float:
    """系统还能提交多少内存（GB）。"""
    proc = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", _PS_FREE_COMMIT],
        capture_output=True, text=True, timeout=60,
    )
    if proc.returncode != 0 or not proc.stdout.strip().isdigit():
        raise HeadroomError(f"读不到系统提交内存余量：{(proc.stderr or proc.stdout).strip()[:300]}")
    return int(proc.stdout.strip()) / 1024 / 1024


def vram_free_gb() -> float | None:
    """空闲显存（GB），多卡取最小；没有 nvidia-smi 时返回 None。"""
    try:
        proc = subprocess.run(_NVIDIA_SMI, capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if proc.returncode != 0:
        return None
    return min(float(value) for value in proc.stdout.split()) / 1024


def snapshot(policy: GatePolicy) -> Headroom:
    return Headroom(
        commit=free_commit_gb(),
        disk=min(shutil.disk_usage(path).free for path in policy.disk_paths) / 1024**3,
        vram=vram_free_gb(),
    )


def disk_shortage(policy: GatePolicy, snap: Headroom) -> str | None:
    """磁盘不够没有等的意义（开跑前没有能释放的），所以单独判、直接退出。"""
    if snap.disk >= policy.need_disk_gb:
        return None
    return f"磁盘余量 {snap.disk:.1f}GB < {policy.need_disk_gb:.1f}GB"


def memory_shortages(policy: GatePolicy, snap: Headroom) -> list[str]:
    """提交内存和显存里不达标的项目；空列表表示达标。"""
    problems = []
    if snap.commit < policy.need_commit_gb:
        problems.append(f"提交内存余量 {snap.commit:.1f}GB < {policy.need_commit_gb:.1f}GB")
    if snap.vram is not None and snap.vram < policy.need_vram_gb:
        problems.append(f"显存余量 {snap.vram:.1f}GB < {policy.need_vram_gb:.1f}GB")
    return problems


def wait_for_headroom(policy: GatePolicy) -> Headroom:
    """磁盘不够直接退出；提交内存或显存不够就每 poll_s 秒重查，超过 max_wait_s 仍不足就带着原因抛错。"""
    waited = 0.0
    while True:
        snap = snapshot(policy)
        disk = disk_shortage(policy, snap)
        if disk:
            raise HeadroomError(f"{disk}，请先腾出磁盘再跑")
        problems = memory_shortages(policy, snap)
        if not problems:
            return snap
        if waited >= policy.max_wait_s:
            raise HeadroomError(f"等了 {waited / 60:.0f} 分钟余量仍不足：" + "；".join(problems))
        log.warning(
            "余量不足，%.0f 秒后重查（已等 %.0f/%.0f 分钟）：%s",
            policy.poll_s, waited / 60, policy.max_wait_s / 60, "；".join(problems),
        )
        time.sleep(policy.poll_s)
        waited += policy.poll_s
