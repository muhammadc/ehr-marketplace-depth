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
    "vendor_mcp_ai",
    "vendor_public_claims",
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

    for tbl in ("ehr_vendors", "api_capabilities", "commercial_terms", "coverage_audits", "vendor_mcp_ai"):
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

    for vid, g10_cnt, lan_tot, lan_200, f_tot, f_rd, f_wr, ehr_launch, cap_cnt, cov_status in rows:
        if vid not in ONC_G10_EXEMPT_VENDORS:
            assert g10_cnt is not None and g10_cnt > 0, f"{vid} missing active CHPL §170.315(g)(10) certified modules"
            assert lan_tot is not None and lan_tot > 0, f"{vid} missing Lantern / SBUL endpoints"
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


# ---------------------------------------------------------------------------
# 6. EQUAL-FOOTING & DATA INTEGRITY INVARIANTS (DEC 2026 RE-AUDIT)
# ---------------------------------------------------------------------------
def test_veradigm_practice_fusion_non_overlap(con: duckdb.DuckDBPyConnection) -> None:
    vendors_cfg = json.loads((CONFIG_DIR / "vendors.json").read_text(encoding="utf-8"))["vendors"]
    by_id = {v["vendor_id"]: v for v in vendors_cfg}
    ver_names = [n.lower() for n in by_id["veradigm"].get("lantern_developer_names", [])]
    assert not any("practice fusion" in n for n in ver_names), (
        f"Veradigm lantern_developer_names must not double-count Practice Fusion: {ver_names}"
    )
    ver_ep, pf_ep = con.execute(
        """
        SELECT
            MAX(CASE WHEN vendor_id = 'veradigm' THEN lantern_total_endpoints END),
            MAX(CASE WHEN vendor_id = 'practice_fusion' THEN lantern_total_endpoints END)
        FROM api_capabilities
        """
    ).fetchone()
    assert ver_ep and ver_ep < 6000, f"Veradigm endpoints appear double-counted: {ver_ep}"
    assert pf_ep and pf_ep > 5000, f"Practice Fusion endpoints unexpectedly low: {pf_ep}"
    assert ver_ep != pf_ep, "Veradigm and Practice Fusion endpoints must be distinct"


def test_fhir_facade_deinflation_and_medplum_preservation(con: duckdb.DuckDBPyConnection) -> None:
    rows = {
        r[0]: {"write": r[1], "tier": r[2], "facade": bool(r[3])}
        for r in con.execute(
            """
            SELECT vendor_id, fhir_write_resource_count, fhir_write_access_tier, is_fhir_engine_facade
            FROM api_capabilities
            """
        ).fetchall()
    }
    # Medplum & Canvas Medical must retain verified public self-serve FHIR writes
    assert rows["medplum"]["write"] == 146, f"Medplum must preserve 146 real FHIR writes, got {rows['medplum']}"
    assert rows["medplum"]["tier"] == "public_self_serve"
    assert rows["medplum"]["facade"] is False
    assert rows["canvas_medical"]["write"] >= 20, f"Canvas Medical must preserve real FHIR writes, got {rows['canvas_medical']}"
    assert rows["canvas_medical"]["tier"] == "public_self_serve"
    assert rows["canvas_medical"]["facade"] is False

    # Generic FHIR engine facades / policy-read-only servers must be reconciled to 0 verified writes
    expected_facades = {
        "elation", "tebra", "trubridge", "healthie",
        "veradigm", "altera", "pointclickcare", "practice_fusion",
    }
    for vid in expected_facades:
        assert rows[vid]["facade"] is True, f"{vid} should be flagged is_fhir_engine_facade=True"
        assert rows[vid]["write"] == 0, f"{vid} facade should reconcile verified FHIR writes to 0, got {rows[vid]['write']}"


def test_registration_pricing_mcp_claims_and_two_axis_coverage(con: duckdb.DuckDBPyConnection) -> None:
    valid_reg = {
        "instant_self_serve", "click_through_review", "email_or_pdf_packet",
        "partner_application_gate", "closed_no_registration",
    }
    valid_price = {
        "verified_zero", "published_dollar_schedule", "plan_gated_published",
        "opaque_nda_quote", "exempt_closed",
    }
    valid_mcp = {"runtime_data_mcp", "outbound_mcp_client", "docs_mcp_only", "none"}
    valid_byom = {"open_byom_rw", "partner_gated_3p_ai", "internal_ai_walled_garden"}

    reg_rows = con.execute("SELECT vendor_id, registration_mechanism FROM ehr_vendors").fetchall()
    assert len(reg_rows) == 35
    for vid, rm in reg_rows:
        assert rm in valid_reg, f"Invalid registration_mechanism {rm!r} for {vid}"

    price_rows = con.execute("SELECT vendor_id, pricing_transparency FROM commercial_terms").fetchall()
    assert len(price_rows) == 35
    for vid, pt in price_rows:
        assert pt in valid_price, f"Invalid pricing_transparency {pt!r} for {vid}"

    mcp_rows = con.execute("SELECT vendor_id, mcp_classification, byom_posture FROM vendor_mcp_ai").fetchall()
    assert len(mcp_rows) == 35
    for vid, mc, bp in mcp_rows:
        assert mc in valid_mcp, f"Invalid mcp_classification {mc!r} for {vid}"
        assert bp in valid_byom, f"Invalid byom_posture {bp!r} for {vid}"

    claims_cnt = dict(
        con.execute("SELECT vendor_id, COUNT(*) FROM vendor_public_claims GROUP BY vendor_id").fetchall()
    )
    assert set(claims_cnt.keys()) == EXPECTED_VENDORS, "Every vendor must have verified public claims"
    for vid, cnt in claims_cnt.items():
        assert cnt >= 2, f"{vid} has only {cnt} public claims (expected >= 2)"

    # Verify 420 2-axis workflow cells
    wf_cfg = json.loads((CONFIG_DIR / "api_workflows.json").read_text(encoding="utf-8"))
    vp_map = wf_cfg["vendor_proprietary"]
    cell_cnt = 0
    for wf in wf_cfg["workflows"]:
        for vid in EXPECTED_VENDORS:
            cell = vp_map[vid][wf["id"]]
            assert cell.get("protocol_direction"), f"Missing protocol_direction on {wf['id']} × {vid}"
            assert cell.get("access_tier"), f"Missing access_tier on {wf['id']} × {vid}"
            assert cell.get("write_access_tier"), f"Missing write_access_tier on {wf['id']} × {vid}"
            cell_cnt += 1
    assert cell_cnt == 420

    # Verify vendor_portals_audit.json exists and has 0 dead primary URLs
    pa_path = AUDITS_DIR / "vendor_portals_audit.json"
    assert pa_path.exists(), f"Missing {pa_path}"
    pa = json.loads(pa_path.read_text(encoding="utf-8"))
    assert pa.get("unique_urls_checked", 0) >= 250
    reach = pa.get("reachability_summary", {})
    dead_cnt = reach.get("dead_4xx", 0) + reach.get("dead_5xx", 0) + reach.get("dns_or_conn_error", 0)
    assert dead_cnt == 0, f"Found {dead_cnt} dead primary vendor URLs in vendor_portals_audit.json: {reach}"


# ---------------------------------------------------------------------------
# 7. DECLARATIVE ARCHITECTURE & COLLECTOR REGISTRY INVARIANTS
# ---------------------------------------------------------------------------
def test_declarative_vendor_metadata_and_collector_registry() -> None:
    from pipeline.collectors.registry import COLLECTOR_REGISTRY, build_collector_runners
    from pipeline.common import ROOT_DIR

    valid_groups = {"acute", "ambulatory", "specialty", "modern", "behavioral", "post_acute"}
    vendors_cfg = json.loads((CONFIG_DIR / "vendors.json").read_text(encoding="utf-8"))["vendors"]
    dataset = json.loads((ROOT_DIR / "web" / "data" / "dataset.json").read_text(encoding="utf-8"))
    ds_by_id = {v["vendor_id"]: v for v in dataset["vendors"]}

    assert len(vendors_cfg) == 35
    for v in vendors_cfg:
        vid = v["vendor_id"]
        assert isinstance(v.get("short_name"), str) and v["short_name"].strip(), f"Missing short_name for {vid}"
        assert v.get("care_setting_group") in valid_groups, f"Invalid care_setting_group for {vid}: {v.get('care_setting_group')}"
        assert isinstance(v.get("is_g10_exempt"), bool), f"Missing boolean is_g10_exempt for {vid}"
        assert "fee_display_snippet" in v, f"Missing fee_display_snippet key for {vid}"
        cf = v.get("company_facts")
        assert isinstance(cf, dict), f"Missing company_facts for {vid}"
        for cf_key in ("founded", "headquarters", "ownership", "markets_served"):
            assert cf.get(cf_key), f"Missing company_facts.{cf_key} for {vid}"

        dsv = ds_by_id[vid]
        assert dsv["short_name"] == v["short_name"], f"dataset.json short_name mismatch for {vid}"
        assert dsv["care_setting_group"] == v["care_setting_group"], f"dataset.json care_setting_group mismatch for {vid}"
        assert isinstance(dsv["is_g10_exempt"], bool), f"dataset.json is_g10_exempt missing for {vid}"
        assert "fee_display_snippet" in dsv, f"dataset.json fee_display_snippet missing for {vid}"
        assert dsv.get("company_facts") == cf, f"dataset.json company_facts mismatch for {vid}"

        ehr_page = ROOT_DIR / "web" / "ehr" / vid / "index.html"
        assert ehr_page.exists(), f"Missing static shareable EHR page: {ehr_page}"
        ehr_html = ehr_page.read_text(encoding="utf-8")
        assert '<base href="../../" />' in ehr_html, f"Missing relative base tag in {ehr_page}"
        assert f"/og/{vid}.png" in ehr_html, f"Missing vendor OG image tag in {ehr_page}"
        og_png = ROOT_DIR / "web" / "og" / f"{vid}.png"
        assert og_png.exists() and og_png.stat().st_size > 10_000, f"Missing or invalid OG PNG card: {og_png}"

    # Verify all 35 vendors have a registered callable collector adapter
    assert len(COLLECTOR_REGISTRY) == 35
    runners = build_collector_runners()
    assert set(runners.keys()) == EXPECTED_VENDORS, f"Collector registry mismatch: {set(runners.keys()) ^ EXPECTED_VENDORS}"
    assert all(callable(fn) for fn in runners.values())

    # Verify dataset data_collected_at reflects actual primary-source collection timestamps (not UI rebuilds)
    collection_ts = [
        ts
        for ts in (
            [v["metrics"].get("fetched_at") for v in dataset["vendors"]]
            + [v["coverage"].get("audited_at") for v in dataset["vendors"]]
            + [r.get("fetched_at") for r in dataset["api_explorer"]["fhir_routes"].values()]
            + [s.get("fetched_at") for s in dataset["api_explorer"]["proprietary_specs"].values()]
            + [dataset.get("audits", {}).get("vendor_portals", {}).get("audited_at")]
        )
        if ts
    ]
    assert dataset.get("data_collected_at") == max(collection_ts), (
        f"dataset.json data_collected_at ({dataset.get('data_collected_at')}) must equal max collection timestamp ({max(collection_ts)})"
    )
    assert dataset.get("generated_at") == dataset.get("data_collected_at")

    # Guard against hardcoded vendor-ID lookup tables creeping back into frontend JS
    js_dir = ROOT_DIR / "web" / "js"
    for js_file in sorted(js_dir.rglob("*.js")):
        src = js_file.read_text(encoding="utf-8")
        for forbidden in ("VENDOR_SEGMENT_GROUP", "postAcuteExempt", "SHORT_VENDOR_LABELS", "buildVendorTopAppsIndex"):
            assert forbidden not in src, f"Forbidden symbol {forbidden!r} found in {js_file}"

