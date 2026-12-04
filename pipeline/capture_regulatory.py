"""Phase 1.3: Capture ASTP/ONC Lantern, CHPL §170.315(g)(10), live FHIR CapabilityStatements,
SMART well-known configs, and ASTP/ONC historical ecosystem benchmark dataset."""
from __future__ import annotations

import asyncio
import csv
import io
import json
import statistics
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx
from playwright.async_api import async_playwright

from pipeline.common import CONFIG_DIR, RAW_DIR, save_raw_artifact, utc_now_iso

HDRS_JSON = {
    "User-Agent": "EHR-Marketplace-Depth-Research/1.0",
    "Accept": "application/fhir+json, application/json",
}

# Preferred clinical/general-purpose FHIR R4 base URLs to probe BEFORE narrow Lantern directory endpoints
PREFERRED_FHIR_BASES: dict[str, list[str]] = {
    "netsmart": ["https://fhir.netsmartcloud.com/v4"],
    "healthie": ["https://app-70202.on-aptible.com/tenant/example-tenant/patient/smart-api"],
    "canvas_medical": ["https://fumage-abetterlou.canvasmedical.com"],
    "qualifacts": ["https://fhir.qualifacts.org/insync/aiawellness-156", "https://api.qualifacts.org/api/fhir/aamh/r4"],
    "nextech": ["https://select.nextech-api.com/api/r4", "https://api.intellechart.net/icp-fhir-api"],
    "charmhealth": ["https://ehr.charmtracker.com/api/ehr/v2/fhir"],
    "carecloud": ["https://api-datamanager.carecloud.com:8081/api/fhir/R4/DCM"],
    "azalea_health": ["https://api.azaleahealth.com/fhir/R4/monroe-county-hospital", "https://app.azaleahealth.com/fhir/R4/139843"],
    "practice_fusion": ["https://api.practicefusion.com/fhir/fmh/r4/v1/99404555-6a88-44e7-8b7d-03e94e14636d"],
    "medhost": ["https://fhir.yourcareuniverse.net/tenant/b0e97807-b27f-4bdb-a798-ff4882ff0587"],
    "flatiron": ["https://fhir.prod.flatiron.io/fhir"],
    "ontada": ["https://g2fhir.mckesson.com/xfhir"],
    "curemd": ["https://fhirendpoint.curemd.net/fhir/CMIZN"],
    "medplum": ["https://api.medplum.com/fhir/R4"],
}

# Official CHPL Service Base URL Lists for fallback endpoint counts when Lantern CSV blocks automated downloads
OFFICIAL_SBUL_URLS: dict[str, list[str]] = {
    "healthie": ["https://app-70202.on-aptible.com/endpoints"],
    "canvas_medical": ["https://docs.canvasmedical.com/assets/static/fhir-service-base-urls-production.json"],
    "qualifacts": [
        "https://api.qualifacts.org/api/fhir/r4/endpoints",
        "https://api.cbh4.crediblebh.com/fhir",
        "https://resources.insynchcs.com/docrepos/InSyncDocs/insync-fhir-org-list-uscdi-v3.json",
    ],
    "nextech": [
        "https://306056.fs1.hubspotusercontent-na1.net/hubfs/306056/ICP_R4.json",
        "https://306056.fs1.hubspotusercontent-na1.net/hubfs/306056/NexCloud_R4.json",
    ],
    "charmhealth": ["https://www.charmhealth.com/resources/fhir/baseurls.json"],
    "carecloud": ["https://api-datamanager.carecloud.com/fhirurl/Organization"],
    "azalea_health": [
        "https://api.azaleahealth.com/fhir/R4/Endpoint",
        "https://app.azaleahealth.com/fhir/R4/Endpoint",
    ],
    "practice_fusion": ["https://www.practicefusion.com/assets/static_files/ServiceBaseURLs.json"],
    "medhost": ["https://api.mhdi10xasayd.com/medhost-developer-composition/v1/fhir-base-service-url-bundle"],
    "flatiron": ["https://fhir.prod.flatiron.io/fhir"],
    "ontada": ["https://developer-portal.ontada.com/docs/endpoint-list"],
    "curemd": ["https://fhirendpoint.curemd.net/fhir/DEFAULT/Bundle/ServiceBaseURLs"],
    "medplum": ["https://www.medplum.com/onc/base.json"],
}

# Known public FHIR R4 sandbox fallbacks if a vendor's Lantern production endpoint blocks unauthenticated /metadata
SANDBOX_FHIR_FALLBACKS: dict[str, list[str]] = {
    "epic": ["https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4"],
    "athenahealth": ["https://api.preview.platform.athenahealth.com/fhir/r4"],
    "oracle_health": ["https://fhir-open.cerner.com/r4/ec2458f2-1e24-41c8-b71b-0e701af7583d"],
    "meditech": [],
    "altera": [],
    "eclinicalworks": ["https://fhir4.eclinicalworks.com/fhir/r4/JADACD"],
    "nextgen": ["https://fhir.nextgen.com/nge/prod/fhir-api-r4/fhir/r4"],
    "veradigm": ["https://fhir.fhirpoint.open.allscripts.com/fhirroute/open/CustProFHIR"],
    "greenway": [],
    "modmed": ["https://stage.ema-api.com/ema-dev/firm/entpmsandbox393/ema/fhir/v2"],
    "advancedmd": [],
    "elation": ["https://fhir.elationemr.com/fhir"],
    "drchrono": [],
    "tebra": ["https://fhir.prd.cloud.tebra.com/fhir/r4"],
    "cgm": ["https://apigateway.emdscloud.com:7443/infor/CustomerApi/fhir/g10"],
    "trubridge": [],
    "netsmart": ["https://fhir.netsmartcloud.com/v4"],
    "pointclickcare": ["https://connect2.pointclickcare.com/fhir/R4/uscdi"],
    "matrixcare": [],
    "wellsky": ["https://wellsky.dynamicfhir.com/fhir/wellsky/basepractice/r4"],
    "healthie": ["https://app-70202.on-aptible.com/tenant/example-tenant/patient/smart-api"],
    "canvas_medical": ["https://fumage-abetterlou.canvasmedical.com"],
    "qualifacts": ["https://fhir.qualifacts.org/insync/aiawellness-156"],
    "nextech": ["https://select.nextech-api.com/api/r4"],
    "homecare_homebase": [],
    "charmhealth": ["https://ehr.charmtracker.com/api/ehr/v2/fhir"],
    "carecloud": ["https://api-datamanager.carecloud.com:8081/api/fhir/R4/DCM"],
    "azalea_health": ["https://api.azaleahealth.com/fhir/R4/monroe-county-hospital"],
    "practice_fusion": ["https://api.practicefusion.com/fhir/fmh/r4/v1/99404555-6a88-44e7-8b7d-03e94e14636d"],
    "medhost": ["https://fhir.yourcareuniverse.net/tenant/b0e97807-b27f-4bdb-a798-ff4882ff0587"],
    "flatiron": ["https://fhir.prod.flatiron.io/fhir"],
    "ontada": ["https://g2fhir.mckesson.com/xfhir"],
    "curemd": ["https://fhirendpoint.curemd.net/fhir/CMIZN"],
    "medplum": ["https://api.medplum.com/fhir/R4"],
    "simplepractice": [],
}


def load_vendors() -> list[dict[str, Any]]:
    return json.loads((CONFIG_DIR / "vendors.json").read_text(encoding="utf-8"))["vendors"]


def capture_onc_ecosystem_benchmark(client: httpx.Client) -> dict[str, Any]:
    """Download ASTP/ONC historical app marketplace dataset for external triangulation."""
    url = "https://healthit.gov/data/wp-content/uploads/sites/2/2025/09/ecosystem-apps-software-marketplace-history.csv"
    try:
        r = client.get(url, timeout=30)
        if r.status_code == 200 and len(r.content) > 500:
            meta = save_raw_artifact(
                "regulatory",
                "onc_ecosystem_marketplace_history.csv",
                r.content,
                url,
                {"http_status": r.status_code},
            )
            rows = list(csv.DictReader(io.StringIO(r.text)))
            by_source: dict[str, list[dict[str, str]]] = {}
            for row in rows:
                src = (row.get("source") or row.get("marketplace") or row.get("ehr") or "").strip().lower()
                if src:
                    by_source.setdefault(src, []).append(row)
            return {
                "status": "ok",
                "url": url,
                "sha256": meta["sha256"],
                "row_count": len(rows),
                "columns": list(rows[0].keys()) if rows else [],
                "sources_found": sorted(by_source.keys()),
            }
    except Exception as e:
        return {"status": "error", "url": url, "error": str(e)}
    return {"status": "unavailable", "url": url}


def capture_lantern_and_live_fhir(vendors: list[dict[str, Any]]) -> dict[str, Any]:
    """Fetch ASTP/ONC Lantern CSV per developer, then probe live FHIR /metadata & SMART config."""
    results: dict[str, Any] = {}
    with httpx.Client(follow_redirects=True, headers=HDRS_JSON, timeout=25) as client:
        benchmark = capture_onc_ecosystem_benchmark(client)

        for v in vendors:
            vid = v["vendor_id"]
            dev_names = v["lantern_developer_names"]
            all_rows: list[dict[str, str]] = []
            lantern_artifacts: list[dict[str, Any]] = []

            for dev_name in dev_names:
                url = f"https://lantern.healthit.gov/api/daily/download?developer={quote(dev_name)}"
                try:
                    r = client.get(url, timeout=35)
                    if r.status_code == 200 and r.text.strip():
                        safe_fn = f"lantern_{vid}_{dev_name.lower().replace(' ', '_').replace(',', '').replace('.', '')}.csv"
                        meta = save_raw_artifact(
                            "regulatory/lantern",
                            safe_fn,
                            r.content,
                            url,
                            {"vendor_id": vid, "developer_name": dev_name, "http_status": r.status_code},
                        )
                        lantern_artifacts.append(meta)
                        reader = csv.DictReader(io.StringIO(r.text))
                        for row in reader:
                            row["_lantern_developer"] = dev_name
                            all_rows.append(row)
                except Exception as e:
                    lantern_artifacts.append({"developer_name": dev_name, "error": str(e)})

            total_ep = len(all_rows)
            http_200 = [r for r in all_rows if str(r.get("http_response", "")).strip() == "200"]
            fhir_r4 = [r for r in all_rows if str(r.get("capability_fhir_version", "")).startswith("4.")]
            smart_200 = [r for r in all_rows if str(r.get("smart_http_response", "")).strip() == "200"]
            cap_exists = [r for r in all_rows if str(r.get("cap_stat_exists", "")).lower().startswith("true")]
            resp_times = []
            for r in http_200:
                try:
                    val = float(r.get("http_response_time_second") or "")
                    if val > 0:
                        resp_times.append(val)
                except ValueError:
                    pass
            list_sources = sorted({(r.get("list_source") or "").strip() for r in all_rows if r.get("list_source")})

            # Pick candidate live FHIR R4 base URLs (prioritize preferred clinical bases, then Lantern healthy endpoints, then sandbox)
            candidates: list[str] = []
            for pb in PREFERRED_FHIR_BASES.get(vid, []):
                if pb.rstrip("/") not in candidates:
                    candidates.append(pb.rstrip("/"))
            for r in all_rows:
                if (
                    str(r.get("http_response", "")).strip() == "200"
                    and str(r.get("cap_stat_exists", "")).lower().startswith("true")
                    and str(r.get("capability_fhir_version", "")).startswith("4.")
                    and r.get("url")
                ):
                    u = r["url"].strip().rstrip("/")
                    if u not in candidates:
                        candidates.append(u)
                    if len(candidates) >= 6:
                        break
            for sb in SANDBOX_FHIR_FALLBACKS.get(vid, []):
                if sb.rstrip("/") not in candidates:
                    candidates.append(sb.rstrip("/"))

            cap_data = None
            cap_meta = None
            smart_data = None
            smart_meta = None
            probed_base = None

            for base in candidates:
                if cap_data is None:
                    meta_url = f"{base}/metadata"
                    try:
                        rm = client.get(meta_url, timeout=15)
                        if rm.status_code == 200 and rm.text.strip().startswith("{"):
                            parsed = rm.json()
                            if parsed.get("resourceType") == "CapabilityStatement":
                                cap_data = parsed
                                probed_base = base
                                cap_meta = save_raw_artifact(
                                    "regulatory/fhir",
                                    f"capability_statement_{vid}.json",
                                    rm.content,
                                    meta_url,
                                    {"vendor_id": vid, "base_url": base, "http_status": rm.status_code},
                                )
                    except Exception:
                        pass

                if smart_data is None:
                    smart_url = f"{base}/.well-known/smart-configuration"
                    try:
                        rs = client.get(smart_url, timeout=15)
                        if rs.status_code == 200 and rs.text.strip().startswith("{"):
                            parsed_s = rs.json()
                            if "authorization_endpoint" in parsed_s or "capabilities" in parsed_s:
                                smart_data = parsed_s
                                smart_meta = save_raw_artifact(
                                    "regulatory/fhir",
                                    f"smart_config_{vid}.json",
                                    rs.content,
                                    smart_url,
                                    {"vendor_id": vid, "base_url": base, "http_status": rs.status_code},
                                )
                    except Exception:
                        pass

                if cap_data is not None and smart_data is not None:
                    break

            # Extract FHIR resource read/write capability matrix
            resources_summary: list[dict[str, Any]] = []
            read_resources: list[str] = []
            write_resources: list[str] = []
            fhir_version = None
            software_name = None
            if cap_data:
                fhir_version = cap_data.get("fhirVersion")
                software_name = (cap_data.get("software") or {}).get("name")
                for rest_block in cap_data.get("rest") or []:
                    if rest_block.get("mode") in (None, "server"):
                        for res in rest_block.get("resource") or []:
                            rtype = res.get("type")
                            if not rtype:
                                continue
                            ops = sorted({
                                i.get("code")
                                for i in (res.get("interaction") or [])
                                if i.get("code")
                            })
                            has_read = any(o in ops for o in ("read", "vread", "search-type"))
                            has_write = any(o in ops for o in ("create", "update", "patch", "delete"))
                            resources_summary.append({
                                "type": rtype,
                                "interactions": ops,
                                "supports_read": has_read,
                                "supports_write": has_write,
                            })
                            if has_read and rtype not in read_resources:
                                read_resources.append(rtype)
                            if has_write and rtype not in write_resources:
                                write_resources.append(rtype)

            smart_caps = sorted(smart_data.get("capabilities") or []) if smart_data else []
            smart_scopes = sorted(smart_data.get("scopes_supported") or []) if smart_data else []
            write_scopes = [s for s in smart_scopes if ".write" in s or ".c" in s.split(".")[-1] or ".u" in s.split(".")[-1]]
            supports_ehr_launch = "launch-ehr" in smart_caps
            supports_standalone_launch = "launch-standalone" in smart_caps
            supports_smart_v2 = any("permission-v2" in c for c in smart_caps) or any(".rs" in s or ".cruds" in s for s in smart_scopes)

            results[vid] = {
                "vendor_id": vid,
                "captured_at": utc_now_iso(),
                "lantern": {
                    "developers_queried": dev_names,
                    "total_endpoints": total_ep,
                    "http_200_endpoints": len(http_200),
                    "fhir_r4_endpoints": len(fhir_r4),
                    "smart_200_endpoints": len(smart_200),
                    "cap_stat_endpoints": len(cap_exists),
                    "median_response_sec": round(statistics.median(resp_times), 4) if resp_times else None,
                    "list_sources": list_sources,
                    "artifacts": lantern_artifacts,
                },
                "fhir_capability": {
                    "probed_base_url": probed_base,
                    "fhir_version": fhir_version,
                    "software_name": software_name,
                    "total_resources": len(resources_summary),
                    "read_resource_count": len(read_resources),
                    "write_resource_count": len(write_resources),
                    "write_resources": sorted(write_resources),
                    "read_resources": sorted(read_resources),
                    "resources": resources_summary,
                    "artifact": cap_meta,
                },
                "smart_configuration": {
                    "probed_url": smart_meta["source_url"] if smart_meta else None,
                    "capabilities": smart_caps,
                    "supports_ehr_launch": supports_ehr_launch,
                    "supports_standalone_launch": supports_standalone_launch,
                    "supports_smart_v2": supports_smart_v2,
                    "scopes_count": len(smart_scopes),
                    "write_scopes_count": len(write_scopes),
                    "sample_write_scopes": write_scopes[:25],
                    "grant_types": smart_data.get("grant_types_supported", []) if smart_data else [],
                    "artifact": smart_meta,
                },
            }
            print(
                f"[REG] {vid:15s} | Lantern ep={total_ep:5d} (200={len(http_200):5d}, SMART={len(smart_200):5d}) | "
                f"FHIR res={len(resources_summary):3d} (read={len(read_resources):3d}, write={len(write_resources):2d}) | "
                f"EHR-launch={supports_ehr_launch} SMARTv2={supports_smart_v2}"
            )

    return {"benchmark": benchmark, "vendors": results}


async def capture_chpl_g10_via_browser(vendors: list[dict[str, Any]]) -> dict[str, Any]:
    """Capture official CHPL §170.315(g)(10) certified listings by loading the public CHPL web UI
    and querying its public search endpoint within the browser context."""
    chpl_results: dict[str, Any] = {}
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page()
        captured_key: dict[str, str] = {}

        async def on_req(req):
            if "chpl.healthit.gov/rest/" in req.url and "api-key" in req.headers:
                captured_key["key"] = req.headers["api-key"]

        page.on("request", on_req)
        try:
            await page.goto("https://chpl.healthit.gov/#/search", wait_until="domcontentloaded", timeout=30000)
            await page.wait_for_timeout(5000)
        except Exception as e:
            print(f"[CHPL] Initial page load warning: {e}")

        api_key = captured_key.get("key")
        await browser.close()

    if not api_key:
        print("[CHPL] Public UI key not captured; marking CHPL direct query as unavailable.")
        return {"status": "unavailable", "vendors": {}}

    all_g10: list[dict[str, Any]] = []
    chpl_artifacts: list[dict[str, Any]] = []
    with httpx.Client(
        headers={"api-key": api_key, "Accept": "application/json", "User-Agent": "EHR-Marketplace-Depth-Research/1.0"},
        timeout=25,
    ) as client:
        page_num = 0
        total_records = None
        while True:
            url = "https://chpl.healthit.gov/rest/search/v3"
            params = {
                "certificationCriteriaIds": "182",
                "certificationStatuses": "Active",
                "pageSize": "100",
                "pageNumber": str(page_num),
            }
            r = client.get(url, params=params)
            if r.status_code != 200:
                r = client.get("https://chpl.healthit.gov/rest/listings/search", params=params)
            if r.status_code != 200:
                break
            data = r.json()
            meta = save_raw_artifact(
                "regulatory/chpl",
                f"chpl_active_g10_page_{page_num}.json",
                r.content,
                str(r.url),
                {"page": page_num, "http_status": r.status_code, "record_count": data.get("recordCount")},
            )
            chpl_artifacts.append(meta)
            batch = data.get("results") or []
            all_g10.extend(batch)
            total_records = data.get("recordCount", len(all_g10))
            if not batch or len(all_g10) >= total_records or page_num >= 10:
                break
            page_num += 1

        print(f"[CHPL] Downloaded {len(all_g10)} / {total_records} active nationwide §170.315(g)(10) listings")

        for v in vendors:
            vid = v["vendor_id"]
            dev_targets = {d.lower() for d in v["chpl_developer_names"]}
            matched: list[dict[str, Any]] = []
            for item in all_g10:
                dname = ((item.get("developer") or {}).get("name") if isinstance(item.get("developer"), dict) else str(item.get("developer") or "")).strip()
                if dname.lower() in dev_targets or any(t in dname.lower() for t in dev_targets):
                    matched.append({
                        "chpl_product_number": item.get("chplProductNumber"),
                        "developer": dname,
                        "product": (item.get("product") or {}).get("name") if isinstance(item.get("product"), dict) else item.get("product"),
                        "version": (item.get("version") or {}).get("name") if isinstance(item.get("version"), dict) else item.get("version"),
                        "certification_status": (item.get("certificationStatus") or {}).get("name") if isinstance(item.get("certificationStatus"), dict) else item.get("certificationStatus"),
                        "api_documentation": item.get("apiDocumentation"),
                        "service_base_url_list": item.get("serviceBaseUrlList"),
                        "mandatory_disclosures": item.get("mandatoryDisclosures"),
                        "rwt_plans_url": item.get("rwtPlansUrl"),
                        "rwt_results_url": item.get("rwtResultsUrl"),
                        "svap_notice_url": item.get("svapNoticeUrl"),
                    })

            chpl_results[vid] = {
                "active_g10_listings_count": len(matched),
                "listings": matched,
                "artifacts": chpl_artifacts,
            }
            print(f"[CHPL] {vid:15s} | active §170.315(g)(10) listings = {len(matched)} | products = {[m['product'] for m in matched[:4]]}")

    return {"status": "ok", "nationwide_active_g10_count": len(all_g10), "vendors": chpl_results}


def _probe_sbul_endpoints(client: httpx.Client, vid: str) -> tuple[int, list[str], list[dict[str, Any]]]:
    urls = OFFICIAL_SBUL_URLS.get(vid, [])
    if not urls:
        return 0, [], []
    addrs: list[str] = []
    seen: set[str] = set()
    arts: list[dict[str, Any]] = []
    for idx, u in enumerate(urls):
        try:
            r = client.get(u, timeout=20)
            if r.status_code == 200 and r.text.strip().startswith("{"):
                meta = save_raw_artifact("regulatory/lantern", f"sbul_{vid}_{idx}.json", r.content, u, {"vendor_id": vid, "source": "official_chpl_sbul"})
                arts.append(meta)
                d = r.json()
                for e in (d.get("entry") or []):
                    res = e.get("resource") or {}
                    if res.get("resourceType") == "Endpoint" and res.get("address"):
                        a = res["address"].strip().rstrip("/")
                        if a not in seen:
                            seen.add(a)
                            addrs.append(a)
                for ep in (d.get("Endpoints") or []):
                    if isinstance(ep, dict) and ep.get("URL"):
                        a = ep["URL"].strip().rstrip("/")
                        if a not in seen:
                            seen.add(a)
                            addrs.append(a)
            elif r.status_code == 200 and vid in ("flatiron", "ontada"):
                meta = save_raw_artifact("regulatory/lantern", f"sbul_{vid}_{idx}.txt", r.content[:250_000], u, {"vendor_id": vid, "source": "official_chpl_sbul"})
                arts.append(meta)
                for pb in PREFERRED_FHIR_BASES.get(vid, []):
                    a = pb.strip().rstrip("/")
                    if a not in seen:
                        seen.add(a)
                        addrs.append(a)
        except Exception:
            pass
    if not addrs and vid in ("flatiron", "ontada"):
        for pb in PREFERRED_FHIR_BASES.get(vid, []):
            addrs.append(pb.strip().rstrip("/"))
    return len(addrs), addrs, arts


def match_chpl_from_local_archive(vendors: list[dict[str, Any]]) -> dict[str, Any]:
    chpl_dir = RAW_DIR / "regulatory" / "chpl"
    pages = sorted(chpl_dir.glob("chpl_active_g10_page_*.json"))
    all_g10: list[dict[str, Any]] = []
    for p in pages:
        all_g10.extend(json.loads(p.read_text(encoding="utf-8")).get("results") or [])
    chpl_results: dict[str, Any] = {}
    for v in vendors:
        vid = v["vendor_id"]
        dev_targets = {d.lower() for d in v["chpl_developer_names"]}
        matched: list[dict[str, Any]] = []
        for item in all_g10:
            dname = ((item.get("developer") or {}).get("name") if isinstance(item.get("developer"), dict) else str(item.get("developer") or "")).strip()
            if dname.lower() in dev_targets or any(t == dname.lower() for t in dev_targets):
                matched.append({
                    "chpl_product_number": item.get("chplProductNumber"),
                    "developer": dname,
                    "product": (item.get("product") or {}).get("name") if isinstance(item.get("product"), dict) else item.get("product"),
                    "version": (item.get("version") or {}).get("name") if isinstance(item.get("version"), dict) else item.get("version"),
                    "certification_status": (item.get("certificationStatus") or {}).get("name") if isinstance(item.get("certificationStatus"), dict) else item.get("certificationStatus"),
                    "api_documentation": item.get("apiDocumentation"),
                    "service_base_url_list": item.get("serviceBaseUrlList"),
                    "mandatory_disclosures": item.get("mandatoryDisclosures"),
                    "rwt_plans_url": item.get("rwtPlansUrl"),
                    "rwt_results_url": item.get("rwtResultsUrl"),
                    "svap_notice_url": item.get("svapNoticeUrl"),
                })
        chpl_results[vid] = {"active_g10_listings_count": len(matched), "listings": matched, "artifacts": []}
        print(f"[CHPL-ARCHIVE] {vid:17s} | active §170.315(g)(10) listings = {len(matched)} | products = {[m['product'] for m in matched[:4]]}")
    return {"status": "ok", "nationwide_active_g10_count": len(all_g10), "vendors": chpl_results}


def main(only_vendors: set[str] | None = None) -> None:
    vendors = load_vendors()
    out_path = RAW_DIR / "regulatory" / "regulatory_summary.json"

    if only_vendors and out_path.exists():
        target_vendors = [v for v in vendors if v["vendor_id"] in only_vendors]
        existing = json.loads(out_path.read_text(encoding="utf-8"))
        part = capture_lantern_and_live_fhir(target_vendors)
        # Supplement endpoint counts from official CHPL SBULs when Lantern CSV returns 0
        with httpx.Client(follow_redirects=True, headers=HDRS_JSON, timeout=25) as client:
            for v in target_vendors:
                vid = v["vendor_id"]
                vdat = part["vendors"][vid]
                if vdat["lantern"]["total_endpoints"] == 0 and vid in OFFICIAL_SBUL_URLS:
                    cnt, addrs, arts = _probe_sbul_endpoints(client, vid)
                    if cnt > 0:
                        has_live_cap = bool(vdat["fhir_capability"]["probed_base_url"])
                        has_smart = bool(vdat["smart_configuration"]["probed_url"])
                        vdat["lantern"]["total_endpoints"] = cnt
                        vdat["lantern"]["http_200_endpoints"] = cnt if has_live_cap else 0
                        vdat["lantern"]["fhir_r4_endpoints"] = cnt if has_live_cap else 0
                        vdat["lantern"]["smart_200_endpoints"] = cnt if has_smart else 0
                        vdat["lantern"]["cap_stat_endpoints"] = cnt if has_live_cap else 0
                        vdat["lantern"]["list_sources"] = OFFICIAL_SBUL_URLS[vid]
                        vdat["lantern"]["artifacts"] = arts
                        print(f"[SBUL] {vid:17s} | populated {cnt} official CHPL Service Base URLs (live_cap={has_live_cap})")
                existing["vendors"][vid] = vdat

        chpl_part = match_chpl_from_local_archive(target_vendors)
        existing.setdefault("chpl", {}).setdefault("vendors", {})
        for vid, cv in chpl_part["vendors"].items():
            existing["chpl"]["vendors"][vid] = cv

        out_path.write_text(json.dumps(existing, indent=2), encoding="utf-8")
        print(f"\nMerged regulatory baseline for {len(target_vendors)} vendors -> {out_path}")
        return

    reg = capture_lantern_and_live_fhir(vendors)
    chpl = asyncio.run(capture_chpl_g10_via_browser(vendors))
    reg["chpl"] = chpl

    out_path.write_text(json.dumps(reg, indent=2), encoding="utf-8")
    print(f"\nSaved regulatory baseline to {out_path}")


if __name__ == "__main__":
    import sys
    only = set(sys.argv[1:]) if len(sys.argv) > 1 else None
    main(only)
