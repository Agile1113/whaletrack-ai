#!/usr/bin/env python3
"""One-time correction of the bundled Q3 snapshot's 13F value units."""

from __future__ import annotations

import json
import os
import shutil
import sqlite3
import sys
import tempfile
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.update_13f import (
    METHOD,
    classify_value_units,
    is_thousand_unit_value,
    map_ticker,
    normalize_company,
)


DATA_PATH = ROOT / "data13f.json"
FUNDS_PATH = ROOT / "funds.json"
DATABASE_PATH = ROOT / "assets" / "whaletrack.db"
REFERENCE_PATH = ROOT / "value_reference_prices.json"
ALGORITHM_VERSION = "period-close-value-unit-v1"
VALUE_SCALE = 1000
VALUE_LIST_FIELDS = (
    "topHolders",
    "buyers",
    "sellers",
    "new",
    "increased",
    "reduced",
    "closed",
    "largestChanges",
)


def atomic_json(path: Path, payload: Any) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    )
    os.replace(temporary, path)


def ticker_name_index(universe: list[dict[str, str]]) -> dict[str, list[dict[str, str]]]:
    by_name: dict[str, list[dict[str, str]]] = defaultdict(list)
    for company in universe:
        key = normalize_company(company.get("name", ""))
        by_name[key].append(company)
        base = key.rsplit(" CLASS ", 1)[0] if " CLASS " in key else key
        if base != key:
            by_name[base].append(company)
    return by_name


def scaled_integer(value: Any, factor: int) -> int | float:
    result = float(value) * factor
    return int(round(result)) if result.is_integer() else result


def main() -> None:
    data = json.loads(DATA_PATH.read_text())
    funds_payload = json.loads(FUNDS_PATH.read_text())
    coverage = data["coverage"]
    existing_audit = coverage.get("valueNormalization")
    if existing_audit and existing_audit.get("algorithmVersion") == ALGORITHM_VERSION:
        reference = json.loads(REFERENCE_PATH.read_text())
        prices = {
            ticker: float(value)
            for ticker, value in reference.get("prices", {}).items()
            if value is not None and float(value) > 0
        }
        connection = sqlite3.connect(DATABASE_PATH)
        try:
            stock_positions: dict[str, dict[str, list[float]]] = defaultdict(dict)
            for ticker, cik, shares, value in connection.execute(
                "SELECT ticker, cik, shares, value FROM stock_holders"
            ):
                stock_positions[ticker][cik] = [float(shares), float(value)]
            current_unit_classes = classify_value_units(stock_positions, prices)
            status_counts: dict[str, int] = defaultdict(int)
            for fund in funds_payload["funds"]:
                unit = current_unit_classes.get(str(fund["cik"]))
                status = (
                    "checked_usd"
                    if unit in {"usd", "thousands"}
                    else "unverified"
                )
                fund["valueUnitStatus"] = status
                status_counts[status] += 1
            existing_audit["fundValueStatusCounts"] = dict(status_counts)
            coverage["valueNormalization"] = existing_audit
            data["methodology"] = METHOD
            coverage["methodology"] = METHOD
            funds_payload["coverage"] = coverage
            connection.execute(
                "UPDATE meta SET value = ? WHERE key = 'methodology'",
                (json.dumps(METHOD),),
            )
            connection.execute(
                "INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)",
                ("valueNormalization", json.dumps(existing_audit, separators=(",", ":"))),
            )
            connection.commit()
        finally:
            connection.close()
        if any(
            data.get("methodology") != METHOD
            or coverage.get("methodology") != METHOD
            or "valueUnitStatus" not in fund
            for fund in funds_payload["funds"]
        ):
            raise RuntimeError("Internal error while updating unit status metadata.")
        atomic_json(DATA_PATH, data)
        atomic_json(FUNDS_PATH, funds_payload)
        print("Updated fund value-unit status; normalized values were not reapplied.")
        return

    reference = json.loads(REFERENCE_PATH.read_text())
    if reference.get("date") != "2026-09-30":
        raise RuntimeError("The Q3 value audit requires September 30, 2026 closes.")
    prices = {
        ticker: float(value)
        for ticker, value in reference.get("prices", {}).items()
        if value is not None and float(value) > 0
    }
    if len(prices) < 450:
        raise RuntimeError(f"Only {len(prices)} period-close prices are available.")

    connection = sqlite3.connect(DATABASE_PATH)
    try:
        holders = list(
            connection.execute(
                "SELECT ticker, cik, shares, value FROM stock_holders"
            )
        )
        database_meta = dict(connection.execute("SELECT key, value FROM meta"))
        if json.loads(database_meta["datasetId"]) != data["datasetId"]:
            raise RuntimeError("SQLite and JSON dataset IDs do not match.")

        stock_positions: dict[str, dict[str, list[float]]] = defaultdict(dict)
        for ticker, cik, shares, value in holders:
            stock_positions[ticker][cik] = [float(shares), float(value)]
        unit_classes = classify_value_units(stock_positions, prices)
        thousand_ciks = {
            cik for cik, unit in unit_classes.items() if unit == "thousands"
        }
        mixed_pairs = {
            (ticker, cik)
            for ticker, cik, shares, value in holders
            if cik not in thousand_ciks
            and is_thousand_unit_value(value, shares, prices.get(ticker))
        }

        corrected_holder_rows = sum(
            1
            for ticker, cik, _shares, value in holders
            if value > 0 and (cik in thousand_ciks or (ticker, cik) in mixed_pairs)
        )
        holder_value_by_pair = {
            (ticker, cik): int(value)
            for ticker, cik, _shares, value in holders
        }
        mixed_value_deltas = {
            (ticker, cik): value * (VALUE_SCALE - 1)
            for (ticker, cik), value in holder_value_by_pair.items()
            if (ticker, cik) in mixed_pairs and value > 0
        }
        change_rows = list(
            connection.execute(
                "SELECT ticker, cik, value FROM position_changes WHERE value > 0"
            )
        )
        corrected_change_rows = sum(
            1
            for ticker, cik, _value in change_rows
            if cik in thousand_ciks or (ticker, cik) in mixed_pairs
        )

        class_row_counts: dict[str, int] = defaultdict(int)
        for _ticker, cik, _shares, _value in holders:
            class_row_counts[unit_classes.get(cik, "no_reference")] += 1

        data_id = f"{data['datasetId']}-usd-v1"
        audit = {
            "algorithmVersion": ALGORITHM_VERSION,
            "targetUnit": "USD",
            "referenceDate": reference["date"],
            "referenceSource": reference["source"],
            "referenceTickerCount": len(prices),
            "filerClasses": {
                unit: sum(1 for value in unit_classes.values() if value == unit)
                for unit in (
                    "thousands",
                    "usd",
                    "mixed_or_unverified",
                    "high_outlier",
                )
            },
            "trackedPositionRowsByClass": dict(class_row_counts),
            "correctedFilerCount": len(thousand_ciks),
            "correctedMixedFilerCount": len({cik for _, cik in mixed_pairs}),
            "correctedHolderRows": corrected_holder_rows,
            "correctedPositionChangeRows": corrected_change_rows,
            "correctedFundTotals": 0,
            "ambiguousRowsLeftUnchanged": class_row_counts.get(
                "mixed_or_unverified", 0
            )
            + class_row_counts.get("high_outlier", 0)
            - len(mixed_pairs),
            "note": (
                "A thousand-unit correction requires a consistent filer pattern "
                "or a row-level implied-price ratio of 0.0005 to 0.0015. Other "
                "price outliers remain unchanged."
            ),
        }

        for ticker, stock in data["stocks"].items():
            for field in VALUE_LIST_FIELDS:
                for holding in stock.get(field, []):
                    cik = str(holding.get("cik", ""))
                    if (
                        holding.get("value") is not None
                        and (cik in thousand_ciks or (ticker, cik) in mixed_pairs)
                    ):
                        holding["value"] = scaled_integer(holding["value"], VALUE_SCALE)

        changed_top_rows = 0
        funds = funds_payload["funds"]
        corrected_fund_ciks = thousand_ciks | {cik for _, cik in mixed_pairs}
        audit["correctedFundTotals"] = sum(
            1 for fund in funds if str(fund["cik"]) in corrected_fund_ciks
        )
        by_name = ticker_name_index(data["universe"])
        for fund in funds:
            cik = str(fund["cik"])
            if cik in thousand_ciks:
                fund["filteredValue"] = scaled_integer(fund["filteredValue"], VALUE_SCALE)
                for holding in fund.get("top", []):
                    if holding.get("value") is not None:
                        holding["value"] = scaled_integer(holding["value"], VALUE_SCALE)
                        changed_top_rows += 1
                continue

            fund["filteredValue"] = int(fund.get("filteredValue", 0)) + sum(
                delta for (ticker, row_cik), delta in mixed_value_deltas.items()
                if row_cik == cik
            )
            for holding in fund.get("top", []):
                ticker = map_ticker(holding.get("issuer", ""), "", by_name)
                if (
                    ticker
                    and (ticker, cik) in mixed_pairs
                    and is_thousand_unit_value(
                        holding.get("value", 0),
                        holding.get("shares", 0),
                        prices.get(ticker),
                    )
                ):
                    holding["value"] = scaled_integer(holding["value"], VALUE_SCALE)
                    changed_top_rows += 1

        audit["correctedFundTopRows"] = changed_top_rows
        data["datasetId"] = data_id
        data["methodology"] = METHOD
        coverage["datasetId"] = data_id
        coverage["methodology"] = METHOD
        coverage["valueNormalization"] = audit
        funds_payload["coverage"] = coverage

        temp_handle, temp_name = tempfile.mkstemp(
            prefix="whaletrack-values-", suffix=".db", dir=DATABASE_PATH.parent
        )
        os.close(temp_handle)
        try:
            shutil.copyfile(DATABASE_PATH, temp_name)
            staged = sqlite3.connect(temp_name)
            try:
                staged.execute("PRAGMA journal_mode=DELETE")
                for cik in thousand_ciks:
                    staged.execute(
                        "UPDATE stock_holders SET value = value * ? WHERE cik = ?",
                        (VALUE_SCALE, cik),
                    )
                    staged.execute(
                        "UPDATE position_changes SET value = value * ? "
                        "WHERE cik = ? AND value > 0",
                        (VALUE_SCALE, cik),
                    )
                for ticker, cik in mixed_pairs:
                    if cik in thousand_ciks:
                        continue
                    staged.execute(
                        "UPDATE stock_holders SET value = value * ? "
                        "WHERE ticker = ? AND cik = ?",
                        (VALUE_SCALE, ticker, cik),
                    )
                    staged.execute(
                        "UPDATE position_changes SET value = value * ? "
                        "WHERE ticker = ? AND cik = ? AND value > 0",
                        (VALUE_SCALE, ticker, cik),
                    )
                staged.execute(
                    "UPDATE meta SET value = ? WHERE key = 'datasetId'",
                    (json.dumps(data_id),),
                )
                staged.execute(
                    "UPDATE meta SET value = ? WHERE key = 'methodology'",
                    (json.dumps(METHOD),),
                )
                staged.execute(
                    "INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)",
                    ("valueNormalization", json.dumps(audit, separators=(",", ":"))),
                )
                staged.commit()
                staged.execute("PRAGMA page_size=8192")
                staged.execute("VACUUM")
                integrity = staged.execute("PRAGMA integrity_check").fetchone()[0]
                if integrity != "ok":
                    raise RuntimeError(f"Corrected SQLite integrity check failed: {integrity}")
            finally:
                staged.close()
            os.replace(temp_name, DATABASE_PATH)
        except Exception:
            if os.path.exists(temp_name):
                os.unlink(temp_name)
            raise
    finally:
        connection.close()

    atomic_json(DATA_PATH, data)
    atomic_json(FUNDS_PATH, funds_payload)
    print(json.dumps(audit, indent=2))
    print(f"Corrected AMZN holdings in {DATA_PATH.name} and {DATABASE_PATH.name}.")
    print(f"SQLite size: {DATABASE_PATH.stat().st_size:,} bytes.")


if __name__ == "__main__":
    main()
