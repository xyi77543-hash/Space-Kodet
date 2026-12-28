#!/usr/bin/env bash
# 仓库首次构建时，把网页资源（index.html / runtime.html / runtime.js）拉进 www/。
# 构建完成后 GitHub Actions 会把 www/ 一起提交回仓库，之后构建直接使用仓库内的文件，不再依赖下面链接。
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p www

fetch() {
  local url="$1"
  local out="$2"
  if [ -s "$out" ]; then
    echo "exists: $out"
    return 0
  fi
  echo "fetch: $out"
  curl -fsSL --retry 3 --retry-delay 2 "$url" -o "$out"
}

fetch "https://aka.doubaocdn.com/s/LSSHHIT1AX" "www/index.html"
fetch "https://aka.doubaocdn.com/s/eARprmtMuz" "www/runtime.html"
fetch "https://aka.doubaocdn.com/s/uVIDFDvHVr" "www/runtime.js"
ls -la www
