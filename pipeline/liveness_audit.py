"""Phase 2.4: Async HTTP liveness audit & post-redirect root domain resolver for all marketplace external URLs."""
from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx

from pipeline.common import RAW_DIR, extract_root_domain, normalize_url, save_raw_artifact, utc_now_iso

UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


async def check_one(client: httpx.AsyncClient, sem: asyncio.Semaphore, url: str) -> dict[str, Any]:
    checked_at = utc_now_iso()
    async with sem:
        try:
            r = await client.head(url, timeout=10.0)
            if r.status_code in (405, 403, 400, 501):
                r = await client.get(url, timeout=12.0)
            status = r.status_code
            final_url = str(r.url)
            final_dom = extract_root_domain(final_url)
            orig_dom = extract_root_domain(url)
            # Check for obvious parked/expired pages on 200 GET
            if 200 <= status < 300:
                liveness = "redirect_live" if (final_dom and orig_dom and final_dom != orig_dom) else "live"
            elif status in (401, 403, 406, 429):
                # WAF / anti-bot header block on active corporate sites
                liveness = "live_waf_403"
            elif 400 <= status < 500:
                liveness = "dead_4xx"
            elif status >= 500:
                liveness = "dead_5xx"
            else:
                liveness = "other"
            return {
                "input_url": url,
                "final_url": final_url,
                "final_root_domain": final_dom,
                "http_status": status,
                "redirect_hops": len(r.history),
                "liveness_status": liveness,
                "error": None,
                "checked_at": checked_at,
            }
        except httpx.TimeoutException:
            return {
                "input_url": url,
                "final_url": None,
                "final_root_domain": extract_root_domain(url),
                "http_status": None,
                "redirect_hops": 0,
                "liveness_status": "timeout",
                "error": "timeout",
                "checked_at": checked_at,
            }
        except Exception as e:
            err_s = type(e).__name__
            return {
                "input_url": url,
                "final_url": None,
                "final_root_domain": extract_root_domain(url),
                "http_status": None,
                "redirect_hops": 0,
                "liveness_status": "dns_or_conn_error",
                "error": f"{err_s}: {str(e)[:120]}",
                "checked_at": checked_at,
            }


async def run_liveness_audit(incremental: bool = False) -> dict[str, dict[str, Any]]:
    listings_path = RAW_DIR / "marketplaces" / "all_raw_listings.json"
    listings = json.loads(listings_path.read_text(encoding="utf-8"))

    all_unique_urls = sorted({
        normalize_url(rec.get("external_url"))
        for rec in listings
        if normalize_url(rec.get("external_url"))
    })

    audit_path = RAW_DIR / "liveness" / "liveness_audit.json"
    by_url: dict[str, dict[str, Any]] = {}
    if incremental and audit_path.exists():
        existing_data = json.loads(audit_path.read_text(encoding="utf-8"))
        by_url = dict(existing_data.get("results") or {})
        urls_to_check = [u for u in all_unique_urls if u not in by_url]
        print(f"[LIVENESS] Incremental mode: {len(urls_to_check)} new URLs to check ({len(by_url)} cached)...")
    else:
        urls_to_check = all_unique_urls
        print(f"[LIVENESS] Checking {len(urls_to_check)} unique external URLs asynchronously...")

    if urls_to_check:
        sem = asyncio.Semaphore(40)
        limits = httpx.Limits(max_connections=50, max_keepalive_connections=20)
        async with httpx.AsyncClient(
            headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8"},
            follow_redirects=True,
            verify=False,
            limits=limits,
        ) as client:
            tasks = [check_one(client, sem, u) for u in urls_to_check]
            results = await asyncio.gather(*tasks)
        for r in results:
            by_url[r["input_url"]] = r

    counts: dict[str, int] = {}
    for r in by_url.values():
        counts[r["liveness_status"]] = counts.get(r["liveness_status"], 0) + 1

    meta = save_raw_artifact(
        "liveness",
        "liveness_audit.json",
        {"checked_at": utc_now_iso(), "summary": counts, "results": by_url},
        "local://async-httpx-liveness-audit",
        {"unique_urls_checked": len(by_url)},
    )
    print(f"[LIVENESS] Done ({len(by_url)} total URLs) | {counts} | sha256={meta['sha256'][:12]}")
    return by_url


if __name__ == "__main__":
    import sys
    inc = "--incremental" in sys.argv
    asyncio.run(run_liveness_audit(incremental=inc))
