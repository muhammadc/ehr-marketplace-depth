"""Export verified DuckDB warehouse tables into a compact, frontend-ready JSON dataset for Phase 4."""
from __future__ import annotations

import json
from collections import defaultdict
from typing import Any

import duckdb

from pipeline.common import AUDITS_DIR, CONFIG_DIR, DB_DIR, WEB_DATA_DIR, utc_now_iso


def export_dataset() -> None:
    db_path = DB_DIR / "ehr_marketplaces.duckdb"
    con = duckdb.connect(str(db_path), read_only=True)
    taxonomy_cfg = json.loads((CONFIG_DIR / "taxonomy.json").read_text(encoding="utf-8"))["categories"]
    vendors_cfg = json.loads((CONFIG_DIR / "vendors.json").read_text(encoding="utf-8"))["vendors"]
    vendors_cfg_by_vid: dict[str, dict[str, Any]] = {v["vendor_id"]: v for v in vendors_cfg}

    # 1. Vendors scorecard combining ehr_vendors, coverage_audits, api_capabilities, commercial_terms, MCP/AI & public claims
    vendor_rows = con.execute("""
        SELECT
            v.vendor_id, v.display_name, v.legal_name, v.primary_segment,
            v.marketplace_name, v.portal_url, v.developer_portal_url,
            v.section_170_404_url, v.proprietary_api_docs_url, v.proprietary_api_summary,
            c.capture_method, c.portal_reported_total, c.unique_retrieved_count,
            c.pagination_limits, c.coverage_status, c.gate_notes, c.audited_at,
            a.chpl_active_g10_count, a.chpl_products_json,
            a.lantern_total_endpoints, a.lantern_http_200_endpoints,
            a.lantern_fhir_r4_endpoints, a.lantern_smart_200_endpoints,
            a.lantern_median_response_sec, a.probed_fhir_base_url, a.fhir_version,
            a.fhir_total_resources, a.fhir_read_resource_count, a.fhir_write_resource_count,
            a.fhir_write_resources_json, a.smart_supports_ehr_launch,
            a.smart_supports_standalone_launch, a.smart_supports_v2,
            a.smart_scopes_count, a.smart_write_scopes_count, a.smart_capabilities_json,
            t.sandbox_access, t.developer_membership_fee, t.marketplace_listing_fee,
            t.provider_api_fee_note, t.commercial_friction_level,
            t.published_benchmark_source, t.published_benchmark_note,
            v.developer_registration_url, v.registration_mechanism, v.registration_notes, v.product_scope_note,
            a.fhir_raw_metadata_write_count, a.fhir_public_write_count, a.fhir_partner_write_count,
            a.fhir_write_access_tier, a.is_fhir_engine_facade, a.fhir_facade_note,
            a.open_consumer_read_count, a.open_consumer_write_count,
            t.pricing_transparency, t.write_fee_model, t.pricing_json
        FROM ehr_vendors v
        JOIN coverage_audits c ON v.vendor_id = c.vendor_id
        JOIN api_capabilities a ON v.vendor_id = a.vendor_id
        JOIN commercial_terms t ON v.vendor_id = t.vendor_id
    """).fetchall()

    mcp_by_vid: dict[str, dict[str, Any]] = {}
    for mrow in con.execute("""
        SELECT
            vendor_id, mcp_classification, mcp_stage, mcp_direction, mcp_access_tier,
            mcp_url, mcp_summary, third_party_mcp_wrappers_json, native_ai_products_json,
            byom_posture, byom_summary, citations_json
        FROM vendor_mcp_ai
    """).fetchall():
        mcp_by_vid[mrow[0]] = {
            "mcp_classification": mrow[1],
            "mcp_stage": mrow[2],
            "mcp_direction": mrow[3],
            "mcp_access_tier": mrow[4],
            "mcp_url": mrow[5],
            "mcp_summary": mrow[6],
            "third_party_mcp_wrappers": json.loads(mrow[7] or "[]"),
            "native_ai_products": json.loads(mrow[8] or "[]"),
            "byom_posture": mrow[9],
            "byom_summary": mrow[10],
            "citations": json.loads(mrow[11] or "[]"),
        }

    claims_by_vid: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for crow in con.execute("""
        SELECT
            vendor_id, claim_index, category, claim_summary, source_title,
            source_date, source_url, empirical_verification_note
        FROM vendor_public_claims
        ORDER BY vendor_id ASC, claim_index ASC
    """).fetchall():
        claims_by_vid[crow[0]].append({
            "category": crow[2],
            "claim_summary": crow[3],
            "source_title": crow[4],
            "source_date": crow[5],
            "source_url": crow[6],
            "empirical_verification_note": crow[7],
        })

    portal_audit_raw: dict[str, Any] = {}
    portal_audit_path = AUDITS_DIR / "vendor_portals_audit.json"
    if portal_audit_path.exists():
        try:
            portal_audit_raw = json.loads(portal_audit_path.read_text(encoding="utf-8"))
        except Exception:
            portal_audit_raw = {}
    portal_audit_vendors = portal_audit_raw.get("vendors") or {}

    # Observation & canonical-deduplicated aggregates per vendor
    # Guarantees: unique(T3+T2+T1+U) + duplicate_tiles + non_api_noise == raw_count
    obs_agg: dict[str, dict[str, Any]] = {}
    for row in con.execute("""
        WITH dedup_sw AS (
            SELECT
                vendor_id,
                canonical_app_id,
                CASE MAX(CASE depth_tier WHEN 'T3' THEN 4 WHEN 'T2' THEN 3 WHEN 'T1' THEN 2 WHEN 'U' THEN 1 ELSE 0 END)
                    WHEN 4 THEN 'T3'
                    WHEN 3 THEN 'T2'
                    WHEN 2 THEN 'T1'
                    ELSE 'U'
                END AS best_tier,
                BOOL_OR(liveness_status NOT IN ('dead_4xx','dead_5xx','dns_or_conn_error')) AS is_live,
                COUNT(*) AS tile_count
            FROM marketplace_observations
            WHERE NOT is_non_api_or_service
            GROUP BY vendor_id, canonical_app_id
        ),
        raw_stats AS (
            SELECT
                vendor_id,
                COUNT(*) AS raw_count,
                SUM(CASE WHEN NOT is_non_api_or_service THEN 1 ELSE 0 END) AS software_tiles,
                SUM(CASE WHEN is_non_api_or_service THEN 1 ELSE 0 END) AS non_api_noise,
                SUM(CASE WHEN is_vendor_native THEN 1 ELSE 0 END) AS vendor_native,
                SUM(CASE WHEN liveness_status IN ('live','redirect_live','live_waf_403') THEN 1 ELSE 0 END) AS live_url_count,
                SUM(CASE WHEN liveness_status IN ('dead_4xx','dead_5xx','dns_or_conn_error') THEN 1 ELSE 0 END) AS dead_url_count,
                SUM(CASE WHEN liveness_status = 'no_url' THEN 1 ELSE 0 END) AS no_url_count,
                MAX(fetched_at) AS last_fetched_at
            FROM marketplace_observations
            GROUP BY vendor_id
        ),
        dedup_stats AS (
            SELECT
                vendor_id,
                COUNT(*) AS unique_software_apps,
                SUM(tile_count - 1) AS duplicate_tiles,
                SUM(CASE WHEN is_live THEN 1 ELSE 0 END) AS adjusted_live_apps,
                SUM(CASE WHEN is_live AND best_tier IN ('T1','T2','T3') THEN 1 ELSE 0 END) AS verified_api_live_apps,
                SUM(CASE WHEN best_tier = 'T3' THEN 1 ELSE 0 END) AS t3_count,
                SUM(CASE WHEN best_tier = 'T2' THEN 1 ELSE 0 END) AS t2_count,
                SUM(CASE WHEN best_tier = 'T1' THEN 1 ELSE 0 END) AS t1_count,
                SUM(CASE WHEN best_tier = 'U' THEN 1 ELSE 0 END) AS u_count
            FROM dedup_sw
            GROUP BY vendor_id
        )
        SELECT
            r.vendor_id,
            r.raw_count,
            COALESCE(d.unique_software_apps, 0) AS software_apps,
            r.non_api_noise,
            r.vendor_native,
            COALESCE(d.adjusted_live_apps, 0) AS adjusted_live_apps,
            COALESCE(d.verified_api_live_apps, 0) AS verified_api_live_apps,
            COALESCE(d.t3_count, 0) AS t3_count,
            COALESCE(d.t2_count, 0) AS t2_count,
            COALESCE(d.t1_count, 0) AS t1_count,
            r.non_api_noise AS t0_count,
            COALESCE(d.u_count, 0) AS u_count,
            r.live_url_count,
            r.dead_url_count,
            r.no_url_count,
            r.last_fetched_at,
            COALESCE(d.duplicate_tiles, 0) AS duplicate_tiles,
            r.software_tiles
        FROM raw_stats r
        LEFT JOIN dedup_stats d ON r.vendor_id = d.vendor_id
    """).fetchall():
        raw_c = int(row[1] or 0)
        adj_c = int(row[5] or 0)
        obs_agg[row[0]] = {
            "raw_count": raw_c,
            "software_apps": int(row[2] or 0),
            "software_tiles": int(row[17] or 0),
            "duplicate_tiles": int(row[16] or 0),
            "non_api_noise": int(row[3] or 0),
            "vendor_native": int(row[4] or 0),
            "adjusted_live_apps": adj_c,
            "verified_api_live_apps": int(row[6] or 0),
            "inflation_pct": round(((raw_c - adj_c) / raw_c) * 100.0, 1) if raw_c > 0 else 0.0,
            "tiers": {"T3": int(row[7] or 0), "T2": int(row[8] or 0), "T1": int(row[9] or 0), "T0": int(row[10] or 0), "U": int(row[11] or 0)},
            "liveness": {"live": int(row[12] or 0), "dead": int(row[13] or 0), "no_url": int(row[14] or 0)},
            "fetched_at": row[15],
        }

    # Sub-categorize T0 non-app inflation per vendor for transparent Overcounting Audit
    t0_breakdowns: dict[str, dict[str, int]] = defaultdict(lambda: {
        "network_nodes": 0,
        "test_sandbox_junk": 0,
        "first_party": 0,
        "services_supply_hardware": 0,
    })
    for vid, reason in con.execute("""
        SELECT vendor_id, COALESCE(noise_reason, '')
        FROM marketplace_observations
        WHERE is_non_api_or_service
    """).fetchall():
        rl = reason.lower()
        if "first-party" in rl:
            t0_breakdowns[vid]["first_party"] += 1
        elif "non-production test/dev/staging/sandbox" in rl:
            t0_breakdowns[vid]["test_sandbox_junk"] += 1
        elif any(k in rl for k in ("network partner", "payer network", "aura diagnostic", "registry", "public health infrastructure", "physical lab", "single-clinic")):
            t0_breakdowns[vid]["network_nodes"] += 1
        else:
            t0_breakdowns[vid]["services_supply_hardware"] += 1

    # Detect legacy spinoff carryover (Altera listings that only support Veradigm/TouchWorks, not Sunrise/Paragon)
    legacy_carryover: dict[str, dict[str, Any]] = {}
    alt_ev_rows = con.execute("SELECT integration_evidence_json FROM raw_listings WHERE vendor_id = 'altera'").fetchall()
    if alt_ev_rows:
        non_flagship = 0
        for (ev_j,) in alt_ev_rows:
            ev = json.loads(ev_j or "{}")
            prods = [str(p).lower() for p in (ev.get("coveo_products") or [])]
            has_flagship = any("sunrise" in p or "paragon" in p for p in prods)
            has_legacy = any("veradigm" in p or "touchworks" in p for p in prods)
            if has_legacy and not has_flagship:
                non_flagship += 1
        legacy_carryover["altera"] = {
            "count": non_flagship,
            "total": len(alt_ev_rows),
            "pct": round((non_flagship / len(alt_ev_rows)) * 100.0, 1),
            "note": f"{non_flagship} of {len(alt_ev_rows)} ({round((non_flagship / len(alt_ev_rows)) * 100.0, 1)}%) Altera App Expo listings only list Veradigm/TouchWorks (legacy Allscripts) and do not support Altera Sunrise or Paragon.",
        }

    # Attach inflation audit breakdown onto obs_agg
    for vid, oa in obs_agg.items():
        oa["inflation"] = {
            "duplicate_tiles": oa["duplicate_tiles"],
            "t0_breakdown": dict(t0_breakdowns[vid]),
            "legacy_carryover": legacy_carryover.get(vid),
        }

    # Exclusive vs multi-EHR counts per vendor
    excl_agg = {}
    for row in con.execute("""
        SELECT
            o.vendor_id,
            COUNT(DISTINCT CASE WHEN c.ehr_count = 1 AND NOT o.is_non_api_or_service THEN o.canonical_app_id END) AS exclusive_apps,
            COUNT(DISTINCT CASE WHEN c.ehr_count >= 2 AND NOT o.is_non_api_or_service THEN o.canonical_app_id END) AS multi_ehr_apps
        FROM marketplace_observations o
        JOIN canonical_apps c ON o.canonical_app_id = c.canonical_app_id
        GROUP BY o.vendor_id
    """).fetchall():
        excl_agg[row[0]] = {"exclusive_apps": row[1], "multi_ehr_apps": row[2]}

    vendors_out: list[dict[str, Any]] = []
    for r in vendor_rows:
        vid = r[0]
        oa = obs_agg.get(vid, {
            "raw_count": 0, "software_apps": 0, "software_tiles": 0, "duplicate_tiles": 0,
            "non_api_noise": 0, "vendor_native": 0, "adjusted_live_apps": 0, "verified_api_live_apps": 0,
            "inflation_pct": 0.0, "tiers": {"T3": 0, "T2": 0, "T1": 0, "T0": 0, "U": 0},
            "liveness": {"live": 0, "dead": 0, "no_url": 0}, "fetched_at": None,
            "inflation": {"duplicate_tiles": 0, "t0_breakdown": {"network_nodes": 0, "test_sandbox_junk": 0, "first_party": 0, "services_supply_hardware": 0}, "legacy_carryover": None},
        })
        ea = excl_agg.get(vid, {"exclusive_apps": 0, "multi_ehr_apps": 0})
        pricing_obj = json.loads(r[57] or "{}")
        vcfg = vendors_cfg_by_vid.get(vid, {})
        chpl_g10_cnt = r[17] or 0
        vendors_out.append({
            "vendor_id": vid,
            "display_name": r[1],
            "short_name": vcfg.get("short_name") or r[1],
            "legal_name": r[2],
            "primary_segment": r[3],
            "care_setting_group": vcfg.get("care_setting_group") or "ambulatory",
            "is_g10_exempt": bool(vcfg.get("is_g10_exempt", False)) and not chpl_g10_cnt,
            "fee_display_snippet": vcfg.get("fee_display_snippet"),
            "company_facts": vcfg.get("company_facts") or {},
            "marketplace_name": r[4],
            "portal_url": r[5],
            "developer_portal_url": r[6],
            "developer_registration_url": r[43],
            "registration_mechanism": r[44],
            "registration_notes": r[45],
            "product_scope_note": r[46],
            "section_170_404_url": r[7],
            "proprietary_api_docs_url": r[8],
            "proprietary_api_summary": r[9],
            "registration": {
                "developer_portal_url": r[6],
                "developer_registration_url": r[43],
                "registration_mechanism": r[44],
                "registration_notes": r[45],
            },
            "coverage": {
                "capture_method": r[10],
                "portal_reported_total": r[11],
                "unique_retrieved_count": r[12],
                "pagination_limits": r[13],
                "coverage_status": r[14],
                "gate_notes": r[15],
                "audited_at": r[16],
            },
            "api_capabilities": {
                "chpl_active_g10_count": r[17],
                "chpl_products": json.loads(r[18] or "[]"),
                "lantern_total_endpoints": r[19],
                "lantern_http_200_endpoints": r[20],
                "lantern_fhir_r4_endpoints": r[21],
                "lantern_smart_200_endpoints": r[22],
                "lantern_median_response_sec": r[23],
                "probed_fhir_base_url": r[24],
                "fhir_version": r[25],
                "fhir_total_resources": r[26],
                "fhir_read_resource_count": r[27],
                "fhir_write_resource_count": r[28],
                "fhir_write_resources": json.loads(r[29] or "[]"),
                "fhir_raw_metadata_write_count": r[47],
                "fhir_public_write_count": r[48],
                "fhir_partner_write_count": r[49],
                "fhir_write_access_tier": r[50],
                "is_fhir_engine_facade": bool(r[51]),
                "fhir_facade_note": r[52],
                "open_consumer_read_count": r[53],
                "open_consumer_write_count": r[54],
                "smart_supports_ehr_launch": r[30],
                "smart_supports_standalone_launch": r[31],
                "smart_supports_v2": r[32],
                "smart_scopes_count": r[33],
                "smart_write_scopes_count": r[34],
                "smart_capabilities": json.loads(r[35] or "[]"),
            },
            "commercial_terms": {
                "sandbox_access": r[36],
                "developer_membership_fee": r[37],
                "marketplace_listing_fee": r[38],
                "provider_api_fee_note": r[39],
                "commercial_friction_level": r[40],
                "published_benchmark_source": r[41],
                "published_benchmark_note": r[42],
                "pricing_transparency": r[55],
                "write_fee_model": r[56],
            },
            "pricing": pricing_obj,
            "mcp_and_ai": mcp_by_vid.get(vid, {
                "mcp_classification": "none",
                "mcp_stage": "n_a",
                "mcp_direction": "none",
                "mcp_access_tier": "n_a",
                "mcp_url": None,
                "mcp_summary": "",
                "third_party_mcp_wrappers": [],
                "native_ai_products": [],
                "byom_posture": "partner_gated_3p_ai",
                "byom_summary": "",
                "citations": [],
            }),
            "public_claims": claims_by_vid.get(vid, []),
            "portal_audit": (portal_audit_vendors.get(vid) or {}).get("links") or {},
            "metrics": {**oa, **ea},
        })

    # Equal-footing non-footrace default order: alphabetical by display_name (A–Z)
    vendors_out.sort(key=lambda x: x["display_name"].lower())

    # 2. Unified Category Heatmap:
    # - verified_api & adjusted_live are deduplicated to unique canonical apps per EHR (1 primary category per canonical app per EHR, matching Scorecard totals 1:1)
    # - raw preserves full un-deduplicated tile counts per category
    heatmap: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(lambda: {"adjusted_live": 0, "verified_api": 0, "raw": 0}))
    for vid, cat, raw_c in con.execute("""
        SELECT vendor_id, taxonomy_category, COUNT(*) AS raw_c
        FROM marketplace_observations
        GROUP BY vendor_id, taxonomy_category
    """).fetchall():
        heatmap[cat][vid]["raw"] = int(raw_c)

    for vid, cat, adj_c, ver_c in con.execute("""
        WITH dedup_sw AS (
            SELECT
                vendor_id,
                canonical_app_id,
                CASE MAX(CASE depth_tier WHEN 'T3' THEN 4 WHEN 'T2' THEN 3 WHEN 'T1' THEN 2 WHEN 'U' THEN 1 ELSE 0 END)
                    WHEN 4 THEN 'T3'
                    WHEN 3 THEN 'T2'
                    WHEN 2 THEN 'T1'
                    ELSE 'U'
                END AS best_tier,
                FIRST(taxonomy_category ORDER BY CASE depth_tier WHEN 'T3' THEN 4 WHEN 'T2' THEN 3 WHEN 'T1' THEN 2 WHEN 'U' THEN 1 ELSE 0 END DESC, app_name ASC) AS best_cat,
                BOOL_OR(liveness_status NOT IN ('dead_4xx','dead_5xx','dns_or_conn_error')) AS is_live
            FROM marketplace_observations
            WHERE NOT is_non_api_or_service
            GROUP BY vendor_id, canonical_app_id
        )
        SELECT
            vendor_id,
            best_cat,
            SUM(CASE WHEN is_live THEN 1 ELSE 0 END) AS adj_c,
            SUM(CASE WHEN is_live AND best_tier IN ('T1','T2','T3') THEN 1 ELSE 0 END) AS ver_c
        FROM dedup_sw
        GROUP BY vendor_id, best_cat
    """).fetchall():
        heatmap[cat][vid]["adjusted_live"] = int(adj_c)
        heatmap[cat][vid]["verified_api"] = int(ver_c)

    # 3. Pairwise EHR Overlap Matrix (canonical software apps shared between EHR A and EHR B)
    overlap_pairs: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for ehr_json, is_svc in con.execute("SELECT ehr_list_json, is_non_api_or_service FROM canonical_apps").fetchall():
        if is_svc:
            continue
        ehrs = json.loads(ehr_json)
        for a in ehrs:
            for b in ehrs:
                overlap_pairs[a][b] += 1

    # 4. Canonical Apps directory with per-EHR observation provenance for drill-down
    obs_by_canon: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in con.execute("""
        SELECT
            canonical_app_id, vendor_id, app_name, depth_tier, depth_tier_evidence,
            is_non_api_or_service, noise_reason, resolution_method, resolution_confidence,
            liveness_status, listing_url, final_url, source_url, raw_payload_sha256, fetched_at,
            taxonomy_category
        FROM marketplace_observations
    """).fetchall():
        obs_by_canon[row[0]].append({
            "v": row[1],
            "n": row[2],
            "t": row[3],
            "ev": row[4][:180],
            "svc": row[5],
            "rm": row[7],
            "rc": row[8],
            "liv": row[9],
            "lu": row[10],
            "fu": row[11],
            "su": row[12],
            "sha": row[13][:12],
            "ts": row[14],
            "c": row[15],
        })

    # Load public-search supplemented domains (with explicit provenance)
    supp_map: dict[str, dict[str, Any]] = {}
    supp_path = AUDITS_DIR / "supplemented_domains.json"
    if supp_path.exists():
        try:
            for rec in json.loads(supp_path.read_text(encoding="utf-8")).get("records", []):
                supp_map[rec["canonical_app_id"]] = rec
        except Exception:
            pass

    canonical_list: list[dict[str, Any]] = []
    primary_dom_count = 0
    supp_dom_count = 0
    for row in con.execute("""
        SELECT
            canonical_app_id, canonical_name, primary_domain, primary_category,
            ehr_count, ehr_list_json, observation_count, max_depth_tier,
            is_non_api_or_service, has_live_url
        FROM canonical_apps
        ORDER BY ehr_count DESC, is_non_api_or_service ASC, canonical_name ASC
    """).fetchall():
        cid = row[0]
        raw_dom = (row[2] or "").strip() or None
        if raw_dom:
            dom = raw_dom
            ds = "primary"
            dsn = "Published directly in EHR marketplace listing"
            primary_dom_count += 1
        elif cid in supp_map:
            sr = supp_map[cid]
            dom = sr["supplemented_domain"]
            ds = "supplemented"
            dsn = (
                f"Supplemented via public search ({sr.get('verification_source', 'Public Index')}: "
                f"matched '{sr.get('matched_company_name')}', score {sr.get('match_score')})"
            )
            supp_dom_count += 1
        else:
            dom = None
            ds = "none"
            dsn = None

        canonical_list.append({
            "id": cid,
            "name": row[1],
            "dom": dom,
            "ds": ds,
            "dsn": dsn,
            "cat": row[3],
            "ec": row[4],
            "ehrs": json.loads(row[5]),
            "oc": row[6],
            "tier": row[7],
            "svc": row[8],
            "live": row[9],
            "obs": obs_by_canon.get(cid, []),
        })

    # 5. API & Route Explorer (Live FHIR R4 CapabilityStatements + Proprietary Public Specs + Empirical Triangulation)
    wf_cfg = json.loads((CONFIG_DIR / "api_workflows.json").read_text(encoding="utf-8"))
    fhir_dir = DB_DIR.parent / "raw" / "regulatory" / "fhir"
    prop_path = DB_DIR.parent / "raw" / "proprietary_specs" / "proprietary_specs_summary.json"
    out_path = WEB_DATA_DIR / "dataset.json"
    existing_api_explorer: dict[str, Any] = {}
    if out_path.exists():
        try:
            existing_api_explorer = json.loads(out_path.read_text(encoding="utf-8")).get("api_explorer") or {}
        except Exception:
            existing_api_explorer = {}

    if prop_path.exists():
        prop_specs_raw = json.loads(prop_path.read_text(encoding="utf-8")).get("vendors", {})
    else:
        # Preserve previously harvested primary-source routes when running on a fresh clone without gitignored data/raw/
        prop_specs_raw = existing_api_explorer.get("proprietary_specs") or {}

    existing_fhir_routes = existing_api_explorer.get("fhir_routes") or {}
    fhir_routes: dict[str, dict[str, Any]] = {}
    for v in vendors_out:
        vid = v["vendor_id"]
        ac = v["api_capabilities"]
        is_facade = bool(ac.get("is_fhir_engine_facade", False))
        verified_writes_set = set(ac.get("fhir_write_resources") or [])
        cs_path = fhir_dir / f"capability_statement_{vid}.json"
        meta_path = fhir_dir / f"capability_statement_{vid}.json.meta.json"
        if not cs_path.exists() and vid in existing_fhir_routes and existing_fhir_routes[vid].get("resources"):
            prev_fr = dict(existing_fhir_routes[vid])
            prev_fr["generic_r4_facade"] = is_facade
            prev_fr["facade_note"] = ac.get("fhir_facade_note")
            prev_fr["write_access_tier"] = ac.get("fhir_write_access_tier") or "no_write"
            fhir_routes[vid] = prev_fr
            continue
        resources_out: list[dict[str, Any]] = []
        sha_short = None
        fetched_ts = None
        source_url = ac.get("probed_fhir_base_url")
        if meta_path.exists():
            try:
                m = json.loads(meta_path.read_text(encoding="utf-8"))
                sha_short = (m.get("sha256") or "")[:12]
                fetched_ts = m.get("fetched_at")
                source_url = m.get("source_url") or source_url
            except Exception:
                pass
        raw_write_cnt = 0
        seen_rtypes: set[str] = set()
        if cs_path.exists():
            try:
                cs = json.loads(cs_path.read_text(encoding="utf-8"))
                rests = [r for r in (cs.get("rest") or []) if r.get("mode") == "server"] or (cs.get("rest") or [])
                res_list = rests[0].get("resource", []) if rests else []
                for r in sorted(res_list, key=lambda x: x.get("type") or ""):
                    rt = r.get("type")
                    if not rt:
                        continue
                    seen_rtypes.add(rt)
                    codes = sorted({i.get("code") for i in (r.get("interaction") or []) if i.get("code")})
                    ops = sorted({f"${o.get('name').lstrip('$')}" for o in (r.get("operation") or []) if o.get("name")})
                    params = sorted({sp.get("name") for sp in (r.get("searchParam") or []) if sp.get("name")})
                    raw_wr = bool(set(codes) & {"create", "update", "patch", "delete"})
                    if raw_wr:
                        raw_write_cnt += 1
                    ver_wr = rt in verified_writes_set
                    clean_codes = (
                        [c for c in codes if c not in {"create", "update", "patch", "delete"}]
                        if (raw_wr and not ver_wr)
                        else (sorted(set(codes) | {"create", "update"}) if (ver_wr and not raw_wr) else codes)
                    )
                    resources_out.append({
                        "type": rt,
                        "methods": clean_codes,
                        "read": bool(set(codes) & {"read", "vread", "search-type"}),
                        "write": ver_wr,
                        "raw_metadata_write": raw_wr,
                        "ops": ops,
                        "params": params[:16],
                    })
            except Exception:
                pass
        # Include documented partner-tier FHIR write resources absent from ONC consumer /metadata (e.g. ModMed EMA FHIR v2 ChargeItem/Composition)
        for wrt in sorted(verified_writes_set - seen_rtypes):
            resources_out.append({
                "type": wrt,
                "methods": ["read", "search-type", "create", "update"],
                "read": True,
                "write": True,
                "raw_metadata_write": False,
                "ops": [],
                "params": [],
            })
        resources_out.sort(key=lambda x: x["type"])
        write_cnt = sum(1 for r in resources_out if r["write"])
        fhir_routes[vid] = {
            "source_url": source_url,
            "fhir_version": ac.get("fhir_version"),
            "sha256": sha_short,
            "fetched_at": fetched_ts,
            "generic_r4_facade": is_facade,
            "facade_note": ac.get("fhir_facade_note"),
            "write_access_tier": ac.get("fhir_write_access_tier") or "no_write",
            "raw_metadata_write_count": ac.get("fhir_raw_metadata_write_count") if ac.get("fhir_raw_metadata_write_count") is not None else raw_write_cnt,
            "resource_count": len(resources_out),
            "write_count": write_cnt,
            "resources": resources_out,
        }

    # Map operational workflows to standardized marketplace taxonomy categories for empirical triangulation
    wf_to_tax = {
        "charge_posting": ("revenue_cycle_billing", "Revenue Cycle, Billing & Payments"),
        "claims_eligibility": ("revenue_cycle_billing", "Revenue Cycle, Billing & Payments"),
        "scheduling_write": ("patient_engagement_intake", "Patient Engagement, Intake & Scheduling"),
        "clinical_notes_write": ("clinical_ai_documentation", "Clinical Documentation & Ambient AI"),
        "patient_demographics_write": ("patient_engagement_intake", "Patient Engagement, Intake & Scheduling"),
        "orders_labs_write": ("labs_diagnostics_imaging", "Labs, Diagnostics & Imaging"),
        "medications_erx": ("pharmacy_medication", "Pharmacy, ePrescribing & Medication"),
        "clinical_chart_write": ("clinical_ai_documentation", "Clinical Documentation & Ambient AI"),
        "messaging_inbox": ("patient_engagement_intake", "Patient Engagement, Intake & Scheduling"),
        "webhooks_events": ("care_coordination_hie", "Care Coordination, Referrals & HIE"),
        "bulk_export": ("analytics_population_health", "Analytics, Population Health & VBC"),
        "embedded_ui_cds": ("clinical_decision_support", "Clinical Decision Support & Genomics"),
    }

    def _derive_two_axis(vid: str, wid: str, pinfo: dict[str, Any], vendor_obj: dict[str, Any]) -> tuple[str, str, str, str]:
        """Return (protocol_direction, fhir_support, access_tier, write_access_tier)."""
        if all(k in pinfo for k in ("protocol_direction", "fhir_support", "access_tier", "write_access_tier")):
            return (
                pinfo["protocol_direction"],
                pinfo["fhir_support"],
                pinfo["access_tier"],
                pinfo["write_access_tier"],
            )
        st = pinfo.get("status", "none_gated")
        rt_low = (pinfo.get("route") or "").lower()
        reg_mech = vendor_obj.get("registration_mechanism") or "partner_application_gate"
        v_f_tier = vendor_obj["api_capabilities"].get("fhir_write_access_tier") or "no_write"
        is_self_serve_vendor = vid in ("medplum", "canvas_medical", "healthie") or reg_mech == "instant_self_serve"

        if st == "fhir_rw":
            if wid in ("bulk_export", "embedded_ui_cds"):
                a_tier = "public_self_serve" if reg_mech in ("instant_self_serve", "click_through_review") else "partner_program"
                return ("fhir_rw", "read_only" if wid == "bulk_export" else "read_write", a_tier, "no_write")
            w_tier = "public_self_serve" if v_f_tier == "public_self_serve" else "partner_program"
            return ("fhir_rw", "read_write", w_tier, w_tier)
        if st in ("prop_write", "prop_only"):
            has_f_read = bool(vendor_obj["api_capabilities"].get("fhir_read_resource_count"))
            f_sup = "read_only" if has_f_read and wid not in ("webhooks_events", "charge_posting") else "none"
            if "hl7v2" in rt_low and not any(k in rt_low for k in ("rest", "graphql", "unity", "fhir", "mcp", "soap")):
                return ("hl7v2_or_batch", f_sup, "customer_bilateral", "customer_bilateral")
            w_tier = "public_self_serve" if vid in ("healthie", "medplum", "canvas_medical") else "partner_program"
            return ("prop_rw", f_sup, w_tier, w_tier)
        if st == "fhir_read":
            a_tier = "public_self_serve" if reg_mech in ("instant_self_serve", "click_through_review") or is_self_serve_vendor else "partner_program"
            return ("fhir_read", "read_only", a_tier, "no_write")
        return ("none", "none", "closed_none", "no_write")

    wf_matrix: dict[str, dict[str, dict[str, Any]]] = {}
    vendor_prop = wf_cfg.get("vendor_proprietary", {})
    vendor_wf_tally: dict[str, dict[str, int]] = defaultdict(lambda: {
        "workflows_public_rw_count": 0,
        "workflows_partner_rw_count": 0,
        "workflows_total_rw_count": 0,
        "workflows_read_only_count": 0,
        "workflows_none_count": 0,
        "fhir_workflows_rw_count": 0,
        "fhir_workflows_read_count": 0,
    })

    for wf in wf_cfg["workflows"]:
        wid = wf["id"]
        wf_matrix[wid] = {}
        target_res = set(wf.get("fhir_resources") or [])
        target_ops = set(wf.get("fhir_operations") or [])
        tax_id, tax_label = wf_to_tax.get(wid, (None, None))
        for v in vendors_out:
            vid = v["vendor_id"]
            pinfo = (vendor_prop.get(vid) or {}).get(wid) or {
                "status": "none_gated",
                "route": "Not documented publicly",
                "doc_url": v["developer_portal_url"],
            }
            proto_dir, f_sup, acc_tier, w_acc_tier = _derive_two_axis(vid, wid, pinfo, v)

            fr = fhir_routes[vid]
            pspec = prop_specs_raw.get(vid) or {}
            live_read = []
            live_write = []
            live_ops = []
            for r in fr["resources"]:
                if r["type"] in target_res:
                    if r["read"]:
                        live_read.append(r["type"])
                    if r["write"]:
                        live_write.append(r["type"])
                for op in r["ops"]:
                    if op.lstrip("$") in target_ops:
                        live_ops.append(f"{r['type']}.{op}")

            # Match captured primary-source proprietary routes for this workflow
            matched_prop = [
                f"{rt['route']} ({'/'.join(rt.get('methods') or [])})"
                for rt in (pspec.get("routes") or [])
                if wid in (rt.get("workflows") or [])
            ]

            # Empirical marketplace app count in corresponding domain
            mkt_app_cnt = ((heatmap.get(tax_id) or {}).get(vid) or {}).get("adjusted_live", 0) if tax_id else 0

            # 3-tier Spec Provenance classification
            transp = pspec.get("spec_transparency") or "nda_partner_gated"
            if live_write:
                spec_prov = "live_probed"
            elif matched_prop:
                spec_prov = "live_probed" if vid == "tebra" else "official_public_spec"
            elif live_read and pinfo["status"] == "fhir_read":
                spec_prov = "live_probed"
            elif live_ops and wid == "bulk_export":
                spec_prov = "live_probed"
            elif wid == "embedded_ui_cds" and v["api_capabilities"].get("smart_supports_ehr_launch"):
                spec_prov = "live_probed"
            else:
                spec_prov = "nda_triangulated"

            # Tally standardized 12-workflow parity per vendor (Public Full vs Partner Full vs Read-Only vs Gap = 12)
            tally = vendor_wf_tally[vid]
            if f_sup == "read_write":
                tally["fhir_workflows_rw_count"] += 1
            elif f_sup == "read_only":
                tally["fhir_workflows_read_count"] += 1

            is_full_wf = pinfo["status"] in ("fhir_rw", "prop_write", "prop_only") or proto_dir in ("fhir_rw", "prop_rw", "hl7v2_or_batch")
            eff_tier = acc_tier if wid in ("bulk_export", "embedded_ui_cds", "webhooks_events") else w_acc_tier
            if is_full_wf and eff_tier == "public_self_serve":
                tally["workflows_public_rw_count"] += 1
                tally["workflows_total_rw_count"] += 1
            elif is_full_wf:
                tally["workflows_partner_rw_count"] += 1
                tally["workflows_total_rw_count"] += 1
            elif pinfo["status"] == "fhir_read" or proto_dir in ("fhir_read", "prop_read"):
                tally["workflows_read_only_count"] += 1
            else:
                tally["workflows_none_count"] += 1

            wf_matrix[wid][vid] = {
                "status": pinfo["status"],
                "protocol_direction": proto_dir,
                "fhir_support": f_sup,
                "access_tier": acc_tier,
                "write_access_tier": w_acc_tier,
                "route": pinfo["route"],
                "doc_url": pinfo.get("doc_url") or v["developer_portal_url"],
                "fhir_read": live_read,
                "fhir_write": live_write,
                "fhir_ops": live_ops,
                "generic_r4_facade": fr["generic_r4_facade"],
                "spec_provenance": spec_prov,
                "spec_transparency": transp,
                "matched_prop_routes": matched_prop[:12],
                "matched_prop_count": len(matched_prop),
                "mkt_app_evidence_count": mkt_app_cnt,
                "mkt_app_evidence_category": tax_label,
            }

    # Build compact unit-typed proprietary_specs summary & attach equal_footing rollup onto every vendor
    proprietary_specs_out: dict[str, dict[str, Any]] = {}
    total_prop_routes = 0
    for v in vendors_out:
        vid = v["vendor_id"]
        ps = prop_specs_raw.get(vid) or {}
        routes_clean = [
            {
                "route": r.get("route"),
                "name": r.get("name"),
                "protocol": r.get("protocol"),
                "methods": r.get("methods") or [],
                "category": r.get("category") or "",
                "workflows": r.get("workflows") or [],
                "doc_url": r.get("doc_url") or ps.get("primary_spec_url") or v["developer_portal_url"],
                "provenance": r.get("provenance") or "official_public_spec",
            }
            for r in (ps.get("routes") or [])
        ]
        total_prop_routes += len(routes_clean)
        route_unit = ps.get("route_unit") or "routes"
        route_unit_label = ps.get("route_unit_label") or "routes"
        spec_access_tier = ps.get("spec_access_tier") or "partner_program"
        spec_transp = ps.get("spec_transparency") or "nda_partner_gated"
        proprietary_specs_out[vid] = {
            "spec_transparency": spec_transp,
            "route_unit": route_unit,
            "route_unit_label": route_unit_label,
            "spec_access_tier": spec_access_tier,
            "transparency_note": ps.get("transparency_note") or "",
            "primary_spec_url": ps.get("primary_spec_url") or v["developer_portal_url"],
            "sha256": ps.get("sha256"),
            "fetched_at": ps.get("fetched_at"),
            "route_count": len(routes_clean),
            "routes": routes_clean,
        }
        v["proprietary_spec_meta"] = {
            "route_count": len(routes_clean),
            "route_unit": route_unit,
            "route_unit_label": route_unit_label,
            "spec_transparency": spec_transp,
            "spec_access_tier": spec_access_tier,
        }
        ac = v["api_capabilities"]
        f_rd = int(ac.get("fhir_read_resource_count") or 0)
        f_wr = int(ac.get("fhir_write_resource_count") or 0)
        f_tier = ac.get("fhir_write_access_tier") or "no_write"
        if f_wr > 0 and f_tier == "public_self_serve":
            f_posture = "public_fhir_rw"
        elif f_wr > 0:
            f_posture = "partner_fhir_rw"
        elif f_rd > 0:
            f_posture = "fhir_read_only"
        else:
            f_posture = "no_public_fhir"
        v["equal_footing"] = {
            "fhir_posture": f_posture,
            **vendor_wf_tally[vid],
        }

    # Include audit verification summary
    canary_audit = {}
    canary_path = AUDITS_DIR / "canary_audit_report.json"
    if canary_path.exists():
        canary_audit = json.loads(canary_path.read_text(encoding="utf-8"))

    tri_report = {}
    tri_path = AUDITS_DIR / "triangulation_report.json"
    if tri_path.exists():
        tri_report = json.loads(tri_path.read_text(encoding="utf-8"))

    portal_reach = portal_audit_raw.get("reachability_summary") or {}
    portal_urls_checked = int(portal_audit_raw.get("unique_urls_checked") or 0)
    portal_urls_dead = int(portal_reach.get("dead_4xx", 0)) + int(portal_reach.get("dead_5xx", 0)) + int(portal_reach.get("dns_or_conn_error", 0))

    # Canonical data-collection timestamp derived strictly from primary-source
    # captures (never from UI rebuild / export time).
    collection_timestamps = [
        ts
        for ts in (
            [v["metrics"].get("fetched_at") for v in vendors_out]
            + [v["coverage"].get("audited_at") for v in vendors_out]
            + [r.get("fetched_at") for r in fhir_routes.values()]
            + [s.get("fetched_at") for s in proprietary_specs_out.values()]
            + [portal_audit_raw.get("audited_at")]
        )
        if ts
    ]
    data_collected_at = max(collection_timestamps) if collection_timestamps else utc_now_iso()

    dataset = {
        "data_collected_at": data_collected_at,
        "generated_at": data_collected_at,
        "exported_at": utc_now_iso(),
        "summary": {
            "vendor_count": len(vendors_out),
            "total_raw_observations": sum(v["metrics"].get("raw_count", 0) for v in vendors_out),
            "total_adjusted_live_apps": sum(v["metrics"].get("adjusted_live_apps", 0) for v in vendors_out),
            "total_verified_api_live_apps": sum(v["metrics"].get("verified_api_live_apps", 0) for v in vendors_out),
            "total_non_api_noise": sum(v["metrics"].get("non_api_noise", 0) for v in vendors_out),
            "total_duplicate_tiles": sum(v["metrics"].get("duplicate_tiles", 0) for v in vendors_out),
            "total_canonical_entities": len(canonical_list),
            "multi_ehr_canonical_entities": sum(1 for c in canonical_list if c["ec"] >= 2 and not c["svc"]),
            "primary_domains_marketplace": primary_dom_count,
            "primary_domains_supplemented": supp_dom_count,
            "primary_domains_total": primary_dom_count + supp_dom_count,
            "total_proprietary_spec_routes": total_prop_routes,
            "portal_urls_checked": portal_urls_checked,
            "portal_urls_dead": portal_urls_dead,
            "fhir_public_write_vendors": sum(1 for v in vendors_out if v["equal_footing"]["fhir_posture"] == "public_fhir_rw"),
            "fhir_partner_write_vendors": sum(1 for v in vendors_out if v["equal_footing"]["fhir_posture"] == "partner_fhir_rw"),
            "fhir_read_only_vendors": sum(1 for v in vendors_out if v["equal_footing"]["fhir_posture"] == "fhir_read_only"),
            "fhir_none_vendors": sum(1 for v in vendors_out if v["equal_footing"]["fhir_posture"] == "no_public_fhir"),
            "self_serve_or_clickthrough_vendors": sum(1 for v in vendors_out if v.get("registration_mechanism") in ("instant_self_serve", "click_through_review")),
            "instant_self_serve_vendors": sum(1 for v in vendors_out if v.get("registration_mechanism") == "instant_self_serve"),
            "transparent_pricing_vendors": sum(1 for v in vendors_out if (v.get("pricing") or {}).get("pricing_transparency") in ("verified_zero", "published_dollar_schedule", "plan_gated_published")),
            "official_runtime_mcp_vendors": sum(1 for v in vendors_out if (v.get("mcp_and_ai") or {}).get("mcp_classification") == "runtime_data_mcp"),
            "official_outbound_mcp_vendors": sum(1 for v in vendors_out if (v.get("mcp_and_ai") or {}).get("mcp_classification") == "outbound_mcp_client"),
            "docs_only_mcp_vendors": sum(1 for v in vendors_out if (v.get("mcp_and_ai") or {}).get("mcp_classification") == "docs_mcp_only"),
            "open_byom_rw_vendors": sum(1 for v in vendors_out if (v.get("mcp_and_ai") or {}).get("byom_posture") == "open_byom_rw"),
        },
        "taxonomy": [{"id": c["id"], "label": c["label"], "description": c["description"]} for c in taxonomy_cfg],
        "vendors": vendors_out,
        "heatmap": {k: dict(v) for k, v in heatmap.items()},
        "overlap_matrix": {k: dict(v) for k, v in overlap_pairs.items()},
        "canonical_apps": canonical_list,
        "api_explorer": {
            "workflows": wf_cfg["workflows"],
            "matrix": wf_matrix,
            "fhir_routes": fhir_routes,
            "proprietary_specs": proprietary_specs_out,
        },
        "audits": {
            "canary": canary_audit,
            "triangulation": tri_report,
            "vendor_portals": {
                "audited_at": portal_audit_raw.get("audited_at"),
                "unique_urls_checked": portal_urls_checked,
                "reachability_summary": portal_reach,
            },
        },
    }

    out_path = WEB_DATA_DIR / "dataset.json"
    out_path.write_text(json.dumps(dataset, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(
        f"[EXPORT] Wrote {out_path} ({out_path.stat().st_size / 1024:.1f} KB, "
        f"{len(canonical_list)} canonical entities, domains={primary_dom_count} primary + {supp_dom_count} supplemented)"
    )
    con.close()


if __name__ == "__main__":
    export_dataset()
