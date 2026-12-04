"""Phase 3: External Verification & Audit Harness (pytest + SQL invariants)."""
from __future__ import annotations

import csv
import io
import json
import re
from collections import defaultdict
from pathlib import Path
from typing import Any

import duckdb
import pytest

from pipeline.common import AUDITS_DIR, CONFIG_DIR, DB_DIR, RAW_DIR, normalize_name, utc_now_iso

DB_PATH = DB_DIR / "ehr_marketplaces.duckdb"
REQUIRED_TABLES = {
    "ehr_vendors",
    "raw_listings",
    "canonical_apps",
    "marketplace_observations",
    "api_capabilities",
    "commercial_terms",
    "coverage_audits",
}
EXPECTED_VENDORS = {
    v["vendor_id"]
    for v in json.loads((CONFIG_DIR / "vendors.json").read_text(encoding="utf-8"))["vendors"]
}
# Post-acute SNF/home-health/hospice & non-CEHRT behavioral health EHRs exempt from mandatory CMS ONC g(10) certification
ONC_G10_EXEMPT_VENDORS = {"matrixcare", "wellsky", "homecare_homebase", "simplepractice"}


@pytest.fixture(scope="module")
def con() -> duckdb.DuckDBPyConnection:
    assert DB_PATH.exists(), f"DuckDB warehouse missing at {DB_PATH}"
    c = duckdb.connect(str(DB_PATH), read_only=True)
    yield c
    c.close()


# ---------------------------------------------------------------------------
# 1. SCHEMA & INVARIANT CHECKS
# ---------------------------------------------------------------------------
def test_required_tables_and_thirty_five_vendor_cohort(con: duckdb.DuckDBPyConnection) -> None:
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    missing = REQUIRED_TABLES - tables
    assert not missing, f"Missing required DuckDB tables: {missing}"
    assert len(EXPECTED_VENDORS) == 35, f"Expected 35 vendors in config/vendors.json, got {len(EXPECTED_VENDORS)}"

    for tbl in ("ehr_vendors", "api_capabilities", "commercial_terms", "coverage_audits"):
        vids = {r[0] for r in con.execute(f"SELECT vendor_id FROM {tbl}").fetchall()}
        assert vids == EXPECTED_VENDORS, f"{tbl} vendor mismatch: {vids ^ EXPECTED_VENDORS}"


def test_zero_duplicate_keys_and_100pct_provenance(con: duckdb.DuckDBPyConnection) -> None:
    for tbl in ("raw_listings", "marketplace_observations"):
        total, distinct_keys = con.execute(
            f"SELECT COUNT(*), COUNT(DISTINCT vendor_id || '::' || external_id) FROM {tbl}"
        ).fetchone()
        assert total > 0, f"{tbl} is empty"
        assert total == distinct_keys, f"Duplicate (vendor_id, external_id) keys found in {tbl}: {total} vs {distinct_keys}"

        bad_prov = con.execute(
            f"""
            SELECT COUNT(*) FROM {tbl}
            WHERE source_url IS NULL OR TRIM(source_url) = ''
               OR raw_payload_sha256 IS NULL OR LENGTH(raw_payload_sha256) != 64
               OR fetched_at IS NULL OR TRIM(fetched_at) = ''
            """
        ).fetchone()[0]
        assert bad_prov == 0, f"{bad_prov} rows in {tbl} missing complete provenance (source_url/sha256/fetched_at)"

    # Assert 100% depth_tier_evidence & valid tier enum
    bad_tier = con.execute(
        """
        SELECT COUNT(*) FROM marketplace_observations
        WHERE depth_tier NOT IN ('T0', 'T1', 'T2', 'T3', 'U')
           OR depth_tier_evidence IS NULL OR TRIM(depth_tier_evidence) = ''
        """
    ).fetchone()[0]
    assert bad_tier == 0, f"{bad_tier} observations have invalid depth_tier or empty evidence"


def test_referential_integrity_canonical_apps(con: duckdb.DuckDBPyConnection) -> None:
    orphans = con.execute(
        """
        SELECT COUNT(*) FROM marketplace_observations o
        LEFT JOIN canonical_apps c ON o.canonical_app_id = c.canonical_app_id
        WHERE c.canonical_app_id IS NULL
        """
    ).fetchone()[0]
    assert orphans == 0, f"{orphans} marketplace_observations reference missing canonical_app_id"

    bad_ehr_counts = con.execute(
        """
        SELECT COUNT(*) FROM canonical_apps c
        JOIN (
            SELECT canonical_app_id, COUNT(DISTINCT vendor_id) AS actual_ehrs
            FROM marketplace_observations
            GROUP BY canonical_app_id
        ) x ON c.canonical_app_id = x.canonical_app_id
        WHERE c.ehr_count != x.actual_ehrs
        """
    ).fetchone()[0]
    assert bad_ehr_counts == 0, f"{bad_ehr_counts} canonical_apps have stale ehr_count"


# ---------------------------------------------------------------------------
# 2. COMPLETENESS RECONCILIATION
# ---------------------------------------------------------------------------
def test_completeness_reconciliation(con: duckdb.DuckDBPyConnection) -> None:
    rows = con.execute(
        """
        SELECT vendor_id, portal_reported_total, unique_retrieved_count, coverage_status, gate_notes
        FROM coverage_audits
        """
    ).fetchall()
    assert len(rows) == 35, f"Expected 35 rows in coverage_audits, got {len(rows)}"

    for vid, reported, retrieved, status, notes in rows:
        assert status in ("complete_public", "partial_gated", "gated_unavailable"), f"Invalid coverage_status {status} for {vid}"
        assert notes and len(notes) > 20, f"Missing gate/coverage notes for {vid}"
        if status == "complete_public":
            assert reported is not None and reported > 0, f"{vid} marked complete_public but portal_reported_total={reported}"
            assert retrieved == reported, (
                f"Completeness failure for {vid}: unique_retrieved_count ({retrieved}) != portal_reported_total ({reported})"
            )
        elif status == "partial_gated":
            assert retrieved > 0, f"{vid} marked partial_gated with 0 rows"
            if reported is not None:
                assert retrieved == reported, f"Public slice mismatch for {vid}: {retrieved} vs {reported}"
        elif status == "gated_unavailable":
            assert retrieved == 0, f"{vid} marked gated_unavailable but retrieved={retrieved}"
            assert reported is None, f"{vid} marked gated_unavailable should have portal_reported_total=None"

        # Cross-check DuckDB row count equals manifest unique_retrieved_count
        db_cnt = con.execute(
            "SELECT COUNT(*) FROM marketplace_observations WHERE vendor_id = ?", [vid]
        ).fetchone()[0]
        assert db_cnt == retrieved, f"DuckDB row count ({db_cnt}) != manifest ({retrieved}) for {vid}"


# ---------------------------------------------------------------------------
# 3. CANARY APP TEST SUITE (RECALL, ENTITY RESOLUTION, DEPTH TIER)
# ---------------------------------------------------------------------------
def test_canary_apps_recall_and_entity_resolution(con: duckdb.DuckDBPyConnection) -> None:
    canaries = json.loads((CONFIG_DIR / "canary_apps.json").read_text(encoding="utf-8"))["canaries"]
    obs = con.execute(
        """
        SELECT vendor_id, external_id, canonical_app_id, app_name, app_vendor_name,
               final_root_domain, depth_tier, taxonomy_category
        FROM marketplace_observations
        WHERE NOT is_non_api_or_service
        """
    ).fetchall()

    tier_order = {"T0": 0, "U": 1, "T1": 2, "T2": 3, "T3": 4}
    found_multi = 0
    single_canonical_passes = 0
    canary_report: list[dict[str, Any]] = []

    for c in canaries:
        c_doms = {d.lower() for d in c["domains"]}
        c_aliases = [normalize_name(a) for a in c["aliases"]]
        matches = []
        for row in obs:
            vid, ext_id, cid, aname, vname, fdom, dtier, tcat = row
            na = normalize_name(aname)
            nv = normalize_name(vname)
            dom_hit = bool(fdom and fdom.lower() in c_doms)
            alias_hit = any(
                (a == na or a == nv or (len(a) >= 5 and (f" {a} " in f" {na} " or f" {a} " in f" {nv} ")))
                for a in c_aliases
            )
            if dom_hit or alias_hit:
                matches.append({
                    "vendor_id": vid,
                    "app_name": aname,
                    "canonical_app_id": cid,
                    "depth_tier": dtier,
                    "taxonomy_category": tcat,
                    "domain": fdom,
                })

        matched_ehrs = sorted({m["vendor_id"] for m in matches})
        distinct_cids = sorted({m["canonical_app_id"] for m in matches})
        max_tier = max((m["depth_tier"] for m in matches), key=lambda t: tier_order.get(t, 0)) if matches else None

        if len(matched_ehrs) >= 2:
            found_multi += 1
            if len(distinct_cids) == 1:
                single_canonical_passes += 1

        canary_report.append({
            "canary": c["name"],
            "matched_ehrs": matched_ehrs,
            "distinct_canonical_ids": distinct_cids,
            "single_canonical_resolved": len(distinct_cids) == 1 if matches else False,
            "max_depth_tier": max_tier,
            "expected_min_tier": c["expected_min_tier"],
            "tier_ok": bool(max_tier and tier_order.get(max_tier, 0) >= tier_order.get(c["expected_min_tier"], 0)),
        })

    # Write canary audit artifact for full transparency
    (AUDITS_DIR / "canary_audit_report.json").write_text(
        json.dumps({"audited_at": utc_now_iso(), "results": canary_report}, indent=2),
        encoding="utf-8",
    )

    # Assertions: strong multi-EHR recall & high canonical-entity merge precision
    assert found_multi >= 15, f"Expected >=15 of 25 canary apps to span >=2 EHRs; got {found_multi}"
    merge_rate = single_canonical_passes / max(1, found_multi)
    assert merge_rate >= 0.80, (
        f"Canary single-entity merge rate too low: {single_canonical_passes}/{found_multi} ({merge_rate:.1%}). "
        f"Split canaries: {[r['canary'] for r in canary_report if len(r['distinct_canonical_ids']) > 1]}"
    )
    tier_ok_cnt = sum(1 for r in canary_report if r["matched_ehrs"] and r["tier_ok"])
    matched_any_cnt = sum(1 for r in canary_report if r["matched_ehrs"])
    assert tier_ok_cnt / max(1, matched_any_cnt) >= 0.85, (
        f"Canary depth-tier accuracy too low: {tier_ok_cnt}/{matched_any_cnt}"
    )


# ---------------------------------------------------------------------------
# 4. REGULATORY & EXTERNAL BENCHMARK TRIANGULATION
# ---------------------------------------------------------------------------
def test_regulatory_and_benchmark_triangulation(con: duckdb.DuckDBPyConnection) -> None:
    rows = con.execute(
        """
        SELECT a.vendor_id, a.chpl_active_g10_count, a.lantern_total_endpoints,
               a.lantern_http_200_endpoints, a.fhir_total_resources,
               a.fhir_read_resource_count, a.fhir_write_resource_count,
               a.smart_supports_ehr_launch, c.unique_retrieved_count, c.coverage_status
        FROM api_capabilities a
        JOIN coverage_audits c ON a.vendor_id = c.vendor_id
        """
    ).fetchall()
    assert len(rows) == 35, f"Expected 35 rows in triangulation join, got {len(rows)}"

    # Load ASTP/ONC historical ecosystem CSV if captured
    onc_csv = RAW_DIR / "regulatory" / "onc_ecosystem_marketplace_history.csv"
    onc_latest_counts: dict[str, dict[str, Any]] = {}
    if onc_csv.exists():
        text = onc_csv.read_text(encoding="utf-8", errors="ignore")
        rdr = list(csv.DictReader(io.StringIO(text)))
        by_src: dict[str, list[dict[str, str]]] = defaultdict(list)
        for r in rdr:
            src = (r.get("source") or r.get("Source") or "").strip().lower()
            if src:
                by_src[src].append(r)
        for src, recs in by_src.items():
            onc_latest_counts[src] = {"total_historical_rows": len(recs), "sample_row": recs[-1]}

    report_vendors: list[dict[str, Any]] = []
    # CGM publishes CHPL g(10) modules on port 7443 which is currently unindexed in Lantern
    unindexed_in_lantern = {"cgm"}

    for vid, g10_cnt, lan_tot, lan_200, f_tot, f_rd, f_wr, ehr_launch, cap_cnt, cov_status in rows:
        if vid not in ONC_G10_EXEMPT_VENDORS:
            assert g10_cnt is not None and g10_cnt > 0, f"{vid} missing active CHPL §170.315(g)(10) certified modules"
            if vid not in unindexed_in_lantern:
                assert lan_tot is not None and lan_tot > 0, f"{vid} missing Lantern endpoints"
                assert f_tot is not None and f_tot > 0, f"{vid} missing live parsed FHIR CapabilityStatement"
                assert f_rd is not None and f_rd > 0, f"{vid} has 0 readable FHIR resources"

        report_vendors.append({
            "vendor_id": vid,
            "captured_marketplace_listings": cap_cnt,
            "coverage_status": cov_status,
            "onc_g10_exempt_post_acute": vid in ONC_G10_EXEMPT_VENDORS,
            "chpl_active_g10_modules": g10_cnt,
            "lantern_total_endpoints": lan_tot,
            "lantern_http_200_pct": round(100.0 * lan_200 / max(1, lan_tot), 2) if lan_tot else 0.0,
            "live_fhir_resources_total": f_tot,
            "live_fhir_write_resources": f_wr,
            "smart_ehr_launch": ehr_launch,
        })

    tri_path = AUDITS_DIR / "triangulation_report.json"
    tri_path.write_text(
        json.dumps(
            {
                "generated_at": utc_now_iso(),
                "vendors": report_vendors,
                "onc_historical_benchmark_sources": onc_latest_counts,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    assert tri_path.exists()


# ---------------------------------------------------------------------------
# 5. STRATIFIED 50-RECORD AUDIT SAMPLE CSV & DETERMINISM
# ---------------------------------------------------------------------------
def test_stratified_audit_sample_csv(con: duckdb.DuckDBPyConnection) -> None:
    csv_path = AUDITS_DIR / "stratified_audit_sample_50.csv"
    assert csv_path.exists(), f"Missing stratified audit CSV at {csv_path}"
    rows = list(csv.DictReader(csv_path.open("r", encoding="utf-8")))
    assert len(rows) == 50, f"Expected exactly 50 rows in audit CSV, got {len(rows)}"
    vendors_in_sample = {r["vendor_id"] for r in rows}
    active_vendors = {
        r[0]
        for r in con.execute(
            "SELECT DISTINCT vendor_id FROM marketplace_observations"
        ).fetchall()
    }
    assert vendors_in_sample == active_vendors, f"Audit CSV missing active vendors: {active_vendors - vendors_in_sample}"
    multi_in_sample = sum(1 for r in rows if int(r["canonical_ehr_count"]) >= 2)
    assert multi_in_sample >= 12, f"Expected >=12 multi-EHR merged records in audit CSV, got {multi_in_sample}"
