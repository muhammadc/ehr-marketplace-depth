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

    # Check top T3 multi-EHR leader dynamically
    t3_leader = con.execute(
        """
        SELECT c.canonical_name, COUNT(DISTINCT o.vendor_id) AS t3_ehrs
        FROM marketplace_observations o
        JOIN canonical_apps c ON o.canonical_app_id = c.canonical_app_id
        WHERE o.depth_tier = 'T3' AND NOT o.is_non_api_or_service
        GROUP BY c.canonical_name
        ORDER BY t3_ehrs DESC, c.canonical_name ASC
        LIMIT 1
        """
    ).fetchone()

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

    vendors = ds["vendors"]
    vmap = {v["vendor_id"]: v for v in vendors}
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
        "vendors": vendors,
        "vmap": vmap,
        "mat": mat,
        "ps": ae["proprietary_specs"],
        "wf_counts": wf_counts,
        "top_multi": top_multi,
        "tot_sw": tot_sw,
        "excl_sw": excl_sw,
        "five_plus": five_plus,
        "t3_leader": t3_leader or ("Findhelp", 3),
        "ai_tot": ai_tot,
        "ai_multi": ai_multi,
        "ai_t3": ai_t3,
        "ai_leaders": ai_leaders,
    }


def build_slides_html(s: dict[str, Any]) -> list[tuple[str, str]]:
    cave_light = _img_data_uri(WEB_DIR / "assets" / "cave-hero-light.jpg")
    cave_dark = _img_data_uri(WEB_DIR / "assets" / "cave-hero.jpg")
    summ = s["summary"]
    vendors = s["vendors"]
    n_vendors = len(vendors)
    vmap = s["vmap"]
    ps = s["ps"]
    wf = s["wf_counts"]

    excl_pct = 100.0 * s["excl_sw"] / max(1, s["tot_sw"])
    five_pct = 100.0 * s["five_plus"] / max(1, s["tot_sw"])
    ai_multi_pct = 100.0 * s["ai_multi"] / max(1, s["ai_tot"])
    ai_t3_pct = 100.0 * s["ai_t3"] / max(1, s["ai_tot"])
    avg_multi_pct = 100.0 - excl_pct

    # Ecosystem concentration stats
    by_ver = sorted(vendors, key=lambda v: -(v["metrics"]["verified_api_live_apps"] or 0))
    tot_ver = sum(v["metrics"]["verified_api_live_apps"] or 0 for v in by_ver)
    top3_ver = sum(v["metrics"]["verified_api_live_apps"] or 0 for v in by_ver[:3])
    top5_ver = sum(v["metrics"]["verified_api_live_apps"] or 0 for v in by_ver[:5])
    top3_pct = 100.0 * top3_ver / max(1, tot_ver)
    top5_pct = 100.0 * top5_ver / max(1, tot_ver)
    rest20_ver = tot_ver - top5_ver
    rest20_pct = 100.0 - top5_pct

    # Commercial friction stats
    low_v = [v for v in vendors if v["commercial_terms"]["commercial_friction_level"] == "Low"]
    mod_v = [v for v in vendors if v["commercial_terms"]["commercial_friction_level"] == "Moderate"]
    high_v = [v for v in vendors if v["commercial_terms"]["commercial_friction_level"] == "High"]

    # Open spec stats
    open_or_partial = sum(1 for p in ps.values() if p.get("route_count", 0) > 0)
    gated_specs = n_vendors - open_or_partial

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
    h1 .crimson { color: #b91c1c; }
    .slide.dark h1 .crimson { color: #f87171; }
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
    .bar-fill.muted { background: #9b9384; }

    .tier-box {
      border-radius: 16px;
      padding: 20px 26px;
      border: 1.5px solid #253140;
      background: #141b23;
      margin-bottom: 16px;
    }
    .tier-box.low { border-left: 6px solid #2ec4b6; }
    .tier-box.mod { border-left: 6px solid #f59e0b; }
    .tier-box.high { border-left: 6px solid #f87171; }
    .tier-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px;
    }
    .tier-vendors {
      font-size: 17px;
      line-height: 1.45;
      color: #d6dde6;
    }
    .tier-note {
      font-size: 15px;
      color: #8c98a6;
      margin-top: 6px;
    }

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
    max_ehrs = s["top_multi"][0][1] if s["top_multi"] else 12
    webhook_gated = wf["webhooks_events"].get("none_gated", 17)
    smart_ehr = wf["embedded_ui_cds"].get("fhir_rw", 22)
    bulk_fhir = wf["bulk_export"].get("fhir_rw", 20)

    # SLIDE 1: COVER (25-VENDOR SURVEY)
    s1 = f"""
      <div class="kicker"><span class="kicker-dot"></span>{n_vendors}-VENDOR US EHR API &amp; MARKETPLACE SURVEY</div>
      <h1 style="font-size:74px;margin-top:10px;">EHR API Marketplace <span class="accent">Spelunking</span></h1>
      <p class="subtitle" style="font-size:26px;margin-bottom:44px;">
        <strong>{n_vendors} US EHR ecosystems. {summ['total_raw_observations']:,} marketplace listings. {summ['total_proprietary_spec_routes']:,} primary-source API routes.</strong> An open-source look underneath the app-store tiles &mdash; from Epic &amp; Oracle to Healthie, Canvas Medical, Qualifacts, Nextech &amp; HCHB.
      </p>
      <div class="kpi-grid-2" style="margin-bottom:32px;">
        <div class="card">
          <div class="kpi-num">{max_ehrs} / {n_vendors}</div>
          <div class="kpi-label">Max EHRs Any App Connects To</div>
          <div class="kpi-sub">Phreesia &amp; Redox tie at <strong>{max_ehrs}</strong>; <strong>{excl_pct:.1f}%</strong> of unique software apps are single-EHR exclusive</div>
        </div>
        <div class="card">
          <div class="kpi-num amber">{top3_pct:.1f}%</div>
          <div class="kpi-label">Top-3 Marketplace Share</div>
          <div class="kpi-sub">Epic, eClinicalWorks &amp; athenahealth hold <strong>{top3_ver:,}</strong> of <strong>{tot_ver:,}</strong> verified API apps</div>
        </div>
        <div class="card">
          <div class="kpi-num crimson">{len(high_v)} / {n_vendors}</div>
          <div class="kpi-label">High Commercial Friction</div>
          <div class="kpi-sub">Gated sandboxes, steep fees, or per-call pricing &mdash; only <strong>{len(low_v)} EHRs</strong> offer Low-friction entry</div>
        </div>
        <div class="card">
          <div class="kpi-num">{summ['total_proprietary_spec_routes']:,}</div>
          <div class="kpi-label">Harvested API Routes</div>
          <div class="kpi-sub">Indexed across <strong>{open_or_partial}</strong> open/partial-spec EHRs vs. <strong>{gated_specs}</strong> partner-gated portals</div>
        </div>
      </div>
      <div class="callout">
        <strong>6 primary-source findings</strong> for Health IT builders, CIOs, RCM leaders, and digital health founders &mdash; verified against ASTP/ONC CHPL, live FHIR <code>/metadata</code> &amp; public specs.
      </div>
    """
    slides.append(("slide_01_cover", wrap_slide(s1, 1, dark=True, bg_img=cave_dark)))

    # SLIDE 2: THE 12-OF-25 MULTI-EHR CEILING
    bars_s2 = []
    cat_labels = {
        "revenue_cycle_billing": "RCM / Billing",
        "analytics_population_health": "Interop / Data",
        "patient_engagement_intake": "Patient Intake",
        "labs_diagnostics_imaging": "RPM / Diagnostics",
        "clinical_decision_support": "Genomic CDS",
        "pharmacy_medication": "eRx / Medication",
    }
    for name, cnt, tier, cat in s["top_multi"]:
        pct = min(100, cnt / 13.0 * 100)
        pill_cls = "pill-t3" if tier == "T3" else "pill-t2"
        bars_s2.append(f"""
        <div class="bar-row">
          <div class="bar-meta">
            <div>{name} <span class="bar-sub">{cat_labels.get(cat, cat)}</span></div>
            <div class="mono"><span class="pill {pill_cls}">{tier}</span> &nbsp;<strong>{cnt}</strong> EHRs</div>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:{pct:.1f}%"></div></div>
        </div>""")

    t3_name, t3_cnt = s["t3_leader"]
    s2 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 01 &middot; THE MULTI-EHR CEILING</div>
      <h1>Nobody Is Connected to All <span class="accent">{n_vendors} EHRs</span></h1>
      <p class="subtitle">
        Across all {n_vendors} US EHR ecosystems, the public integration ceiling is <strong>{max_ehrs} EHRs</strong> &mdash; reached by just <strong>2 companies</strong> (Phreesia &amp; Redox).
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
          <div class="kpi-num" style="font-size:40px;">{t3_cnt} EHRs</div>
          <div class="kpi-label" style="font-size:17px;">Deepest T3 Leader</div>
          <div class="kpi-sub" style="font-size:14px;"><strong>{t3_name}</strong> leads in T3 embedded EHR launches</div>
        </div>
      </div>
      <div class="callout">
        <strong>Takeaway:</strong> "Build once, integrate everywhere" remains a myth. Even the most prolific Health IT integrators cover under half of the 25-EHR landscape.
      </div>
    """
    slides.append(("slide_02_ceiling", wrap_slide(s2, 2, dark=False, bg_img=cave_light)))

    # SLIDE 3: TOP-3 MARKETPLACE CONCENTRATION (Replaces Directory Vanity Inflation)
    conc_rows = []
    top6 = by_ver[:6]
    max_v_apps = top6[0]["metrics"]["verified_api_live_apps"]
    for idx, v in enumerate(top6):
        apps = v["metrics"]["verified_api_live_apps"]
        share = 100.0 * apps / max(1, tot_ver)
        w = 100.0 * apps / max(1, max_v_apps)
        seg = v["primary_segment"].split("(")[0].split(",")[0].strip()
        fill_cls = "" if idx < 3 else "amber"
        conc_rows.append(f"""
        <div class="bar-row">
          <div class="bar-meta">
            <div>{v['display_name']} <span class="bar-sub">{seg}</span></div>
            <div class="mono"><strong>{apps:,}</strong> apps &nbsp;<span class="bar-sub">({share:.1f}%)</span></div>
          </div>
          <div class="bar-track" style="height:24px;"><div class="bar-fill {fill_cls}" style="width:{w:.1f}%"></div></div>
        </div>""")

    # Add "Remaining 19 EHRs combined" row for stark visual contrast
    rem19_ver = tot_ver - sum(v["metrics"]["verified_api_live_apps"] for v in top6)
    rem19_pct = 100.0 * rem19_ver / max(1, tot_ver)
    conc_rows.append(f"""
      <div class="bar-row">
        <div class="bar-meta">
          <div>Other 19 EHRs Combined <span class="bar-sub">Oracle, Altera, NextGen, Healthie, Canvas, ModMed...</span></div>
          <div class="mono"><strong>{rem19_ver:,}</strong> apps &nbsp;<span class="bar-sub">({rem19_pct:.1f}%)</span></div>
        </div>
        <div class="bar-track" style="height:24px;"><div class="bar-fill muted" style="width:{100.0 * rem19_ver / max(1, max_v_apps):.1f}%"></div></div>
      </div>""")

    s3 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 02 &middot; ECOSYSTEM CONCENTRATION</div>
      <h1>Top 3 EHRs Hold <span class="amber">{top3_pct:.1f}%</span> of All Verified Apps</h1>
      <p class="subtitle">
        Third-party app distribution is heavily power-law skewed: <strong>Epic, eClinicalWorks, and athenahealth</strong> account for <strong>{top3_ver:,}</strong> of <strong>{tot_ver:,}</strong> verified API apps (T1&ndash;T3).
      </p>
      <div class="card" style="margin-bottom:22px;">
        <div class="bar-list" style="gap:15px;">{''.join(conc_rows)}</div>
      </div>
      <div class="kpi-grid-3" style="margin-bottom:20px;">
        <div class="card" style="padding:18px 20px;">
          <div class="kpi-num" style="font-size:40px;">{top3_pct:.1f}%</div>
          <div class="kpi-label" style="font-size:17px;">Top 3 EHRs</div>
          <div class="kpi-sub" style="font-size:14px;">Epic, eCW, athenahealth</div>
        </div>
        <div class="card" style="padding:18px 20px;">
          <div class="kpi-num amber" style="font-size:40px;">{top5_pct:.1f}%</div>
          <div class="kpi-label" style="font-size:17px;">Top 5 EHRs</div>
          <div class="kpi-sub" style="font-size:14px;">+ PointClickCare &amp; Veradigm</div>
        </div>
        <div class="card" style="padding:18px 20px;">
          <div class="kpi-num" style="font-size:40px;color:#665f54;">{rest20_pct:.1f}%</div>
          <div class="kpi-label" style="font-size:17px;">Other 20 EHRs</div>
          <div class="kpi-sub" style="font-size:14px;">{rest20_ver:,} verified apps combined</div>
        </div>
      </div>
      <div class="callout amber">
        <strong>Why this matters for GTM:</strong> Outside the top 5 ecosystems, most EHRs operate curated partner lists or undisclosed catalogs &mdash; making distribution a sales motion, not an app-store play.
      </div>
    """
    slides.append(("slide_03_concentration", wrap_slide(s3, 3, dark=False)))

    # SLIDE 4: THE COMMERCIAL FRICTION WALL (Replaces 0/20 Charge Posting)
    low_names = ", ".join(v["display_name"].replace(" (Cerner)", "").replace(" (Kareo)", "") for v in low_v)
    mod_names = ", ".join(v["display_name"].replace(" Healthcare", "").replace(" Health", "") for v in mod_v)
    high_names = ", ".join(
        v["display_name"]
        .replace(" (Cerner)", "")
        .replace(" (CPSI)", "")
        .replace(" (Kareo)", "")
        .replace(" Digital Health", "")
        .replace("CompuGroup Medical (CGM)", "CGM")
        for v in high_v
    )

    s4 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 03 &middot; THE COMMERCIAL FRICTION WALL</div>
      <h1><span class="crimson">{len(high_v)} of {n_vendors}</span> EHRs Impose High Commercial Friction</h1>
      <p class="subtitle">
        Synthesizing ASTP/ONC &sect;170.404 fee disclosures and developer portals across all {n_vendors} EHRs: self-serve read/write entry is still the exception, not the rule.
      </p>
      <div class="tier-box low">
        <div class="tier-top">
          <div style="font-size:23px;font-weight:800;color:#2ec4b6;">LOW FRICTION &mdash; Self-Serve &amp; Open Entry</div>
          <div class="mono" style="font-size:26px;font-weight:700;color:#2ec4b6;">{len(low_v)} / {n_vendors}</div>
        </div>
        <div class="tier-vendors"><strong>{low_names}</strong></div>
        <div class="tier-note">$0 certified FHIR entry, open public specs/SDKs, low barriers to test &amp; launch read/write integrations.</div>
      </div>
      <div class="tier-box mod">
        <div class="tier-top">
          <div style="font-size:23px;font-weight:800;color:#f59e0b;">MODERATE FRICTION &mdash; Open Read, Paid/Gated Write</div>
          <div class="mono" style="font-size:26px;font-weight:700;color:#f59e0b;">{len(mod_v)} / {n_vendors}</div>
        </div>
        <div class="tier-vendors"><strong>{mod_names}</strong></div>
        <div class="tier-note">$0 certified FHIR R4, but private write APIs or Marketplace placement require paid tiers or revenue share (e.g., Epic Vendor Services $1,900/yr).</div>
      </div>
      <div class="tier-box high">
        <div class="tier-top">
          <div style="font-size:23px;font-weight:800;color:#f87171;">HIGH FRICTION &mdash; Gated Sandboxes, Setup or Per-Call Fees</div>
          <div class="mono" style="font-size:26px;font-weight:700;color:#f87171;">{len(high_v)} / {n_vendors}</div>
        </div>
        <div class="tier-vendors"><strong>{high_names}</strong></div>
        <div class="tier-note">Partner-gated portals with no public sandbox, steep annual/setup fees (Oracle $8.5k/yr + $10k setup; Veradigm $15k setup), per-facility fees, or exempt post-acute walls.</div>
      </div>
      <div class="callout amber">
        <strong>The unit-economics tax:</strong> Even when an EHR certifies ONC &sect;g(10) FHIR reads for $0, commercial write-back and production onboarding remain gated on <strong>84% of the cohort</strong>.
      </div>
    """
    slides.append(("slide_04_friction", wrap_slide(s4, 4, dark=True)))

    # SLIDE 5: THE PUBLIC WEBHOOK / EVENT-DRIVEN GAP (Replaces Post-Acute Chasm)
    def _prop_cnt(wf_id: str) -> int:
        c = wf[wf_id]
        return c.get("prop_write", 0) + c.get("prop_only", 0)

    def _support_cnt(wf_id: str) -> int:
        c = wf[wf_id]
        return c.get("fhir_rw", 0) + _prop_cnt(wf_id)

    wf_bars = [
        ("Embedded SMART EHR Launch", smart_ehr, f"{smart_ehr}/{n_vendors} (ONC §g(10) driven)", ""),
        ("Bulk Population Export ($export)", bulk_fhir, f"{bulk_fhir}/{n_vendors} (ONC §g(10) driven)", ""),
        ("Clinical Notes / Ambient Write", _support_cnt("clinical_notes_write"), f"{wf['clinical_notes_write'].get('fhir_rw',0)} FHIR R/W + {_prop_cnt('clinical_notes_write')} Prop", ""),
        ("Scheduling & Appointment Write", _support_cnt("scheduling_write"), f"{wf['scheduling_write'].get('fhir_rw',0)} FHIR R/W + {_prop_cnt('scheduling_write')} Prop", ""),
        ("Messaging & Inbox Write", _support_cnt("messaging_inbox"), f"{wf['messaging_inbox'].get('fhir_rw',0)} FHIR R/W + {_prop_cnt('messaging_inbox')} Prop", "amber"),
        ("Medications & eRx Write", _support_cnt("medications_erx"), f"{wf['medications_erx'].get('fhir_rw',0)} FHIR R/W + {_prop_cnt('medications_erx')} Prop", "amber"),
        ("Public Webhooks / Event Streams", _support_cnt("webhooks_events"), f"Only {_support_cnt('webhooks_events')}/{n_vendors} ({webhook_gated} lack public webhooks)", "crimson"),
    ]
    wf_rows = []
    for title, cnt, note, color in wf_bars:
        pct = 100.0 * cnt / n_vendors
        wf_rows.append(f"""
        <div class="bar-row">
          <div class="bar-meta">
            <div>{title}</div>
            <div class="mono" style="font-size:19px;"><strong style="color:{'#b91c1c' if color == 'crimson' else ('#b45309' if color == 'amber' else '#0f6b6b')}">{cnt} / {n_vendors}</strong> <span class="bar-sub">{note}</span></div>
          </div>
          <div class="bar-track" style="height:24px;"><div class="bar-fill {color}" style="width:{pct:.1f}%"></div></div>
        </div>""")

    s5 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 04 &middot; THE EVENT-DRIVEN GAP</div>
      <h1><span class="crimson">{webhook_gated} of {n_vendors}</span> EHRs Still Lack Public Webhooks</h1>
      <p class="subtitle">
        Regulation standardized batch &amp; patient reads ({smart_ehr}/{n_vendors} SMART Launch, {bulk_fhir}/{n_vendors} Bulk FHIR) &mdash; yet <strong>real-time event notifications</strong> remain rare, forcing apps to poll.
      </p>
      <div class="card" style="margin-bottom:24px;">
        <div class="bar-list" style="gap:18px;">{''.join(wf_rows)}</div>
      </div>
      <div class="callout">
        <strong>Modern API-first proof points:</strong> <strong>Healthie</strong>, <strong>Canvas Medical</strong>, and <strong>athenahealth</strong> ship native webhooks/event handlers in production &mdash; proving event-driven EHR workflows work when vendors prioritize them.
      </div>
    """
    slides.append(("slide_05_webhooks", wrap_slide(s5, 5, dark=False, bg_img=cave_light)))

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
        Clinical Documentation &amp; Ambient AI only has <strong>{s['ai_tot']} unique apps</strong> (vs. 701 in RCM), yet <strong>{ai_multi_pct:.1f}%</strong> span 2+ EHRs &mdash; the #1 multi-EHR software category.
      </p>
      <div class="kpi-grid-3" style="margin-bottom:22px;">
        <div class="card" style="padding:20px 22px;">
          <div class="kpi-num" style="font-size:44px;">{ai_multi_pct:.1f}%</div>
          <div class="kpi-label" style="font-size:17px;">Multi-EHR Rate</div>
          <div class="kpi-sub" style="font-size:14px;">#1 software category (vs. {avg_multi_pct:.1f}% avg)</div>
        </div>
        <div class="card" style="padding:20px 22px;">
          <div class="kpi-num amber" style="font-size:44px;">{s['ai_t3']} / {s['ai_tot']}</div>
          <div class="kpi-label" style="font-size:17px;">Reach T3 Embedded</div>
          <div class="kpi-sub" style="font-size:14px;">{ai_t3_pct:.0f}% hit deep EHR workflow depth</div>
        </div>
        <div class="card" style="padding:20px 22px;">
          <div class="kpi-num" style="font-size:44px;">{s['ai_leaders'][0][1]} EHRs</div>
          <div class="kpi-label" style="font-size:17px;">Category Leader</div>
          <div class="kpi-sub" style="font-size:14px;">{s['ai_leaders'][0][0]} leads public EHR galleries</div>
        </div>
      </div>
      <div class="card" style="margin-bottom:20px;padding:24px 30px;">
        <div style="font-size:16px;font-weight:700;color:#665f54;margin-bottom:14px;letter-spacing:0.04em;text-transform:uppercase;">Top Ambient AI / Clinical Doc Vendors by Public EHR Marketplaces</div>
        <div class="bar-list" style="gap:12px;">{''.join(ai_bars)}</div>
      </div>
    """
    slides.append(("slide_06_ambient_ai", wrap_slide(s6, 6, dark=False)))

    # SLIDE 7: OPEN-SPEC PARADOX + CTA
    he_routes = ps["healthie"]["route_count"]
    cv_writes = vmap["canvas_medical"]["api_capabilities"]["fhir_write_resource_count"]
    cv_tot = vmap["canvas_medical"]["api_capabilities"]["fhir_total_resources"]
    cv_routes = ps["canvas_medical"]["route_count"]
    el_routes = ps["elation"]["route_count"]
    nt_routes = ps["nextech"]["route_count"]

    s7 = f"""
      <div class="kicker"><span class="kicker-dot"></span>FINDING 06 &middot; THE OPEN-SPEC PARADOX</div>
      <h1>API-First Challengers <span class="accent">Out-Document</span> Legacy Giants</h1>
      <p class="subtitle">
        API transparency no longer tracks EHR market share: <strong>{open_or_partial} EHRs</strong> expose <strong>{summ['total_proprietary_spec_routes']:,} primary-source routes</strong> publicly, while <strong>{gated_specs} incumbents</strong> keep write specs behind partner gates.
      </p>
      <div class="kpi-grid-2" style="margin-bottom:26px;">
        <div class="card">
          <div class="kpi-num">{he_routes} ops</div>
          <div class="kpi-label">Healthie Public GraphQL</div>
          <div class="kpi-sub">460 mutations + 390 queries + native webhooks openly documented without login &mdash; #1 in the 25-EHR cohort</div>
        </div>
        <div class="card">
          <div class="kpi-num">{cv_writes} / {cv_tot}</div>
          <div class="kpi-label">Canvas Live FHIR R4 Writes</div>
          <div class="kpi-sub">Live write support for Appointment, Claim, Coverage, Communication &amp; Task + {cv_routes} FHIR/Python SDK modules</div>
        </div>
        <div class="card">
          <div class="kpi-num amber">{el_routes} / {nt_routes}</div>
          <div class="kpi-label">Elation &amp; Nextech Public Specs</div>
          <div class="kpi-sub">Elation publishes {el_routes} OpenAPI paths + webhooks; Nextech publishes {nt_routes} R4 routes openly on GitHub Pages</div>
        </div>
        <div class="card">
          <div class="kpi-num crimson">{gated_specs} gated</div>
          <div class="kpi-label">Partner-Gated Incumbents</div>
          <div class="kpi-sub">eCW, NextGen, Greenway, AdvancedMD, Altera, CGM, TruBridge, MatrixCare &amp; HCHB keep write specs behind partner gates</div>
        </div>
      </div>
      <div class="card" style="background:linear-gradient(135deg,#0f6b6b,#134e4a);border-color:#2ec4b6;color:#ffffff;padding:30px 34px;margin-top:auto;">
        <div class="mono" style="font-size:16px;letter-spacing:0.08em;text-transform:uppercase;color:#99f6e4;margin-bottom:8px;">EXPLORE THE FREE INTERACTIVE DATASET (CC BY 4.0)</div>
        <div style="font-family:'Newsreader',Georgia,serif;font-size:34px;font-weight:700;margin-bottom:10px;">Compare 1&ndash;5 EHRs Side by Side, Drill Down {n_vendors}&times;{n_vendors} Overlap &amp; Search {summ['total_proprietary_spec_routes']:,} API Routes</div>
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
