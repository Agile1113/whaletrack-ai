import gzip
import hashlib
import json
import sqlite3
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.update_13f import (  # noqa: E402
    classify_value_units,
    discover_latest_period,
    eligible,
    is_thousand_unit_value,
    map_ticker,
    normalize_company,
    previous_quarter_period,
    quarter_periods,
    report_archive_filename,
    selected_filings,
)


class CollectorRulesTests(unittest.TestCase):
    def test_quarter_detection_rolls_to_q4_when_february_filings_exist(self):
        available = {
            "2026-12-31": [
                {"period_ending": "2026-12-31", "adsh": "q4-filing"}
            ],
            "2026-09-30": [
                {"period_ending": "2026-09-30", "adsh": "q3-filing"}
            ],
        }

        def filing_search(period, start, end):
            self.assertEqual(end, "2027-02-20")
            return available.get(period, [])

        current, filings = discover_latest_period(date(2027, 2, 20), filing_search)
        self.assertEqual(current, "2026-12-31")
        self.assertEqual(previous_quarter_period(current), "2026-09-30")
        self.assertEqual([row["adsh"] for row in filings], ["q4-filing"])
        self.assertEqual(
            quarter_periods(date(2027, 2, 20))[:2],
            ["2026-12-31", "2026-09-30"],
        )
        self.assertEqual(
            report_archive_filename(current),
            "01dec2026-28feb2027_form13f.zip",
        )

    def test_latest_completed_quarter_falls_back_when_newer_quarter_has_no_filings(self):
        current, _ = discover_latest_period(
            date(2027, 1, 15),
            lambda period, _start, _end: (
                [{"period_ending": period}] if period == "2026-09-30" else []
            ),
        )
        self.assertEqual(current, "2026-09-30")
        self.assertEqual(previous_quarter_period(current), "2026-06-30")

    def test_filter_keeps_sole_and_defined_share_rows(self):
        base = {
            "SSHPRNAMTTYPE": "SH",
            "PUTCALL": "",
            "OTHERMANAGER": "",
        }
        self.assertTrue(eligible({**base, "INVESTMENTDISCRETION": "SOLE"}))
        self.assertTrue(eligible({**base, "INVESTMENTDISCRETION": "DFND"}))
        self.assertFalse(eligible({**base, "INVESTMENTDISCRETION": "OTR"}))
        self.assertFalse(eligible({**base, "INVESTMENTDISCRETION": "SHARED"}))
        self.assertFalse(eligible({**base, "INVESTMENTDISCRETION": "SOLE", "PUTCALL": "CALL"}))
        self.assertFalse(eligible({**base, "INVESTMENTDISCRETION": "SOLE", "OTHERMANAGER": "1"}))
        self.assertFalse(eligible({**base, "SSHPRNAMTTYPE": "PRN", "INVESTMENTDISCRETION": "SOLE"}))

    def test_latest_restatement_replaces_original_and_keeps_later_new_holdings(self):
        def filing(accession, date, amendment=""):
            return {
                "accession": accession,
                "cik": "1",
                "date": date,
                "reportType": "13F HOLDINGS REPORT",
                "amendmentType": amendment,
            }

        rows = [
            filing("original", "2026-10-15"),
            filing("restatement", "2026-11-20", "RESTATEMENT"),
            filing("new-position", "2026-11-30", "NEW HOLDINGS"),
            filing("duplicate-new-position", "2026-11-30", "NEW HOLDINGS"),
        ]
        selected = selected_filings(rows + [rows[1]])
        self.assertEqual(
            [row["accession"] for row in selected],
            ["restatement", "duplicate-new-position", "new-position"],
        )

    def test_normalizer_expands_common_sec_abbreviations(self):
        self.assertEqual(
            normalize_company("CISCO SYS INC"),
            normalize_company("Cisco Systems"),
        )
        self.assertEqual(
            map_ticker("LOWES COS INC", "COM", {"LOWE S": [{"ticker": "LOW"}]}),
            "LOW",
        )
        self.assertEqual(
            map_ticker("Amazon Com Inc", "COM", {"AMAZON": [{"ticker": "AMZN"}]}),
            "AMZN",
        )

    def test_price_check_identifies_13f_values_reported_in_thousands(self):
        shares = 98_564_193
        raw_value = 24_557_269
        q3_close = 249.15
        self.assertTrue(is_thousand_unit_value(raw_value, shares, q3_close))
        self.assertFalse(
            is_thousand_unit_value(raw_value * 1000, shares, q3_close)
        )
        units = classify_value_units(
            {
                "AMZN": {"80255": [shares, raw_value]},
                "AAPL": {"80255": [134_738_095, 44_870_481]},
            },
            {"AMZN": q3_close, "AAPL": 333.94},
        )
        self.assertEqual(units["80255"], "thousands")


class GeneratedSnapshotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads((ROOT / "data13f.json").read_text())
        cls.funds = json.loads((ROOT / "funds.json").read_text())
        cls.prices = json.loads((ROOT / "prices.json").read_text())
        cls.database_temp = tempfile.TemporaryDirectory(prefix="whaletrack-db-test-")
        cls.database_path = Path(cls.database_temp.name) / "whaletrack.db"
        compressed = (ROOT / "assets" / "whaletrack.db.gz").read_bytes()
        cls.database_path.write_bytes(gzip.decompress(compressed))
        cls.database = sqlite3.connect(cls.database_path)

    @classmethod
    def tearDownClass(cls):
        cls.database.close()
        cls.database_temp.cleanup()

    def test_q3_snapshot_covers_late_filings_and_has_s_p_search_universe(self):
        coverage = self.data["coverage"]
        self.assertEqual(coverage["period"], "2026-09-30")
        self.assertEqual(coverage["previousPeriod"], "2026-06-30")
        self.assertEqual(coverage["filedFrom"], "2026-10-01")
        self.assertGreaterEqual(coverage["filedTo"], "2026-12-01")
        self.assertGreaterEqual(coverage["checkedThrough"], "2026-12-30")
        self.assertGreaterEqual(coverage["filerCount"], 1000)
        self.assertGreaterEqual(coverage["holdingCount"], 100_000)
        self.assertEqual(len(self.data["universe"]), 503)
        self.assertEqual(len(self.data["stocks"]), 503)
        self.assertGreaterEqual(coverage["matchedTickerCount"], 450)
        self.assertGreater(coverage["filingCount"], coverage["filerCount"])
        self.assertIn("2026-09-30", coverage["postBulkFilings"])
        self.assertIn("2026-06-30", coverage["postBulkFilings"])

    def test_sqlite_snapshot_matches_json_and_stays_compact(self):
        coverage = self.data["coverage"]
        version = self.database.execute("PRAGMA user_version").fetchone()[0]
        self.assertEqual(version, 1)
        self.assertEqual(self.database.execute("PRAGMA page_size").fetchone()[0], 8192)
        meta = dict(self.database.execute("SELECT key, value FROM meta"))
        self.assertEqual(
            self.database.execute("PRAGMA integrity_check").fetchone()[0], "ok"
        )
        self.assertEqual(json.loads(meta["datasetId"]), self.data["datasetId"])
        self.assertEqual(
            json.loads(meta["valueNormalization"]),
            coverage["valueNormalization"],
        )
        self.assertEqual(json.loads(meta["filerCount"]), coverage["filerCount"])
        self.assertEqual(json.loads(meta["holdingCount"]), coverage["holdingCount"])
        self.assertEqual(
            self.database.execute("SELECT COUNT(*) FROM stock_holders").fetchone()[0],
            coverage["filteredStockPositionCount"],
        )
        self.assertGreater(
            self.database.execute("SELECT COUNT(*) FROM position_changes").fetchone()[0],
            1000,
        )
        compressed_database = ROOT / "assets" / "whaletrack.db.gz"
        self.assertLess(compressed_database.stat().st_size, 30 * 1024 * 1024)
        self.assertFalse((ROOT / "assets" / "whaletrack.db").exists())

    def test_fund_search_and_daily_close_assets_are_consistent(self):
        self.assertEqual(len(self.funds["funds"]), self.data["coverage"]["filerCount"])
        self.assertGreaterEqual(len(self.funds["funds"]), 1000)
        self.assertEqual(self.prices["metadata"]["tickerCount"], 503)
        self.assertEqual(self.prices["metadata"]["source"], "Yahoo Finance chart API")
        self.assertGreater(self.prices["metadata"]["availableCount"], 450)
        self.assertRegex(self.prices["metadata"]["priceDate"], r"^\d{4}-\d{2}-\d{2}$")
        for ticker in self.data["universe"]:
            quote = self.prices[ticker["ticker"]]
            self.assertIn(quote["status"], {"available", "stale", "unavailable"})
            if quote["status"] == "available":
                self.assertGreater(quote["close"], 0)
                self.assertLessEqual(quote["date"], self.prices["metadata"]["priceDate"])

    def test_amzn_price_t_rowe_values_are_normalized_in_all_outputs(self):
        audit = self.data["coverage"]["valueNormalization"]
        self.assertEqual(audit["algorithmVersion"], "period-close-value-unit-v1")
        self.assertEqual(audit["referenceDate"], "2026-09-30")
        self.assertGreaterEqual(audit["correctedFilerCount"], 1)

        amzn = self.data["stocks"]["AMZN"]
        holder = next(row for row in amzn["topHolders"] if row["cik"] == "80255")
        self.assertEqual(holder["shares"], 98_564_193)
        self.assertEqual(holder["value"], 24_557_269_000)

        fund = next(row for row in self.funds["funds"] if row["cik"] == "80255")
        self.assertEqual(fund["filteredValue"], 858_938_362_000)
        self.assertEqual(fund["valueUnitStatus"], "checked_usd")
        top_amzn = next(
            row for row in fund["top"] if row["issuer"] == "AMAZON COM INC"
        )
        self.assertEqual(top_amzn["value"], 24_557_269_000)

        db_holder = self.database.execute(
            "SELECT value FROM stock_holders WHERE ticker='AMZN' AND cik='80255'"
        ).fetchone()[0]
        self.assertEqual(db_holder, 24_557_269_000)
        change_value = self.database.execute(
            "SELECT value FROM position_changes WHERE ticker='AMZN' AND cik='80255'"
        ).fetchone()[0]
        self.assertEqual(change_value, 24_557_269_000)

    def test_fund_totals_show_when_value_units_could_not_be_checked(self):
        funds = self.funds["funds"]
        self.assertEqual(len(funds), self.data["coverage"]["filerCount"])
        self.assertTrue(
            any(fund["valueUnitStatus"] == "unverified" for fund in funds)
        )
        counts = self.data["coverage"]["valueNormalization"]["fundValueStatusCounts"]
        self.assertEqual(sum(counts.values()), len(funds))
        self.assertGreater(counts["unverified"], 0)

    def test_remote_manifest_checksums_and_release_assets_match(self):
        manifest = json.loads((ROOT / "data" / "manifest.json").read_text())
        self.assertEqual(manifest["schemaVersion"], 1)
        self.assertEqual(manifest["asOf"]["priceDate"], self.prices["metadata"]["priceDate"])
        self.assertEqual(manifest["asOf"]["reportPeriod"], self.data["coverage"]["period"])
        self.assertEqual(
            manifest["asOf"]["previousPeriod"],
            self.data["coverage"]["previousPeriod"],
        )
        self.assertEqual(
            manifest["asOf"]["valueReferenceDate"],
            self.data["coverage"]["valueNormalization"]["referenceDate"],
        )
        self.assertEqual(
            manifest["asOf"]["filingsCheckedThrough"],
            self.data["coverage"]["checkedThrough"],
        )
        self.assertEqual(manifest["asOf"]["filerCount"], self.data["coverage"]["filerCount"])
        self.assertEqual(
            manifest["asOf"]["holdingsCount"],
            self.data["coverage"]["holdingCount"],
        )
        release_dir = ROOT / "data" / "feed-staging"
        for key, filename in {
            "data": "whaletrack-data13f.json",
            "funds": "whaletrack-funds.json",
            "prices": "whaletrack-prices.json",
            "database": "whaletrack.db.gz",
        }.items():
            path = release_dir / filename
            payload = manifest["payloads"][key]
            body = path.read_bytes()
            self.assertEqual(len(body), payload["sizeBytes"])
            self.assertEqual(hashlib.sha256(body).hexdigest(), payload["sha256"])
            self.assertTrue(
                payload["url"].startswith(
                    "https://raw.githubusercontent.com/"
                )
            )
            self.assertIn("/data-feed/data/", payload["url"])
        self.assertEqual(manifest["payloads"]["database"]["compression"], "gzip")
        self.assertEqual(
            manifest["payloads"]["database"]["databaseSizeBytes"],
            self.database_path.stat().st_size,
        )
        self.assertEqual(
            gzip.decompress((release_dir / "whaletrack.db.gz").read_bytes()),
            self.database_path.read_bytes(),
        )


if __name__ == "__main__":
    unittest.main()
