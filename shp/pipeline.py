"""The pipeline: extract -> adapt (patches) -> validate (contracts) -> heal on failure -> load.

A day is loaded atomically: if any source is still broken after healing, nothing for that day
reaches the warehouse (it is quarantined), so a bad delivery can never half-load."""
from __future__ import annotations

import json
import pickle
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import TYPE_CHECKING

import duckdb
import pandas as pd
import yaml

from .adapter import Op, PatchError, apply_ops, reader_options
from .contracts import SOURCES, Contract, Violation, errors_only, validate

if TYPE_CHECKING:
    from .healer.base import Decision, Healer


class SourceMissing(Exception):
    pass


class Workspace:
    """Everything one pipeline deployment owns: landing zone, warehouse, learned patches, state."""

    def __init__(self, root: Path, contracts: dict[str, Contract] | None = None):
        self.root = Path(root)
        self.landing = self.root / "landing"
        self.state = self.root / "state"
        self.patches = self.root / "patches"
        self.incidents = self.root / "incidents"
        self.db_path = self.root / "warehouse.duckdb"
        for p in (self.landing, self.state, self.patches, self.incidents):
            p.mkdir(parents=True, exist_ok=True)
        self.contracts = contracts if contracts is not None else {s: Contract.load(s) for s in SOURCES}

    # -- patches -------------------------------------------------------------------------
    def load_patch(self, source: str) -> list[Op]:
        path = self.patches / f"{source}.yaml"
        if not path.exists():
            return []
        return [Op.parse(o) for o in (yaml.safe_load(path.read_text(encoding="utf-8")) or {}).get("ops", [])]

    def save_patch(self, source: str, ops: list[Op], note: str) -> Path:
        path = self.patches / f"{source}.yaml"
        path.write_text(yaml.safe_dump(
            {"source": source, "note": note, "ops": [o.as_dict() for o in ops]}, sort_keys=False),
            encoding="utf-8")
        return path

    # -- state -----------------------------------------------------------------------------
    def history(self, source: str) -> list[dict]:
        path = self.state / f"{source}.history.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []

    def last_good(self, source: str) -> tuple[pd.DataFrame, str] | None:
        path = self.state / f"{source}.last_good.pkl"
        if not path.exists():
            return None
        with open(path, "rb") as f:
            return pickle.load(f)

    def record_success(self, source: str, day: date, typed: pd.DataFrame, raw_rows: int, fresh: bool) -> None:
        if not fresh:   # a fallback snapshot must not become tomorrow's baseline
            return
        hist = self.history(source)
        contract = self.contracts[source]
        medians = {c: float(typed[c].median()) for c in contract.distribution if c in typed}
        hist = [h for h in hist if h["day"] != day.isoformat()]
        hist.append({"day": day.isoformat(), "rows": raw_rows, "medians": medians})
        (self.state / f"{source}.history.json").write_text(json.dumps(hist[-30:], indent=1), encoding="utf-8")
        with open(self.state / f"{source}.last_good.pkl", "wb") as f:
            pickle.dump((typed, day.isoformat()), f)

    def file_for(self, source: str, day: date) -> Path:
        ext = self.contracts[source].format
        return self.landing / day.isoformat() / f"{source}.{ext}"


def extract(ws: Workspace, source: str, day: date, opts: dict | None = None) -> pd.DataFrame:
    opts = opts or {}
    path = ws.file_for(source, day)
    if not path.exists():
        raise SourceMissing(f"{path.name} was not delivered for {day}")
    if ws.contracts[source].format == "csv":
        return pd.read_csv(path, dtype=str, sep=opts.get("delimiter", ","), keep_default_na=False,
                           na_values=[""], engine="python", skiprows=opts.get("skip_rows", 0),
                           encoding="utf-8")
    text = path.read_text(encoding="utf-8")
    if opts.get("skip_rows"):
        text = "\n".join(text.splitlines()[opts["skip_rows"]:])
    records = json.loads(text)
    if isinstance(records, dict):
        records = records.get("data", records.get("records", [records]))
    return pd.json_normalize(records)


@dataclass
class SourceResult:
    source: str
    ops: list[Op]
    typed: pd.DataFrame | None
    violations: list[Violation]
    raw: pd.DataFrame | None = None
    raw_rows: int = 0
    fresh: bool = True              # False when served from the last good snapshot
    note: str = ""

    @property
    def ok(self) -> bool:
        return self.typed is not None and not errors_only(self.violations)


def process_source(ws: Workspace, source: str, day: date, ops: list[Op] | None = None,
                   references: dict[str, pd.DataFrame] | None = None) -> SourceResult:
    ops = ws.load_patch(source) if ops is None else ops
    contract = ws.contracts[source]
    try:
        opts = reader_options(ops)
    except PatchError as exc:
        return SourceResult(source, ops, None, [Violation("PATCH_FAILED", None, str(exc))])
    if opts.get("fallback_last_good"):
        snap = ws.last_good(source)
        if snap is None:
            return SourceResult(source, ops, None, [Violation("SOURCE_MISSING", None, "no last good snapshot")])
        typed, snap_day = snap
        age = (day - date.fromisoformat(snap_day)).days
        return SourceResult(source, ops, typed.copy(), [], raw_rows=len(typed), fresh=False,
                            note=f"served last good snapshot from {snap_day} ({age} days old)")
    try:
        raw = extract(ws, source, day, opts)
    except SourceMissing as exc:
        return SourceResult(source, ops, None, [Violation("SOURCE_MISSING", None, str(exc),
                                                          details={"source_kind": contract.kind})])
    except Exception as exc:  # unparseable file
        return SourceResult(source, ops, None, [Violation("UNREADABLE", None, f"{type(exc).__name__}: {exc}")])
    try:
        adapted = apply_ops(raw, ops)
    except PatchError as exc:
        return SourceResult(source, ops, None, [Violation("PATCH_FAILED", None, str(exc))], raw=raw,
                            raw_rows=len(raw))
    typed, violations = validate(adapted, contract, day, ws.history(source), references)
    violations += _freshness(ws, contract, typed)
    return SourceResult(source, ops, typed, violations, raw=raw, raw_rows=len(raw))


def _freshness(ws: Workspace, contract: Contract, typed: pd.DataFrame | None) -> list[Violation]:
    """Transactional feeds must be new records: a re-sent old file passes every other check."""
    if contract.kind != "transactional" or typed is None or not len(typed):
        return []
    snap = ws.last_good(contract.source)
    if snap is None:
        return []
    pk = contract.primary_key
    seen = set(map(tuple, snap[0][pk].astype(str).values))
    overlap = float(pd.Series([tuple(r) in seen for r in typed[pk].astype(str).values]).mean())
    if overlap > 0.05:
        return [Violation("STALE_DELIVERY", ",".join(pk),
                          f"{overlap:.0%} of today's {pk} were already loaded on {snap[1]}",
                          details={"overlap": round(overlap, 4), "previous_day": snap[1]})]
    return []


@dataclass
class Incident:
    """Everything a healer gets to look at when a source fails."""
    ws: Workspace
    source: str
    day: date
    result: SourceResult
    references: dict[str, pd.DataFrame]

    @property
    def contract(self) -> Contract:
        return self.ws.contracts[self.source]

    def dry_run(self, ops: list[Op]) -> SourceResult:
        return process_source(self.ws, self.source, self.day, ops, self.references)


@dataclass
class DayResult:
    day: date
    loaded: bool
    sources: dict[str, SourceResult] = field(default_factory=dict)
    decisions: dict[str, "Decision"] = field(default_factory=dict)
    held_by: list[str] = field(default_factory=list)


def run_day(ws: Workspace, day: date, healer: "Healer | None" = None) -> DayResult:
    from .healer.gate import verify  # local import: healer depends on pipeline
    from .report import write_incident

    result = DayResult(day, loaded=False)
    references: dict[str, pd.DataFrame] = {}
    for source in SOURCES:
        res = process_source(ws, source, day, references=references)
        if not res.ok and healer is not None:
            incident = Incident(ws, source, day, res, references)
            decision = healer.heal(incident)
            if decision.action == "heal":
                if healer.trusted:   # the naive baseline skips every safety check
                    res = decision.forced_result or incident.dry_run(decision.ops)
                    if res.typed is not None:
                        res.violations = []
                else:
                    gate = verify(incident, decision.ops)
                    if gate.passed:
                        res = gate.result
                        ws.save_patch(source, decision.ops, decision.root_cause)
                    else:
                        decision.action = "escalate"
                        decision.gate_failures = gate.reasons
            result.decisions[source] = decision
            write_incident(ws, incident, decision)
        result.sources[source] = res
        if res.ok:
            references[source] = res.typed
        else:
            result.held_by.append(source)

    if not result.held_by:
        load(ws, day, {s: r.typed for s, r in result.sources.items()})
        for s, r in result.sources.items():
            ws.record_success(s, day, r.typed, r.raw_rows, r.fresh)
        result.loaded = True
    return result


DDL = """
CREATE TABLE IF NOT EXISTS dim_customer (customer_id BIGINT PRIMARY KEY, name VARCHAR, city VARCHAR,
    signup_date DATE, segment VARCHAR);
CREATE TABLE IF NOT EXISTS dim_date (date_key DATE PRIMARY KEY, year INT, month INT, day INT, weekday VARCHAR);
CREATE TABLE IF NOT EXISTS dim_currency (currency VARCHAR PRIMARY KEY);
CREATE TABLE IF NOT EXISTS fact_orders (order_id VARCHAR, load_day DATE, order_date DATE, customer_id BIGINT,
    currency VARCHAR, amount DOUBLE, fx_rate DOUBLE, amount_inr DOUBLE, status VARCHAR);
"""


def load(ws: Workspace, day: date, frames: dict[str, pd.DataFrame]) -> None:
    orders = frames["orders"].copy()
    fx = frames["fx_rates"][["currency", "rate_to_inr"]]
    orders = orders.merge(fx, on="currency", how="left")
    orders["order_date"] = orders["order_ts"].dt.date
    orders["amount_inr"] = (orders["amount"] * orders["rate_to_inr"]).round(2)
    orders["load_day"] = day
    fact = orders[["order_id", "load_day", "order_date", "customer_id", "currency", "amount",
                   "rate_to_inr", "amount_inr", "status"]].rename(columns={"rate_to_inr": "fx_rate"})
    fact["customer_id"] = fact["customer_id"].astype("int64")
    cust = frames["customers"].copy()
    cust["customer_id"] = cust["customer_id"].astype("int64")
    cust["signup_date"] = cust["signup_date"].dt.date
    dates = pd.DataFrame({"date_key": sorted(set(fact["order_date"]))})
    dates["year"] = [d.year for d in dates.date_key]
    dates["month"] = [d.month for d in dates.date_key]
    dates["day"] = [d.day for d in dates.date_key]
    dates["weekday"] = [d.strftime("%A") for d in dates.date_key]

    con = duckdb.connect(str(ws.db_path))
    try:
        con.execute(DDL)
        con.execute("BEGIN")
        con.register("cust_df", cust)
        con.execute("DELETE FROM dim_customer")       # SCD1: the master is a full snapshot
        con.execute("INSERT INTO dim_customer SELECT customer_id, name, city, signup_date, segment FROM cust_df")
        con.register("date_df", dates)
        con.execute("INSERT OR IGNORE INTO dim_date SELECT * FROM date_df")
        con.register("fx_df", fx)
        con.execute("INSERT OR IGNORE INTO dim_currency SELECT DISTINCT currency FROM fx_df")
        con.execute("DELETE FROM fact_orders WHERE load_day = ?", [day])
        con.register("fact_df", fact)
        con.execute("INSERT INTO fact_orders SELECT * FROM fact_df")
        con.execute("COMMIT")
    finally:
        con.close()


def snapshot(ws: Workspace, day: date) -> pd.DataFrame:
    """What an analyst would see for one day: facts joined to the customer dimension."""
    if not ws.db_path.exists():
        return pd.DataFrame()
    con = duckdb.connect(str(ws.db_path), read_only=True)
    try:
        return con.execute("""
            SELECT f.order_id, f.order_date, f.customer_id, c.city, c.segment, f.currency,
                   f.amount_inr, f.status
            FROM fact_orders f LEFT JOIN dim_customer c USING (customer_id)
            WHERE f.load_day = ? ORDER BY f.order_id""", [day]).df()
    finally:
        con.close()
