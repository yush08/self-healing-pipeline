"""Deterministic simulator for three upstream "vendors": orders API, customer master, FX feed.

Every value is a pure function of (seed, day), so a clean copy of any day can be regenerated
later and used as ground truth when scoring how well a healer repaired a broken delivery.
"""
from __future__ import annotations

import csv
import hashlib
import json
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np

START = date(2026, 11, 1)
BASE_CUSTOMERS = 300
NEW_CUSTOMERS_PER_DAY = 4
ORDERS_PER_DAY = 500

FIRST = ["Aarav", "Diya", "Kabir", "Meera", "Rohan", "Isha", "Arjun", "Sara", "Vihaan", "Anaya",
         "Liam", "Emma", "Noah", "Olivia", "Ravi", "Priya", "Neha", "Karan", "Zoya", "Dev"]
LAST = ["Sharma", "Verma", "Iyer", "Khan", "Patel", "Reddy", "Gupta", "Singh", "Das", "Nair",
        "Smith", "Brown", "Mehta", "Joshi", "Bose", "Rao", "Kapoor", "Malhotra", "Sen", "Ghosh"]
CITIES = ["Mumbai", "Delhi", "Bengaluru", "Hyderabad", "Chennai", "Pune", "Kolkata", "Jaipur",
          "Ahmedabad", "Lucknow"]
SEGMENTS = ["CONSUMER", "SMB", "ENTERPRISE"]
CURRENCIES = {"INR": (0.80, 1500.0), "USD": (0.15, 25.0), "EUR": (0.05, 22.0)}  # share, median amount
STATUSES = (["COMPLETED", "CANCELLED", "REFUNDED"], [0.88, 0.08, 0.04])


def rng(seed: int, *salt: object) -> np.random.Generator:
    digest = hashlib.sha256(f"{seed}|{'|'.join(map(str, salt))}".encode()).digest()
    return np.random.default_rng(int.from_bytes(digest[:8], "little"))


def day_index(day: date) -> int:
    return (day - START).days


def n_customers(day: date) -> int:
    return BASE_CUSTOMERS + NEW_CUSTOMERS_PER_DAY * max(day_index(day), 0)


def customers(seed: int, day: date) -> list[dict]:
    rows = []
    for cid in range(1, n_customers(day) + 1):
        r = rng(seed, "customer", cid)
        if cid <= BASE_CUSTOMERS:
            signup = START - timedelta(days=int(r.integers(30, 1500)))
        else:
            signup = START + timedelta(days=(cid - BASE_CUSTOMERS - 1) // NEW_CUSTOMERS_PER_DAY + 1)
        rows.append({
            "customer_id": cid,
            "name": f"{FIRST[r.integers(len(FIRST))]} {LAST[r.integers(len(LAST))]}",
            "city": CITIES[r.integers(len(CITIES))],
            "signup_date": signup.isoformat(),
            "segment": SEGMENTS[r.choice(3, p=[0.7, 0.22, 0.08])],
        })
    return rows


def fx_rates(seed: int, day: date) -> list[dict]:
    walk = rng(seed, "fx").normal(0, 0.004, size=(400, 2)).cumsum(axis=0)
    i = max(day_index(day), 0)
    usd, eur = 83.2 * np.exp(walk[i, 0]), 90.1 * np.exp(walk[i, 1])
    return [
        {"date": day.isoformat(), "currency": "INR", "rate_to_inr": 1.0},
        {"date": day.isoformat(), "currency": "USD", "rate_to_inr": round(float(usd), 4)},
        {"date": day.isoformat(), "currency": "EUR", "rate_to_inr": round(float(eur), 4)},
    ]


def orders(seed: int, day: date) -> list[dict]:
    r = rng(seed, "orders", day.isoformat())
    n = int(r.poisson(ORDERS_PER_DAY))
    cur_names = list(CURRENCIES)
    shares = [CURRENCIES[c][0] for c in cur_names]
    midnight = datetime.combine(day, datetime.min.time())
    rows = []
    for i in range(n):
        cur = cur_names[r.choice(3, p=shares)]
        rows.append({
            "order_id": f"ORD-{day_index(day):03d}{i:05d}",
            "customer_id": int(r.integers(1, n_customers(day) + 1)),
            "order_ts": (midnight + timedelta(seconds=int(r.integers(0, 86400)))).isoformat(),
            "amount": round(float(CURRENCIES[cur][1] * r.lognormal(0, 0.6)), 2),
            "currency": cur,
            "status": STATUSES[0][r.choice(3, p=STATUSES[1])],
        })
    return rows


def write_landing(landing_root: Path, seed: int, day: date) -> Path:
    """Write one day's deliveries exactly as the vendors would send them."""
    folder = landing_root / day.isoformat()
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "orders.json").write_text(json.dumps(orders(seed, day), indent=1), encoding="utf-8")
    (folder / "fx_rates.json").write_text(json.dumps(fx_rates(seed, day), indent=1), encoding="utf-8")
    cust = customers(seed, day)
    with open(folder / "customers.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(cust[0]))
        w.writeheader()
        w.writerows(cust)
    return folder
