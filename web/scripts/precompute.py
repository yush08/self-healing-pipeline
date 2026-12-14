"""Generate web/src/data/precomputed.json: all 28 scenarios (seed 1, rules healer) so the
simulator can show real results instantly, before Pyodide has loaded.

    python web/scripts/precompute.py            # regenerate the committed JSON
    python web/scripts/precompute.py --check    # CI: fail if the committed JSON is stale
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "web" / "python"))
sys.path.insert(0, str(ROOT))

import runner  # noqa: E402

OUT = ROOT / "web" / "src" / "data" / "precomputed.json"


def main() -> int:
    fresh = runner.precompute(seed=1, healer_name="rules")
    if "--check" in sys.argv:
        if not OUT.exists():
            print(f"MISSING: {OUT} does not exist; run precompute.py", file=sys.stderr)
            return 1
        if json.loads(OUT.read_text(encoding="utf-8")) != fresh:
            print("STALE: web/src/data/precomputed.json is out of date; run "
                  "`python web/scripts/precompute.py`", file=sys.stderr)
            return 1
        print(f"precomputed.json is up to date ({len(fresh)} scenarios)")
        return 0
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(fresh, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {len(fresh)} scenarios to {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
