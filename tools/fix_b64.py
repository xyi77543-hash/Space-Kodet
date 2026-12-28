#!/usr/bin/env python3
"""修复因网页复制换行移位导致的个别 base64 行错误（仅作用于 tools/web_b64 下的分片）。"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PATCHES = {
    "runtime.js.gz.b64.1": {
        155: "TKliJ7gyFbrcDAhUPMQetLE/sSec0dAAYZ/tZjlJjHO02MnZRNlUQ8sGKKu+JKVVzo3fwEEWsHaM",
        156: "bTQDHl+X7VwExQOBk28ID2c9pAjCogQ9I35UCk5br6GWCsYPM7iQChYxmxk9aqLfhVqsh0/Y0D+y",
        159: "Dad5MZVaZ0B91qgOVHOb0NN6fTE7in0RwkKTr6QAITGRVuWQG4ffUKQSmFC7cpy5L6N+JANoyHc/",
        157: "eQvQNDk9pwRH6pohQ8F2tht8rT1/7Y8vX3nmxvkrVy5fwVe0p69dey7iR9oCffOXU/ftsDvdrj7O",
    },
    "runtime.js.gz.b64.3": {
        98: "oFVBcOczqmX7xV6rlFmXW9xUGyFuKYE7/K+4A1DG9rHuAOIGULiPSq1iPVmkthT5TEvIbYoZkpob",
        99: "/s52FHsLsdumdGZSeJcHE1xyN0lwxHSZ1Y8EXm4QJo26yDyvYwr87xcD23akY3CCRZkuCwxlujYt",
    },
}


def main():
    for name, fixes in PATCHES.items():
        p = ROOT / "tools" / "web_b64" / name
        if not p.exists():
            continue
        lines = p.read_text().splitlines()
        changed = False
        for idx, good in fixes.items():
            if idx < len(lines) and lines[idx] != good:
                lines[idx] = good
                changed = True
        if changed:
            p.write_text("\n".join(lines) + "\n")
            print("patched:", name)


if __name__ == "__main__":
    main()
