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

    # 1. Vendors scorecard combining ehr_vendors, coverage_audits, api_capabilities, commercial_terms & observation aggregates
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
            t.published_benchmark_source, t.published_benchmark_note
        FROM ehr_vendors v
        JOIN coverage_audits c ON v.vendor_id = c.vendor_id
        JOIN api_capabilities a ON v.vendor_id = a.vendor_id
        JOIN commercial_terms t ON v.vendor_id = t.vendor_id
    """).fetchall()

    # Observation aggregates per vendor
    obs_agg = {}
    for row in con.execute("""
        SELECT
            vendor_id,
            COUNT(*) AS raw_count,
            SUM(CASE WHEN NOT is_non_api_or_service THEN 1 ELSE 0 END) AS software_apps,
            SUM(CASE WHEN is_non_api_or_service THEN 1 ELSE 0 END) AS non_api_noise,
            SUM(CASE WHEN is_vendor_native THEN 1 ELSE 0 END) AS vendor_native,
            SUM(CASE WHEN NOT is_non_api_or_service AND liveness_status NOT IN ('dead_4xx','dead_5xx','dns_or_conn_error') THEN 1 ELSE 0 END) AS adjusted_live_apps,
            SUM(CASE WHEN NOT is_non_api_or_service AND depth_tier IN ('T1','T2','T3') AND liveness_status NOT IN ('dead_4xx','dead_5xx','dns_or_conn_error') THEN 1 ELSE 0 END) AS verified_api_live_apps,
            SUM(CASE WHEN depth_tier = 'T3' THEN 1 ELSE 0 END) AS t3_count,
            SUM(CASE WHEN depth_tier = 'T2' THEN 1 ELSE 0 END) AS t2_count,
            SUM(CASE WHEN depth_tier = 'T1' THEN 1 ELSE 0 END) AS t1_count,
            SUM(CASE WHEN depth_tier = 'T0' THEN 1 ELSE 0 END) AS t0_count,
            SUM(CASE WHEN depth_tier = 'U' THEN 1 ELSE 0 END) AS u_count,
            SUM(CASE WHEN liveness_status IN ('live','redirect_live','live_waf_403') THEN 1 ELSE 0 END) AS live_url_count,
            SUM(CASE WHEN liveness_status IN ('dead_4xx','dead_5xx','dns_or_conn_error') THEN 1 ELSE 0 END) AS dead_url_count,
            SUM(CASE WHEN liveness_status = 'no_url' THEN 1 ELSE 0 END) AS no_url_count,
            MIN(fetched_at) AS first_fetched_at,
            MAX(fetched_at) AS last_fetched_at
        FROM marketplace_observations
        GROUP BY vendor_id
    """).fetchall():
        obs_agg[row[0]] = {
            "raw_count": row[1],
            "software_apps": row[2],
            "non_api_noise": row[3],
            "vendor_native": row[4],
            "adjusted_live_apps": row[5],
            "verified_api_live_apps": row[6],
            "tiers": {"T3": row[7], "T2": row[8], "T1": row[9], "T0": row[10], "U": row[11]},
            "liveness": {"live": row[12], "dead": row[13], "no_url": row[14]},
            "fetched_at": row[16],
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
        oa = obs_agg.get(vid, {})
        ea = excl_agg.get(vid, {"exclusive_apps": 0, "multi_ehr_apps": 0})
        vendors_out.append({
            "vendor_id": vid,
            "display_name": r[1],
            "legal_name": r[2],
            "primary_segment": r[3],
            "marketplace_name": r[4],
            "portal_url": r[5],
            "developer_portal_url": r[6],
            "section_170_404_url": r[7],
            "proprietary_api_docs_url": r[8],
            "proprietary_api_summary": r[9],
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
            },
            "metrics": {**oa, **ea},
        })

    # Sort vendors by verified_api_live_apps descending, then adjusted_live_apps descending
    vendors_out.sort(key=lambda x: (x["metrics"].get("verified_api_live_apps", 0), x["metrics"].get("adjusted_live_apps", 0)), reverse=True)

    # 2. Unified Category Heatmap (live software apps per category x vendor, plus verified API only)
    heatmap: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(lambda: {"adjusted_live": 0, "verified_api": 0, "raw": 0}))
    for vid, cat, raw_c, adj_c, ver_c in con.execute("""
        SELECT
            vendor_id,
            taxonomy_category,
            COUNT(*) AS raw_c,
            SUM(CASE WHEN NOT is_non_api_or_service AND liveness_status NOT IN ('dead_4xx','dead_5xx','dns_or_conn_error') THEN 1 ELSE 0 END) AS adj_c,
            SUM(CASE WHEN NOT is_non_api_or_service AND depth_tier IN ('T1','T2','T3') AND liveness_status NOT IN ('dead_4xx','dead_5xx','dns_or_conn_error') THEN 1 ELSE 0 END) AS ver_c
        FROM marketplace_observations
        GROUP BY vendor_id, taxonomy_category
    """).fetchall():
        heatmap[cat][vid] = {"raw": raw_c, "adjusted_live": adj_c, "verified_api": ver_c}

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
    prop_specs_raw = json.loads(prop_path.read_text(encoding="utf-8")).get("vendors", {}) if prop_path.exists() else {}

    fhir_routes: dict[str, dict[str, Any]] = {}
    for v in vendors_out:
        vid = v["vendor_id"]
        cs_path = fhir_dir / f"capability_statement_{vid}.json"
        meta_path = fhir_dir / f"capability_statement_{vid}.json.meta.json"
        resources_out: list[dict[str, Any]] = []
        sha_short = None
        fetched_ts = None
        source_url = v["api_capabilities"].get("probed_fhir_base_url")
        if meta_path.exists():
            try:
                m = json.loads(meta_path.read_text(encoding="utf-8"))
                sha_short = (m.get("sha256") or "")[:12]
                fetched_ts = m.get("fetched_at")
                source_url = m.get("source_url") or source_url
            except Exception:
                pass
        if cs_path.exists():
            try:
                cs = json.loads(cs_path.read_text(encoding="utf-8"))
                rests = [r for r in (cs.get("rest") or []) if r.get("mode") == "server"] or (cs.get("rest") or [])
                res_list = rests[0].get("resource", []) if rests else []
                for r in sorted(res_list, key=lambda x: x.get("type") or ""):
                    rt = r.get("type")
                    if not rt:
                        continue
                    codes = sorted({i.get("code") for i in (r.get("interaction") or []) if i.get("code")})
                    ops = sorted({f"${o.get('name').lstrip('$')}" for o in (r.get("operation") or []) if o.get("name")})
                    params = sorted({sp.get("name") for sp in (r.get("searchParam") or []) if sp.get("name")})
                    resources_out.append({
                        "type": rt,
                        "methods": codes,
                        "read": bool(set(codes) & {"read", "vread", "search-type"}),
                        "write": bool(set(codes) & {"create", "update", "patch", "delete"}),
                        "ops": ops,
                        "params": params[:16],
                    })
            except Exception:
                pass
        write_cnt = sum(1 for r in resources_out if r["write"])
        fhir_routes[vid] = {
            "source_url": source_url,
            "fhir_version": v["api_capabilities"].get("fhir_version"),
            "sha256": sha_short,
            "fetched_at": fetched_ts,
            "generic_r4_facade": write_cnt >= 100,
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

    wf_matrix: dict[str, dict[str, dict[str, Any]]] = {}
    vendor_prop = wf_cfg.get("vendor_proprietary", {})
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
            if live_write and not fr["generic_r4_facade"]:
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

            wf_matrix[wid][vid] = {
                "status": pinfo["status"],
                "route": pinfo["route"],
                "doc_url": pinfo.get("doc_url") or v["developer_portal_url"],
                "fhir_read": live_read,
                "fhir_write": [] if fr["generic_r4_facade"] else live_write,
                "fhir_ops": live_ops,
                "generic_r4_facade": fr["generic_r4_facade"],
                "spec_provenance": spec_prov,
                "spec_transparency": transp,
                "matched_prop_routes": matched_prop[:12],
                "matched_prop_count": len(matched_prop),
                "mkt_app_evidence_count": mkt_app_cnt,
                "mkt_app_evidence_category": tax_label,
            }

    # Build compact proprietary_specs summary for View 05 unified route browser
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
        proprietary_specs_out[vid] = {
            "spec_transparency": ps.get("spec_transparency") or "nda_partner_gated",
            "transparency_note": ps.get("transparency_note") or "",
            "primary_spec_url": ps.get("primary_spec_url") or v["developer_portal_url"],
            "sha256": ps.get("sha256"),
            "fetched_at": ps.get("fetched_at"),
            "route_count": len(routes_clean),
            "routes": routes_clean,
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

    dataset = {
        "generated_at": utc_now_iso(),
        "summary": {
            "vendor_count": len(vendors_out),
            "total_raw_observations": sum(v["metrics"].get("raw_count", 0) for v in vendors_out),
            "total_adjusted_live_apps": sum(v["metrics"].get("adjusted_live_apps", 0) for v in vendors_out),
            "total_verified_api_live_apps": sum(v["metrics"].get("verified_api_live_apps", 0) for v in vendors_out),
            "total_non_api_noise": sum(v["metrics"].get("non_api_noise", 0) for v in vendors_out),
            "total_canonical_entities": len(canonical_list),
            "multi_ehr_canonical_entities": sum(1 for c in canonical_list if c["ec"] >= 2 and not c["svc"]),
            "primary_domains_marketplace": primary_dom_count,
            "primary_domains_supplemented": supp_dom_count,
            "primary_domains_total": primary_dom_count + supp_dom_count,
            "total_proprietary_spec_routes": total_prop_routes,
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
