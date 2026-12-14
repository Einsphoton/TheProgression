"""Hardware check: what this computer can do (see services/capabilities.py)."""
import asyncio
import os
import subprocess
import sys

from fastapi import APIRouter

from services.capabilities import get_report

router = APIRouter()


@router.get("/capabilities")
async def capabilities(refresh: bool = False):
    # detection calls PowerShell / nvidia-smi: keep it off the event loop
    return await asyncio.to_thread(get_report, refresh, os.environ.get("AMS_ACESTEP_DIR"))


_proc = None


def _mac_memory_pressure() -> bool | None:
    """Read the current pressure level (normal, warning or critical) from macOS."""
    try:
        level = subprocess.check_output(
            ["/usr/sbin/sysctl", "-n", "kern.memorystatus_vm_pressure_level"], timeout=1
        ).strip()
    except (OSError, subprocess.SubprocessError):
        return None
    return {b"1": False, b"2": True, b"4": True}.get(level)


@router.get("/usage")
async def usage():
    """Live load of this computer, for the progress panel."""
    import psutil
    global _proc
    if _proc is None:
        _proc = psutil.Process()
        _proc.cpu_percent(None)
        psutil.cpu_percent(None)
        await asyncio.sleep(0.2)
    vm = psutil.virtual_memory()
    pressure = await asyncio.to_thread(_mac_memory_pressure) if sys.platform == "darwin" else None
    from services import gpu_usage
    gpu = gpu_usage.sample() or {}
    total = gpu.get("vram_total_gb")
    if total is None:
        total = gpu_usage.total_vram_hint()
    return {
        "gpu_percent": gpu.get("gpu_percent"),
        "vram_used_gb": gpu.get("vram_used_gb"),
        "vram_total_gb": total,
        "cpu_percent": psutil.cpu_percent(None),
        "engine_cpu_percent": round(_proc.cpu_percent(None) / (psutil.cpu_count() or 1), 1),
        "ram_percent": vm.percent,
        "ram_used_gb": round(vm.used / 1024**3, 1),
        "ram_total_gb": round(vm.total / 1024**3, 1),
        "engine_ram_gb": round(_proc.memory_info().rss / 1024**3, 1),
        "swap_percent": psutil.swap_memory().percent,
        "memory_pressure_high": pressure if pressure is not None else vm.available <= vm.total * 0.1,
    }
