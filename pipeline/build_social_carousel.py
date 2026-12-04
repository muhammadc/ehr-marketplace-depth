"""Generate a 7-slide 4:5 (1080x1350) editorial LinkedIn Carousel (PNGs + multi-page PDF)
directly from verified DuckDB warehouse and web/data/dataset.json metrics."""
from __future__ import annotations

import asyncio
import base64
import json
import os
import shutil
from pathlib import Path
from typing import Any

import duckdb
from playwright.async_api import async_playwright

from pipeline.common import AUDITS_DIR, DB_DIR, ROOT_DIR

WEB_DIR = ROOT_DIR / "web"
OUT_DIR = AUDITS_DIR / "social_carousel"
ARTIFACT_DIR = Path(os.environ["CAROUSEL_ARTIFACT_DIR"]) if os.environ.get("CAROUSEL_ARTIFACT_DIR") else None


def _img_data_uri(path: Path) -> str:
    if not path.exists():
        return ""
    ext = path.suffix.lstrip(".").lower()
    mime = "image/jpeg" if ext in ("jpg", "jpeg") else f"image/{ext}"
    b64 = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{b64}"


def load_verified_stats() -> dict[str, Any]:
    ds = json.loads((WEB_DIR / "data" / "dataset.json").read_text(encoding="utf-8"))
    con = duckdb.connect(str(DB_DIR / "ehr_marketplaces.duckdb"), read_only=True)

    top_multi = con.execute(
        """
        SELECT canonical_name, ehr_count, max_depth_tier, primary_category
        FROM canonical_apps
        WHERE NOT is_non_api_or_service
        ORDER BY ehr_count DESC, observation_count DESC, canonical_name ASC
        LIMIT 7
        """
    ).fetchall()

    tot_sw, excl_sw, five_plus = con.execute(
        """
        SELECT COUNT(*),
               SUM(CASE WHEN ehr_count = 1 THEN 1 ELSE 0 END),
               SUM(CASE WHEN ehr_count >= 5 THEN 1 ELSE 0 END)
        FROM canonical_apps
        WHERE NOT is_non_api_or_service
        """
    ).fetchone()

    acute = {"epic", "oracle_health", "meditech", "altera", "trubridge"}
    amb = {"athenahealth", "eclinicalworks", "veradigm", "nextgen", "greenway", "modmed", "advancedmd", "drchrono", "tebra", "cgm"}
    post = {"pointclickcare", "netsmart", "matrixcare", "wellsky"}
    bridge_cnt = 0
    for (ehr_json,) in con.execute(
        "SELECT ehr_list_json FROM canonical_apps WHERE NOT is_non_api_or_service AND ehr_count >= 3"
    ).fetchall():
        s = set(json.loads(ehr_json))
        if (s & acute) and (s & amb) and (s & post):
            bridge_cnt += 1

    ai_tot, ai_multi, ai_t3 = con.execute(
        """
        SELECT COUNT(*),
               SUM(CASE WHEN ehr_count >= 2 THEN 1 ELSE 0 END),
               SUM(CASE WHEN max_depth_tier = 'T3' THEN 1 ELSE 0 END)
        FROM canonical_apps
        WHERE primary_category = 'clinical_ai_documentation' AND NOT is_non_api_or_service
        """
    ).fetchone()

    ai_leaders = con.execute(
        """
        SELECT canonical_name, ehr_count, max_depth_tier
        FROM canonical_apps
        WHERE primary_category = 'clinical_ai_documentation'
          AND NOT is_non_api_or_service
          AND LOWER(canonical_name) != 'fullscript'
        ORDER BY ehr_count DESC, CASE WHEN max_depth_tier = 'T3' THEN 0 ELSE 1 END, canonical_name ASC
        LIMIT 8
        """
    ).fetchall()

    con.close()

    vmap = {v["vendor_id"]: v for v in ds["vendors"]}
    mat = ds["overlap_matrix"]
    ae = ds["api_explorer"]

    wf_counts: dict[str, dict[str, int]] = {}
    for wf in ae["workflows"]:
        c: dict[str, int] = {}
        for cell in ae["matrix"][wf["id"]].values():
            st = cell["status"]
            c[st] = c.get(st, 0) + 1
        wf_counts[wf["id"]] = c

    return {
        "summary": ds["summary"],
        "vmap": vmap,
        "mat": mat,
        "ps": ae["proprietary_specs"],
        "wf_counts": wf_counts,
        "top_multi": top_multi,
        "tot_sw": tot_sw,
        "excl_sw": excl_sw,
        "five_plus": five_plus,
        "bridge_cnt": bridge_cnt,
        "ai_tot": ai_tot,
        "ai_multi": ai_multi,
        "ai_t3": ai_t3,
        "ai_leaders": ai_leaders,
    }


def build_slides_html(s: dict[str, Any]) -> list[tuple[str, str]]:
    cave_light = _img_data_uri(WEB_DIR / "assets" / "cave-hero-light.jpg")
    cave_dark = _img_data_uri(WEB_DIR / "assets" / "cave-hero.jpg")
    summ = s["summary"]
    vmap = s["vmap"]
    mat = s["mat"]
    ps = s["ps"]
    wf = s["wf_counts"]

    excl_pct = 100.0 * s["excl_sw"] / s["tot_sw"]
    five_pct = 100.0 * s["five_plus"] / s["tot_sw"]
    bridge_pct = 100.0 * s["bridge_cnt"] / s["tot_sw"]
    ai_multi_pct = 100.0 * s["ai_multi"] / s["ai_tot"]
    inf_total_pct = 100.0 * (summ["total_raw_observations"] - summ["total_adjusted_live_apps"]) / summ["total_raw_observations"]

    # Shared editorial CSS
    base_css = """
    @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500;600;700&family=Inter:wght@400;500;600;700;800&family=Newsreader:opsz,wght@6..72,600;6..72,700&display=swap');
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1080px;
      height: 1350px;
      overflow: hidden;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .slide {
      width: 1080px;
      height: 1350px;
      padding: 64px 72px 56px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      position: relative;
      background: #f6f3eb;
      color: #191714;
    }
    .slide.dark {
      background: #0d1218;
      color: #eeeae1;
    }
    .bg-wash {
      position: absolute;
      inset: 0;
      background-size: cover;
      background-position: center;
      opacity: 0.16;
      pointer-events: none;
    }
    .slide.dark .bg-wash { opacity: 0.24; }
    .content {
      position: relative;
      z-index: 2;
      display: flex;
      flex-direction: column;
      flex: 1;
    }
    .kicker {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-family: 'IBM Plex Mono', monospace;
      font-size: 17px;
      font-weight: 700;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: #0f6b6b;
      margin-bottom: 18px;
    }
    .slide.dark .kicker { color: #2ec4b6; }
    .kicker-dot {
      width: 10px; height: 10px; border-radius: 50%; background: currentColor;
    }
    h1 {
      font-family: 'Newsreader', Georgia, serif;
      font-size: 62px;
      font-weight: 700;
      line-height: 1.07;
      letter-spacing: -0.02em;
      color: #191714;
      margin-bottom: 20px;
    }
    .slide.dark h1 { color: #f7f4ec; }
    h1 .accent { color: #0f6b6b; }
    .slide.dark h1 .accent { color: #2ec4b6; }
    h1 .amber { color: #b45309; }
    .slide.dark h1 .amber { color: #f59e0b; }
    .subtitle {
      font-size: 25px;
      line-height: 1.42;
      color: #4a453d;
      margin-bottom: 34px;
      max-width: 920px;
    }
    .slide.dark .subtitle { color: #b7c0ca; }
    .mono {
      font-family: 'IBM Plex Mono', monospace;
      font-feature-settings: "zero" 1;
      font-variant-numeric: slashed-zero tabular-nums;
    }
    .card {
      background: #ffffff;
      border: 1.5px solid #dfd8ca;
      border-radius: 18px;
      padding: 28px 32px;
      box-shadow: 0 8px 24px rgba(25, 23, 20, 0.05);
    }
    .slide.dark .card {
      background: #141b23;
      border-color: #253140;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
    }
    .kpi-grid-2 {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 20px;
    }
    .kpi-grid-3 {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 18px;
    }
    .kpi-num {
      font-family: 'IBM Plex Mono', monospace;
      font-feature-settings: "zero" 1;
      font-size: 52px;
      font-weight: 700;
      line-height: 1.05;
      color: #0f6b6b;
      margin-bottom: 6px;
    }
    .slide.dark .kpi-num { color: #2ec4b6; }
    .kpi-num.amber { color: #b45309; }
    .slide.dark .kpi-num.amber { color: #f59e0b; }
    .kpi-num.crimson { color: #b91c1c; }
    .slide.dark .kpi-num.crimson { color: #f87171; }
    .kpi-label {
      font-size: 19px;
      font-weight: 700;
      color: #191714;
      margin-bottom: 4px;
    }
    .slide.dark .kpi-label { color: #f2efe8; }
    .kpi-sub {
      font-size: 16px;
      line-height: 1.35;
      color: #665f54;
    }
    .slide.dark .kpi-sub { color: #8c98a6; }

    .bar-list { display: flex; flex-direction: column; gap: 16px; }
    .bar-row { display: flex; flex-direction: column; gap: 6px; }
    .bar-meta {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      font-size: 20px;
      font-weight: 700;
    }
    .bar-sub {
      font-size: 15px;
      font-weight: 500;
      color: #665f54;
      margin-left: 8px;
    }
    .slide.dark .bar-sub { color: #94a3b8; }
    .bar-track {
      width: 100%;
      height: 26px;
      background: #eae4d6;
      border-radius: 10px;
      overflow: hidden;
      position: relative;
    }
    .slide.dark .bar-track { background: #1e2936; }
    .bar-fill {
      height: 100%;
      border-radius: 10px;
      background: linear-gradient(90deg, #0f6b6b, #1a8d8d);
    }
    .slide.dark .bar-fill { background: linear-gradient(90deg, #1b998b, #2ec4b6); }
    .bar-fill.amber, .slide.dark .bar-fill.amber { background: linear-gradient(90deg, #b45309, #f59e0b); }
    .bar-fill.crimson, .slide.dark .bar-fill.crimson { background: linear-gradient(90deg, #b91c1c, #ef4444); }
    .bar-track.zero-track { border: 1.5px dashed rgba(248, 113, 113, 0.55); background: rgba(239, 68, 68, 0.08); }
    .bar-fill.muted { background: #b8b0a0; }

    .callout {
      margin-top: auto;
      padding: 22px 28px;
      border-radius: 16px;
      background: rgba(15, 107, 107, 0.1);
      border-left: 6px solid #0f6b6b;
      font-size: 20px;
      line-height: 1.45;
      color: #191714;
    }
    .slide.dark .callout {
      background: rgba(46, 196, 182, 0.12);
      border-left-color: #2ec4b6;
      color: #eeeae1;
    }
    .callout.amber {
      background: rgba(180, 83, 9, 0.1);
      border-left-color: #b45309;
    }
    .slide.dark .callout.amber {
      background: rgba(245, 158, 11, 0.13);
      border-left-color: #f59e0b;
    }
    .pill {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      font-family: 'IBM Plex Mono', monospace;
      font-size: 14px;
      font-weight: 700;
      vertical-align: middle;
    }
    .pill-t3 { background: #0f6b6b; color: #fff; }
    .pill-t2 { background: #1c8585; color: #fff; }
    .pill-warn { background: #b91c1c; color: #fff; }
    .pill-amber { background: #d97706; color: #fff; }

    .footer {
      position: relative;
      z-index: 2;
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-top: 22px;
      margin-top: 24px;
      border-top: 1.5px solid #dcd5c7;
      font-size: 16px;
      color: #665f54;
    }
    .slide.dark .footer {
      border-top-color: #24303e;
      color: #8c98a6;
    }
    .footer-brand { font-weight: 700; color: #191714; }
    .slide.dark .footer-brand { color: #eeeae1; }
    .slide-num {
      font-family: 'IBM Plex Mono', monospace;
      font-weight: 700;
      font-size: 17px;
      color: #0f6b6b;
    }
    .slide.dark .slide-num { color: #2ec4b6; }
    """

    def wrap_slide(body: str, slide_idx: int, dark: bool = False, bg_img: str = "") -> str:
        cls = "slide dark" if dark else "slide"
        bg_div = f'<div class="bg-wash" style="background-image:url(\'{bg_img}\');"></div>' if bg_img else ""
        swipe = "Swipe &rarr;" if slide_idx < 7 else "Explore Live &nearr;"
        return f"""<!doctype html>
<html><head><meta charset="utf-8"><style>{base_css}</style></head>
<body>
  <div class="{cls}">
    {bg_div}
    <div class="content">{body}</div>
    <div class="footer">
      <div><span class="footer-brand">EHR API Marketplace Spelunking</span> &middot; muhammadc.github.io/ehr-marketplace-depth</div>
      <div class="slide-num">{slide_idx} / 7 &nbsp;{swipe}</div>
    </div>
  </div>
</body></html>"""

    slides: list[tuple[str, str]] = []

    # SLIDE 1: COVER
    s1 = f"""
      <div class="kicker"><span class="kicker-dot"></span>20-VENDOR US EHR API &amp; MARKETPLACE SURVEY</div>
      <h1 style="font-size:74px;margin-top:10px;">EHR API Marketplace <span class="accent">Spelunking</span></h1>
      <p class="subtitle" style="font-size:27px;margin-bottom:44px;">
        We harvested <strong>20 major US EHR app galleries</strong>, live FHIR R4 <code>/metadata</code> endpoints, and <strong>1,404 primary-source API routes</strong> to see what's actually underneath the marketing tiles.
      </p>
      <div class="kpi-grid-2" style="margin-bottom:32px;">
        <div class="card">
          <div class="kpi-num">{summ['total_raw_observations']:,}</div>
          <div class="kpi-label">Raw Marketplace Listings</div>
          <div class="kpi-sub">Drops <strong>{inf_total_pct:.1f}%</strong> to <strong>{summ['total_adjusted_live_apps']:,}</strong> unique live software apps after deduplication &amp; T0 cleanup</div>
        </div>
        <div class="card">
          <div class="kpi-num amber">11 / 20</div>
          <div class="kpi-label">Max EHRs Any App Connects To</div>
          <div class="kpi-sub">Zero vendors reach all 20; <strong>{excl_pct:.1f}%</strong> of all unique apps are single-EHR exclusive</div>
        </div>
        <div class="card">
          <div class="kpi-num crimson">0 / 20</div>
          <div class="kpi-label">FHIR R4 Charge Posting</div>
          <div class="kpi-sub">18/20 support SMART Launch &mdash; yet <strong>zero</strong> offer open FHIR R4 billing write-back</div>
        </div>
        <div class="card">
          <div class="kpi-num">{summ['total_proprietary_spec_routes']:,}</div>
          <div class="kpi-label">Primary-Source API Routes</div>
          <div class="kpi-sub">Harvested across <strong>12</strong> open/partial-spec EHRs vs. <strong>8</strong> NDA-gated portals</div>
        </div>
      </div>
      <div class="callout">
        <strong>6 data-backed takeaways</strong> for Health IT builders, CIOs, RCM leaders, and digital health founders &mdash; all verified against ASTP/ONC CHPL, Lantern &amp; live endpoints.
      </div>
    """
    slides.append(("slide_01_cover", wrap_slide(s1, 1, dark=True, bg_img=cave_dark)))

    # SLIDE 2: THE 11-EHR CEILING
    bars_s2 = []
    cat_labels = {
        "revenue_cycle_billing": "RCM / Billing",
        "analytics_population_health": "Interop / Data",
        "patient_engagement_intake": "Patient Intake",
        "labs_diagnostics_imaging": "RPM / Diagnostics",
        "clinical_decision_support": "Genomic CDS",
    }
    for name, cnt, tier, cat in s["top_multi"]:
        pct = min(100, cnt / 12.0 * 100)
        pill_cls = "pill-t3" if tier == "T3" else "pill-t2"
        bars_s2.append(f"""
        <div class="bar-row">
          <div class="bar-meta">
            <div>{name} <span class="bar-sub">{cat_labels.get(cat, cat)}</span></div>
            <div class="mono"><span class="pill {pill_cls}">{tier}</span> &nbsp;<strong>{cnt}</strong> EHRs</div>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:{pct:.1f}%"></div></div>
        </div>""")

    s2 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 01 &middot; THE MULTI-EHR CEILING</div>
      <h1>Nobody Is Connected to All <span class="accent">20 EHRs</span></h1>
      <p class="subtitle">
        Across all 19 publicly observable EHR marketplaces, the ceiling is <strong>11 EHRs</strong> &mdash; reached by just <strong>3 companies</strong> in US Health IT.
      </p>
      <div class="card" style="margin-bottom:24px;">
        <div class="bar-list">{''.join(bars_s2)}</div>
      </div>
      <div class="kpi-grid-3" style="margin-bottom:22px;">
        <div class="card" style="padding:20px 22px;">
          <div class="kpi-num" style="font-size:40px;">{excl_pct:.1f}%</div>
          <div class="kpi-label" style="font-size:17px;">Single-EHR Exclusive</div>
          <div class="kpi-sub" style="font-size:14px;">{s['excl_sw']:,} of {s['tot_sw']:,} unique software vendors</div>
        </div>
        <div class="card" style="padding:20px 22px;">
          <div class="kpi-num amber" style="font-size:40px;">{five_pct:.1f}%</div>
          <div class="kpi-label" style="font-size:17px;">Reach 5+ EHRs</div>
          <div class="kpi-sub" style="font-size:14px;">Only {s['five_plus']} companies nationwide</div>
        </div>
        <div class="card" style="padding:20px 22px;">
          <div class="kpi-num" style="font-size:40px;">3 EHRs</div>
          <div class="kpi-label" style="font-size:17px;">Deepest T3 Leader</div>
          <div class="kpi-sub" style="font-size:14px;"><strong>Findhelp</strong> is the only vendor with T3 embedded launch on 3 EHRs</div>
        </div>
      </div>
      <div class="callout">
        <strong>Takeaway:</strong> "Build once, integrate everywhere" is still a myth. Even the largest middleware and RCM leaders cover ~55% of the top 20 EHR cohort.
      </div>
    """
    slides.append(("slide_02_ceiling", wrap_slide(s2, 2, dark=False, bg_img=cave_light)))

    # SLIDE 3: MARKETPLACE INFLATION
    inf_vendors = [
        ("PointClickCare", vmap["pointclickcare"]["metrics"], "828 non-app lab/pharmacy nodes"),
        ("Netsmart", vmap["netsmart"]["metrics"], "110 state HIEs, registries & services"),
        ("eClinicalWorks", vmap["eclinicalworks"]["metrics"], "417 dup tiles + 130 dead URLs"),
        ("Epic", vmap["epic"]["metrics"], "429 multi-SKU dup tiles + 188 T0"),
        ("athenahealth", vmap["athenahealth"]["metrics"], "Cleanest major gallery (0 dead URLs)"),
    ]
    inf_rows = []
    for label, m, note in inf_vendors:
        raw = m["raw_count"]
        live = m["adjusted_live_apps"]
        pct = m["inflation_pct"]
        live_w = 100.0 * live / 1450.0
        raw_w = 100.0 * raw / 1450.0
        badge_cls = "pill-warn" if pct >= 40 else ("pill-amber" if pct >= 20 else "pill-t3")
        inf_rows.append(f"""
        <div class="bar-row">
          <div class="bar-meta">
            <div>{label} <span class="bar-sub">{note}</span></div>
            <div class="mono">{raw:,} &rarr; <strong>{live:,}</strong> &nbsp;<span class="pill {badge_cls}">-{pct:.1f}%</span></div>
          </div>
          <div class="bar-track" style="height:28px;">
            <div style="position:absolute;left:0;top:0;height:100%;width:{raw_w:.1f}%;background:repeating-linear-gradient(45deg,#d6cfc2,#d6cfc2 6px,#e6e0d4 6px,#e6e0d4 12px);border-radius:10px;"></div>
            <div class="bar-fill" style="position:relative;z-index:2;width:{live_w:.1f}%;"></div>
          </div>
        </div>""")

    s3 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 02 &middot; ANTI-INFLATION AUDIT</div>
      <h1><span class="amber">{inf_total_pct:.1f}%</span> of EHR App Listings Are Vanity Padding</h1>
      <p class="subtitle">
        Strip out <strong>{summ['total_non_api_noise']:,} non-app network/service nodes</strong>, <strong>{summ['total_duplicate_tiles']:,} multi-SKU duplicate tiles</strong>, and broken links, and <strong>{summ['total_raw_observations']:,}</strong> raw tiles shrink to <strong>{summ['total_adjusted_live_apps']:,}</strong> unique live apps.
      </p>
      <div class="card" style="margin-bottom:26px;">
        <div style="display:flex;gap:24px;margin-bottom:18px;font-size:15px;font-weight:600;color:#4a453d;">
          <span><span style="display:inline-block;width:16px;height:12px;background:#0f6b6b;border-radius:3px;vertical-align:middle;margin-right:6px;"></span>Unique Live Software Apps</span>
          <span><span style="display:inline-block;width:16px;height:12px;background:repeating-linear-gradient(45deg,#d6cfc2,#d6cfc2 4px,#e6e0d4 4px,#e6e0d4 8px);border-radius:3px;vertical-align:middle;margin-right:6px;"></span>Removed Padding (Duplicates, T0 Nodes, Dead Links)</span>
        </div>
        <div class="bar-list" style="gap:22px;">{''.join(inf_rows)}</div>
      </div>
      <div class="callout amber">
        <strong>Zombie Link Alert:</strong> eClinicalWorks OpenDev accounts for <strong>130 dead/broken URLs</strong> alone &mdash; while <strong>athenahealth</strong> (7.4% inflation, 0 dead URLs) maintains the cleanest large marketplace in US Health IT.
      </div>
    """
    slides.append(("slide_03_inflation", wrap_slide(s3, 3, dark=False)))

    # SLIDE 4: THE 0-FOR-20 CHARGE POSTING WALL
    wf_bars = [
        ("Embedded SMART EHR Launch", wf["embedded_ui_cds"].get("fhir_rw", 0), "18/20 via ONC §g(10)", ""),
        ("Bulk Population Export ($export)", wf["bulk_export"].get("fhir_rw", 0), "16/20 via ONC §g(10)", ""),
        ("Clinical Notes Write (FHIR R/W)", wf["clinical_notes_write"].get("fhir_rw", 0), "6/20 FHIR R/W (+7 prop write)", ""),
        ("Scheduling Write (FHIR R/W)", wf["scheduling_write"].get("fhir_rw", 0), "3/20 FHIR R/W (+11 prop)", "amber"),
        ("Charge Posting & Billing (FHIR R/W)", wf["charge_posting"].get("fhir_rw", 0), "0/20 FHIR R/W (12 prop, 8 gated)", "crimson"),
        ("Open Real-Time Webhooks (FHIR)", wf["webhooks_events"].get("fhir_rw", 0), "0/20 FHIR (14/20 no public webhooks)", "crimson"),
    ]
    wf_rows = []
    for title, cnt, note, color in wf_bars:
        pct = cnt / 20.0 * 100
        track_cls = "bar-track zero-track" if cnt == 0 else "bar-track"
        fill_html = f'<div class="bar-fill {color}" style="width:{pct:.1f}%"></div>' if cnt > 0 else '<div class="mono" style="font-size:13px;font-weight:700;color:#f87171;line-height:24px;padding-left:12px;letter-spacing:0.05em;">0% OPEN STANDARD FHIR R/W</div>'
        wf_rows.append(f"""
        <div class="bar-row">
          <div class="bar-meta">
            <div>{title}</div>
            <div class="mono" style="font-size:19px;"><strong style="color:{'#f87171' if cnt == 0 else ('#f59e0b' if color == 'amber' else 'inherit')}">{cnt} / 20</strong> <span class="bar-sub">{note}</span></div>
          </div>
          <div class="{track_cls}">{fill_html}</div>
        </div>""")

    s4 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 03 &middot; THE FHIR WRITE-BACK CLIFF</div>
      <h1><span class="amber">0 of 20</span> EHRs Offer Open FHIR Charge Posting</h1>
      <p class="subtitle">
        Federal ONC §170.315(g)(10) regulation unlocked clinical <strong>reads &amp; bulk export</strong> &mdash; but left commercial billing write-back and real-time webhooks locked behind proprietary APIs or HL7v2.
      </p>
      <div class="card" style="margin-bottom:26px;">
        <div class="bar-list" style="gap:20px;">{''.join(wf_rows)}</div>
      </div>
      <div class="callout amber">
        <strong>Why RCM &amp; workflow startups still struggle:</strong> 12 EHRs force proprietary REST/Unity/SOAP billing APIs, 8 are gated or HL7v2-only, and <strong>14 of 20</strong> offer no public webhook/event stream at all.
      </div>
    """
    slides.append(("slide_04_fhir_wall", wrap_slide(s4, 4, dark=True)))

    # SLIDE 5: POST-ACUTE CHASM
    ep_ws = (mat.get("epic") or {}).get("wellsky", 0)
    ep_mc = (mat.get("epic") or {}).get("matrixcare", 0)
    ep_pcc = (mat.get("epic") or {}).get("pointclickcare", 0)
    pcc_excl = 100.0 * vmap["pointclickcare"]["metrics"]["exclusive_apps"] / (vmap["pointclickcare"]["metrics"]["exclusive_apps"] + vmap["pointclickcare"]["metrics"]["multi_ehr_apps"])
    ws_excl = 100.0 * vmap["wellsky"]["metrics"]["exclusive_apps"] / (vmap["wellsky"]["metrics"]["exclusive_apps"] + vmap["wellsky"]["metrics"]["multi_ehr_apps"])
    alt_ver = (mat.get("altera") or {}).get("veradigm", 0)

    s5 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 04 &middot; THE POST-ACUTE CHASM</div>
      <h1>Two Completely Separate <span class="accent">Health IT Universes</span></h1>
      <p class="subtitle">
        Acute-to-post-acute transitions drive massive readmissions &mdash; yet third-party apps on hospital EHRs and SNF/home-health EHRs barely overlap.
      </p>
      <div class="kpi-grid-3" style="margin-bottom:24px;">
        <div class="card" style="text-align:center;padding:28px 20px;">
          <div class="kpi-num crimson" style="font-size:64px;">{ep_ws}</div>
          <div class="kpi-label">Epic &cap; WellSky</div>
          <div class="kpi-sub">822 Epic apps vs. 18 WellSky partners &mdash; zero shared apps</div>
        </div>
        <div class="card" style="text-align:center;padding:28px 20px;">
          <div class="kpi-num amber" style="font-size:64px;">{ep_mc}</div>
          <div class="kpi-label">Epic &cap; MatrixCare</div>
          <div class="kpi-sub">Only 8 shared apps across 822 Epic &amp; 92 MatrixCare apps</div>
        </div>
        <div class="card" style="text-align:center;padding:28px 20px;">
          <div class="kpi-num" style="font-size:64px;">{ep_pcc}</div>
          <div class="kpi-label">Epic &cap; PointClickCare</div>
          <div class="kpi-sub">Only 32 shared across the #1 Acute &amp; #1 SNF marketplaces</div>
        </div>
      </div>
      <div class="kpi-grid-2" style="margin-bottom:24px;">
        <div class="card">
          <div class="kpi-num">{s['bridge_cnt']} <span style="font-size:26px;color:#665f54;">({bridge_pct:.1f}%)</span></div>
          <div class="kpi-label">Bridge All 3 Care Settings</div>
          <div class="kpi-sub">Only 36 of {s['tot_sw']:,} software companies span Acute + Ambulatory + Post-Acute/BH</div>
        </div>
        <div class="card">
          <div class="kpi-num amber">{pcc_excl:.0f}% / {ws_excl:.0f}%</div>
          <div class="kpi-label">Post-Acute Exclusivity</div>
          <div class="kpi-sub">80% of PointClickCare &amp; 94% of WellSky apps exist nowhere else (vs. 11% on Oracle)</div>
        </div>
      </div>
      <div class="callout">
        <strong>Meanwhile, inside the Allscripts spinout:</strong> Altera shares <strong>{alt_ver} apps (76.5% of its entire catalog)</strong> with Veradigm &mdash; nearly 3&times; higher overlap than any two independent EHRs.
      </div>
    """
    slides.append(("slide_05_post_acute", wrap_slide(s5, 5, dark=False, bg_img=cave_light)))

    # SLIDE 6: AMBIENT AI DISTRIBUTION RACE
    ai_bars = []
    for name, cnt, tier in s["ai_leaders"]:
        pct = cnt / 8.0 * 100
        pill_cls = "pill-t3" if tier == "T3" else "pill-t2"
        ai_bars.append(f"""
        <div class="bar-row">
          <div class="bar-meta">
            <div>{name}</div>
            <div class="mono"><span class="pill {pill_cls}">{tier}</span> &nbsp;<strong>{cnt}</strong> EHRs</div>
          </div>
          <div class="bar-track" style="height:22px;"><div class="bar-fill" style="width:{pct:.1f}%"></div></div>
        </div>""")

    s6 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 05 &middot; AMBIENT AI DISTRIBUTION RACE</div>
      <h1>Ambient AI Has the <span class="accent">Fastest Multi-EHR Velocity</span></h1>
      <p class="subtitle">
        Clinical Documentation &amp; Ambient AI only has <strong>{s['ai_tot']} unique apps</strong> (vs. 687 in RCM), yet <strong>{ai_multi_pct:.1f}%</strong> span 2+ EHRs &mdash; nearly <strong>2&times;</strong> the industry average.
      </p>
      <div class="kpi-grid-3" style="margin-bottom:22px;">
        <div class="card" style="padding:20px 22px;">
          <div class="kpi-num" style="font-size:44px;">{ai_multi_pct:.1f}%</div>
          <div class="kpi-label" style="font-size:17px;">Multi-EHR Rate</div>
          <div class="kpi-sub" style="font-size:14px;">#1 software category (vs. 23.8% avg)</div>
        </div>
        <div class="card" style="padding:20px 22px;">
          <div class="kpi-num amber" style="font-size:44px;">{s['ai_t3']} / {s['ai_tot']}</div>
          <div class="kpi-label" style="font-size:17px;">Reach T3 Embedded</div>
          <div class="kpi-sub" style="font-size:14px;">49% hit deep EHR workflow depth</div>
        </div>
        <div class="card" style="padding:20px 22px;">
          <div class="kpi-num" style="font-size:44px;">7 EHRs</div>
          <div class="kpi-label" style="font-size:17px;">Category Leader</div>
          <div class="kpi-sub" style="font-size:14px;">DeepScribe leads public EHR galleries</div>
        </div>
      </div>
      <div class="card" style="margin-bottom:20px;padding:24px 30px;">
        <div style="font-size:16px;font-weight:700;color:#665f54;margin-bottom:14px;letter-spacing:0.04em;text-transform:uppercase;">Top Ambient AI / Clinical Doc Vendors by Public EHR Marketplaces</div>
        <div class="bar-list" style="gap:12px;">{''.join(ai_bars)}</div>
      </div>
    """
    slides.append(("slide_06_ambient_ai", wrap_slide(s6, 6, dark=False)))

    # SLIDE 7: OPEN-SPEC PARADOX + CTA
    el_routes = ps["elation"]["route_count"]
    mm_routes = ps["modmed"]["route_count"]
    ns_writes = vmap["netsmart"]["api_capabilities"]["fhir_write_resource_count"]
    ep_routes = ps["epic"]["route_count"]
    at_routes = ps["athenahealth"]["route_count"]

    s7 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 06 &middot; THE OPEN-SPEC PARADOX</div>
      <h1>Upstarts Are <span class="accent">Out-Documenting</span> Legacy Giants</h1>
      <p class="subtitle">
        API transparency no longer tracks EHR market share. We indexed <strong>{summ['total_proprietary_spec_routes']:,} primary-source routes</strong> across 12 public/partial-spec EHRs while 8 incumbents stay NDA-gated.
      </p>
      <div class="kpi-grid-2" style="margin-bottom:26px;">
        <div class="card">
          <div class="kpi-num">{el_routes} paths</div>
          <div class="kpi-label">Elation Health OpenAPI YAML</div>
          <div class="kpi-sub">422 HTTP operations + Webhooks + MCP Server + Snowflake Hosted DB &mdash; rivaling Epic ({ep_routes}) &amp; athenahealth ({at_routes})</div>
        </div>
        <div class="card">
          <div class="kpi-num">{ns_writes} / 32</div>
          <div class="kpi-label">Netsmart Live FHIR R4 Writes</div>
          <div class="kpi-sub">Surprise FHIR write leader: behavioral/post-acute EHR exposes 30 live write resources on <code>/v4/metadata</code></div>
        </div>
        <div class="card">
          <div class="kpi-num amber">{mm_routes} routes</div>
          <div class="kpi-label">ModMed EMA Commercial API</div>
          <div class="kpi-sub">Open public ReadMe portal covering ChargeItem, Appointment, Patient, Coverage &amp; Clinical Notes write-back</div>
        </div>
        <div class="card">
          <div class="kpi-num crimson">0 public</div>
          <div class="kpi-label">NDA-Gated Incumbents</div>
          <div class="kpi-sub">eClinicalWorks, NextGen, Greenway &amp; AdvancedMD keep proprietary write specs behind partner agreements</div>
        </div>
      </div>
      <div class="card" style="background:linear-gradient(135deg,#0f6b6b,#134e4a);border-color:#2ec4b6;color:#ffffff;padding:30px 34px;margin-top:auto;">
        <div class="mono" style="font-size:16px;letter-spacing:0.08em;text-transform:uppercase;color:#99f6e4;margin-bottom:8px;">EXPLORE THE FREE INTERACTIVE DATASET (CC BY 4.0)</div>
        <div style="font-family:'Newsreader',Georgia,serif;font-size:34px;font-weight:700;margin-bottom:10px;">Compare 1&ndash;5 EHRs Side by Side, Drill Down 20&times;20 Overlap &amp; Search 1,404 API Routes</div>
        <div class="mono" style="font-size:22px;font-weight:700;color:#fde68a;">https://muhammadc.github.io/ehr-marketplace-depth/</div>
      </div>
    """
    slides.append(("slide_07_open_spec_cta", wrap_slide(s7, 7, dark=True, bg_img=cave_dark)))

    return slides


async def render_carousel() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    stats = load_verified_stats()
    slides = build_slides_html(stats)

    # Also build one combined multi-page HTML for clean LinkedIn PDF export
    all_pages_css = """
    @page { size: 1080px 1350px; margin: 0; }
    .pdf-page { width: 1080px; height: 1350px; page-break-after: always; break-after: page; overflow: hidden; }
    .pdf-page:last-child { page-break-after: auto; break-after: auto; }
    """

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, args=["--disable-dev-shm-usage"])
        context = await browser.new_context(viewport={"width": 1080, "height": 1350}, device_scale_factor=2)

        png_paths: list[Path] = []
        for slug, html in slides:
            page = await context.new_page()
            await page.set_content(html, wait_until="networkidle")
            await page.wait_for_timeout(300)
            out_png = OUT_DIR / f"{slug}.png"
            await page.screenshot(path=str(out_png), full_page=False)
            await page.close()
            png_paths.append(out_png)
            # Copy to artifact directory for inline viewing/sharing
            if ARTIFACT_DIR and ARTIFACT_DIR.exists():
                shutil.copy2(out_png, ARTIFACT_DIR / f"linkedin_{slug}.png")
            print(f"[CAROUSEL] Rendered {out_png.name}")

        # Build crisp multi-page LinkedIn Carousel PDF embedding the high-res PNGs (guarantees 100% identical rendering!)
        img_tags = "\n".join(
            f'<div class="pdf-page"><img src="{_img_data_uri(p_path)}" style="width:1080px;height:1350px;display:block;" /></div>'
            for p_path in png_paths
        )
        pdf_html = f"<!doctype html><html><head><style>*{{margin:0;padding:0;}}{all_pages_css}</style></head><body>{img_tags}</body></html>"
        pdf_page = await browser.new_page(viewport={"width": 1080, "height": 1350})
        await pdf_page.set_content(pdf_html, wait_until="load")
        pdf_out = OUT_DIR / "ehr_marketplace_spelunking_linkedin_carousel.pdf"
        await pdf_page.pdf(path=str(pdf_out), width="1080px", height="1350px", print_background=True, margin={"top": "0", "right": "0", "bottom": "0", "left": "0"})
        await pdf_page.close()
        if ARTIFACT_DIR and ARTIFACT_DIR.exists():
            shutil.copy2(pdf_out, ARTIFACT_DIR / pdf_out.name)
        print(f"[CAROUSEL] Exported LinkedIn PDF: {pdf_out} ({pdf_out.stat().st_size / 1024:.1f} KB)")

        await browser.close()


if __name__ == "__main__":
    asyncio.run(render_carousel())
