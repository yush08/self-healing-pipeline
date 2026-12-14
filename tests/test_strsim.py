"""strsim must match rapidfuzz's fuzz.ratio / fuzz.partial_ratio exactly on the names the
rule engine actually compares. Skipped when rapidfuzz isn't installed (e.g. in the browser)."""
from __future__ import annotations

import itertools

import pytest

from shp import strsim
from shp.contracts import SOURCES, Contract
from shp.healer.rules import _norm

fuzz = pytest.importorskip("rapidfuzz").fuzz

# column names the chaos scenarios inject in place of the contract's real columns
VARIANTS = ["order_amount", "amount_value", "total_amount", "customerId", "signupDate",
            "gmv", "price", "value", "coupon_code", "payment"]


def _names() -> list[str]:
    names = set(VARIANTS)
    for s in SOURCES:
        names |= set(Contract.load(s).columns)
    names |= {n.upper() for n in list(names)}
    return sorted(names)


def test_strsim_matches_rapidfuzz() -> None:
    names = _names()
    mismatches = []
    for a, b in itertools.combinations_with_replacement(names, 2):
        for x, y in ((a, b), (_norm(a), _norm(b))):
            for fn in ("ratio", "partial_ratio"):
                mine, theirs = getattr(strsim, fn)(x, y), getattr(fuzz, fn)(x, y)
                if abs(mine - theirs) > 1e-6:
                    mismatches.append(f"{fn}({x!r}, {y!r}): strsim={mine:.6f} rapidfuzz={theirs:.6f}")
    assert not mismatches, "strsim disagrees with rapidfuzz:\n" + "\n".join(mismatches)
