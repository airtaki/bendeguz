#!/usr/bin/env bash
# Loads $WARMUP_MODEL into Ollama and keeps it there (keep_alive -1).
# Run by PM2 (ollama-warmup); safe to run any time, also by hand:
#   WARMUP_MODEL=bendeguz-gemma4-31b-mxfp8 bash scripts/ollama-warmup.sh
set -euo pipefail

model="${WARMUP_MODEL:-bendeguz-qwen}"
url="${OLLAMA_URL:-http://127.0.0.1:11434}"

# Wait up to 2 minutes for Ollama.
for _ in $(seq 1 120); do
  curl -sf "$url/api/version" >/dev/null && break
  sleep 1
done
curl -sf "$url/api/version" >/dev/null || { echo "Ollama is not answering at $url"; exit 1; }

# An empty request only loads the model; it answers when it is in memory.
start=$(date +%s)
curl -sf "$url/api/generate" -d "{\"model\":\"$model\",\"keep_alive\":-1}" >/dev/null
echo "$model loaded and pinned in $(( $(date +%s) - start )) s"
curl -s "$url/api/ps"; echo
