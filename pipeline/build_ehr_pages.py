"""Generate static shareable per-EHR dossier pages (web/ehr/<id>/index.html) and 1200x630 OG cards (web/og/<id>.png)."""
from __future__ import annotations

import argparse
import html
import json
import re
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / "web"
DATASET_PATH = WEB_DIR / "data" / "dataset.json"
INDEX_HTML_PATH = WEB_DIR / "index.html"
EHR_PAGES_DIR = WEB_DIR / "ehr"
OG_DIR = WEB_DIR / "og"
SITE_URL = "https://muhammadc.github.io/ehr-marketplace-depth"

SEGMENT_LABELS = {
    "acute": "Acute / Enterprise",
    "ambulatory": "Ambulatory",
    "specialty": "Specialty",
    "modern": "API-First / Digital Health",
    "behavioral": "Behavioral Health",
    "post_acute": "Post-Acute / LTC",
}

REG_SHORT = {
    "instant_self_serve": "Self-Serve",
    "click_through_review": "Click-Review",
    "partner_application_gate": "Partner Gate",
    "email_or_pdf_packet": "Email / PDF",
    "closed_no_registration": "Closed",
}

MCP_SHORT = {
    "runtime_data_mcp": "Official EHR MCP",
    "outbound_mcp_client": "Outbound MCP Client",
    "docs_mcp_only": "Docs MCP Only",
    "none": "No Official MCP",
}

BYOM_SHORT = {
    "open_byom_rw": "Open BYOM R/W",
    "partner_gated_3p_ai": "Partner-Gated 3P AI",
    "internal_ai_walled_garden": "Internal AI Only",
}


def _extract_fee_snippet(v: dict[str, Any]) -> str:
    pr = v.get("pricing") or {}
    pt = pr.get("pricing_transparency") or ""
    if pt == "verified_zero":
        return "$0 verified"
    if pt == "exempt_closed":
        return "Exempt"
    if pt in ("published_dollar_schedule", "plan_gated_published"):
        if v.get("fee_display_snippet"):
            return str(v["fee_display_snippet"])
        txt = " ".join(
            [
                str((pr.get("write_and_partner_apis") or {}).get("provider_fee") or ""),
                str((pr.get("write_and_partner_apis") or {}).get("developer_fee") or ""),
                str((pr.get("certified_fhir_read") or {}).get("provider_fee") or ""),
            ]
        )
        m = re.search(r"\$[0-9,.]+(?:\s*[–-]\s*\$?[0-9,.]+)?(?:/(?:mo|yr|year))?", txt, re.I)
        if m:
            return m.group(0)
        return "Published $"
    return "Opaque fees"


def _workflow_segments(v: dict[str, Any], api_explorer: dict[str, Any]) -> tuple[list[str], int, int, int]:
    ef = v.get("equal_footing") or {}
    total_wfs = len(api_explorer.get("workflows") or []) or 12
    pub = int(ef.get("workflows_public_rw_count") or 0)
    part = int(ef.get("workflows_partner_rw_count") or 0)
    segs = [
        "pub" if i < pub else ("part" if i < pub + part else "none")
        for i in range(total_wfs)
    ]
    return segs, pub, part, total_wfs


def _first_sentence(text: str, max_len: int = 165) -> str:
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    if not s:
        return ""
    if len(s) <= max_len:
        return s
    m = re.match(r"^(.{36,}?[.!?])(?:\s+[A-Z0-9(]|$)", s)
    if m and len(m.group(1)) <= max_len + 20:
        return m.group(1)
    cut = s[: max_len - 1].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return f"{cut}…"


def _vendor_summary_fields(v: dict[str, Any], api_explorer: dict[str, Any]) -> dict[str, Any]:
    a = v.get("api_capabilities") or {}
    ma = v.get("mcp_and_ai") or {}
    cf = v.get("company_facts") or {}
    segs, wf_pub, wf_part, wf_total = _workflow_segments(v, api_explorer)
    wf_write = wf_pub + wf_part

    read_cnt = int(a.get("fhir_read_resource_count") or 0)
    write_cnt = int(a.get("fhir_write_resource_count") or 0)
    is_facade = bool(a.get("is_fhir_engine_facade"))
    write_tier = a.get("fhir_write_access_tier") or "no_write"

    if write_cnt > 0:
        fhir_val = f"{read_cnt} R / {write_cnt} W"
        fhir_sub = "Public self-serve writes" if write_tier == "public_self_serve" else "Partner-gated writes"
        fhir_tone = "teal" if write_tier == "public_self_serve" else "amber"
    elif is_facade:
        fhir_val = f"{read_cnt} R / 0 W"
        fhir_sub = "Metadata-only writes (disabled)"
        fhir_tone = "muted"
    elif read_cnt > 0:
        fhir_val = f"{read_cnt} R / 0 W"
        fhir_sub = "Read-only FHIR R4"
        fhir_tone = "muted"
    else:
        fhir_val = "No live FHIR"
        fhir_sub = "Exempt / non-certified"
        fhir_tone = "muted"

    reg_short = REG_SHORT.get(v.get("registration_mechanism") or "", "Varies")
    fee_short = _extract_fee_snippet(v)
    signup_fees_line = f"{reg_short} · {fee_short}"

    mcp_cls = ma.get("mcp_classification") or "none"
    mcp_label = MCP_SHORT.get(mcp_cls, "No Official MCP")
    byom_label = BYOM_SHORT.get(ma.get("byom_posture") or "", "Partner-Gated 3P AI")
    mcp_tone = "teal" if mcp_cls == "runtime_data_mcp" else ("amber" if mcp_cls != "none" else "muted")

    seg_label = SEGMENT_LABELS.get(v.get("care_setting_group") or "", v.get("primary_segment") or "EHR")
    friction = (v.get("commercial_terms") or {}).get("commercial_friction_level") or "Moderate"

    name = v["display_name"]
    page_title = f"{name} — EHR API & Marketplace Dossier | EHR API Marketplace Spelunking"
    og_title = f"{name} — EHR API & Marketplace Dossier"

    fact_bits = [f"FHIR R4: {fhir_val}", f"{wf_write}/{wf_total} writeable workflows", signup_fees_line, mcp_label]
    if cf.get("founded"):
        fact_bits.append(f"Founded {cf['founded']}")
    meta_desc = f"Primary-source API audit of {name} ({seg_label}): " + " · ".join(fact_bits) + "."
    if len(meta_desc) > 220:
        meta_desc = meta_desc[:217].rstrip(" ·,") + "…"

    lead_copy = _first_sentence(v.get("proprietary_api_summary") or v.get("primary_segment") or "", 165)

    return {
        "vendor_id": v["vendor_id"],
        "display_name": name,
        "segment_label": seg_label,
        "friction": friction,
        "founded": str(cf.get("founded") or ""),
        "headquarters": str(cf.get("headquarters") or ""),
        "fhir_val": fhir_val,
        "fhir_sub": fhir_sub,
        "fhir_tone": fhir_tone,
        "wf_segs": segs,
        "wf_pub": wf_pub,
        "wf_part": wf_part,
        "wf_write": wf_write,
        "wf_total": wf_total,
        "reg_short": reg_short,
        "fee_short": fee_short,
        "signup_fees_line": signup_fees_line,
        "mcp_label": mcp_label,
        "byom_label": byom_label,
        "mcp_tone": mcp_tone,
        "page_title": page_title,
        "og_title": og_title,
        "meta_desc": meta_desc,
        "lead_copy": lead_copy,
        "canonical_url": f"{SITE_URL}/ehr/{v['vendor_id']}/",
        "og_image_url": f"{SITE_URL}/og/{v['vendor_id']}.png",
    }


def _replace_meta(html_text: str, pattern: str, replacement: str) -> str:
    updated, count = re.subn(pattern, lambda _: replacement, html_text, count=1, flags=re.I | re.S)
    if count == 0:
        raise RuntimeError(f"Expected meta pattern not found in web/index.html: {pattern}")
    return updated


def build_vendor_html(base_html: str, info: dict[str, Any]) -> str:
    e_title = html.escape(info["page_title"], quote=True)
    e_og_title = html.escape(info["og_title"], quote=True)
    e_desc = html.escape(info["meta_desc"], quote=True)
    e_url = html.escape(info["canonical_url"], quote=True)
    e_img = html.escape(info["og_image_url"], quote=True)
    vid_json = json.dumps(info["vendor_id"])

    out = base_html
    viewport_re = r'(<meta\s+name="viewport"[^>]*>)'
    inject = f'\\1\n  <base href="../../" />\n  <script>window.__INITIAL_EHR_VENDOR__ = {vid_json};</script>'
    out, cnt = re.subn(viewport_re, inject, out, count=1, flags=re.I)
    if cnt == 0:
        raise RuntimeError("Could not locate viewport meta tag in web/index.html")

    out = _replace_meta(out, r"<title>.*?</title>", f"<title>{e_title}</title>")
    out = _replace_meta(out, r'<meta\s+name="description"\s+content="[^"]*"\s*/?>', f'<meta name="description" content="{e_desc}" />')
    out = _replace_meta(out, r'<link\s+rel="canonical"\s+href="[^"]*"\s*/?>', f'<link rel="canonical" href="{e_url}" />')
    out = _replace_meta(out, r'<meta\s+property="og:url"\s+content="[^"]*"\s*/?>', f'<meta property="og:url" content="{e_url}" />')
    out = _replace_meta(out, r'<meta\s+property="og:title"\s+content="[^"]*"\s*/?>', f'<meta property="og:title" content="{e_og_title}" />')
    out = _replace_meta(out, r'<meta\s+property="og:description"\s+content="[^"]*"\s*/?>', f'<meta property="og:description" content="{e_desc}" />')
    out = _replace_meta(out, r'<meta\s+property="og:image"\s+content="[^"]*"\s*/?>', f'<meta property="og:image" content="{e_img}" />')
    out = _replace_meta(out, r'<meta\s+name="twitter:title"\s+content="[^"]*"\s*/?>', f'<meta name="twitter:title" content="{e_og_title}" />')
    out = _replace_meta(out, r'<meta\s+name="twitter:description"\s+content="[^"]*"\s*/?>', f'<meta name="twitter:description" content="{e_desc}" />')
    out = _replace_meta(out, r'<meta\s+name="twitter:image"\s+content="[^"]*"\s*/?>', f'<meta name="twitter:image" content="{e_img}" />')
    return out


def _og_card_html(info: dict[str, Any], generated_date: str) -> str:
    seg_html = "".join(f'<span class="seg seg-{s}"></span>' for s in info["wf_segs"])
    fric_cls = info["friction"].lower()
    meta_bits = [info["segment_label"]]
    if info["founded"]:
        meta_bits.append(f"Est. {info['founded']}")
    if info["headquarters"]:
        meta_bits.append(info["headquarters"])
    meta_line = " · ".join(meta_bits)

    wf_sub_parts = []
    if info["wf_pub"] > 0:
        wf_sub_parts.append(f"{info['wf_pub']} public")
    if info["wf_part"] > 0:
        wf_sub_parts.append(f"{info['wf_part']} partner")
    wf_sub = " · ".join(wf_sub_parts) if wf_sub_parts else "Read-only / gated"

    title_size = "56px" if len(info["display_name"]) <= 20 else ("48px" if len(info["display_name"]) <= 30 else "42px")

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  html, body {{
    width: 1200px;
    height: 630px;
    overflow: hidden;
    background: #111315;
    color: #F4F4F5;
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased;
  }}
  .card {{
    position: relative;
    width: 1200px;
    height: 630px;
    padding: 50px 60px 44px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background: radial-gradient(circle at 92% 10%, rgba(20, 184, 166, 0.14), transparent 46%),
                radial-gradient(circle at 10% 96%, rgba(217, 119, 6, 0.08), transparent 42%),
                #111315;
  }}
  .topo {{
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0.14;
    pointer-events: none;
  }}
  .content {{
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    height: 100%;
    justify-content: space-between;
  }}
  .topbar {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }}
  .brand {{
    display: inline-flex;
    align-items: center;
    gap: 12px;
  }}
  .brand-mark {{
    width: 34px;
    height: 34px;
    border-radius: 8px;
    background: rgba(20, 184, 166, 0.14);
    border: 1px solid rgba(20, 184, 166, 0.36);
    color: #14B8A6;
    display: flex;
    align-items: center;
    justify-content: center;
  }}
  .brand-name {{
    font-size: 16px;
    font-weight: 600;
    color: #E4E4E7;
    letter-spacing: -0.01em;
  }}
  .brand-tag {{
    font-size: 13px;
    color: #94A3B8;
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  }}
  .pills {{
    display: flex;
    align-items: center;
    gap: 10px;
  }}
  .pill {{
    display: inline-flex;
    align-items: center;
    padding: 5px 12px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 600;
    border: 1px solid #2A3038;
    background: #181B1F;
    color: #CBD5E1;
  }}
  .pill-low {{
    background: rgba(20, 184, 166, 0.16);
    border-color: rgba(20, 184, 166, 0.42);
    color: #5EEAD4;
  }}
  .pill-moderate {{
    background: rgba(217, 119, 6, 0.16);
    border-color: rgba(217, 119, 6, 0.42);
    color: #FCD34D;
  }}
  .pill-high {{
    background: rgba(225, 29, 72, 0.16);
    border-color: rgba(225, 29, 72, 0.4);
    color: #FDA4AF;
  }}
  .hero {{
    margin-top: 8px;
  }}
  .meta-line {{
    font-size: 15px;
    font-weight: 500;
    color: #14B8A6;
    margin-bottom: 10px;
    letter-spacing: 0.01em;
  }}
  h1 {{
    font-family: Georgia, "Times New Roman", serif;
    font-size: {title_size};
    font-weight: 500;
    line-height: 1.08;
    letter-spacing: -0.02em;
    color: #FAFAFA;
    margin-bottom: 14px;
  }}
  .lead {{
    font-size: 19px;
    line-height: 1.45;
    color: #CBD5E1;
    max-width: 1020px;
  }}
  .telemetry {{
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 16px;
    margin-top: 12px;
  }}
  .tile {{
    background: rgba(24, 27, 31, 0.94);
    border: 1px solid #272C33;
    border-radius: 12px;
    padding: 18px 20px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    min-height: 128px;
  }}
  .tile-k {{
    font-size: 13px;
    font-weight: 500;
    color: #94A3B8;
  }}
  .tile-v {{
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 22px;
    font-weight: 600;
    color: #F4F4F5;
    margin-top: 8px;
    line-height: 1.2;
  }}
  .tile-v.sans {{
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 19px;
    font-weight: 600;
  }}
  .tile-v.teal {{ color: #5EEAD4; }}
  .tile-v.amber {{ color: #FCD34D; }}
  .tile-sub {{
    font-size: 13px;
    color: #94A3B8;
    margin-top: 6px;
    line-height: 1.3;
  }}
  .microbar {{
    display: grid;
    grid-template-columns: repeat(12, 1fr);
    gap: 3px;
    margin-top: 10px;
  }}
  .seg {{
    height: 14px;
    border-radius: 3px;
  }}
  .seg-pub {{ background: #14B8A6; }}
  .seg-part {{ background: #D97706; }}
  .seg-none {{ background: #333942; }}
  .footer {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 18px;
    border-top: 1px solid #232830;
    font-size: 14px;
    color: #94A3B8;
  }}
  .footer-url {{
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 13.5px;
    color: #CBD5E1;
  }}
  .legend {{
    display: inline-flex;
    align-items: center;
    gap: 16px;
    font-size: 13px;
  }}
  .lg {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }}
  .sw {{
    width: 10px;
    height: 10px;
    border-radius: 2px;
    display: inline-block;
  }}
</style>
</head>
<body>
  <div class="card">
    <svg class="topo" viewBox="0 0 1200 630" preserveAspectRatio="none" aria-hidden="true">
      <g fill="none" stroke="#94A3B8" stroke-width="1.2">
        <path d="M-40,120 C180,60 360,180 620,100 C860,30 1020,130 1240,70" />
        <path d="M-40,170 C190,115 390,225 650,145 C890,75 1040,175 1240,115" />
        <path d="M-40,220 C210,165 410,275 680,195 C920,125 1060,220 1240,165" />
        <path d="M-40,520 C200,450 420,580 700,490 C940,415 1080,520 1240,460" />
        <path d="M-40,575 C220,505 440,625 720,545 C960,475 1090,575 1240,515" />
      </g>
    </svg>
    <div class="content">
      <div class="topbar">
        <div class="brand">
          <div class="brand-mark">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3.5 19.5V12a8.5 8.5 0 0 1 17 0v7.5" />
              <path d="M7.5 19.5v-5.8a4.5 4.5 0 0 1 9 0v5.8" fill="currentColor" fill-opacity="0.2" />
              <path d="M10.25 19.5v-3.5a1.75 1.75 0 0 1 3.5 0v3.5" fill="currentColor" />
              <path d="M2 19.5h20" />
            </svg>
          </div>
          <div>
            <div class="brand-name">EHR API Marketplace Spelunking</div>
            <div class="brand-tag">Primary-source EHR dossier · 35-vendor audit</div>
          </div>
        </div>
        <div class="pills">
          <span class="pill pill-{html.escape(fric_cls)}">{html.escape(info['friction'])} Commercial Friction</span>
          <span class="pill">Audited {html.escape(generated_date)}</span>
        </div>
      </div>

      <div class="hero">
        <div class="meta-line">{html.escape(meta_line)}</div>
        <h1>{html.escape(info['display_name'])}</h1>
        <p class="lead">{html.escape(info['lead_copy'])}</p>
      </div>

      <div class="telemetry">
        <div class="tile">
          <div class="tile-k">FHIR R4 API</div>
          <div class="tile-v {html.escape(info['fhir_tone'])}">{html.escape(info['fhir_val'])}</div>
          <div class="tile-sub">{html.escape(info['fhir_sub'])}</div>
        </div>
        <div class="tile">
          <div class="tile-k">12 Clinical Workflows</div>
          <div class="tile-v">{info['wf_write']}/{info['wf_total']} writeable</div>
          <div class="microbar">{seg_html}</div>
          <div class="tile-sub">{html.escape(wf_sub)}</div>
        </div>
        <div class="tile">
          <div class="tile-k">Signup &amp; API Fees</div>
          <div class="tile-v sans">{html.escape(info['reg_short'])}</div>
          <div class="tile-sub">{html.escape(info['fee_short'])}</div>
        </div>
        <div class="tile">
          <div class="tile-k">MCP &amp; AI Posture</div>
          <div class="tile-v sans {html.escape(info['mcp_tone'])}">{html.escape(info['mcp_label'])}</div>
          <div class="tile-sub">{html.escape(info['byom_label'])}</div>
        </div>
      </div>

      <div class="footer">
        <div class="footer-url">muhammadc.github.io/ehr-marketplace-depth/ehr/{html.escape(info['vendor_id'])}/</div>
        <div class="legend">
          <span class="lg"><span class="sw" style="background:#14B8A6"></span>Public Self-Serve</span>
          <span class="lg"><span class="sw" style="background:#D97706"></span>Partner-Gated</span>
          <span class="lg"><span class="sw" style="background:#333942"></span>Unsupported</span>
        </div>
      </div>
    </div>
  </div>
</body>
</html>"""


def render_og_cards(infos: list[dict[str, Any]], generated_date: str) -> None:
    from playwright.sync_api import sync_playwright

    OG_DIR.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=1)
        for info in infos:
            card_html = _og_card_html(info, generated_date)
            page.set_content(card_html, wait_until="load")
            out_path = OG_DIR / f"{info['vendor_id']}.png"
            page.screenshot(path=str(out_path), type="png")
        browser.close()


def build_ehr_pages(skip_og: bool = False) -> None:
    dataset = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    base_html = INDEX_HTML_PATH.read_text(encoding="utf-8")
    api_explorer = dataset.get("api_explorer") or {}
    vendors = dataset.get("vendors") or []
    collected_date = str(dataset.get("data_collected_at") or dataset.get("generated_at") or "")[:10] or "2026"

    EHR_PAGES_DIR.mkdir(parents=True, exist_ok=True)
    infos: list[dict[str, Any]] = []
    valid_ids: set[str] = set()

    for v in vendors:
        info = _vendor_summary_fields(v, api_explorer)
        infos.append(info)
        vid = info["vendor_id"]
        valid_ids.add(vid)
        v_dir = EHR_PAGES_DIR / vid
        v_dir.mkdir(parents=True, exist_ok=True)
        v_html = build_vendor_html(base_html, info)
        (v_dir / "index.html").write_text(v_html, encoding="utf-8")

    # Remove stale vendor page directories if any
    for child in EHR_PAGES_DIR.iterdir():
        if child.is_dir() and child.name not in valid_ids:
            for sub in child.rglob("*"):
                if sub.is_file():
                    sub.unlink()
            child.rmdir()

    if not skip_og:
        render_og_cards(infos, collected_date)
        for png in OG_DIR.glob("*.png"):
            if png.stem not in valid_ids:
                png.unlink()

    print(
        f"Built {len(infos)} static EHR dossier pages in {EHR_PAGES_DIR.relative_to(ROOT)}"
        + ("" if skip_og else f" and {len(infos)} 1200x630 OG preview cards in {OG_DIR.relative_to(ROOT)}")
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build per-EHR static pages and OG social preview cards.")
    parser.add_argument("--skip-og", action="store_true", help="Only regenerate HTML pages; skip Playwright OG PNG rendering.")
    args = parser.parse_args()
    build_ehr_pages(skip_og=args.skip_og)


if __name__ == "__main__":
    main()
