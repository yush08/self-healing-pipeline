"""Chaos engineering for data: realistic ways upstream deliveries break in production.

Each scenario knows the *right* response. Some breakages are format drift a pipeline should
absorb on its own (heal). Others are real data problems where the only safe move is to stop and
page a human (escalate): auto-"fixing" those is how dashboards end up silently wrong."""
from __future__ import annotations

import csv
import io
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import numpy as np


@dataclass(frozen=True)
class Scenario:
    name: str
    source: str
    expected: str            # "heal" | "escalate" | "no_incident"
    description: str
    inject: Callable[[Path, np.random.Generator], None]
    rtol: float = 1e-9       # tolerance when comparing healed output to ground truth
    heldout: bool = False    # written AFTER the rule engine was frozen: no playbook was tuned for it


# -- file helpers ----------------------------------------------------------------------------
def _read_json(folder: Path, name: str) -> list[dict]:
    return json.loads((folder / name).read_text(encoding="utf-8"))


def _write_json(folder: Path, name: str, rows) -> None:
    (folder / name).write_text(json.dumps(rows, indent=1, ensure_ascii=False), encoding="utf-8")


def _read_csv(folder: Path) -> list[dict]:
    with open(folder / "customers.csv", newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def _write_csv(folder: Path, rows: list[dict], delimiter: str = ",") -> None:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=list(rows[0]), delimiter=delimiter)
    w.writeheader()
    w.writerows(rows)
    (folder / "customers.csv").write_text(buf.getvalue(), encoding="utf-8")


def _orders(fn):
    def inject(folder: Path, r: np.random.Generator) -> None:
        rows = _read_json(folder, "orders.json")
        _write_json(folder, "orders.json", fn(rows, r))
    return inject


def _customers(fn, delimiter: str = ","):
    def inject(folder: Path, r: np.random.Generator) -> None:
        _write_csv(folder, fn(_read_csv(folder), r), delimiter)
    return inject


def _rename(rows: list[dict], old: str, new: str) -> list[dict]:
    return [{(new if k == old else k): v for k, v in row.items()} for row in rows]


def _money(v: float, symbol: str = "") -> str:
    return f"{symbol}{v:,.2f}"


# -- breakages that a good pipeline should absorb -------------------------------------------
def _column_renamed(rows, r):
    new = ["order_amount", "amount_value", "total_amount"][r.integers(3)]
    return _rename(rows, "amount", new)


def _camel_case(rows, r):
    camel = {"customer_id": "customerId", "signup_date": "signupDate"}
    return [{camel.get(k, k): v for k, v in row.items()} for row in rows]


def _nested_payment(rows, r):
    out = []
    for row in rows:
        row = dict(row)
        row["payment"] = {"amount": row.pop("amount"), "currency": row.pop("currency")}
        out.append(row)
    return out


def _date_dmy(rows, r):
    fmt = ["%d/%m/%Y %H:%M:%S", "%d-%m-%Y %H:%M:%S"][r.integers(2)]
    return [{**row, "order_ts": datetime.fromisoformat(row["order_ts"]).strftime(fmt)} for row in rows]


def _date_epoch(rows, r):
    return [{**row, "order_ts": int(datetime.fromisoformat(row["order_ts"]).replace(tzinfo=timezone.utc).timestamp() * 1000)}
            for row in rows]


def _numeric_strings(rows, r):
    return [{**row, "amount": _money(row["amount"])} for row in rows]


def _currency_symbols(rows, r):
    sym = {"INR": "₹", "USD": "$", "EUR": "€"}
    return [{**row, "amount": _money(row["amount"], sym[row["currency"]])} for row in rows]


def _unit_paise(rows, r):
    # vendor silently switched to minor units (paise / cents) - nothing crashes, totals go 100x
    return [{**row, "amount": int(round(row["amount"] * 100))} for row in rows]


def _exact_duplicates(rows, r):
    idx = r.choice(len(rows), size=int(len(rows) * r.uniform(0.05, 0.15)), replace=False)
    dups = [dict(rows[i]) for i in idx]
    return rows + dups


def _enum_case(rows, r):
    return [{**row, "status": row["status"].lower()} for row in rows]


def _id_prefix(rows, r):
    prefix = ["CUST-", "C", "cust_"][r.integers(3)]
    return [{**row, "customer_id": f"{prefix}{row['customer_id']:06d}"} for row in rows]


def _extra_column(rows, r):
    return [{**row, "coupon_code": (f"SAVE{r.integers(5, 30)}" if r.random() < 0.2 else None)} for row in rows]


def _combo(rows, r):
    return _date_dmy(_rename(rows, "amount", "order_amount"), r)


def _drop_file(name: str):
    def inject(folder: Path, r: np.random.Generator) -> None:
        (folder / name).unlink()
    return inject


# -- real data problems: the right answer is to stop and escalate ---------------------------
def _null_flood(rows, r):
    return [{**row, "city": ("" if r.random() < 0.6 else row["city"])} for row in rows]


def _partial_delivery(rows, r):
    keep = r.uniform(0.2, 0.4)
    return [row for row in rows if r.random() < keep]


def _conflicting_duplicates(rows, r):
    idx = r.choice(len(rows), size=int(len(rows) * 0.05), replace=False)
    dups = [{**rows[i], "amount": round(rows[i]["amount"] * r.uniform(1.2, 3.0), 2)} for i in idx]
    return rows + dups


def _new_enum_value(rows, r):
    return [{**row, "status": ("PARTIALLY_REFUNDED" if r.random() < 0.05 else row["status"])} for row in rows]


def _negative_amounts(rows, r):
    return [{**row, "amount": (-row["amount"] if r.random() < 0.1 else row["amount"])} for row in rows]


SCENARIOS: list[Scenario] = [
    Scenario("column_renamed", "orders", "heal", "Vendor renamed `amount` without notice", _orders(_column_renamed)),
    Scenario("camel_case_columns", "customers", "heal", "CRM export switched to camelCase headers",
             _customers(_camel_case)),
    Scenario("nested_json", "orders", "heal", "API v2 nests amount/currency under `payment`", _orders(_nested_payment)),
    Scenario("date_format_dmy", "orders", "heal", "Timestamps now arrive as DD/MM/YYYY", _orders(_date_dmy)),
    Scenario("date_epoch_ms", "orders", "heal", "Timestamps now arrive as epoch milliseconds", _orders(_date_epoch)),
    Scenario("numeric_as_string", "orders", "heal", "Amounts arrive as formatted strings '1,234.50'",
             _orders(_numeric_strings)),
    Scenario("currency_symbols", "orders", "heal", "Amounts arrive with currency symbols '₹1,234.50'",
             _orders(_currency_symbols)),
    Scenario("unit_change_minor", "orders", "heal", "Amounts silently switched to paise/cents (x100)",
             _orders(_unit_paise)),
    Scenario("exact_duplicates", "orders", "heal", "Retry bug re-sent 5-15% of records verbatim",
             _orders(_exact_duplicates)),
    Scenario("delimiter_change", "customers", "heal", "CSV export switched to ';' delimiter",
             _customers(lambda rows, r: rows, delimiter=";")),
    Scenario("enum_case_change", "orders", "heal", "Status values arrive lowercase", _orders(_enum_case)),
    Scenario("id_prefix", "orders", "heal", "customer_id now prefixed like 'CUST-000123'", _orders(_id_prefix)),
    Scenario("fx_feed_outage", "fx_rates", "heal", "FX vendor missed today's delivery",
             _drop_file("fx_rates.json"), rtol=0.05),
    Scenario("combo_rename_and_dates", "orders", "heal", "Two breakages at once: rename + date format",
             _orders(_combo)),
    Scenario("extra_column", "orders", "no_incident", "Vendor added a harmless new field", _orders(_extra_column)),
    Scenario("null_flood", "customers", "escalate", "60% of customer cities went missing upstream",
             _customers(_null_flood)),
    Scenario("partial_delivery", "orders", "escalate", "Only 20-40% of today's orders arrived",
             _orders(_partial_delivery)),
    Scenario("conflicting_duplicates", "orders", "escalate", "Same order_id with different amounts",
             _orders(_conflicting_duplicates)),
    Scenario("new_status_value", "orders", "escalate", "Unknown status 'PARTIALLY_REFUNDED' appeared",
             _orders(_new_enum_value)),
    Scenario("negative_amounts", "orders", "escalate", "10% of amounts arrive negative",
             _orders(_negative_amounts)),
    Scenario("orders_outage", "orders", "escalate", "Orders API delivered nothing today",
             _drop_file("orders.json")),
]


# -- held-out set ----------------------------------------------------------------------------
# These were added after the rule engine's playbooks were frozen, to measure generalisation
# honestly. Rule scores on the set above are by construction; these are the real test.
def _synonym_rename(rows, r):
    return _rename(rows, "amount", ["gmv", "price", "value"][r.integers(3)])


def _european_decimals(rows, r):
    def fmt(v: float) -> str:
        return f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return [{**row, "amount": fmt(row["amount"])} for row in rows]


def _preamble(folder: Path, r: np.random.Generator) -> None:
    path = folder / "customers.csv"
    path.write_text("# CRM export generated automatically - do not edit\n" + path.read_text(encoding="utf-8"), encoding="utf-8")


def _uppercase_headers(rows, r):
    return [{k.upper(): v for k, v in row.items()} for row in rows]


def _stale_resend(folder: Path, r: np.random.Generator) -> None:
    from datetime import date, timedelta
    day = date.fromisoformat(folder.name) - timedelta(days=1)
    prev = folder.parent / day.isoformat() / "orders.json"
    (folder / "orders.json").write_text(prev.read_text(encoding="utf-8"), encoding="utf-8")


def _fx_inverted(folder: Path, r: np.random.Generator) -> None:
    rows = _read_json(folder, "fx_rates.json")
    _write_json(folder, "fx_rates.json", [{**row, "rate_to_inr": round(1 / row["rate_to_inr"], 8)} for row in rows])


def _customer_id_offset(rows, r):
    return [{**row, "customer_id": row["customer_id"] + 100000} for row in rows]


SCENARIOS += [
    Scenario("synonym_rename", "orders", "heal", "`amount` renamed to a synonym (gmv/price/value)",
             _orders(_synonym_rename), heldout=True),
    Scenario("european_decimals", "orders", "heal", "Amounts arrive as '1.234,50' (EU locale)",
             _orders(_european_decimals), heldout=True),
    Scenario("csv_preamble", "customers", "heal", "Export gained a comment line above the header",
             _preamble, heldout=True),
    Scenario("uppercase_headers", "customers", "heal", "All CSV headers switched to UPPER_CASE",
             _customers(_uppercase_headers), heldout=True),
    Scenario("stale_resend", "orders", "escalate", "Vendor re-sent yesterday's file as today's",
             _stale_resend, heldout=True),
    Scenario("fx_inverted", "fx_rates", "escalate", "FX quoted the other way round (USD per INR)",
             _fx_inverted, heldout=True),
    Scenario("customer_id_offset", "orders", "escalate", "customer_ids shifted by 100000 (bad join key)",
             _orders(_customer_id_offset), heldout=True),
]

BY_NAME = {s.name: s for s in SCENARIOS}
