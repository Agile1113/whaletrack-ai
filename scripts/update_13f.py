#!/usr/bin/env python3
"""Build the local WhaleTrack snapshot from SEC EDGAR and public constituents."""

from __future__ import annotations

import csv
import calendar
import gzip
import html
import io
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo
from xml.etree import ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
SEC_PAGE = "https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets"
EFTS_URL = "https://efts.sec.gov/LATEST/search-index"
SP500_URL = (
    "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/"
    "master/data/constituents.csv"
)
SEC_USER_AGENT = os.environ.get("SEC_USER_AGENT", "").strip()
SEC_HEADERS = {
    "User-Agent": SEC_USER_AGENT,
    "Accept-Encoding": "gzip",
}
METHOD = (
    "Filtered SEC Form 13F information-table subset: holdings and combination "
    "reports; SH share class; sole or defined (DFND) discretion; no other-manager "
    "allocation; options and other discretion rows excluded. Latest restatements "
    "replace earlier holdings and NEW HOLDINGS amendments are added. This is not "
    "total institutional ownership and does not represent all assets a manager holds. "
    "Reported values are normalized to USD when period-close share-price checks "
    "confirm values were reported in thousands."
)
VALUE_SCALE_THOUSANDS_TO_USD = 1000
THOUSAND_VALUE_RATIO_RANGE = (0.0005, 0.0015)
USD_VALUE_RATIO_RANGE = (0.5, 2.0)
HIGH_VALUE_RATIO_RANGE = (500.0, 2000.0)
ALIASES = {
    "AMAZON COM": "AMZN",
    "DISNEY WALT": "DIS",
    "LOWES": "LOW",
    "LOWES COMPANIES": "LOW",
    "MCDONALDS": "MCD",
    "O REILLY AUTOMOTIVE": "ORLY",
    "OREILLY AUTOMOTIVE": "ORLY",
    "TAIWAN SEMICONDUCTOR MANUFACTURING": "TSM",
}
WORD_EXPANSIONS = {
    "AMER": "AMERICA",
    "COMM": "COMMUNICATIONS",
    "COS": "COMPANIES",
    "ELEC": "ELECTRIC",
    "FINL": "FINANCIAL",
    "HLDG": "HOLDING",
    "HLDGS": "HOLDINGS",
    "INDUS": "INDUSTRIES",
    "INSTRS": "INSTRUMENTS",
    "INTL": "INTERNATIONAL",
    "LABS": "LABORATORIES",
    "MACH": "MACHINERY",
    "MACHS": "MACHINES",
    "MATS": "MATERIALS",
    "MATLS": "MATERIALS",
    "MFG": "MANUFACTURING",
    "MTRS": "MOTORS",
    "PETE": "PETROLEUM",
    "PPTY": "PROPERTY",
    "RES": "RESOURCES",
    "RLTY": "REALTY",
    "SVCS": "SERVICES",
    "SYS": "SYSTEMS",
    "TECHN": "TECHNOLOGIES",
}
LEGAL_SUFFIXES = {
    "AND",
    "CO",
    "COMPANIES",
    "COMPANY",
    "CORP",
    "CORPORATION",
    "INC",
    "INCORPORATED",
    "LLC",
    "LP",
    "LTD",
    "LIMITED",
    "PLC",
    "SA",
    "THE",
}
_last_sec_request = 0.0


class ArchiveNotPublished(RuntimeError):
    """The SEC has not published a bulk archive for this filing window yet."""


def quarter_end(year: int, quarter: int) -> date:
    month = quarter * 3
    return date(year, month, calendar.monthrange(year, month)[1])


def quarter_periods(as_of: date, limit: int = 16) -> list[str]:
    """Return completed quarter ends newest first, based on the supplied date."""
    quarter = ((as_of.month - 1) // 3) + 1
    candidate = quarter_end(as_of.year, quarter)
    if candidate > as_of:
        quarter -= 1
        if quarter == 0:
            quarter = 4
            year = as_of.year - 1
        else:
            year = as_of.year
    else:
        year = as_of.year

    periods = []
    for _ in range(limit):
        periods.append(quarter_end(year, quarter).isoformat())
        quarter -= 1
        if quarter == 0:
            quarter = 4
            year -= 1
    return periods


def previous_quarter_period(period: str) -> str:
    end = date.fromisoformat(period)
    quarter = ((end.month - 1) // 3) + 1
    if quarter == 1:
        return quarter_end(end.year - 1, 4).isoformat()
    return quarter_end(end.year, quarter - 1).isoformat()


def report_archive_filename(period: str) -> str:
    """SEC bulk archives cover the report quarter's month through +2 months."""
    end = date.fromisoformat(period)
    start = date(end.year, end.month, 1)
    archive_end_month = end.month + 2
    archive_end_year = end.year
    if archive_end_month > 12:
        archive_end_month -= 12
        archive_end_year += 1
    archive_end = date(
        archive_end_year,
        archive_end_month,
        calendar.monthrange(archive_end_year, archive_end_month)[1],
    )
    return (
        f"{start.strftime('%d%b%Y').lower()}-"
        f"{archive_end.strftime('%d%b%Y').lower()}_form13f.zip"
    )


def discover_latest_period(as_of: date, filing_search: Any) -> tuple[str, list[dict[str, Any]]]:
    """Select the newest completed report quarter with filings already available."""
    for period in quarter_periods(as_of):
        start = (date.fromisoformat(period) + timedelta(days=1)).isoformat()
        filings = filing_search(period, start, as_of.isoformat())
        if filings:
            return period, filings
    raise RuntimeError(
        f"No completed-quarter 13F filings were found through {as_of.isoformat()}."
    )


class Links(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.hrefs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "a":
            href = dict(attrs).get("href")
            if href:
                self.hrefs.append(html.unescape(href))


def sec_get(url: str, *, retries: int = 5, identity: bool = False) -> bytes:
    global _last_sec_request
    headers = {"User-Agent": SEC_USER_AGENT}
    if not identity:
        headers["Accept-Encoding"] = "gzip"
    for attempt in range(retries):
        delay = 0.12 - (time.monotonic() - _last_sec_request)
        if delay > 0:
            time.sleep(delay)
        _last_sec_request = time.monotonic()
        try:
            with urllib.request.urlopen(
                urllib.request.Request(url, headers=headers), timeout=60
            ) as response:
                body = response.read()
                if response.headers.get("Content-Encoding", "").lower() == "gzip":
                    body = gzip.decompress(body)
                return body
        except urllib.error.HTTPError as exc:
            if exc.code in {429, 500, 502, 503, 504} and attempt < retries - 1:
                time.sleep(min(2**attempt, 12))
                continue
            raise
        except (TimeoutError, urllib.error.URLError):
            if attempt == retries - 1:
                raise
            time.sleep(min(2**attempt, 12))
    raise RuntimeError(f"Could not fetch {url}")


def get_json(url: str) -> dict[str, Any]:
    return json.loads(sec_get(url).decode("utf-8"))


def iso_date(value: str) -> str:
    value = (value or "").strip()
    for fmt in ("%Y-%m-%d", "%d-%b-%Y", "%d-%B-%Y", "%m/%d/%Y"):
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            pass
    return value


def filing_date(value: str) -> str:
    return iso_date(value)


def archive_url(period: str) -> str:
    filename = report_archive_filename(period)
    page = sec_get(SEC_PAGE).decode("utf-8", "replace")
    parser = Links()
    parser.feed(page)
    for href in parser.hrefs:
        if filename.lower() in href.lower():
            return urllib.parse.urljoin(SEC_PAGE, href)
    raise ArchiveNotPublished(
        f"SEC data page has not published the bulk archive {filename}"
    )


def download_archive(period: str, folder: Path) -> Path:
    destination = folder / report_archive_filename(period)
    try:
        url = archive_url(period)
    except ArchiveNotPublished:
        # New report quarters often have individual EDGAR filings before the
        # quarterly bulk archive is published. Incremental EDGAR rows fill it.
        with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("SUBMISSION.TSV", "ACCESSION_NUMBER\tCIK\tFILING_DATE\tSUBMISSIONTYPE\tPERIODOFREPORT\n")
            archive.writestr("COVERPAGE.TSV", "ACCESSION_NUMBER\tREPORTTYPE\tAMENDMENTTYPE\tFILINGMANAGER_NAME\n")
            archive.writestr("INFOTABLE.TSV", "ACCESSION_NUMBER\tNAMEOFISSUER\tTITLEOFCLASS\tCUSIP\tVALUE\tSSHPRNAMT\tSSHPRNAMTTYPE\tPUTCALL\tINVESTMENTDISCRETION\tOTHERMANAGER\n")
        return destination
    body = sec_get(url, identity=True)
    if len(body) < 100_000:
        raise RuntimeError(f"SEC archive response was unexpectedly small: {url}")
    destination.write_bytes(body)
    with zipfile.ZipFile(destination) as archive:
        required = {"SUBMISSION.TSV", "COVERPAGE.TSV", "INFOTABLE.TSV"}
        present = {Path(name).name.upper() for name in archive.namelist()}
        if not required.issubset(present):
            raise RuntimeError(f"SEC archive is missing tables: {required - present}")
    return destination


def table_rows(archive: zipfile.ZipFile, suffix: str):
    member = next(
        (n for n in archive.namelist() if Path(n).name.upper() == suffix.upper()),
        None,
    )
    if member is None:
        raise RuntimeError(f"SEC archive has no {suffix}")
    with archive.open(member) as raw:
        reader = csv.DictReader(
            io.TextIOWrapper(raw, encoding="utf-8-sig", errors="replace"),
            delimiter="\t",
        )
        for row in reader:
            yield {str(k).strip().upper(): (v or "").strip() for k, v in row.items()}


def first_value(row: dict[str, str], *keys: str) -> str:
    for key in keys:
        if row.get(key, "").strip():
            return row[key].strip()
    return ""


def bulk_period(archive_path: Path, period: str) -> tuple[list[dict[str, str]], dict[str, str]]:
    with zipfile.ZipFile(archive_path) as archive:
        submissions = list(table_rows(archive, "SUBMISSION.TSV"))
        cover_rows = list(table_rows(archive, "COVERPAGE.TSV"))
    cover = {r.get("ACCESSION_NUMBER", ""): r for r in cover_rows}
    filings: list[dict[str, str]] = []
    for row in submissions:
        if iso_date(row.get("PERIODOFREPORT", "")) != period:
            continue
        accession = row.get("ACCESSION_NUMBER", "")
        cover_row = cover.get(accession, {})
        filings.append(
            {
                "accession": accession,
                "cik": row.get("CIK", "").lstrip("0") or "0",
                "date": filing_date(row.get("FILING_DATE", "")),
                "form": row.get("SUBMISSIONTYPE", ""),
                "reportType": cover_row.get("REPORTTYPE", ""),
                "amendmentType": cover_row.get("AMENDMENTTYPE", "").upper(),
                "manager": cover_row.get("FILINGMANAGER_NAME", ""),
                "period": period,
                "source": "SEC Form 13F bulk dataset",
            }
        )
    return filings, cover


def query_efts_window(period: str, form: str, start: date, end: date) -> list[dict[str, Any]]:
    """Query a date window; split an SEC 500 response into smaller windows."""
    params = {
        "q": period,
        "dateRange": "custom",
        "startdt": start.isoformat(),
        "enddt": end.isoformat(),
        "forms": form,
        "from": "0",
        "size": "100",
    }
    url = EFTS_URL + "?" + urllib.parse.urlencode(params)
    try:
        response = get_json(url)
    except urllib.error.HTTPError as exc:
        if exc.code != 500 or start == end:
            raise
        midpoint = start + timedelta(days=(end - start).days // 2)
        return query_efts_window(period, form, start, midpoint) + query_efts_window(
            period, form, midpoint + timedelta(days=1), end
        )
    total = int(response.get("hits", {}).get("total", {}).get("value", 0))
    hits = list(response.get("hits", {}).get("hits", []))
    for offset in range(100, total, 100):
        params["from"] = str(offset)
        page_url = EFTS_URL + "?" + urllib.parse.urlencode(params)
        page = get_json(page_url)
        hits.extend(page.get("hits", {}).get("hits", []))
    return [hit["_source"] for hit in hits if "_source" in hit]


def incremental_filing_sources(period: str, start_text: str, end_text: str) -> list[dict[str, Any]]:
    start, end = date.fromisoformat(start_text), date.fromisoformat(end_text)
    results: dict[str, dict[str, Any]] = {}
    cursor = start
    while cursor <= end:
        stop = min(cursor + timedelta(days=13), end)
        # SEC EFTS occasionally returns HTTP 500 when the current day is the
        # end of a long window; query_efts_window safely splits that interval.
        for source in query_efts_window(period, "13F-HR", cursor, stop):
            accession = source.get("adsh", "")
            if accession and source.get("period_ending") == period:
                results[accession] = source
        cursor = stop + timedelta(days=1)
    return list(results.values())


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].split(":")[-1].lower()


def child_text(node: ET.Element, name: str) -> str:
    for element in node.iter():
        if local_name(element.tag) == name.lower():
            return (element.text or "").strip()
    return ""


def parse_xml_blocks(body: str) -> list[ET.Element]:
    roots: list[ET.Element] = []
    for block in re.findall(r"<XML>(.*?)</XML>", body, re.IGNORECASE | re.DOTALL):
        block = re.sub(r"^\s*<\?xml[^>]*\?>", "", block.strip(), flags=re.IGNORECASE)
        try:
            roots.append(ET.fromstring(block))
        except ET.ParseError:
            continue
    return roots


def parse_info_table(roots: list[ET.Element]) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    for root in roots:
        for node in root.iter():
            if local_name(node.tag) != "infotable":
                continue
            values = {
                local_name(child.tag): "".join(child.itertext()).strip()
                for child in list(node)
            }
            other_manager_values = [
                "".join(child.itertext()).strip()
                for child in node.iter()
                if local_name(child.tag).startswith("othermanager")
                and "".join(child.itertext()).strip()
            ]
            if other_manager_values:
                values["othermanager"] = ",".join(other_manager_values)
            amount_node = next(
                (child for child in node.iter() if local_name(child.tag) == "sshprnamt"),
                None,
            )
            amount_type_node = next(
                (child for child in node.iter() if local_name(child.tag) == "sshprnamttype"),
                None,
            )
            if amount_node is not None:
                values["sshprnamt"] = "".join(amount_node.itertext()).strip()
            if amount_type_node is not None:
                values["sshprnamttype"] = "".join(amount_type_node.itertext()).strip()
            rows.append(values)
    return rows


def fetch_incremental(source: dict[str, Any], period: str) -> tuple[dict[str, str], list[dict[str, str]]]:
    accession = source["adsh"]
    cik_values = source.get("ciks") or []
    if not cik_values:
        raise RuntimeError(f"EDGAR search result has no filer CIK for {accession}")
    cik = str(cik_values[0]).lstrip("0") or "0"
    accession_path = accession.replace("-", "")
    url = (
        f"https://www.sec.gov/Archives/edgar/data/{cik}/"
        f"{accession_path}/{accession}.txt"
    )
    body = sec_get(url).decode("utf-8", "replace")
    roots = parse_xml_blocks(body)
    cover = next(
        (root for root in roots if child_text(root, "reportType") or child_text(root, "amendmentType")),
        None,
    )
    rows = parse_info_table(roots)
    report_type = child_text(cover, "reportType") if cover is not None else ""
    if "HOLDINGS REPORT" not in report_type.upper() and "COMBINATION REPORT" not in report_type.upper():
        return (
            {
                "accession": accession,
                "cik": cik,
                "date": source.get("file_date", ""),
                "form": source.get("form", ""),
                "reportType": report_type,
                "amendmentType": child_text(cover, "amendmentType").upper() if cover is not None else "",
                "manager": child_text(cover, "name") if cover is not None else "",
                "period": period,
                "source": "SEC EDGAR filing",
            },
            [],
        )
    if not rows:
        raise RuntimeError(f"EDGAR holdings filing {accession} has no readable information table")
    filing = {
        "accession": accession,
        "cik": cik,
        "date": source.get("file_date", ""),
        "form": source.get("form", ""),
        "reportType": report_type,
        "amendmentType": child_text(cover, "amendmentType").upper() if cover is not None else "",
        "manager": child_text(cover, "name") if cover is not None else "",
        "period": period,
        "source": "SEC EDGAR filing",
    }
    normalized_rows = []
    for row in rows:
        normalized_rows.append(
            {
                "ACCESSION_NUMBER": accession,
                "NAMEOFISSUER": row.get("nameofissuer", ""),
                "TITLEOFCLASS": row.get("titleofclass", ""),
                "CUSIP": row.get("cusip", ""),
                "VALUE": row.get("value", "0"),
                "SSHPRNAMT": row.get("sshprnamt", "0"),
                "SSHPRNAMTTYPE": row.get("sshprnamttype", ""),
                "PUTCALL": row.get("putcall", ""),
                "INVESTMENTDISCRETION": row.get("investmentdiscretion", ""),
                "OTHERMANAGER": row.get("othermanager", ""),
            }
        )
    return filing, normalized_rows


def selected_filings(filings: list[dict[str, str]]) -> list[dict[str, str]]:
    # The current bulk archive and the EDGAR incremental query can overlap when
    # the SEC republishes an archive. Keep one authoritative record per accession.
    filings = list({filing["accession"]: filing for filing in filings}.values())
    usable = [
        f
        for f in filings
        if "HOLDINGS REPORT" in f.get("reportType", "").upper()
        or "COMBINATION REPORT" in f.get("reportType", "").upper()
    ]
    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for filing in usable:
        grouped[filing["cik"]].append(filing)
    selected: list[dict[str, str]] = []
    for cik_rows in grouped.values():
        cik_rows.sort(key=lambda f: (f["date"], f["accession"]))
        full_reports = [
            f for f in cik_rows if f.get("amendmentType") != "NEW HOLDINGS"
        ]
        if full_reports:
            baseline = full_reports[-1]
            additions = [
                f
                for f in cik_rows
                if f.get("amendmentType") == "NEW HOLDINGS"
                and (f["date"], f["accession"]) > (baseline["date"], baseline["accession"])
            ]
            selected.extend([baseline, *additions])
        else:
            # Some filers submit only a NEW HOLDINGS amendment in EDGAR.
            selected.extend(cik_rows)
    return selected


def number(value: str | float | int | None) -> float:
    try:
        return float(str(value or "0").replace(",", ""))
    except (TypeError, ValueError):
        return 0.0


def value_price_ratio(value: float, shares: float, price: float | None) -> float | None:
    if shares <= 0 or value <= 0 or not price or price <= 0:
        return None
    return value / shares / price


def is_thousand_unit_value(value: float, shares: float, price: float | None) -> bool:
    ratio = value_price_ratio(value, shares, price)
    return bool(
        ratio is not None
        and THOUSAND_VALUE_RATIO_RANGE[0] <= ratio <= THOUSAND_VALUE_RATIO_RANGE[1]
    )


def classify_value_units(
    stock_positions: dict[str, dict[str, list[float]]],
    reference_prices: dict[str, float],
    minimum_share: float = 0.8,
) -> dict[str, str]:
    """Classify filer value units using period-close prices for tracked shares."""
    ratios_by_cik: dict[str, list[float]] = defaultdict(list)
    for ticker, holdings in stock_positions.items():
        price = reference_prices.get(ticker)
        if not price or price <= 0:
            continue
        for cik, position in holdings.items():
            ratio = value_price_ratio(position[1], position[0], price)
            if ratio is not None:
                ratios_by_cik[cik].append(ratio)

    classes: dict[str, str] = {}
    for cik, ratios in ratios_by_cik.items():
        low = sum(
            THOUSAND_VALUE_RATIO_RANGE[0] <= ratio <= THOUSAND_VALUE_RATIO_RANGE[1]
            for ratio in ratios
        )
        dollars = sum(
            USD_VALUE_RATIO_RANGE[0] <= ratio <= USD_VALUE_RATIO_RANGE[1]
            for ratio in ratios
        )
        high = sum(
            HIGH_VALUE_RATIO_RANGE[0] <= ratio <= HIGH_VALUE_RATIO_RANGE[1]
            for ratio in ratios
        )
        minimum = max(1, len(ratios) * minimum_share)
        if low >= minimum:
            classes[cik] = "thousands"
        elif dollars >= minimum:
            classes[cik] = "usd"
        elif high >= minimum:
            classes[cik] = "high_outlier"
        else:
            classes[cik] = "mixed_or_unverified"
    return classes


def infer_thousand_value_ciks(
    stock_positions: dict[str, dict[str, list[float]]],
    reference_prices: dict[str, float],
    minimum_share: float = 0.8,
) -> set[str]:
    """Find filers whose tracked reported values are consistently in $000s."""
    return {
        cik
        for cik, unit in classify_value_units(
            stock_positions, reference_prices, minimum_share
        ).items()
        if unit == "thousands"
    }


def eligible(row: dict[str, str]) -> bool:
    return (
        row.get("SSHPRNAMTTYPE", "").strip().upper() == "SH"
        and row.get("PUTCALL", "").strip() == ""
        and row.get("INVESTMENTDISCRETION", "").strip().upper()
        in {"SOLE", "DFND", "DEFINED"}
        and row.get("OTHERMANAGER", "").strip() == ""
    )


def normalize_company(value: str) -> str:
    value = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode().upper()
    value = value.replace("&", " AND ")
    words = [WORD_EXPANSIONS.get(word, word) for word in re.findall(r"[A-Z0-9]+", value)]
    while words and words[-1] in LEGAL_SUFFIXES:
        words.pop()
    return " ".join(words)


def class_letter(title: str) -> str:
    match = re.search(r"\b(?:CLASS|CL)\s*([A-Z])\b", title.upper())
    return match.group(1) if match else ""


def load_universe() -> tuple[list[dict[str, str]], dict[str, list[dict[str, str]]]]:
    rows = list(csv.DictReader(io.StringIO(sec_get(SP500_URL).decode("utf-8-sig"))))
    companies: list[dict[str, str]] = []
    by_name: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in rows:
        symbol = (row.get("Symbol") or "").strip().upper()
        if not symbol:
            continue
        company = {
            "ticker": symbol,
            "name": (row.get("Security") or "").strip(),
            "sector": (row.get("GICS Sector") or "").strip(),
            "cik": (row.get("CIK") or "").strip().lstrip("0"),
        }
        companies.append(company)
        key = normalize_company(company["name"])
        by_name[key].append(company)
        # Company datasets often omit the class from an SEC issuer name.
        base = re.sub(r"\s+CLASS\s+[A-Z]$", "", key)
        if base != key:
            by_name[base].append(company)
    if len(companies) < 450:
        raise RuntimeError(f"S&P 500 constituent source returned only {len(companies)} rows")
    return companies, by_name


def map_ticker(
    issuer: str,
    title: str,
    by_name: dict[str, list[dict[str, str]]],
) -> str | None:
    key = normalize_company(issuer)
    alias = ALIASES.get(key)
    if alias:
        return alias
    candidates = by_name.get(key, [])
    # Preserve deterministic order while removing duplicate symbol records.
    distinct = {item["ticker"]: item for item in candidates}
    if len(distinct) == 1:
        return next(iter(distinct))
    if len(distinct) > 1:
        letter = class_letter(title)
        if letter:
            matches = [
                symbol
                for symbol, item in distinct.items()
                if re.search(rf"\bCLASS\s+{letter}\b", normalize_company(item["name"]))
                or symbol.endswith((f"-{letter}", f".{letter}"))
            ]
            if len(matches) == 1:
                return matches[0]
        # Do not guess between publicly traded share classes.
    return None


def load_quarter_rows(
    archive_path: Path,
    period_filings: list[dict[str, str]],
    extra_rows: dict[str, list[dict[str, str]]],
    by_name: dict[str, list[dict[str, str]]],
    reference_prices: dict[str, float] | None = None,
    reference_date: str | None = None,
) -> dict[str, Any]:
    chosen = selected_filings(period_filings)
    accessions = {f["accession"] for f in chosen}
    filing_by_accession = {f["accession"]: f for f in chosen}
    stock_positions: dict[str, dict[str, list[float]]] = defaultdict(
        lambda: defaultdict(lambda: [0.0, 0.0])
    )
    issuer_positions: dict[str, dict[str, list[float]]] = defaultdict(
        lambda: defaultdict(lambda: [0.0, 0.0])
    )
    names: dict[str, str] = {}
    q_filtered_rows = 0
    ticker_matches = 0
    filtered_rows_by_cik: dict[str, int] = defaultdict(int)
    mixed_value_deltas: dict[tuple[str, str], float] = defaultdict(float)
    mixed_issuer_value_deltas: dict[tuple[str, str], float] = defaultdict(float)
    mixed_value_row_counts: dict[tuple[str, str], int] = defaultdict(int)
    seen_positions: set[tuple[str, ...]] = set()

    def consume(row: dict[str, str], accession: str) -> None:
        nonlocal q_filtered_rows, ticker_matches
        filing = filing_by_accession.get(accession)
        if filing is None:
            return
        names[filing["cik"]] = filing.get("manager") or names.get(filing["cik"], "Unknown filer")
        if not eligible(row):
            return
        identity = (
            filing["cik"],
            accession,
            row.get("CUSIP", ""),
            row.get("TITLEOFCLASS", ""),
            row.get("INVESTMENTDISCRETION", ""),
            row.get("OTHERMANAGER", ""),
            row.get("SSHPRNAMTTYPE", ""),
            row.get("SSHPRNAMT", ""),
            row.get("VALUE", ""),
        )
        if identity in seen_positions:
            return
        seen_positions.add(identity)
        shares = number(row.get("SSHPRNAMT"))
        value = number(row.get("VALUE"))
        if shares <= 0:
            return
        q_filtered_rows += 1
        filtered_rows_by_cik[filing["cik"]] += 1
        issuer = row.get("NAMEOFISSUER", "").strip()
        if issuer:
            issuer_positions[filing["cik"]][issuer][0] += shares
            issuer_positions[filing["cik"]][issuer][1] += value
        ticker = map_ticker(issuer, row.get("TITLEOFCLASS", ""), by_name)
        if ticker:
            stock_positions[ticker][filing["cik"]][0] += shares
            stock_positions[ticker][filing["cik"]][1] += value
            ticker_matches += 1
            if reference_prices and is_thousand_unit_value(
                value, shares, reference_prices.get(ticker)
            ):
                delta = value * (VALUE_SCALE_THOUSANDS_TO_USD - 1)
                mixed_value_deltas[(ticker, filing["cik"])] += delta
                mixed_value_row_counts[(ticker, filing["cik"])] += 1
                if issuer:
                    mixed_issuer_value_deltas[(filing["cik"], issuer)] += delta

    with zipfile.ZipFile(archive_path) as archive:
        for row in table_rows(archive, "INFOTABLE.TSV"):
            accession = row.get("ACCESSION_NUMBER", "")
            if accession in accessions:
                consume(row, accession)
    for accession, rows in extra_rows.items():
        if accession in accessions:
            for row in rows:
                consume(row, accession)

    unit_classes = classify_value_units(stock_positions, reference_prices or {})
    scaled_ciks = {
        cik for cik, unit in unit_classes.items() if unit == "thousands"
    }
    for cik in scaled_ciks:
        for holdings in stock_positions.values():
            position = holdings.get(cik)
            if position:
                position[1] *= VALUE_SCALE_THOUSANDS_TO_USD
        for value in issuer_positions.get(cik, {}).values():
            value[1] *= VALUE_SCALE_THOUSANDS_TO_USD

    mixed_pairs = {
        pair for pair in mixed_value_deltas if pair[1] not in scaled_ciks
    }
    partially_corrected_ciks = {cik for _, cik in mixed_pairs}
    for ticker, cik in mixed_pairs:
        stock_positions[ticker][cik][1] += mixed_value_deltas[(ticker, cik)]
    for (cik, issuer), delta in mixed_issuer_value_deltas.items():
        if cik not in scaled_ciks:
            issuer_positions[cik][issuer][1] += delta

    value_normalization = None
    if reference_prices:
        scaled_tracked_rows = sum(
            1
            for holdings in stock_positions.values()
            for cik in holdings
            if cik in scaled_ciks
        ) + len(mixed_pairs)
        scaled_source_rows = sum(
            filtered_rows_by_cik.get(cik, 0) for cik in scaled_ciks
        ) + sum(
            count
            for pair, count in mixed_value_row_counts.items()
            if pair[1] not in scaled_ciks
        )
        value_normalization = {
            "algorithmVersion": "period-close-value-unit-v1",
            "targetUnit": "USD",
            "referenceDate": reference_date,
            "referenceSource": "Yahoo Finance chart API",
            "referenceTickerCount": sum(
                1 for price in reference_prices.values() if price and price > 0
            ),
            "filerClasses": {
                unit: sum(1 for value in unit_classes.values() if value == unit)
                for unit in (
                    "thousands",
                    "usd",
                    "mixed_or_unverified",
                    "high_outlier",
                )
            },
            "thousandUnitFilerCount": len(scaled_ciks),
            "correctedFilteredRows": scaled_source_rows,
            "correctedTrackedPositionRows": scaled_tracked_rows,
            "mixedFilerPositionCorrections": len(mixed_pairs),
            "fundValueStatusCounts": {
                "checked_usd": sum(
                    1
                    for cik in issuer_positions
                    if unit_classes.get(cik) in {"usd", "thousands"}
                ),
                "partially_checked": sum(
                    1
                    for cik in issuer_positions
                    if cik in partially_corrected_ciks
                    and unit_classes.get(cik) not in {"usd", "thousands"}
                ),
                "unverified": sum(
                    1
                    for cik in issuer_positions
                    if unit_classes.get(cik) not in {"usd", "thousands"}
                    and cik not in partially_corrected_ciks
                ),
            },
        }

    report_dates = [
        filing["date"]
        for filing in period_filings
        if filing.get("date")
        and (
            "HOLDINGS REPORT" in filing.get("reportType", "").upper()
            or "COMBINATION REPORT" in filing.get("reportType", "").upper()
        )
    ]
    effective_dates = [f["date"] for f in chosen if f.get("date")]
    return {
        "filings": chosen,
        "filers": names,
        "stocks": stock_positions,
        "issuers": issuer_positions,
        "filteredRows": q_filtered_rows,
        "matchedRows": ticker_matches,
        "filedFrom": min(report_dates or effective_dates) if (report_dates or effective_dates) else "",
        "filedTo": max(report_dates or effective_dates) if (report_dates or effective_dates) else "",
        "selectedFilingDateFrom": min(effective_dates) if effective_dates else "",
        "selectedFilingDateTo": max(effective_dates) if effective_dates else "",
        "allFilings": period_filings,
        "valueNormalization": value_normalization,
        "valueUnitClasses": unit_classes,
        "partiallyCorrectedCiks": partially_corrected_ciks,
    }


def share_facts(companies: list[dict[str, str]], period: str) -> dict[str, dict[str, Any]]:
    cache_path = ROOT / "share_outstanding.json"
    if cache_path.exists():
        try:
            cache = json.loads(cache_path.read_text())
            if cache.get("period") == period:
                return cache.get("symbols", {})
        except (OSError, json.JSONDecodeError):
            pass
    symbols: dict[str, dict[str, Any]] = {}
    for index, company in enumerate(companies, 1):
        cik = company["cik"]
        if not cik:
            continue
        url = f"https://data.sec.gov/api/xbrl/companyfacts/CIK{int(cik):010d}.json"
        try:
            facts = get_json(url).get("facts", {}).get("dei", {}).get(
                "EntityCommonStockSharesOutstanding", {}
            )
            units = facts.get("units", {}).get("shares", [])
            values = [v for v in units if v.get("end", "") <= period and v.get("val") is not None]
            if values:
                latest_end = max(v["end"] for v in values)
                latest = max(
                    (v for v in values if v["end"] == latest_end),
                    key=lambda v: v.get("filed", ""),
                )
                symbols[company["ticker"]] = {
                    "value": int(latest["val"]),
                    "asOf": latest_end,
                    "filed": latest.get("filed", ""),
                    "source": "SEC Company Facts",
                }
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, KeyError, ValueError):
            # Missing facts are represented as unavailable, never fabricated.
            continue
        if index % 50 == 0:
            print(f"  SEC share-count facts: {index}/{len(companies)}")
    cache_path.write_text(
        json.dumps({"period": period, "symbols": symbols}, separators=(",", ":"))
    )
    return symbols


def compact_number(value: float) -> int | float:
    rounded = round(value)
    return int(rounded) if abs(value - rounded) < 1e-6 else round(value, 3)


def serialize_stock(
    company: dict[str, str],
    current: dict[str, Any],
    previous: dict[str, Any],
    facts: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    ticker = company["ticker"]
    now = current["stocks"].get(ticker, {})
    before = previous["stocks"].get(ticker, {})
    shares = {cik: value[0] for cik, value in now.items()}
    previous_shares = {cik: value[0] for cik, value in before.items()}
    total_shares = sum(shares.values())
    prior_total = sum(previous_shares.values())
    fact = facts.get(ticker, {})
    shares_outstanding = fact.get("value")
    changes: list[dict[str, Any]] = []
    for cik in set(shares) | set(previous_shares):
        current_value = now.get(cik, [0.0, 0.0])[1]
        current_shares = shares.get(cik, 0.0)
        prior = previous_shares.get(cik, 0.0)
        if current_shares > 0 and prior == 0:
            category = "new"
        elif current_shares == 0 and prior > 0:
            category = "closed"
        elif current_shares > prior:
            category = "increased"
        elif current_shares < prior:
            category = "reduced"
        else:
            continue
        manager = current["filers"].get(cik) or previous["filers"].get(cik) or "Unknown filer"
        changes.append(
            {
                "ticker": ticker,
                "cik": cik,
                "manager": manager,
                "category": category,
                "change": compact_number(current_shares - prior),
                "shares": compact_number(current_shares),
                "previousShares": compact_number(prior),
                "value": compact_number(current_value),
            }
        )
    largest = sorted(changes, key=lambda change: abs(float(change["change"])), reverse=True)
    buyers = sorted(
        [change for change in changes if change["category"] in {"new", "increased"}],
        key=lambda change: float(change["change"]),
        reverse=True,
    )
    sellers = sorted(
        [change for change in changes if change["category"] in {"reduced", "closed"}],
        key=lambda change: float(change["change"]),
    )
    top_holders = [
        {
            "cik": cik,
            "name": current["filers"].get(cik, "Unknown filer"),
            "shares": compact_number(values[0]),
            "value": compact_number(values[1]),
        }
        for cik, values in sorted(now.items(), key=lambda item: item[1][0], reverse=True)[:10]
    ]
    return {
        **company,
        "shares": compact_number(total_shares),
        "prevShares": compact_number(prior_total),
        "institutions": len(shares),
        "prevInstitutions": len(previous_shares),
        "ownershipPct": round(total_shares / shares_outstanding * 100, 2)
        if shares_outstanding
        else None,
        "sharesOutstanding": shares_outstanding,
        "sharesAsOf": fact.get("asOf"),
        "buyers": buyers[:8],
        "sellers": sellers[:8],
        "new": [change for change in changes if change["category"] == "new"][:8],
        "increased": [change for change in changes if change["category"] == "increased"][:8],
        "reduced": [change for change in changes if change["category"] == "reduced"][:8],
        "closed": [change for change in changes if change["category"] == "closed"][:8],
        "topHolders": top_holders,
        "changeCounts": dict(Counter(change["category"] for change in changes)),
        "largestChanges": largest[:10],
        "_allChanges": changes,
    }


def build_funds(current: dict[str, Any]) -> list[dict[str, Any]]:
    funds: list[dict[str, Any]] = []
    unit_classes = current.get("valueUnitClasses", {})
    partially_corrected_ciks = current.get("partiallyCorrectedCiks", set())
    for cik, issuers in current["issuers"].items():
        total = sum(value[1] for value in issuers.values())
        top = sorted(issuers.items(), key=lambda item: item[1][1], reverse=True)[:10]
        unit_class = unit_classes.get(cik)
        if unit_class in {"usd", "thousands"}:
            value_unit_status = "checked_usd"
        elif cik in partially_corrected_ciks:
            value_unit_status = "partially_checked"
        else:
            value_unit_status = "unverified"
        funds.append(
            {
                "cik": cik,
                "name": current["filers"].get(cik, "Unknown filer"),
                "filteredValue": compact_number(total),
                "valueUnitStatus": value_unit_status,
                "top": [
                    {"issuer": issuer, "shares": compact_number(value[0]), "value": compact_number(value[1])}
                    for issuer, value in top
                ],
            }
        )
    return sorted(funds, key=lambda fund: float(fund["filteredValue"]), reverse=True)


def write_database(
    target: Path,
    stocks: list[dict[str, Any]],
    current: dict[str, Any],
    previous: dict[str, Any],
    metadata: dict[str, Any],
) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary_name = tempfile.mkstemp(prefix="whaletrack-", suffix=".sqlite", dir=target.parent)
    os.close(handle)
    try:
        connection = sqlite3.connect(temporary_name)
        connection.executescript(
            """
            PRAGMA page_size=8192;
            PRAGMA journal_mode=DELETE;
            PRAGMA synchronous=FULL;
            CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE managers (
                cik TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                filing_date TEXT NOT NULL
            );
            CREATE TABLE stock_holders (
                ticker TEXT NOT NULL,
                cik TEXT NOT NULL,
                shares INTEGER NOT NULL,
                value INTEGER NOT NULL,
                PRIMARY KEY (ticker, cik)
            );
            CREATE TABLE position_changes (
                ticker TEXT NOT NULL,
                cik TEXT NOT NULL,
                category TEXT NOT NULL,
                change INTEGER NOT NULL,
                shares INTEGER NOT NULL,
                previous_shares INTEGER NOT NULL,
                value INTEGER NOT NULL,
                PRIMARY KEY (ticker, cik)
            );
            CREATE INDEX holders_by_ticker_value ON stock_holders(ticker, value DESC);
            CREATE INDEX changes_by_ticker_category ON position_changes(ticker, category);
            CREATE INDEX changes_by_category_ticker ON position_changes(category, ticker);
            CREATE INDEX managers_by_name ON managers(name COLLATE NOCASE);
            """
        )
        manager_dates: dict[str, str] = {}
        for filing in current["filings"]:
            manager_dates[filing["cik"]] = max(
                manager_dates.get(filing["cik"], ""), filing.get("date", "")
            )
        manager_dates.update(
            {
                cik: manager_dates.get(cik, "")
                for cik in previous["filers"]
                if cik not in manager_dates
            }
        )
        all_names = {**previous["filers"], **current["filers"]}
        connection.executemany(
            "INSERT INTO managers(cik,name,filing_date) VALUES(?,?,?)",
            [
                (cik, name, manager_dates.get(cik, ""))
                for cik, name in all_names.items()
            ],
        )
        holder_records = []
        change_records = []
        for stock in stocks:
            ticker = stock["ticker"]
            for cik, values in current["stocks"].get(ticker, {}).items():
                holder_records.append(
                    (ticker, cik, int(round(values[0])), int(round(values[1])))
                )
            for change in stock["_allChanges"]:
                change_records.append(
                    (
                        ticker,
                        change["cik"],
                        change["category"],
                        int(round(float(change["change"]))),
                        int(round(float(change["shares"]))),
                        int(round(float(change["previousShares"]))),
                        int(round(float(change["value"]))),
                    )
                )
        connection.executemany(
            "INSERT INTO stock_holders(ticker,cik,shares,value) VALUES(?,?,?,?)",
            holder_records,
        )
        connection.executemany(
            """INSERT INTO position_changes
               (ticker,cik,category,change,shares,previous_shares,value)
               VALUES(?,?,?,?,?,?,?)""",
            change_records,
        )
        connection.executemany(
            "INSERT INTO meta(key,value) VALUES(?,?)",
            [(key, json.dumps(value, separators=(",", ":"))) for key, value in metadata.items()],
        )
        connection.execute("PRAGMA user_version = 1")
        connection.commit()
        connection.execute("PRAGMA optimize")
        connection.close()
        os.replace(temporary_name, target)
    except Exception:
        try:
            os.unlink(temporary_name)
        except OSError:
            pass
        raise


def atomic_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False))
    os.replace(temporary, path)


def quarter_reference_data(period: str, companies: list[dict[str, str]]) -> dict[str, Any]:
    """Load the matching quarter-close cache or fetch prices for this period."""
    path = ROOT / "value_reference_prices.json"
    if path.is_file():
        try:
            cached = json.loads(path.read_text())
            if cached.get("date") == period and len(cached.get("prices", {})) >= 450:
                return cached
        except (OSError, json.JSONDecodeError):
            pass

    from scripts.update_prices import NEW_YORK, completed_closes

    end = date.fromisoformat(period)
    close_of_day = datetime.combine(end, datetime.min.time(), NEW_YORK) + timedelta(
        days=1, seconds=-1
    )
    prices: dict[str, float] = {}
    for index, company in enumerate(companies, 1):
        ticker = company["ticker"]
        try:
            rows = completed_closes(ticker, close_of_day)
            matching = [row for row in rows if row["date"] <= period]
            if matching:
                latest = max(matching, key=lambda row: row["date"])
                prices[ticker] = float(latest["close"])
        except Exception as error:
            print(
                f"WARN quarter-close price unavailable for {ticker}: {error}",
                file=sys.stderr,
            )
        if index % 50 == 0:
            print(f"  quarter-close prices fetched: {index}/{len(companies)}")
        time.sleep(0.15)

    if len(prices) < 450:
        raise RuntimeError(
            f"Only {len(prices)} quarter-close prices are available for {period}; "
            "at least 450 are required for 13F value normalization."
        )
    result = {
        "availableCount": len(prices),
        "date": period,
        "prices": prices,
        "source": "Yahoo Finance chart API",
        "tickerCount": len(companies),
    }
    atomic_json(path, result)
    return result


def main() -> None:
    if not SEC_USER_AGENT or "@" not in SEC_USER_AGENT or "example.com" in SEC_USER_AGENT.lower():
        raise RuntimeError(
            "Set SEC_USER_AGENT to an app name and monitored contact email before collecting SEC data."
        )
    as_of = datetime.now(timezone.utc).astimezone(ZoneInfo("Asia/Seoul")).date().isoformat()
    generated_at = datetime.now(timezone.utc).astimezone(ZoneInfo("Asia/Seoul"))
    dataset_id = generated_at.strftime("%Y%m%d-%H%M%S")
    end = date.fromisoformat(as_of)
    current_period, discovered_current = discover_latest_period(
        end, incremental_filing_sources
    )
    previous_period = previous_quarter_period(current_period)
    periods = (current_period, previous_period)
    print(
        "Collecting the latest available SEC 13F quarter "
        f"{current_period} against baseline {previous_period}…"
    )
    with tempfile.TemporaryDirectory(prefix="whaletrack-13f-") as temp:
        folder = Path(temp)
        archive_paths = {
            period: download_archive(period, folder) for period in periods
        }
        all_filings: dict[str, list[dict[str, str]]] = {}
        bulk_cutoffs: dict[str, str] = {}
        for period, archive_path in archive_paths.items():
            filings, _ = bulk_period(archive_path, period)
            all_filings[period] = filings
            bulk_cutoffs[period] = max(
                (f["date"] for f in filings if f.get("date")),
                default=period,
            )
            print(
                f"  {period}: {len(filings):,} bulk submissions through "
                f"{bulk_cutoffs[period]}"
            )

        extra_rows: dict[str, dict[str, list[dict[str, str]]]] = {
            period: {} for period in periods
        }
        post_counts: dict[str, dict[str, int]] = {}
        for period in periods:
            if period == current_period and bulk_cutoffs[period] == period:
                sources = discovered_current
            else:
                start_text = (
                    date.fromisoformat(bulk_cutoffs[period]) + timedelta(days=1)
                ).isoformat()
                sources = incremental_filing_sources(period, start_text, as_of)
            counts = Counter(str(source.get("form", "unknown")) for source in sources)
            post_counts[period] = dict(counts)
            print(
                f"  {period}: {len(sources):,} EDGAR filings after bulk cutoff "
                f"through {as_of} ({dict(counts)})"
            )
            for source in sorted(
                sources, key=lambda item: (item.get("file_date", ""), item.get("adsh", ""))
            ):
                filing, rows = fetch_incremental(source, period)
                if filing["reportType"]:
                    all_filings[period].append(filing)
                    extra_rows[period][filing["accession"]] = rows

        companies, by_name = load_universe()
        print(f"  S&P 500 search universe: {len(companies):,} symbols")
        reference_data = quarter_reference_data(current_period, companies)
        reference_prices = reference_data.get("prices", {})
        if sum(1 for price in reference_prices.values() if price and price > 0) < 450:
            raise RuntimeError(
                f"Not enough {current_period} quarter-close prices to normalize 13F values."
            )
        current = load_quarter_rows(
            archive_paths[current_period],
            all_filings[current_period],
            extra_rows[current_period],
            by_name,
            reference_prices,
            reference_data["date"],
        )
        previous = load_quarter_rows(
            archive_paths[previous_period],
            all_filings[previous_period],
            extra_rows[previous_period],
            by_name,
        )
        if current["filteredRows"] == 0 or previous["filteredRows"] == 0:
            raise RuntimeError("SEC holdings filter produced an empty quarter; leaving existing files intact.")
        facts = share_facts(companies, current_period)
        serialized_stocks = [
            serialize_stock(company, current, previous, facts) for company in companies
        ]
        matched_tickers = sum(1 for item in serialized_stocks if item["institutions"] > 0)
        db_metadata = {
            "datasetId": dataset_id,
            "period": current_period,
            "previousPeriod": previous_period,
            "filingDateFrom": current["filedFrom"],
            "filingDateTo": current["filedTo"],
            "filerCount": len(current["issuers"]),
            "holdingCount": current["filteredRows"],
            "methodology": METHOD,
            "valueNormalization": current["valueNormalization"],
        }
        database_path = ROOT / "assets" / "whaletrack.db"
        write_database(database_path, serialized_stocks, current, previous, db_metadata)
        funds = build_funds(current)
        quarter_summary = {
            "datasetId": dataset_id,
            "generatedAt": generated_at.isoformat(timespec="seconds"),
            "period": current_period,
            "previousPeriod": previous_period,
            "filedFrom": current["filedFrom"],
            "filedTo": current["filedTo"],
            "filerCount": len(current["issuers"]),
            "filingCount": len(current["filings"]),
            "holdingCount": current["filteredRows"],
            "trackedTickerCount": len(companies),
            "matchedTickerCount": matched_tickers,
            "filteredStockPositionCount": sum(
                len(current["stocks"].get(item["ticker"], {})) for item in serialized_stocks
            ),
            "baselineFilingDateFrom": previous["filedFrom"],
            "baselineFilingDateTo": previous["filedTo"],
            "baselineFilerCount": len(previous["issuers"]),
            "baselineHoldingCount": previous["filteredRows"],
            "checkedThrough": as_of,
            "bulkDatasetThrough": bulk_cutoffs,
            "postBulkFilings": post_counts,
            "valueNormalization": current["valueNormalization"],
            "sharesOutstandingSource": (
                "SEC Company Facts, latest reported end date no later than "
                f"{current_period}"
            ),
            "universeSource": SP500_URL,
            "universeAsOf": as_of,
            "methodology": METHOD,
            "updateAutomation": "Weekly SEC collection workflow; filings remain quarterly and delayed.",
        }
        data_output = {
            "datasetId": dataset_id,
            "generatedAt": generated_at.isoformat(timespec="seconds"),
            "period": date.fromisoformat(current_period).strftime("%d-%b-%Y").upper(),
            "prevPeriod": date.fromisoformat(previous_period).strftime("%d-%b-%Y").upper(),
            "filedFrom": current["filedFrom"],
            "filedTo": current["filedTo"],
            "coverage": quarter_summary,
            "methodology": METHOD,
            "quarterClosePrices": reference_prices,
            "universe": companies,
            "stocks": {item["ticker"]: {k: v for k, v in item.items() if k not in {"_allChanges", "ticker", "name", "sector", "cik"}} | {
                "name": item["name"],
                "sector": item["sector"],
                "cik": item["cik"],
            } for item in serialized_stocks},
            "popularTickers": ["NVDA", "TSLA", "LULU", "AAPL", "MSFT"],
        }
        atomic_json(ROOT / "data13f.json", data_output)
        atomic_json(ROOT / "funds.json", {"coverage": quarter_summary, "funds": funds})
        atomic_json(
            ROOT / "share_outstanding.json",
            {"period": current_period, "symbols": facts},
        )
    files = [
        ROOT / "data13f.json",
        ROOT / "funds.json",
        ROOT / "share_outstanding.json",
        ROOT / "assets" / "whaletrack.db",
    ]
    print(
        "Generated "
        f"{len(companies):,} searchable tickers, {matched_tickers:,} with tracked "
        f"positions, {len(current['issuers']):,} {current_period} filtered filers, "
        f"{current['filteredRows']:,} filtered holdings rows."
    )
    print(
        f"Latest-quarter filing date range {current['filedFrom']} to {current['filedTo']}; "
        f"SEC search checked through {as_of}."
    )
    for path in files:
        print(f"  {path.relative_to(ROOT)}: {path.stat().st_size:,} bytes")
    print("SEC request User-Agent:", SEC_USER_AGENT)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"13F update failed; existing generated files were not replaced: {error}", file=sys.stderr)
        raise
