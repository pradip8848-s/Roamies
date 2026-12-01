#!/usr/bin/env python3
"""Run roamies-voice --wake end-to-end on the Piper TTS wake-word corpus."""
import concurrent.futures
import glob
import json
import os
import select
import subprocess
import sys
import time

BIN = os.environ.get(
    "VOICE_BIN",
    "/home/antigravity/Roamies/showcase/tauri/src-tauri/voice-win/target/release/roamies-voice",
)
MODEL = os.environ.get("ROAMIES_VOICE_MODEL", os.path.expanduser("~/models/parakeet"))
ORT = os.environ.get(
    "ORT_DYLIB_PATH",
    "/home/antigravity/Roamies/showcase/tauri/src-tauri/onnxruntime/libonnxruntime.so",
)
CORPUS = os.environ.get("CORPUS_DIR", "/tmp/wake-corpus")
WAKE_NAME = os.environ.get("WAKE_NAME", "Jarvis")
LIMIT = int(os.environ.get("LIMIT", "28"))


def test_one(wav_path: str):
    base = os.path.basename(wav_path)
    kind = base.split("_")[0]  # pos or neg
    cond = "noisy" if ".noisy.wav" in base else "clean"
    env = os.environ.copy()
    env["ORT_DYLIB_PATH"] = ORT
    proc = subprocess.Popen(
        [BIN, "--model", MODEL, "--test-audio", wav_path, "--wake"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
    )
    assert proc.stdin and proc.stdout
    proc.stdin.write(json.dumps({"cmd": "wake_name", "word": WAKE_NAME}) + "\n")
    proc.stdin.flush()

    woke = False
    finals = []
    t0 = time.monotonic()
    # Model load + audio + transcription (avoid false timeouts under CPU contention)
    deadline = t0 + 28.0
    fd = proc.stdout.fileno()
    while True:
        rem = deadline - time.monotonic()
        if rem <= 0:
            break
        ready, _, _ = select.select([fd], [], [], min(0.5, rem))
        if not ready:
            continue
        line = proc.stdout.readline()
        if not line:
            break
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            continue
        if msg.get("type") == "state" and msg.get("state") == "listening":
            if msg.get("mode") == "wake":
                woke = True
        elif msg.get("type") == "final":
            finals.append(msg.get("text", ""))
            break
        elif msg.get("type") == "state" and msg.get("state") == "idle" and woke:
            break

    proc.kill()
    _, err = proc.communicate(timeout=5)
    wake_logs = [l for l in err.splitlines() if "wake" in l.lower() or "model ready" in l.lower()]
    return {
        "file": base,
        "kind": kind,
        "cond": cond,
        "woke": woke,
        "finals": finals,
        "logs": wake_logs[-4:],
    }


def main():
    wavs = sorted(glob.glob(os.path.join(CORPUS, "*.wav")))
    pos_all = [w for w in wavs if os.path.basename(w).startswith("pos_")]
    neg_all = [w for w in wavs if os.path.basename(w).startswith("neg_")]
    half = LIMIT // 2 if LIMIT else len(pos_all)
    pick = lambda xs: xs[:: max(1, len(xs) // half)][:half] if half and len(xs) > half else xs
    selected = pick(pos_all) + pick(neg_all)

    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
        for res in ex.map(test_one, selected):
            results.append(res)

    pos = [r for r in results if r["kind"] == "pos"]
    neg = [r for r in results if r["kind"] == "neg"]
    pos_clean = [r for r in pos if r["cond"] == "clean"]
    pos_noisy = [r for r in pos if r["cond"] == "noisy"]
    tp = sum(1 for r in pos if r["woke"])
    tp_clean = sum(1 for r in pos_clean if r["woke"])
    tp_noisy = sum(1 for r in pos_noisy if r["woke"])
    fn = [r for r in pos if not r["woke"]]
    fp = [r for r in neg if r["woke"]]
    print(f"Tested {len(results)} files ({len(pos)} pos [{len(pos_clean)} clean, {len(pos_noisy)} noisy], {len(neg)} neg) for wake='{WAKE_NAME}'")
    print(f"True positives (total):  {tp}/{len(pos)}")
    print(f"  Clean recall:          {tp_clean}/{len(pos_clean)}")
    print(f"  Noisy recall:          {tp_noisy}/{len(pos_noisy)}")
    print(f"False positives:         {len(fp)}/{len(neg)}")
    if fn:
        print("\nMissed positives:")
        for r in fn:
            print(f"  MISS {r['file']}: logs={r['logs']}")
    if fp:
        print("\nFalse positives:")
        for r in fp:
            print(f"  FP   {r['file']}: finals={r['finals']} logs={r['logs']}")


if __name__ == "__main__":
    main()
