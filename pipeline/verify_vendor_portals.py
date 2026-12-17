"""Verify liveness, redirect targets, and registration/form signals across all 35 EHR vendor
marketplace URLs, developer portals, developer registration pages, §170.404 fee disclosures,
MCP documentation/repositories, and public claim citations."""
from __future__ import annotations

import asyncio
import json
import re
from typing import Any

import httpx

from pipeline.common import AUDITS_DIR, CONFIG_DIR, clean_text, extract_root_domain, normalize_url, save_raw_artifact, utc_now_iso

UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)
REG_SIGNAL_RE = re.compile(
    r"(<form\b|type=[\"'](?:email|password)[\"']|sign[\s\-]?up|register|create[\s\-]+(?:an[\s\-]+)?account|"
    r"developer[\s\-]+(?:portal|program|account|registration)|request[\s\-]+access|partner[\s\-]+application|"
    r"get[\s\-]+started|client_id|oauth|log[\s\-]?in)",
    re.I,
)


async def _probe_url(client: httpx.AsyncClient, sem: asyncio.Semaphore, url: str) -> dict[str, Any]:
    checked_at = utc_now_iso()
    async with sem:
        try:
            r = await client.get(url, timeout=18.0)
            status = r.status_code
            final_url = str(r.url)
            ctype = (r.headers.get("content-type") or "").split(";")[0].strip().lower()
            title = ""
            has_reg_signal = False

            if "pdf" in ctype or final_url.lower().endswith((".pdf", ".xlsx", ".xls", ".csv", ".json", ".yaml", ".yml")):
                has_reg_signal = True
                title = f"[{ctype or 'document'}]"
            else:
                snippet = r.text[:60_000]
                m_title = TITLE_RE.search(snippet)
                if m_title:
                    title = clean_text(re.sub(r"<[^>]+>", " ", m_title.group(1)))[:160]
                has_reg_signal = bool(REG_SIGNAL_RE.search(snippet))

            if 200 <= status < 300:
                reach_status = "live"
            elif status in (401, 403, 406, 429):
                reach_status = "live_waf_or_auth_gated"
            elif 400 <= status < 500:
                reach_status = "dead_4xx"
            elif status >= 500:
                reach_status = "dead_5xx"
            else:
                reach_status = "other"

            return {
                "input_url": url,
                "final_url": final_url,
                "final_root_domain": extract_root_domain(final_url),
                "http_status": status,
                "content_type": ctype,
                "page_title": title,
                "has_registration_or_doc_signal": has_reg_signal,
                "reachability": reach_status,
                "redirect_hops": len(r.history),
                "error": None,
                "checked_at": checked_at,
            }
        except httpx.TimeoutException:
            return {
                "input_url": url,
                "final_url": None,
                "final_root_domain": extract_root_domain(url),
                "http_status": None,
                "content_type": None,
                "page_title": "",
                "has_registration_or_doc_signal": False,
                "reachability": "timeout",
                "redirect_hops": 0,
                "error": "timeout",
                "checked_at": checked_at,
            }
        except Exception as e:
            return {
                "input_url": url,
                "final_url": None,
                "final_root_domain": extract_root_domain(url),
                "http_status": None,
                "content_type": None,
                "page_title": "",
                "has_registration_or_doc_signal": False,
                "reachability": "conn_error",
                "redirect_hops": 0,
                "error": f"{type(e).__name__}: {str(e)[:140]}",
                "checked_at": checked_at,
            }


async def run_vendor_portal_verification() -> dict[str, Any]:
    vendors = json.loads((CONFIG_DIR / "vendors.json").read_text(encoding="utf-8"))["vendors"]

    unique_urls: set[str] = set()
    vendor_role_urls: dict[str, dict[str, Any]] = {}

    for v in vendors:
        vid = v["vendor_id"]
        mcp = v.get("mcp_and_ai") or {}
        pricing = v.get("pricing") or {}
        claims = v.get("public_claims") or []

        roles: dict[str, str | None] = {
            "portal_url": normalize_url(v.get("portal_url")),
            "developer_portal_url": normalize_url(v.get("developer_portal_url")),
            "developer_registration_url": normalize_url(v.get("developer_registration_url")),
            "section_170_404_url": normalize_url(v.get("section_170_404_url")),
            "proprietary_api_docs_url": normalize_url(v.get("proprietary_api_docs_url")),
            "mcp_url": normalize_url(mcp.get("mcp_url")),
            "certified_read_pricing_url": normalize_url((pricing.get("certified_fhir_read") or {}).get("source_url")),
            "write_partner_pricing_url": normalize_url((pricing.get("write_and_partner_apis") or {}).get("source_url")),
        }
        citation_urls: list[str] = []
        for c in mcp.get("citations") or []:
            u = normalize_url(c.get("url"))
            if u:
                citation_urls.append(u)
        for cl in claims:
            u = normalize_url(cl.get("source_url"))
            if u:
                citation_urls.append(u)

        for u in roles.values():
            if u:
                unique_urls.add(u)
        for u in citation_urls:
            unique_urls.add(u)

        vendor_role_urls[vid] = {
            "roles": roles,
            "citation_urls": sorted(set(citation_urls)),
        }

    sorted_urls = sorted(unique_urls)
    print(f"[PORTAL-AUDIT] Verifying {len(sorted_urls)} primary vendor portal, registration, pricing, MCP & claim URLs...")

    sem = asyncio.Semaphore(20)
    async with httpx.AsyncClient(
        headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml,application/json,*/*;q=0.8"},
        follow_redirects=True,
        verify=False,
    ) as client:
        probed_list = await asyncio.gather(*(_probe_url(client, sem, u) for u in sorted_urls))

    by_url = {r["input_url"]: r for r in probed_list}

    summary_counts: dict[str, int] = {}
    for r in probed_list:
        summary_counts[r["reachability"]] = summary_counts.get(r["reachability"], 0) + 1

    per_vendor: dict[str, Any] = {}
    for v in vendors:
        vid = v["vendor_id"]
        info = vendor_role_urls[vid]
        role_results = {
            role: (by_url.get(u) if u else None)
            for role, u in info["roles"].items()
        }
        cit_results = [by_url[u] for u in info["citation_urls"] if u in by_url]
        per_vendor[vid] = {
            "vendor_id": vid,
            "registration_mechanism": v.get("registration_mechanism"),
            "roles": role_results,
            "citations_checked": len(cit_results),
            "citations_live": sum(1 for c in cit_results if c["reachability"] in ("live", "live_waf_or_auth_gated")),
            "citations": cit_results,
        }

    report = {
        "audited_at": utc_now_iso(),
        "unique_urls_checked": len(sorted_urls),
        "reachability_summary": summary_counts,
        "vendors": per_vendor,
    }
    meta = save_raw_artifact(
        "vendor_portals",
        "vendor_portals_raw.json",
        report,
        "local://verify-vendor-portals",
        {"unique_urls_checked": len(sorted_urls)},
    )
    report["sha256"] = meta["sha256"]
    out_path = AUDITS_DIR / "vendor_portals_audit.json"
    out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[PORTAL-AUDIT] Complete: {summary_counts} -> {out_path} (sha256={meta['sha256'][:12]})")
    return report


if __name__ == "__main__":
    asyncio.run(run_vendor_portal_verification())
