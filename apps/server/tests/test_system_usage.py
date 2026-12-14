import asyncio
import os
import sys
from types import SimpleNamespace

import psutil
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from api.routes import system  # noqa: E402
from services import gpu_usage  # noqa: E402


@pytest.mark.parametrize(("level", "warn"), [(b"1\n", False), (b"2\n", True), (b"4\n", True)])
def test_mac_usage_follows_live_pressure_even_with_occupied_swap(monkeypatch, level, warn):
    monkeypatch.setattr(system.sys, "platform", "darwin")
    monkeypatch.setattr(system.subprocess, "check_output", lambda *_args, **_kwargs: level)
    monkeypatch.setattr(system, "_proc", psutil.Process())
    monkeypatch.setattr(psutil, "virtual_memory", lambda: SimpleNamespace(total=64, available=24, percent=62.5, used=40))
    monkeypatch.setattr(psutil, "swap_memory", lambda: SimpleNamespace(percent=80))
    monkeypatch.setattr(gpu_usage, "sample", lambda: {})
    monkeypatch.setattr(gpu_usage, "total_vram_hint", lambda: None)

    usage = asyncio.run(system.usage())

    assert usage["swap_percent"] == 80
    assert usage["memory_pressure_high"] is warn
