"""Tier 1: deterministic playbooks. Cheap, instant, explainable, and conservative:
anything it can't prove, it escalates."""
from __future__ import annotations

import math
import re
from datetime import timedelta

import pandas as pd
from rapidfuzz import fuzz

from ..adapter import Op, PatchError, apply_ops
from ..contracts import errors_only
from .base import Decision, Healer

DATE_FORMATS = ["%d/%m/%Y %H:%M:%S", "%m/%d/%Y %H:%M:%S", "%d-%m-%Y %H:%M:%S", "%m-%d-%Y %H:%M:%S",
                "%Y/%m/%d %H:%M:%S", "%d/%m/%Y", "%m/%d/%Y", "%d-%m-%Y", "%Y/%m/%d", "%d.%m.%Y",
                "%Y%m%d", "epoch_ms", "epoch_s"]
STRIPPABLE = set(",₹$€£ ")
ID_PATTERN = re.compile(r"^[A-Za-z_\-]*0*(\d+)$")


class Escalate(Exception):
    pass


def _norm(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(name).split(".")[-1].lower())


class RuleHealer(Healer):
    name = "rules"

    def __init__(self, max_rounds: int = 8):
        self.max_rounds = max_rounds

    def heal(self, incident) -> Decision:
        ops = list(incident.result.ops)
        steps: list[str] = []
        result = incident.result
        try:
            for _ in range(self.max_rounds):
                errs = errors_only(result.violations)
                if not errs and result.typed is not None:
                    return Decision("heal", ops, "; ".join(steps), 0.95, self.name, steps)
                new_op = self._fix(incident, result, ops, errs, steps)
                ops.append(new_op)
                result = incident.dry_run(ops)
            raise Escalate("ran out of repair rounds")
        except Escalate as exc:
            steps.append(f"escalated: {exc}")
            return Decision("escalate", [], str(exc), 0.0, self.name, steps)

    # each playbook either returns exactly one new op or raises Escalate --------------------
    def _fix(self, incident, result, ops, errs, steps) -> Op:
        codes = {v.code for v in errs}
        v = errs[0]
        contract = incident.contract

        if "SOURCE_MISSING" in codes:
            if contract.kind == "reference":
                steps.append("reference feed missing -> serve last good snapshot")
                return Op("fallback_last_good")
            raise Escalate(f"{contract.source} is {contract.kind} data and was not delivered")

        if "MISSING_COLUMN" in codes and result.raw is not None:
            if len(result.raw.columns) == 1 and contract.format == "csv":
                header = str(result.raw.columns[0])
                for delim in (";", "|", "\t"):
                    if delim in header:
                        steps.append(f"single-column CSV whose header contains {delim!r} -> set delimiter")
                        return Op("set_delimiter", "", "\\t" if delim == "\t" else delim)
            missing = next(x for x in errs if x.code == "MISSING_COLUMN")
            return self._match_column(incident, result, ops, missing.column, steps)

        if v.code == "TYPE_MISMATCH" or "TYPE_MISMATCH" in codes:
            v = next(x for x in errs if x.code == "TYPE_MISMATCH")
            spec = contract.columns[v.column]
            if spec["type"] in ("date", "datetime"):
                return self._date_format(incident, result, ops, v.column, steps)
            if spec["type"] in ("int", "float"):
                return self._numeric(incident, result, ops, v.column, spec["type"], steps)

        if "DATE_WINDOW" in codes:
            raise Escalate("dates parse but fall outside the expected window")

        if "ALLOWED_VALUES" in codes:
            v = next(x for x in errs if x.code == "ALLOWED_VALUES")
            allowed = {a.lower(): a for a in v.details["allowed"]}
            unexpected = list(v.details["unexpected"])
            if all(str(u).lower() in allowed for u in unexpected):
                target_upper = all(a == a.upper() for a in allowed.values())
                steps.append(f"'{v.column}' values {unexpected[:3]} are case variants of the allowed set")
                return Op("case", v.column, "upper" if target_upper else "lower")
            raise Escalate(f"'{v.column}' has genuinely new values {unexpected[:3]}: needs a business decision")

        if "DUPLICATE_KEY" in codes:
            v = next(x for x in errs if x.code == "DUPLICATE_KEY")
            if v.details.get("all_duplicates_are_exact_copies"):
                steps.append("all duplicate keys are byte-identical re-sends -> drop exact copies")
                return Op("dedupe_exact")
            raise Escalate("duplicate keys carry conflicting values: cannot know which record is true")

        if "DISTRIBUTION_SHIFT" in codes:
            v = next(x for x in errs if x.code == "DISTRIBUTION_SHIFT")
            ratio = v.details["today_median"] / v.details["baseline_median"]
            k = round(math.log10(ratio))
            residual = ratio / 10.0 ** k          # what is left after undoing the unit change
            if k != 0 and 0.85 <= residual <= 1.18:
                factor = f"{10.0 ** -k:g}"
                steps.append(f"median of '{v.column}' moved {ratio:.4g}x; 10^{k} explains it to within "
                             f"{abs(residual - 1):.0%} -> unit change, scale by {factor}")
                return Op("scale", v.column, factor)
            raise Escalate(f"'{v.column}' moved {ratio:.4g}x, which no power of 10 explains: not a unit change")

        raise Escalate(f"no safe playbook for {sorted(codes)}")

    def _match_column(self, incident, result, ops, missing: str, steps) -> Op:
        contract = incident.contract
        spec = contract.columns[missing]
        adapted = apply_ops(result.raw, ops)
        candidates = [c for c in adapted.columns if c not in contract.columns]
        scored = []
        for c in candidates:
            name_score = max(fuzz.ratio(_norm(c), _norm(missing)), fuzz.partial_ratio(_norm(c), _norm(missing)))
            col = adapted[c]
            if spec["type"] in ("int", "float"):
                parsed = pd.to_numeric(col.astype("string").str.replace(r"[,₹$€£ ]", "", regex=True), errors="coerce")
                compat = float(parsed.notna().mean())
            elif "allowed" in spec:
                compat = float(col.astype("string").str.upper().isin(spec["allowed"]).mean())
            else:
                compat = float(col.notna().mean())
            scored.append((0.6 * name_score / 100 + 0.4 * compat, name_score, compat, c))
        scored.sort(reverse=True)
        if not scored or scored[0][0] < 0.7:
            raise Escalate(f"no confident match for missing column '{missing}' among {candidates}")
        if len(scored) > 1 and scored[0][0] - scored[1][0] < 0.1:
            raise Escalate(f"ambiguous match for '{missing}': {scored[0][3]!r} vs {scored[1][3]!r}")
        best = scored[0]
        steps.append(f"'{missing}' missing; '{best[3]}' matches (name {best[1]:.0f}/100, values {best[2]:.0%})")
        return Op("rename", best[3], missing)

    def _date_format(self, incident, result, ops, column, steps) -> Op:
        spec = incident.contract.columns[column]
        lo_d, hi_d = spec.get("window_days", [-36500, 36500])
        lo = pd.Timestamp(incident.day + timedelta(days=lo_d))
        hi = pd.Timestamp(incident.day + timedelta(days=hi_d + 1))
        adapted = apply_ops(result.raw, ops)
        plausible = []
        for fmt in DATE_FORMATS:
            try:
                parsed = apply_ops(adapted[[column]], [Op("parse_datetime", column, fmt)])[column]
            except PatchError:
                continue
            ok = parsed.notna() & (parsed >= lo) & (parsed < hi)
            if adapted[column].notna().sum() and ok.sum() == adapted[column].notna().sum():
                plausible.append(fmt)
        if len(plausible) == 1:
            steps.append(f"'{column}' parses 100% inside its date window only with format {plausible[0]!r}")
            return Op("parse_datetime", column, plausible[0])
        if not plausible:
            raise Escalate(f"no known date format parses '{column}' into its expected window")
        raise Escalate(f"'{column}' is ambiguous between formats {plausible}")

    def _numeric(self, incident, result, ops, column, typ, steps) -> Op:
        adapted = apply_ops(result.raw, ops)
        values = adapted[column].dropna().astype(str)
        if typ == "int" and len(values) and values.str.match(ID_PATTERN).all():
            ref = incident.contract.columns[column].get("references")
            extracted = values.str.extract(ID_PATTERN, expand=False).astype("int64")
            if ref and ref.split(".")[0] in incident.references:
                known = set(incident.references[ref.split(".")[0]][ref.split(".")[1]].astype("int64"))
                hit = float(extracted.isin(known).mean())
                if hit < 0.99:
                    raise Escalate(f"digits extracted from '{column}' only match {hit:.0%} of known keys")
            steps.append(f"'{column}' values look like prefixed ids e.g. {values.iloc[0]!r} -> extract digits")
            return Op("regex_extract", column, ID_PATTERN.pattern)
        junk = set("".join(values)) - set("0123456789.-")
        if junk and junk <= STRIPPABLE:
            chars = "".join(sorted(junk))
            steps.append(f"'{column}' numbers carry formatting characters {sorted(junk)} -> strip them")
            return Op("clean_numeric", column, chars)
        raise Escalate(f"'{column}' contains non-numeric content {sorted(junk)[:5]} that is not formatting")
