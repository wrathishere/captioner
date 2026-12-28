"""NVIDIA detection. Every GPU path has a CPU fallback."""
import ctypes
import functools
import os

from .common import UserError, run, tool


def total_ram_gb():
    if os.name == "nt":
        class Status(ctypes.Structure):
            _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
                (n, ctypes.c_ulonglong) for n in
                ("total", "avail", "tp", "ap", "tv", "av", "ev")]
        status = Status()
        status.length = ctypes.sizeof(status)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
        return round(status.total / 1024 ** 3, 1)
    return round(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 1024 ** 3, 1)


def nvidia_smi():
    try:
        out = run(["nvidia-smi", "--query-gpu=name,memory.total,driver_version",
                   "--format=csv,noheader,nounits"], timeout=15)
        if out.returncode == 0 and out.stdout.strip():
            name, memory, driver = [v.strip() for v in out.stdout.decode().splitlines()[0].split(",")]
            return {"name": name, "vramGb": round(int(memory) / 1024, 1), "driver": driver}
    except Exception:
        pass
    return None


def nvenc_works(codec):
    try:
        out = run([tool("ffmpeg"), "-v", "error", "-f", "lavfi", "-i", "color=s=320x240:d=0.1",
                   "-c:v", codec, "-f", "null", "-"], timeout=30)
        return out.returncode == 0
    except (UserError, OSError, Exception):
        return False


@functools.lru_cache(maxsize=1)
def detect():
    gpu = nvidia_smi()
    cuda = False
    try:
        import ctranslate2
        cuda = bool(gpu) and ctranslate2.get_cuda_device_count() > 0
    except Exception:
        pass
    ram = total_ram_gb()
    if cuda and gpu["vramGb"] >= 5:
        recommended = "large-v3-turbo"
    elif (cuda and gpu["vramGb"] >= 3) or ram >= 12:
        recommended = "small"
    elif ram >= 6:
        recommended = "base"
    else:
        recommended = "tiny"
    return {"gpu": gpu, "cuda": cuda, "ramGb": ram, "cores": os.cpu_count(),
            "nvencH264": bool(gpu) and nvenc_works("h264_nvenc"),
            "nvencH265": bool(gpu) and nvenc_works("hevc_nvenc"),
            "recommendedModel": recommended}
