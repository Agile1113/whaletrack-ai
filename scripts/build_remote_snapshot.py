#!/usr/bin/env python3
"""Prepare a validated remote-data manifest and data-feed payloads."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
DATA_DIRECTORY = ROOT / "data"
STAGING_DIRECTORY = DATA_DIRECTORY / "feed-staging"
MANIFEST_PATH = DATA_DIRECTORY / "manifest.json"
ASSET_DIRECTORY = ROOT / "assets"
PAYLOAD_FILES = {
    "data": ("data13f.json", "whaletrack-data13f.json"),
    "funds": ("funds.json", "whaletrack-funds.json"),
    "prices": ("prices.json", "whaletrack-prices.json"),
    "database": ("assets/whaletrack.db", "whaletrack.db.gz"),
}


def read_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def payload_url(repository: str, filename: str) -> str:
    return (
        f"https://raw.githubusercontent.com/{repository}/data-feed/data/{filename}"
    )


def descriptor(path: Path, url: str, **extra: Any) -> dict[str, Any]:
    body = path.read_bytes()
    return {
        "url": url,
        "sha256": sha256(body),
        "sizeBytes": len(body),
        **extra,
    }


def atomic_json(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(value, separators=(",", ":"), ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    os.replace(temporary, path)


def data_version(payloads: dict[str, dict[str, Any]]) -> str:
    material = "|".join(
        payloads[key]["sha256"] for key in ("data", "funds", "prices", "database")
    )
    return hashlib.sha256(material.encode("ascii")).hexdigest()[:20]


def repository_name(value: str | None) -> str:
    repository = (value or os.environ.get("GITHUB_REPOSITORY") or "<user>/<repo>").strip()
    if repository.count("/") != 1:
        raise ValueError("Repository must use owner/name format.")
    return repository


def full_build(repository: str) -> dict[str, Any]:
    source_paths = {
        "data": ROOT / "data13f.json",
        "funds": ROOT / "funds.json",
        "prices": ROOT / "prices.json",
        "database": ROOT / "assets" / "whaletrack.db",
    }
    for key, path in source_paths.items():
        if key == "database" and not path.is_file():
            continue
        if not path.is_file():
            raise FileNotFoundError(f"Required snapshot source is missing: {path.relative_to(ROOT)}")
    if source_paths["database"].is_file():
        raw_database = source_paths["database"].read_bytes()
        remove_raw_database = True
    else:
        bundled_database = ASSET_DIRECTORY / "whaletrack.db.gz"
        if not bundled_database.is_file():
            raise FileNotFoundError("No raw or compressed SQLite snapshot is available.")
        raw_database = gzip.decompress(bundled_database.read_bytes())
        remove_raw_database = False

    if STAGING_DIRECTORY.exists():
        shutil.rmtree(STAGING_DIRECTORY)
    STAGING_DIRECTORY.mkdir(parents=True)
    ASSET_DIRECTORY.mkdir(parents=True, exist_ok=True)

    payloads: dict[str, dict[str, Any]] = {}
    compressed_database = gzip.compress(raw_database, compresslevel=9, mtime=0)
    if gzip.decompress(compressed_database) != raw_database:
        raise RuntimeError("Compressed SQLite output did not match the original database.")
    database_payload_path = STAGING_DIRECTORY / PAYLOAD_FILES["database"][1]
    database_payload_path.write_bytes(compressed_database)
    bundled_database_path = ASSET_DIRECTORY / "whaletrack.db.gz"
    temporary_bundle = bundled_database_path.with_suffix(".gz.tmp")
    temporary_bundle.write_bytes(compressed_database)
    os.replace(temporary_bundle, bundled_database_path)

    for key in ("data", "funds", "prices"):
        source_path = source_paths[key]
        payload_path = STAGING_DIRECTORY / PAYLOAD_FILES[key][1]
        shutil.copyfile(source_path, payload_path)
        payloads[key] = descriptor(
            payload_path, payload_url(repository, payload_path.name)
        )
    payloads["database"] = descriptor(
        database_payload_path,
        payload_url(repository, database_payload_path.name),
        compression="gzip",
        databaseSizeBytes=len(raw_database),
    )

    data = read_json(source_paths["data"])
    prices = read_json(source_paths["prices"])
    coverage = data.get("coverage", {})
    manifest = {
        "schemaVersion": 1,
        "dataVersion": data_version(payloads),
        "asOf": {
            "reportPeriod": coverage.get("period"),
            "previousPeriod": coverage.get("previousPeriod"),
            "filingDateRange": {
                "from": coverage.get("filedFrom", data.get("filedFrom", "Unknown")),
                "to": coverage.get("filedTo", data.get("filedTo", "Unknown")),
            },
            "filingsCheckedThrough": coverage.get(
                "checkedThrough", data.get("filedTo", "Unknown")
            ),
            "filerCount": coverage.get("filerCount"),
            "holdingsCount": coverage.get("holdingCount"),
            "priceDate": prices.get("metadata", {}).get("priceDate", "Unknown"),
            "valueReferenceDate": coverage.get("valueNormalization", {}).get(
                "referenceDate"
            ),
            "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        },
        "payloads": payloads,
    }
    atomic_json(MANIFEST_PATH, manifest)
    if remove_raw_database:
        source_paths["database"].unlink()
    return manifest


def prices_only(repository: str) -> dict[str, Any]:
    if not MANIFEST_PATH.is_file():
        raise FileNotFoundError(
            "No remote manifest exists. Run the weekly full-snapshot workflow first."
        )
    manifest = read_json(MANIFEST_PATH)
    if manifest.get("schemaVersion") != 1 or not manifest.get("payloads"):
        raise ValueError("Existing data/manifest.json has an unsupported format.")
    price_source = ROOT / "prices.json"
    if not price_source.is_file():
        raise FileNotFoundError("prices.json is missing; run scripts/update_prices.py first.")
    STAGING_DIRECTORY.mkdir(parents=True, exist_ok=True)
    # A queued daily run may start from a checkout that predates the weekly
    # manifest commit, so rebuild every payload descriptor from the staged
    # files actually being published instead of trusting the checked-out
    # manifest's URLs, sizes, or checksums.
    for key, (_source_name, staged_name) in PAYLOAD_FILES.items():
        staged_path = STAGING_DIRECTORY / staged_name
        if key == "prices" or not staged_path.is_file():
            continue
        extra = {}
        if key == "database":
            extra = {
                "compression": "gzip",
                "databaseSizeBytes": len(gzip.decompress(staged_path.read_bytes())),
            }
        manifest["payloads"][key] = descriptor(
            staged_path, payload_url(repository, staged_name), **extra
        )

    
    price_asset = STAGING_DIRECTORY / PAYLOAD_FILES["prices"][1]
    shutil.copyfile(price_source, price_asset)
    manifest["payloads"]["prices"] = descriptor(
        price_asset, payload_url(repository, price_asset.name)
    )
    prices = read_json(price_source)
    manifest["dataVersion"] = data_version(manifest["payloads"])
    manifest["asOf"].update(
        {
            "priceDate": prices.get("metadata", {}).get("priceDate", "Unknown"),
            "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
    )
    atomic_json(MANIFEST_PATH, manifest)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--repository",
        help="Public GitHub repository owner/name; Actions supplies GITHUB_REPOSITORY.",
    )
    parser.add_argument(
        "--prices-only",
        action="store_true",
        help="Update only prices.json and its manifest entry.",
    )
    args = parser.parse_args()
    repository = repository_name(args.repository)
    manifest = (
        prices_only(repository) if args.prices_only else full_build(repository)
    )
    print(f"Manifest: {MANIFEST_PATH.relative_to(ROOT)}")
    print(f"Data version: {manifest['dataVersion']}")
    for key, entry in manifest["payloads"].items():
        print(f"{key}: {entry['sizeBytes']:,} bytes · sha256 {entry['sha256']}")
    if not args.prices_only:
        print(
            "Bundled compressed SQLite: "
            f"{(ASSET_DIRECTORY / 'whaletrack.db.gz').stat().st_size:,} bytes"
        )


if __name__ == "__main__":
    main()
