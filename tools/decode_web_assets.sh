#!/usr/bin/env bash
# 把 tools/web_b64 下的压缩分片解码回 www/index.html、www/runtime.html、www/runtime.js。
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p www
python3 tools/fix_b64.py

decode() {
  local name="$1"
  if [ -s "www/$name" ]; then
    echo "exists: www/$name"
    return 0
  fi
  local tmp="www/$name.gz.b64"
  : > "$tmp"
  for part in tools/web_b64/"$name".gz.b64.*; do
    cat "$part" >> "$tmp"
  done
  base64 -d "$tmp" | gunzip > "www/$name"
  rm -f "$tmp"
  echo "decoded: www/$name ($(wc -c < "www/$name") bytes)"
}

decode index.html
decode runtime.html
decode runtime.js
