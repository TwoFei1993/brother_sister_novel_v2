"""ComfyUI HTTP 客户端与 SeedVR2 工作流（API 格式 JSON）。

每块的链路：LoadVideo → GetVideoComponents → SeedVR2VideoUpscaler → CreateVideo → SaveVideo（H.264 mp4）。
本模块只做提交、轮询、取结果：不碰 /interrupt、/free，也不删队列里的任务。
"""
from __future__ import annotations

import json
import logging
import shutil
import time
import urllib.error
import urllib.request
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

log = logging.getLogger("fight-upscale")

UPLOAD_FOLDER = "fight_upscale"  # ComfyUI input/output 下自用的子目录，只放本脚本建的文件
CRLF = "\r\n"
REQUIRED_NODES = (
    "LoadVideo", "GetVideoComponents", "SeedVR2LoadDiTModel", "SeedVR2LoadVAEModel",
    "SeedVR2VideoUpscaler", "CreateVideo", "SaveVideo",
)

# API 格式的工作流：节点 id → {class_type, inputs}；inputs 的值是字面量或 [上游节点 id, 输出序号]。
Workflow = dict[str, dict[str, object]]


class ComfyError(RuntimeError):
    """ComfyUI 连不上、参数被拒、等不到结果。"""


class ComfyExecutionError(ComfyError):
    """工作流在 ComfyUI 里执行失败；message 里是报错原文。"""


@dataclass(frozen=True)
class UpscaleParams:
    """SeedVR2VideoUpscaler 与保存环节的关键参数。"""

    resolution: int  # 目标短边像素，长边按比例跟随
    batch_size: int  # 每批帧数，必须是 4n+1（1/5/9/…）
    temporal_overlap: int
    seed: int
    crf: int
    dit_model: str
    vae_model: str


def _mapping(value: object) -> dict:
    """把从 JSON 里取出的值收窄成 dict；不是 dict 就当空的。"""
    return value if isinstance(value, dict) else {}


def _request(url: str, data: bytes | None = None, content_type: str | None = None) -> object:
    request = urllib.request.Request(url, data=data, method="POST" if data is not None else "GET")
    if content_type:
        request.add_header("Content-Type", content_type)
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        raise ComfyError(f"ComfyUI 返回 {error.code}：{error.read().decode('utf-8', 'replace')[:800]}") from error
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise ComfyError(f"ComfyUI 接口异常（{url}）：{error}") from error


def _flag(argv: list[str], name: str) -> str | None:
    if name in argv and argv.index(name) + 1 < len(argv):
        return argv[argv.index(name) + 1]
    return next((item.split("=", 1)[1] for item in argv if item.startswith(name + "=")), None)


def resolve_dirs(base_url: str, comfy_home: Path) -> tuple[Path, Path]:
    """ComfyUI 的 input / output 目录：默认 <comfy_home>/input|output，启动参数改过就以参数为准。"""
    system = _mapping(_request(f"{base_url}/system_stats").get("system"))
    argv = [str(item) for item in system.get("argv") or []]
    base = Path(_flag(argv, "--base-directory") or comfy_home)
    return Path(_flag(argv, "--input-directory") or base / "input"), Path(_flag(argv, "--output-directory") or base / "output")


def _multipart(fields: dict[str, str], file_field: str, filename: str, data: bytes) -> tuple[bytes, str]:
    boundary = "fightupscale" + uuid.uuid4().hex
    lines: list[str] = []
    for name, value in fields.items():
        lines += [f"--{boundary}", f'Content-Disposition: form-data; name="{name}"', "", str(value)]
    lines += [
        f"--{boundary}",
        f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"',
        "Content-Type: video/mp4", "", "",
    ]
    head = CRLF.join(lines).encode("utf-8")
    return head + data + CRLF.encode("utf-8") + f"--{boundary}--{CRLF}".encode("utf-8"), boundary


def _describe_failure(status: dict) -> str:
    lines: list[str] = []
    for kind, body in status.get("messages") or []:
        if kind != "execution_error" or not isinstance(body, dict):
            continue
        lines.append(
            f"[{body.get('node_type')} #{body.get('node_id')}] "
            f"{body.get('exception_type')}：{body.get('exception_message')}"
        )
        lines.extend(str(item) for item in body.get("traceback") or [])
    return "\n".join(lines) or "ComfyUI 没有给出报错详情"


def execution_seconds(entry: dict) -> float:
    """ComfyUI 实际执行耗时（秒），不含排队；取不到返回 nan。"""
    messages = _mapping(entry.get("status")).get("messages") or []
    stamps = {str(kind): _mapping(body).get("timestamp") for kind, body in messages}
    begin = stamps.get("execution_start")
    end = stamps.get("execution_success") or stamps.get("execution_error")
    return (end - begin) / 1000 if begin and end else float("nan")


def build_workflow(uploaded: str, prefix: str, params: UpscaleParams) -> Workflow:
    """一块视频的超分工作流。uploaded 是 LoadVideo 的 file 值，prefix 是 SaveVideo 的输出前缀。"""
    return {
        "1": {"class_type": "LoadVideo", "inputs": {"file": uploaded}},
        "2": {"class_type": "GetVideoComponents", "inputs": {"video": ["1", 0]}},
        "3": {"class_type": "SeedVR2LoadDiTModel", "inputs": {
            "model": params.dit_model, "device": "cuda:0", "blocks_to_swap": 0,
            "swap_io_components": False, "offload_device": "none", "cache_model": False,
            "attention_mode": "sdpa",
        }},
        "4": {"class_type": "SeedVR2LoadVAEModel", "inputs": {
            "model": params.vae_model, "device": "cuda:0", "encode_tiled": False,
            "decode_tiled": False, "offload_device": "none", "cache_model": False,
        }},
        "5": {"class_type": "SeedVR2VideoUpscaler", "inputs": {
            "image": ["2", 0], "dit": ["3", 0], "vae": ["4", 0],
            "seed": params.seed, "resolution": params.resolution, "max_resolution": 0,
            "batch_size": params.batch_size, "uniform_batch_size": True,
            "temporal_overlap": params.temporal_overlap, "prepend_frames": 0,
            "color_correction": "lab", "input_noise_scale": 0.0, "latent_noise_scale": 0.0,
            "offload_device": "cpu", "enable_debug": False,
        }},
        # fps 直接接 GetVideoComponents 的输出，保证帧率原样传递；None 表示留给 SaveVideo 编码
        "6": {"class_type": "CreateVideo", "inputs": {
            "images": ["5", 0], "fps": ["2", 2], "bit_depth": "auto", "color_space": "sRGB",
            "chroma_subsampling": "auto", "codec": "none",
        }},
        # SaveVideo 的动态组合在 API 里按路径展开：format → codec → encoding → crf
        "7": {"class_type": "SaveVideo", "inputs": {
            "video": ["6", 0], "filename_prefix": prefix, "format": "mp4",
            "format.codec": "h264", "format.codec.encoding": "re-encode",
            "format.codec.encoding.crf": params.crf,
        }},
    }


class ComfyClient:
    """只用到 object_info / queue / upload / prompt / history 这几个接口。"""

    def __init__(self, base_url: str, input_dir: Path, output_dir: Path) -> None:
        self.base_url = base_url.rstrip("/")
        self.input_dir = input_dir
        self.output_dir = output_dir

    def missing_nodes(self) -> list[str]:
        known = _mapping(_request(f"{self.base_url}/object_info"))
        return [name for name in REQUIRED_NODES if name not in known]

    def queue_sizes(self) -> tuple[int, int]:
        queue = _mapping(_request(f"{self.base_url}/queue"))
        return len(queue.get("queue_running") or []), len(queue.get("queue_pending") or [])

    def upload(self, file: Path, subfolder: str) -> str:
        """上传一个视频块到 input/<subfolder>/，返回 LoadVideo 的 file 值（subfolder/文件名）。"""
        fields = {"subfolder": subfolder, "type": "input", "overwrite": "true"}
        body, boundary = _multipart(fields, "image", file.name, file.read_bytes())
        reply = _mapping(_request(f"{self.base_url}/upload/image", body, f"multipart/form-data; boundary={boundary}"))
        name, folder = str(reply.get("name", "")), str(reply.get("subfolder", ""))
        if not name:
            raise ComfyError(f"上传 {file.name} 后 ComfyUI 没返回文件名：{reply}")
        return f"{folder}/{name}" if folder else name

    def submit(self, workflow: Workflow) -> str:
        payload = json.dumps({"prompt": workflow}).encode("utf-8")
        reply = _mapping(_request(f"{self.base_url}/prompt", payload, "application/json"))
        if not reply.get("prompt_id"):
            raise ComfyError(f"ComfyUI 没有受理任务：{reply}")
        return str(reply["prompt_id"])

    def wait(
        self, prompt_id: str, timeout_s: float, poll_s: float, on_poll: Callable[[int, int], None]
    ) -> dict:
        """轮询 /history/<id> 直到任务结束。执行失败抛 ComfyExecutionError；等太久抛 ComfyError（任务不取消）。"""
        waited = 0.0
        while True:
            entry = _mapping(_mapping(_request(f"{self.base_url}/history/{prompt_id}")).get(prompt_id))
            status = _mapping(entry.get("status"))
            if status.get("completed"):
                if status.get("status_str") == "error":
                    raise ComfyExecutionError(_describe_failure(status))
                return entry
            if waited >= timeout_s:
                raise ComfyError(
                    f"等了 {timeout_s / 60:.0f} 分钟 ComfyUI 还没跑完（prompt_id={prompt_id}）。"
                    "任务仍留在队列里，本脚本不会去取消它"
                )
            on_poll(time.monotonic() if False else 0.0, *self.queue_sizes())
            time.sleep(poll_s)
            waited += poll_s

    def take_saved(self, prefix: str, dest: Path) -> None:
        """把 SaveVideo 的产物从 output 目录取走（移动）。prefix 形如 fight_upscale/<runid>/chunk_0000。"""
        subfolder, _, stem = prefix.replace("\\", "/").rpartition("/")
        hits = sorted((self.output_dir / subfolder).glob(f"{stem}_*.mp4"), key=lambda item: item.stat().st_mtime)
        if not hits:
            raise ComfyError(f"ComfyUI 的 output 里找不到 {prefix}_*.mp4")
        shutil.move(str(hits[-1]), str(dest))

    def cleanup_run(self, subfolder: str) -> None:
        """删掉本次运行上传到 input 的块；空目录顺手清掉，别人的文件不会被动到。"""
        shutil.rmtree(self.input_dir / subfolder, ignore_errors=True)
        for root in (self.input_dir, self.output_dir):
            for folder in (root / subfolder, root / UPLOAD_FOLDER):
                try:
                    folder.rmdir()
                except OSError:
                    pass
