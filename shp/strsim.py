"""Pure-Python equivalents of rapidfuzz's fuzz.ratio and fuzz.partial_ratio
(works in the browser via Pyodide, which has no rapidfuzz)."""


def _lcs(a: str, b: str) -> int:
    prev = [0] * (len(b) + 1)
    for ca in a:
        cur = [0]
        for j, cb in enumerate(b, 1):
            cur.append(prev[j - 1] + 1 if ca == cb else max(prev[j], cur[-1]))
        prev = cur
    return prev[-1]


def ratio(a: str, b: str) -> float:
    if not a and not b:
        return 100.0
    return 200.0 * _lcs(a, b) / (len(a) + len(b))


def partial_ratio(a: str, b: str) -> float:
    if len(a) > len(b):
        a, b = b, a
    m = len(a)
    if m == 0:
        return 100.0 if not b else 0.0
    cands = {b[i:i + m] for i in range(len(b) - m + 1)}
    cands |= {b[:k] for k in range(1, m)} | {b[-k:] for k in range(1, m)}
    best = max(ratio(a, c) for c in cands)
    if len(a) == len(b):
        edges = {a[:k] for k in range(1, m)} | {a[-k:] for k in range(1, m)} | {a}
        best = max(best, max(ratio(b, c) for c in edges))
    return best
