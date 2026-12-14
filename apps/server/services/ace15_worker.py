"""Runs ACE-Step 1.5 in its own environment (started by services.music_engines.generate_ace15).

Usage: python ace15_worker.py request.json
The request holds the song (caption, lyrics, length, tempo, ...) and the output WAV path; "more" can list further
takes ({"seed", "out"}) that are made with the same loaded model. Progress and the result
are printed as one JSON object per line: {"stage": ...}, {"step": n, "total": m}, {"done": true, "seconds": s} or
{"error": "..."}. Anything else on stdout is library chatter and is ignored by the backend.

Written from the ACE-Step 1.5 documentation (docs/en/INFERENCE.md): AceStepHandler + generate_music with the 2B
turbo model and without the language model ("DiT only"), the mode the project recommends for small machines.
Parameters a given ACE-Step version does not know are left out instead of failing.
"""
from __future__ import annotations

import dataclasses
import json
import os
import shutil
import sys
import wave


def say(**kw) -> None:
    print(json.dumps(kw), flush=True)


def only_known(cls, values: dict) -> dict:
    """Keep the fields the dataclass (or class) accepts."""
    try:
        names = {f.name for f in dataclasses.fields(cls)}
    except TypeError:
        import inspect
        names = set(inspect.signature(cls).parameters)
    return {k: v for k, v in values.items() if k in names and v is not None}


def select_device(torch) -> str:
    if torch.cuda.is_available():
        return "cuda"
    mps = getattr(torch.backends, "mps", None)
    if sys.platform == "darwin" and mps is not None and mps.is_available():
        return "mps"
    return "cpu"


def main() -> int:
    req = json.load(open(sys.argv[1], encoding="utf-8"))
    os.environ.setdefault("ACESTEP_INIT_LLM", "false")          # DiT only: no language model, less memory
    if sys.platform == "darwin":
        os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
    if req.get("checkpoints"):
        os.environ.setdefault("ACESTEP_CHECKPOINTS_DIR", req["checkpoints"])
    # the model is downloaded only once (about 10 GB, kept in the checkpoints folder); say which of the two happens
    missing = []
    try:
        from acestep.model_downloader import MAIN_MODEL_COMPONENTS, _contains_model_weights, get_checkpoints_dir
        ckpt = get_checkpoints_dir()
        missing = [c for c in MAIN_MODEL_COMPONENTS if not _contains_model_weights(ckpt / c)]
        print(f"[models] checkpoints: {ckpt}; missing: {', '.join(missing) or 'none'}", flush=True)
    except Exception as e:  # noqa: BLE001 - older ACE-Step: no check, say both
        print(f"[models] could not check the checkpoints folder: {e}", flush=True)
        missing = ["?"]
    if missing and missing != ["?"]:
        say(stage="load", text=f"Downloading the ACE-Step 1.5 model (about 10 GB, only this once; missing: {', '.join(missing)}).")
    elif missing:
        say(stage="load", text="Loading ACE-Step 1.5 (the first time it downloads the model, about 10 GB).")
    else:
        say(stage="load", text="Loading ACE-Step 1.5 from the disk (already downloaded; this takes a minute or two).")
    try:
        import torch
        from acestep.handler import AceStepHandler
        from acestep.llm_inference import LLMHandler
        from acestep.inference import GenerationConfig, GenerationParams, generate_music
    except Exception as e:  # noqa: BLE001
        say(error=f"ACE-Step 1.5 cannot start: {type(e).__name__}: {e}. Repair it: Settings → AI Engines → "
                  "tick ACE-Step 1.5 → Install selected.")
        return 1

    device = select_device(torch)
    dit = AceStepHandler()
    init = {"project_root": req["repo"], "config_path": req.get("model", "acestep-v15-turbo"), "device": device}
    try:
        import inspect
        accepted = set(inspect.signature(dit.initialize_service).parameters)
        if "offload_to_cpu" in accepted and device == "cuda":
            init["offload_to_cpu"] = True
        out = dit.initialize_service(**{k: v for k, v in init.items() if k in accepted or not accepted})
        if isinstance(out, tuple) and len(out) == 2 and out[1] is False:
            say(error=f"ACE-Step 1.5 could not load the model: {out[0]}")
            return 1
    except Exception as e:  # noqa: BLE001
        say(error=f"ACE-Step 1.5 could not load the model: {type(e).__name__}: {e}")
        return 1
    device = str(getattr(dit, "device", device))
    say(device=device)
    llm = LLMHandler()                                             # not initialised: no language model
    if req.get("lora_path"):
        name = req.get("lora_name") or os.path.basename(req["lora_path"])
        say(stage="load", text=f"Loading the LoRA {name}")
        # ACE-Step first copies the whole model (several GB) so a LoRA can be removed again later. This run makes
        # one song set and ends, so the copy is never needed; on a PC with 12-16 GB it ran out of memory.
        if getattr(dit, "_base_decoder", 0) is None:
            dit._base_decoder = {}
        try:
            # a fixed adapter name: the default comes from the folder name, which must not contain "."
            msg = str(dit.add_lora(req["lora_path"], adapter_name="ams_lora") if hasattr(dit, "add_lora")
                      else dit.load_lora(req["lora_path"]))
            if msg.startswith("\u274c"):                             # ACE-Step reports problems with a red cross
                say(warning=f"The LoRA '{name}' could not be loaded and was left out: {msg.lstrip(chr(0x274c)).strip()}")
            else:
                try:
                    dit.set_lora_scale(float(req.get("lora_scale", 1.0)))
                except Exception:  # noqa: BLE001 - older versions: full strength
                    pass
                say(warning=f"LoRA '{name}' is used at strength {float(req.get('lora_scale', 1.0)):.2f}.")
        except Exception as e:  # noqa: BLE001 - a LoRA that does not fit (e.g. made for XL) must not stop the song
            say(warning=f"The LoRA '{name}' does not fit this model and was left out ({type(e).__name__}: {str(e)[:160]}).")

    # several songs (other seeds, e.g. the three voice previews) in one run: the model is loaded only once
    takes = [{"seed": req.get("seed", -1), "out": req["out"]}] + list(req.get("more") or [])
    for index, take in enumerate(takes):
        seconds = render(dit, llm, req, take, GenerationParams, GenerationConfig, generate_music)
        if seconds is None:
            return 1
        say(done=True, seconds=round(seconds, 2), index=index)
        free_memory(torch, device)
    return 0


def free_memory(torch, device: str) -> None:
    """After each take: give back what the last song used (on a PC with 12 GB RAM the fourth of four takes ran out
    of memory while decoding, because the earlier takes' buffers were still held)."""
    import gc
    gc.collect()
    try:
        if device.startswith("cuda"):
            torch.cuda.empty_cache()
        elif device == "mps":
            torch.mps.empty_cache()
    except Exception:  # noqa: BLE001 - nothing to free
        pass


def render(dit, llm, req: dict, take: dict, GenerationParams, GenerationConfig, generate_music) -> float | None:
    """One song with the loaded model; prints the error and returns None when it fails."""
    seed = int(take.get("seed", -1))
    cover: dict = {}
    if req.get("source_audio"):                                    # a remix: the model works from this song
        cover = {"task_type": "cover", "src_audio": req["source_audio"],
                 "audio_cover_strength": float(req.get("source_strength", 0.7))}
        if "src_audio" not in only_known(GenerationParams, {"src_audio": 1}):
            say(warning="This ACE-Step 1.5 version cannot work from a source song: update it (Settings → AI Engines → "
                        "ACE-Step 1.5 → Install selected). The song was made from the style text alone.")
            cover = {}
    params = GenerationParams(**only_known(GenerationParams, {
        **cover,
        "caption": req.get("caption", "")[:512],
        "lyrics": (req.get("lyrics") or "")[:4096] or ("[Instrumental]" if req.get("instrumental") else ""),
        "instrumental": bool(req.get("instrumental")),
        "bpm": req.get("bpm"),
        "keyscale": req.get("key") or "",
        "timesignature": req.get("time_signature") or "",
        "vocal_language": req.get("language") or "unknown",
        "duration": float(req["seconds"]),
        "inference_steps": int(req.get("steps", 8)),
        "seed": seed,
        "shift": 3.0,                                              # recommended for the turbo model
        "thinking": False,
        "use_cot_metas": False,
        "use_cot_caption": False,
        "use_cot_language": False,
    }))
    config = GenerationConfig(**only_known(GenerationConfig, {
        "batch_size": 1,
        "use_random_seed": False,
        "seeds": [seed],
        "audio_format": "wav",
    }))
    out = take["out"]
    out_dir = os.path.dirname(os.path.abspath(out))

    def progress(value=None, desc=None, *a, **kw):                 # gradio-style progress(value, desc=...)
        try:
            frac = float(value[0] / value[1]) if isinstance(value, tuple) else float(value)
        except (TypeError, ValueError, ZeroDivisionError):
            return
        say(step=int(max(0.0, min(1.0, frac)) * 100), total=100, text=str(desc or "Composing the song"))

    say(stage="render", text="Composing the song")
    try:
        try:
            result = generate_music(dit, llm, params, config, save_dir=out_dir, progress=progress)
        except TypeError:
            result = generate_music(dit, llm, params, config, save_dir=out_dir)
    except Exception as e:  # noqa: BLE001
        say(error=f"ACE-Step 1.5 failed: {type(e).__name__}: {e}")
        return None
    if not getattr(result, "success", False) or not getattr(result, "audios", None):
        say(error=f"ACE-Step 1.5 failed: {getattr(result, 'error', 'no audio returned')}")
        return None
    src = result.audios[0].get("path")
    if not src or not os.path.exists(src):
        say(error="ACE-Step 1.5 returned no audio file.")
        return None
    del result
    if os.path.abspath(src) != os.path.abspath(out):
        shutil.move(src, out)
    try:
        with wave.open(out, "rb") as w:
            return w.getnframes() / float(w.getframerate())
    except wave.Error:                                             # e.g. 32-bit float WAV
        import soundfile as sf
        info = sf.info(out)
        return info.frames / float(info.samplerate)


if __name__ == "__main__":
    sys.exit(main())
