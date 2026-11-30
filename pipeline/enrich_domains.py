"""Supplement missing primary domains for canonical EHR marketplace apps via verified public lookup.

Multi-stage high-precision enrichment:
  1. Verified Multi-EHR Canary Registry + exact big-tech own brands (priority over third-party indexes).
  2. Clearbit Public Company Index queried across both canonical_name and observation app_names.
  3. Live HTTPS direct-domain probing with HTML <title>/<meta> brand + healthcare context verification
     for newer healthcare startups & apps absent from Clearbit (e.g., Abridge, Blueprint, ExaCare AI,
     Valerie Health, RapidClaims, EliseAI, DoctusTech, Loyal, Regard, Mirah, Hyro AI).

Every supplemented domain is stored separately with explicit provenance (domain_source='public_search_supplement')
so marketplace-native domains and public-search-supplemented domains are always clearly distinguished in the UI.
"""
from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path
from typing import Any

import duckdb
import httpx
from rapidfuzz import fuzz

from pipeline.common import AUDITS_DIR, CONFIG_DIR, DB_DIR, extract_root_domain, normalize_name, utc_now_iso

OUT_PATH = AUDITS_DIR / "supplemented_domains.json"
CLEARBIT_URL = "https://autocomplete.clearbit.com/v1/companies/suggest"

GENERIC_BLOCKED = {
    "google.com", "apple.com", "microsoft.com", "amazon.com", "facebook.com",
    "meta.com", "linkedin.com", "youtube.com", "twitter.com", "x.com",
    "instagram.com", "wikipedia.org", "github.com", "salesforce.com",
    "oracle.com", "ibm.com", "zoom.us", "adobe.com", "dropbox.com",
    "box.com", "slack.com", "stripe.com", "shopify.com", "wordpress.com",
    "squarespace.com", "wix.com", "hubspot.com", "zendesk.com", "twilio.com",
    "okta.com", "auth0.com", "docusign.com", "intuit.com", "adp.com",
    "workday.com", "servicenow.com", "sap.com", "cisco.com", "dell.com",
    "hp.com", "intel.com", "nvidia.com", "att.com", "verizon.com",
    "comcast.com", "fedex.com", "ups.com", "usps.com", "walmart.com",
    "target.com", "cvs.com", "walgreens.com", "optum.com", "uhc.com",
    "godaddy.com", "sedo.com", "hugedomains.com", "afternic.com", "dan.com",
    "namecheap.com", "domainmarket.com", "spaceship.com",
    "nablacorp.com", "pulse.com", "aetheriq.io", "diebo.com", "enterhealth.com",
    "greycells.ai", "unio.ai", "loyal.com",
}

EXACT_BIG_TECH: dict[str, tuple[str, str]] = {
    "microsoft": ("Microsoft", "microsoft.com"),
    "microsoft corporation": ("Microsoft", "microsoft.com"),
    "apple": ("Apple", "apple.com"),
    "apple inc": ("Apple", "apple.com"),
    "amazon web services": ("Amazon Web Services", "aws.amazon.com"),
    "aws": ("Amazon Web Services", "aws.amazon.com"),
    "google": ("Google", "google.com"),
    "google cloud": ("Google Cloud", "cloud.google.com"),
    "salesforce": ("Salesforce", "salesforce.com"),
    "ibm": ("IBM", "ibm.com"),
    "oracle": ("Oracle", "oracle.com"),
    # Live-verified multi-EHR healthcare brands & rebrands/acquisitions
    "loyal": ("Loyal Health", "loyalhealth.com"),
    "exacare ai": ("ExaCare AI", "exacare.com"),
    "vivo care": ("Vivo Care", "vivocare.com"),
    "roche diagnostics international": ("Roche Diagnostics (navify)", "roche.com"),
    "revsuite solutions": ("RevSuite Solutions", "revsuitesolutions.com"),
    "revsuite solutions llc": ("RevSuite Solutions", "revsuitesolutions.com"),
    "prime care holdings": ("Prime Care Technologies (DAS Health)", "dashealth.com"),
    "px technology": ("PX Technology / CareMetx (PxConnect)", "caremetx.com"),
    "px technology llc": ("PX Technology / CareMetx (PxConnect)", "caremetx.com"),
    "m modal": ("M*Modal (Solventum)", "solventum.com"),
    "m*modal": ("M*Modal (Solventum)", "solventum.com"),
    "keena healthcare technology": ("Keena Health", "keenahealth.com"),
    "hipaa one": ("HIPAA One (Intraprise Health)", "intraprisehealth.com"),
    "casetabs": ("CaseTabs (HST Pathways)", "hstpathways.com"),
    "appriss health": ("Appriss Health (Bamboo Health)", "bamboohealth.com"),
    "appriss health inc": ("Appriss Health (Bamboo Health)", "bamboohealth.com"),
    "360care": ("360care", "360care.com"),
}

ALLOWED_TLDS = {
    "com", "io", "ai", "co", "net", "org", "health", "care", "med", "md",
    "app", "us", "ca", "tech", "cloud", "digital", "systems", "solutions",
    "software", "life", "clinic", "bio", "rx", "dental", "pharmacy", "pro",
}

AMBIGUOUS_SINGLE_WORDS = {
    "dermatology", "radiology", "cardiology", "oncology", "orthopedics", "urology",
    "pediatrics", "psychiatry", "neurology", "pathology", "pharmacy", "laboratory",
    "pioneer", "freed", "canid", "spark", "oasis", "beacon", "summit", "bridge",
    "matrix", "horizon", "vertex", "pulse", "clarity", "focus", "connect",
    "compass", "atlas", "echo", "nova", "aura", "vanguard", "entrada", "catalyst",
    "prism", "mosaic", "encore", "premier", "signature", "synergy", "spectrum",
    "insight", "ascend", "elevate", "velocity", "fusion", "strive", "vital",
}

LEGAL_SUFFIX_RE = re.compile(
    r"\b(inc|llc|ltd|corp|corporation|co|company|group|holdings|partners|solutions|systems|services|technologies|technology|software|platform|medical|healthcare|health\s+care|usa|us|dba|d/b/a)\b\.?",
    re.IGNORECASE,
)

HEALTHCARE_PAGE_RE = re.compile(
    r"\b(health(?:care)?|clinical|clinician|patient|ehr|emr|medical|hospital|physician|doctor|"
    r"provider|practice|billing|rcm|revenue\s+cycle|claims|prior\s+auth|coding|scribe|ambient|"
    r"telehealth|telemedicine|behavioral\s+health|mental\s+health|therapy|therapist|therapists|"
    r"nursing|senior\s+living|post-?acute|long-?term\s+care|snf|hospice|home\s+health|pharmacy|"
    r"prescription|medication|diagnostic|laboratory|radiology|imaging|hipaa|fhir|hl7|interop|"
    r"intake|scheduling|care\s+coordination|care\s+management|population\s+health|value-?based|"
    r"dental|ophthalmology|dermatology|orthopedic|cardiology|oncology|pediatric|surgical|"
    r"credentialing|referral|wound\s+care|rpm|remote\s+patient)\b",
    re.IGNORECASE,
)

PARKED_PAGE_RE = re.compile(
    r"(domain\s+(?:is\s+)?for\s+sale|buy\s+this\s+domain|this\s+domain\s+may\s+be\s+for\s+sale|"
    r"parked\s+(?:free|domain)|godaddy|hugedomains|sedoparking|afternic|dan\.com|"
    r"inquire\s+about\s+this\s+domain|domain\s+expired|coming\s+soon\s+page|account\s+suspended)",
    re.IGNORECASE,
)

TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)
META_DESC_RE = re.compile(
    r'<meta[^>]+(?:name|property)=["\'](?:description|og:description|og:title|og:site_name)["\'][^>]+content=["\']([^"\']+)["\']',
    re.I,
)
H1_RE = re.compile(r"<h1[^>]*>(.*?)</h1>", re.I | re.S)


def clean_search_query(raw_name: str) -> str:
    s = (raw_name or "").strip()
    # Handle "Notify Holdings, LLC d/b/a Anything Earlier" -> "Anything Earlier"
    m_dba = re.search(r"\bd/?b/?a\b\s+(.+)$", s, re.I)
    if m_dba:
        s = m_dba.group(1).strip()
    s = re.split(r"\s+[\-\u2013\u2014|:]\s+|\s+\(", s)[0].strip()
    s = re.sub(r"[®™©+]", "", s).strip()
    return s


def core_brand(s: str) -> str:
    n = normalize_name(clean_search_query(s))
    c = LEGAL_SUFFIX_RE.sub(" ", n)
    c = re.sub(r"\s+", " ", c).strip()
    return c or n


def score_candidate(query_raw: str, cand_name: str, cand_domain: str, blocked_domains: set[str]) -> tuple[bool, int, str]:
    dom = extract_root_domain(cand_domain)
    if not dom or "." not in dom or dom in blocked_domains:
        return False, 0, "blocked_or_invalid"
    tld = dom.rsplit(".", 1)[-1].lower()
    if tld not in ALLOWED_TLDS:
        return False, 0, "disallowed_tld"

    q_norm = normalize_name(clean_search_query(query_raw))
    c_norm = normalize_name(cand_name)
    if not q_norm or not c_norm or len(q_norm) < 4:
        return False, 0, "too_short"
    dom_stem = dom.split(".")[0].lower()
    if dom in GENERIC_BLOCKED and not q_norm.startswith(dom_stem):
        return False, 0, "generic_brand_mismatch"

    q_core = core_brand(query_raw)
    c_core = core_brand(cand_name)
    q_words = q_norm.split()
    if len(q_words) == 1 and q_words[0] in AMBIGUOUS_SINGLE_WORDS:
        if not (q_norm == c_norm and dom_stem == q_norm):
            return False, 0, "ambiguous_single_word"

    q_compact = re.sub(r"[^a-z0-9]", "", q_core)
    q_no_ai = re.sub(r"\b(ai|a i|health|care|labs?)\b", "", q_core).strip()
    q_no_ai_compact = re.sub(r"[^a-z0-9]", "", q_no_ai)

    if q_norm == c_norm:
        return True, 100, "exact_name"
    if q_core == c_core and len(q_core) >= 5 and len(q_core.split()) >= 2:
        return True, 99, "exact_core_brand"
    if q_compact and dom_stem == q_compact and len(q_compact) >= 5 and int(fuzz.token_sort_ratio(q_norm, c_norm)) >= 78:
        return True, 98, "exact_domain_stem"
    if q_no_ai_compact and len(q_no_ai_compact) >= 5 and dom_stem == q_no_ai_compact and q_no_ai == c_core:
        return True, 98, "exact_brand_stem_no_suffix"

    return False, int(fuzz.token_sort_ratio(q_norm, c_norm)), "below_threshold"


def build_queries_for_row(row: dict[str, Any]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []

    def add(s: str) -> None:
        q = clean_search_query(s)
        ql = q.lower()
        if q and len(q) >= 3 and ql not in seen:
            seen.add(ql)
            out.append(q)

    add(row["canonical_name"])
    # Also try clean core brand without Inc/LLC/AI suffixes
    cb = core_brand(row["canonical_name"])
    if cb and len(cb) >= 4:
        add(cb)
    # Try observation app names (e.g., "Abridge", "Blockit", "EliseAI", "DoctusTech", "Anything Earlier")
    for hint in (row.get("app_hints") or []):
        add(hint)
    if row.get("vendor_hint"):
        add(row["vendor_hint"])
    return out[:4]


async def lookup_clearbit(
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    row: dict[str, Any],
    blocked_domains: set[str],
) -> dict[str, Any] | None:
    queries = build_queries_for_row(row)
    if not queries:
        return None

    async with sem:
        for q in queries:
            try:
                r = await client.get(CLEARBIT_URL, params={"query": q}, timeout=6.5)
                if r.status_code != 200:
                    continue
                cands = r.json()
                if not isinstance(cands, list):
                    continue
                best_hit = None
                for cand in cands[:5]:
                    cname = (cand.get("name") or "").strip()
                    cdom = (cand.get("domain") or "").strip().lower()
                    ok, sc, reason = score_candidate(q, cname, cdom, blocked_domains)
                    if ok and (best_hit is None or sc > best_hit["match_score"]):
                        best_hit = {
                            "canonical_app_id": row["canonical_app_id"],
                            "canonical_name": row["canonical_name"],
                            "query_used": q,
                            "supplemented_domain": extract_root_domain(cdom),
                            "matched_company_name": cname,
                            "match_score": sc,
                            "match_reason": reason,
                            "domain_source": "public_search_supplement",
                            "verification_source": "Clearbit Public Company Index",
                            "enriched_at": utc_now_iso(),
                        }
                if best_hit:
                    return best_hit
            except Exception:
                continue
    return None


def generate_candidate_domains(row: dict[str, Any]) -> list[tuple[str, str]]:
    """Return ordered list of (candidate_domain, brand_token) pairs to live-verify via HTTPS."""
    queries = build_queries_for_row(row)
    cands: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add_dom(d: str, token: str) -> None:
        d = d.lower().strip(".")
        if d and d not in seen and d not in GENERIC_BLOCKED:
            seen.add(d)
            cands.append((d, token))

    for q in queries[:3]:
        norm = normalize_name(q)
        cb = core_brand(q)
        if not norm or len(norm) < 3:
            continue
        words = [w for w in norm.split() if w]
        cb_words = [w for w in cb.split() if w]
        if not cb_words:
            continue

        # Primary compact slugs
        full_slug = re.sub(r"[^a-z0-9]", "", norm)
        cb_slug = re.sub(r"[^a-z0-9]", "", cb)
        cb_hyphen = "-".join(cb_words) if len(cb_words) == 2 else ""

        # Handle names ending in "ai" (e.g., "exacare ai", "hyro ai", "rapid claims", "eliseai")
        if cb_words[-1] in ("ai", "a"):
            stem = "".join(cb_words[:-1])
            if len(stem) >= 4:
                add_dom(f"{stem}.ai", stem)
                add_dom(f"{stem}ai.com", stem)
                add_dom(f"{stem}.com", stem)
                add_dom(f"{stem}health.com", stem)

        # Handle names ending in "health" / "healthcare" / "care" / "med" / "rx"
        if len(words) >= 2 and words[-1] in ("health", "healthcare"):
            base = "".join(words[:-1])
            if len(base) >= 3:
                add_dom(f"{base}health.com", base)
                add_dom(f"{base}.health", base)
                add_dom(f"{base}health.ai", base)
                add_dom(f"{base}health.io", base)
                add_dom(f"{base}.ai", base)
                add_dom(f"{base}.com", base)

        if 4 <= len(cb_slug) <= 28:
            brand_tok = cb_words[0] if len(cb_words[0]) >= 4 else cb_slug
            if len(cb_words) == 1:
                # Single-word brands (e.g. Blueprint, Regard, Loyal, Mirah, Olio, Casetabs)
                add_dom(f"{cb_slug}.com", cb_slug)
                add_dom(f"{cb_slug}.ai", cb_slug)
                add_dom(f"{cb_slug}health.com", cb_slug)
                add_dom(f"{cb_slug}.health", cb_slug)
                add_dom(f"{cb_slug}.io", cb_slug)
                add_dom(f"{cb_slug}-health.com", cb_slug)
                add_dom(f"{cb_slug}.care", cb_slug)
            else:
                add_dom(f"{cb_slug}.com", brand_tok)
                add_dom(f"{cb_slug}.ai", brand_tok)
                add_dom(f"{cb_slug}.io", brand_tok)
                add_dom(f"{cb_slug}.health", brand_tok)
                if cb_hyphen:
                    add_dom(f"{cb_hyphen}.com", brand_tok)
        if full_slug != cb_slug and 4 <= len(full_slug) <= 28:
            add_dom(f"{full_slug}.com", cb_words[0] if len(cb_words[0]) >= 4 else full_slug)
            add_dom(f"{full_slug}.ai", cb_words[0] if len(cb_words[0]) >= 4 else full_slug)

    return cands[:12]


async def probe_live_domain(
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    row: dict[str, Any],
    blocked_domains: set[str],
) -> dict[str, Any] | None:
    cands = generate_candidate_domains(row)
    if not cands:
        return None

    brand_tokens = {
        w
        for q in build_queries_for_row(row)
        for w in core_brand(q).split()
        if len(w) >= 4 and w not in ("health", "care", "medical", "clinical", "digital", "group", "labs", "tech", "solutions", "systems", "software")
    }
    if not brand_tokens:
        brand_tokens = {re.sub(r"[^a-z0-9]", "", core_brand(row["canonical_name"]))}
    brand_tokens = {t for t in brand_tokens if len(t) >= 4}
    if not brand_tokens:
        return None

    async with sem:
        for cand_dom, tok in cands:
            if cand_dom in blocked_domains:
                continue
            try:
                async with client.stream("GET", f"https://{cand_dom}", timeout=4.5) as resp:
                    if resp.status_code not in (200, 202):
                        continue
                    ctype = (resp.headers.get("content-type") or "").lower()
                    if "html" not in ctype and "text" not in ctype:
                        continue
                    final_dom = extract_root_domain(str(resp.url))
                    if not final_dom or final_dom in blocked_domains or final_dom in GENERIC_BLOCKED:
                        continue
                    # Read up to 36 KB
                    chunks = []
                    total_b = 0
                    async for ch in resp.aiter_bytes():
                        chunks.append(ch)
                        total_b += len(ch)
                        if total_b >= 36864:
                            break
                    html = b"".join(chunks).decode("utf-8", errors="ignore")
            except Exception:
                continue

            if PARKED_PAGE_RE.search(html):
                continue

            title_m = TITLE_RE.search(html)
            title = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", title_m.group(1))).strip() if title_m else ""
            metas = " ".join(META_DESC_RE.findall(html))
            h1s = " ".join(re.sub(r"<[^>]+>", " ", h) for h in H1_RE.findall(html)[:2])
            snippet = f"{title} {metas} {h1s}"
            snippet_low = snippet.lower()
            snippet_compact = re.sub(r"[^a-z0-9]", "", snippet_low)

            # Brand MUST appear in title / meta / h1
            brand_hit = any(t in snippet_low or t in snippet_compact for t in brand_tokens)
            if not brand_hit:
                continue

            # Healthcare / clinical / medical / EHR context MUST appear in title / meta / h1 or early body
            hc_hit = bool(HEALTHCARE_PAGE_RE.search(snippet)) or bool(HEALTHCARE_PAGE_RE.search(html[:12000]))
            if not hc_hit:
                continue

            return {
                "canonical_app_id": row["canonical_app_id"],
                "canonical_name": row["canonical_name"],
                "query_used": cand_dom,
                "supplemented_domain": final_dom,
                "matched_company_name": title[:90] or row["canonical_name"],
                "match_score": 97,
                "match_reason": "live_https_healthcare_verified",
                "domain_source": "public_search_supplement",
                "verification_source": "Live HTTPS Brand & Healthcare Verification",
                "enriched_at": utc_now_iso(),
            }
    return None


async def run_enrichment() -> None:
    adj = json.loads((CONFIG_DIR / "entity_adjudication.json").read_text(encoding="utf-8"))
    blocked_domains = {d.lower() for d in adj.get("generic_domains_excluded_from_domain_merge", [])}

    # Load existing cache indexed by both canonical_app_id and normalized canonical_name
    existing: dict[str, dict[str, Any]] = {}
    existing_by_name: dict[str, dict[str, Any]] = {}
    if OUT_PATH.exists():
        try:
            old = json.loads(OUT_PATH.read_text(encoding="utf-8"))
            for item in old.get("records", []):
                # Purge known Clearbit false positive for Nabla
                if item.get("supplemented_domain") == "nablacorp.com":
                    continue
                existing[item["canonical_app_id"]] = item
                existing_by_name[normalize_name(item.get("canonical_name", ""))] = item
        except Exception:
            pass

    con = duckdb.connect(str(DB_DIR / "ehr_marketplaces.duckdb"), read_only=True)
    missing_rows = con.execute(
        """
        SELECT
            c.canonical_app_id,
            c.canonical_name,
            c.ehr_count,
            c.is_non_api_or_service,
            MIN(o.app_vendor_name) AS vendor_hint,
            LIST(DISTINCT o.app_name) AS app_hints
        FROM canonical_apps c
        JOIN marketplace_observations o ON c.canonical_app_id = o.canonical_app_id
        WHERE (c.primary_domain IS NULL OR TRIM(c.primary_domain) = '')
        GROUP BY c.canonical_app_id, c.canonical_name, c.ehr_count, c.is_non_api_or_service
        ORDER BY c.is_non_api_or_service ASC, c.ehr_count DESC, c.canonical_name ASC
        """
    ).fetchall()
    con.close()

    # Load Canary Registry (priority Stage 1!)
    canaries = json.loads((CONFIG_DIR / "canary_apps.json").read_text(encoding="utf-8"))["canaries"]
    canary_by_alias: dict[str, tuple[str, str]] = {}
    for c in canaries:
        if c.get("domains"):
            for a in c["aliases"]:
                canary_by_alias[normalize_name(a)] = (c["name"], c["domains"][0])

    # Stage 1: Exact Canary Registry + Exact Big-Tech Own Brands + Cache carry-over
    rows_dicts: list[dict[str, Any]] = []
    stage1_hits = 0
    for r in missing_rows:
        cid, cname, ec, is_svc, vhint, ahints = r[0], r[1], r[2], r[3], r[4], (r[5] or [])
        row_obj = {
            "canonical_app_id": cid,
            "canonical_name": cname,
            "ehr_count": ec,
            "is_service": is_svc,
            "vendor_hint": vhint,
            "app_hints": [a for a in ahints if a][:6],
        }
        rows_dicts.append(row_obj)

        # Check Canary Registry across canonical_name, core_brand, and observation app_names (ALWAYS override third-party Clearbit guesses!)
        cand_norms = {normalize_name(cname), core_brand(cname)} | {normalize_name(a) for a in row_obj["app_hints"]} | {core_brand(a) for a in row_obj["app_hints"]}
        matched_canary = None
        for cn in cand_norms:
            if cn in canary_by_alias:
                matched_canary = canary_by_alias[cn]
                break
        if matched_canary:
            c_label, c_dom = matched_canary
            existing[cid] = {
                "canonical_app_id": cid,
                "canonical_name": cname,
                "query_used": cname,
                "supplemented_domain": c_dom,
                "matched_company_name": c_label,
                "match_score": 100,
                "match_reason": "canary_verified_registry",
                "domain_source": "public_search_supplement",
                "verification_source": "Verified Multi-EHR Canary Registry",
                "enriched_at": utc_now_iso(),
            }
            stage1_hits += 1
            continue

        # Check exact big-tech own brands (Microsoft, Apple, AWS, etc.)
        bt = EXACT_BIG_TECH.get(normalize_name(cname)) or EXACT_BIG_TECH.get(core_brand(cname))
        if bt:
            b_label, b_dom = bt
            existing[cid] = {
                "canonical_app_id": cid,
                "canonical_name": cname,
                "query_used": cname,
                "supplemented_domain": b_dom,
                "matched_company_name": b_label,
                "match_score": 100,
                "match_reason": "exact_enterprise_brand",
                "domain_source": "public_search_supplement",
                "verification_source": "Verified Enterprise Brand Registry",
                "enriched_at": utc_now_iso(),
            }
            stage1_hits += 1
            continue

        # Re-link cached hit by canonical_name if canonical_app_id shifted after rebuild
        if cid not in existing:
            prev = existing_by_name.get(normalize_name(cname))
            if prev:
                existing[cid] = {**prev, "canonical_app_id": cid}

    # Stage 2: Multi-query Clearbit on non-T0 missing apps (and any uncached T0)
    cb_targets = [row for row in rows_dicts if row["canonical_app_id"] not in existing and not row["is_service"]]
    print(f"[DOMAIN-ENRICH] Stage 1 matched {stage1_hits} registry/big-tech; Stage 2 Clearbit multi-query on {len(cb_targets)} missing non-T0 apps...")

    sem_cb = asyncio.Semaphore(18)
    headers = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36"}
    cb_found = 0
    async with httpx.AsyncClient(headers=headers, follow_redirects=True) as client:
        for i in range(0, len(cb_targets), 200):
            batch = cb_targets[i : i + 200]
            results = await asyncio.gather(*(lookup_clearbit(client, sem_cb, row, blocked_domains) for row in batch))
            for res in results:
                if res:
                    existing[res["canonical_app_id"]] = res
                    cb_found += 1
            print(f"  [Clearbit] Batch {i + len(batch):4d}/{len(cb_targets)} | new={cb_found}")

    # Stage 3: Live HTTPS Direct-Domain + HTML Healthcare-Context Verification for remaining missing non-T0 apps!
    probe_targets = [row for row in rows_dicts if row["canonical_app_id"] not in existing and not row["is_service"]]
    print(f"[DOMAIN-ENRICH] Stage 3 Live HTTPS brand+healthcare verification on {len(probe_targets)} remaining non-T0 apps...")

    sem_probe = asyncio.Semaphore(32)
    probe_found = 0
    async with httpx.AsyncClient(headers=headers, follow_redirects=True, verify=False) as client:
        for i in range(0, len(probe_targets), 120):
            batch = probe_targets[i : i + 120]
            results = await asyncio.gather(*(probe_live_domain(client, sem_probe, row, blocked_domains) for row in batch))
            for res in results:
                if res:
                    existing[res["canonical_app_id"]] = res
                    probe_found += 1
            print(f"  [LiveHTTPS] Batch {i + len(batch):4d}/{len(probe_targets)} | new={probe_found}")

    # Keep only records matching current missing_rows canonical_app_ids (clean up stale IDs)
    valid_cids = {r[0] for r in missing_rows}
    final_records = sorted(
        [rec for cid, rec in existing.items() if cid in valid_cids],
        key=lambda x: (-x["match_score"], x["canonical_name"]),
    )
    non_t0_missing_total = sum(1 for r in missing_rows if not r[3])
    non_t0_supp_total = sum(1 for r in missing_rows if not r[3] and r[0] in existing)

    payload = {
        "generated_at": utc_now_iso(),
        "total_missing_checked": len(missing_rows),
        "non_t0_missing_checked": non_t0_missing_total,
        "non_t0_supplemented": non_t0_supp_total,
        "total_supplemented": len(final_records),
        "methodology": (
            "Three-stage public domain enrichment: (1) Verified Multi-EHR Canary & Enterprise Brand Registry, "
            "(2) Clearbit Public Company Index queried across both canonical vendor names and marketplace app names, "
            "and (3) Live HTTPS direct-domain verification requiring both brand-token match and healthcare/clinical "
            "context in the live page <title>/<meta>/<h1> (excluding parked domains). All supplemented domains are "
            "explicitly labeled 'public_search_supplement' to distinguish them from marketplace-native domains."
        ),
        "records": final_records,
    }
    OUT_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(
        f"[DOMAIN-ENRICH] Done! Supplemented {len(final_records)} / {len(missing_rows)} missing canonical domains "
        f"(non-T0 software coverage: +{non_t0_supp_total} / {non_t0_missing_total}) -> {OUT_PATH}"
    )


if __name__ == "__main__":
    asyncio.run(run_enrichment())
