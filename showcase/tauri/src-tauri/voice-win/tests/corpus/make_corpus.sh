#!/bin/bash
# JARVIS: builds the wake-word test corpus (16 kHz mono WAVs) with Piper neural TTS, several voices, clean and with
# background noise. Used by tests/wake_corpus.sh. Not needed for normal builds.
#   PIPER=<piper binary> VOICES=<dir of piper .onnx voices> OUT=<dir> ./make_corpus.sh
set -euo pipefail
PIPER="${PIPER:-$HOME/venvs/tts/bin/piper}"
VOICES="${VOICES:-$HOME/models/piper}"
OUT="${OUT:-/tmp/wake-corpus}"
HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"
rm -f "$OUT"/*.wav

n=0
while IFS='|' read -r kind text; do
  [ -z "$kind" ] && continue
  case "$kind" in \#*) continue ;; esac
  n=$((n + 1))
  for v in "$VOICES"/*.onnx; do
    vn="$(basename "$v" .onnx)"
    raw="$OUT/raw.wav"
    echo "$text" | "$PIPER" --model "$v" --output_file "$raw" >/dev/null 2>&1
    base="$OUT/${kind}_$(printf %02d $n)_${vn}"
    # One second of silence before and two after, like someone talking into a quiet room.
    sox "$raw" -r 16000 -c 1 -b 16 "$base.clean.wav" pad 1 2
    # The same line with steady pink noise about 20 dB under the voice (a fan or a busy kitchen).
    len="$(soxi -D "$base.clean.wav")"
    sox -n -r 16000 -c 1 -b 16 "$OUT/noise.wav" synth "$len" pinknoise vol 0.03
    sox -m "$base.clean.wav" "$OUT/noise.wav" "$base.noisy.wav"
    echo "$text" > "$base.txt"
  done
done < "$HERE/phrases.txt"
rm -f "$OUT/raw.wav" "$OUT/noise.wav"
ls "$OUT"/*.wav | wc -l
