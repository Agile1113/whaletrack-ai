#!/usr/bin/env python3
"""Refresh daily completed closes for every ticker in the local universe."""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, time as clock_time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo


ROOT = Path(__file__).resolve().parents[1]
PRICE_URL = "https://query1.finance.yahoo.com/v8/finance/chart/"
SOURCE = "Yahoo Finance chart API"
NEW_YORK = ZoneInfo("America/New_York")
KOREA = ZoneInfo("Asia/Seoul")
HEADERS = {
    "User-Agent": "Mozilla/5.0 WhaleTrackAI/1.0 research",
    "Accept": "application/json",
}


def yahoo_symbol(ticker: str) -> str:
    return ticker.replace(".", "-").replace("^", "%5E")


def completed_closes(ticker: str, now: datetime) -> list[dict[str, float | str]]:
    start = int((now - timedelta(days=14)).timestamp())
    end = int((now + timedelta(days=1)).timestamp())
    params = urllib.parse.urlencode(
        {"period1": start, "period2": end, "interval": "1d", "events": "history"}
    )
    url = f"{PRICE_URL}{yahoo_symbol(ticker)}?{params}"
    last_error: Exception | None = None
    for attempt in range(5):
        try:
            request = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(request, timeout=30) as response:
                chart = json.loads(response.read().decode("utf-8"))
            result = (chart.get("chart", {}).get("result") or [None])[0]
            if result is None:
                error = chart.get("chart", {}).get("error") or {}
                raise RuntimeError(error.get("description") or "Yahoo returned no chart data")
            timestamps = result.get("timestamp") or []
            quote = (result.get("indicators", {}).get("quote") or [{}])[0]
            closes = quote.get("close") or []
            current_ny = now.astimezone(NEW_YORK)
            current_ny_time = current_ny.replace(tzinfo=None).time()
            rows = []
            for stamp, close in zip(timestamps, closes):
                if close is None:
                    continue
                market_date = datetime.fromtimestamp(stamp, timezone.utc).astimezone(NEW_YORK).date()
                if market_date > current_ny.date():
                    continue
                if market_date == current_ny.date() and current_ny_time < clock_time(16, 30):
                    continue
                rows.append({"date": market_date.isoformat(), "close": float(close)})
            return rows
        except urllib.error.HTTPError as error:
            last_error = error
            if error.code not in {429, 500, 502, 503, 504} or attempt == 4:
                break
        except (TimeoutError, urllib.error.URLError, json.JSONDecodeError, RuntimeError) as error:
            last_error = error
            if attempt == 4:
                break
        time.sleep(min(2**attempt, 12))
    raise RuntimeError(f"{ticker}: {last_error}")


def atomic_write(path: Path, value: dict) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, separators=(",", ":"), ensure_ascii=False))
    os.replace(temporary, path)


def main() -> None:
    data_path = ROOT / "data13f.json"
    prices_path = ROOT / "prices.json"
    if not data_path.exists():
        raise RuntimeError("Run scripts/update_13f.py first to create the ticker universe.")
    data = json.loads(data_path.read_text())
    universe = data.get("universe", [])
    if not universe:
        raise RuntimeError("data13f.json has no searchable ticker universe.")
    previous: dict = {}
    if prices_path.exists():
        previous = json.loads(prices_path.read_text())

    now = datetime.now(timezone.utc)
    updated_at = now.astimezone(KOREA).isoformat(timespec="seconds")
    output: dict = {}
    errors: list[str] = []
    for index, company in enumerate(universe, 1):
        ticker = company["ticker"]
        try:
            rows = completed_closes(ticker, now)
            if not rows:
                raise RuntimeError("Yahoo returned no completed daily close in the last 14 days")
            latest = max(rows, key=lambda row: row["date"])
            output[ticker] = {
                **latest,
                "source": SOURCE,
                "status": "available",
            }
        except Exception as error:
            errors.append(f"{ticker}: {error}")
            old = previous.get(ticker)
            if isinstance(old, dict) and old.get("close") is not None:
                output[ticker] = {
                    "close": old["close"],
                    "date": old.get("date"),
                    "source": old.get("source", SOURCE),
                    "status": "stale",
                }
            else:
                output[ticker] = {
                    "close": None,
                    "date": None,
                    "source": SOURCE,
                    "status": "unavailable",
                }
        if index % 50 == 0:
            print(f"  prices fetched: {index}/{len(universe)}")
        time.sleep(0.15)

    available_dates = [
        row["date"]
        for row in output.values()
        if row.get("date") and row.get("status") == "available"
    ]
    if not available_dates:
        raise RuntimeError("Yahoo returned no usable prices; existing prices.json was preserved.")
    price_date = max(available_dates)
    output["metadata"] = {
        "source": SOURCE,
        "priceDate": price_date,
        "updatedAt": updated_at,
        "tickerCount": len(universe),
        "availableCount": sum(
            1 for row in output.values() if row.get("status") == "available"
        ),
        "staleCount": sum(1 for row in output.values() if row.get("status") == "stale"),
        "unavailableCount": sum(
            1 for row in output.values() if row.get("status") == "unavailable"
        ),
        "method": "Latest completed daily candle; timestamps are interpreted in America/New_York.",
    }
    atomic_write(prices_path, output)
    print(
        f"Updated {len(universe):,} tickers. Latest close date: {price_date}. "
        f"Available: {output['metadata']['availableCount']:,}; "
        f"stale: {output['metadata']['staleCount']:,}; "
        f"unavailable: {output['metadata']['unavailableCount']:,}."
    )
    print(f"Saved {prices_path.relative_to(ROOT)}: {prices_path.stat().st_size:,} bytes.")
    for error in errors[:15]:
        print("WARN", error, file=sys.stderr)
    if errors:
        print(f"{len(errors)} ticker requests need a retry on the next daily run.", file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Price update failed; existing prices.json was preserved: {error}", file=sys.stderr)
        raise
