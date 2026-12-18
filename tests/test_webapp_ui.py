"""Playwright UI verification & screenshot capture for EHR API Marketplace Spelunking."""
from __future__ import annotations

import asyncio
import http.server
import json
import socketserver
import threading
from pathlib import Path

from playwright.async_api import async_playwright

ROOT_DIR = Path(__file__).resolve().parent.parent
AUDITS_DIR = ROOT_DIR / "data" / "audits"
DATASET_PATH = ROOT_DIR / "web" / "data" / "dataset.json"


def _serve_web(directory: Path) -> tuple[socketserver.TCPServer, int]:
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(directory), **kwargs)

        def log_message(self, format, *args):
            pass

    httpd = socketserver.TCPServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


async def verify_ui() -> None:
    web_dir = ROOT_DIR / "web"
    AUDITS_DIR.mkdir(parents=True, exist_ok=True)
    dataset = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    summary = dataset["summary"]
    wh_matrix = dataset["api_explorer"]["matrix"]["webhooks_events"]
    expected_webhooks = sum(
        1 for v in dataset["vendors"]
        if wh_matrix.get(v["vendor_id"], {}).get("status") not in (None, "none_gated")
    )

    httpd, port = _serve_web(web_dir)
    url = f"http://127.0.0.1:{port}/index.html"
    errors: list[str] = []

    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True)
            page = await browser.new_page(viewport={"width": 1440, "height": 960})
            page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)

            await page.goto(url, wait_until="networkidle", timeout=20000)
            await page.wait_for_selector("#scorecard-tbody tr")

            # 1. Compact Topographic Masthead, Editorial Deck, 5 Top-Level Tabs & Unified Filter-Count Pills
            tab_count = await page.locator(".tab-btn").count()
            assert tab_count == 5, f"Expected 5 top-level tabs, got {tab_count}"
            assert await page.locator("#tab-api-matrix").count() == 0, "Redundant API, Fees & MCP tab should be removed"
            assert await page.locator("#survey-header .topo-contour-bg").count() == 1, "Topographic contour SVG missing"
            header_box = await page.locator("#survey-header").bounding_box()
            assert header_box and header_box["height"] <= 112, f"Compact header too tall: {header_box}"
            assert await page.locator("#audit-pulse").count() == 0, "Legacy duplicate Audit Pulse bar should be removed"

            # Verify two-tone editorial deck aligned with title left edge + 'How we verify →' Methodology trigger
            h1_box = await page.locator("#survey-header h1").bounding_box()
            deck_box = await page.locator("#masthead-deck").bounding_box()
            assert h1_box and deck_box and abs(deck_box["x"] - h1_box["x"]) <= 2, f"Deck should align with title left edge: h1={h1_box}, deck={deck_box}"
            deck_text = " ".join((await page.locator("#masthead-deck").inner_text()).split())
            assert "ONC rules standardized patient reads—not clinical writes, partner fees, or AI access." in deck_text
            assert "An independent, primary-source audit of 35 US EHRs separating live self-serve APIs from partner walls and marketplace noise." in deck_text
            assert "How we verify →" in deck_text
            await page.click("#masthead-methodology-btn")
            await page.wait_for_selector("#methodology-modal-backdrop:not([hidden])")
            await page.click("#methodology-close-btn")
            assert not await page.locator("#methodology-modal-backdrop").is_visible()

            # Verify collapsible first-visit Key Findings strip (expanded on first visit, persists collapse in localStorage)
            assert await page.locator("#key-findings-strip").is_visible(), "Key findings strip should be expanded on first visit"
            assert await page.locator("#key-findings-strip .kf-item").count() == 4, "Expected 4 columns in Key Findings strip"
            kf_text = " ".join((await page.locator("#key-findings-strip").inner_text()).split())
            for expected_fragment in (
                "2 of 35 public FHIR writes",
                "11 require partner gates · 8 advertise disabled /metadata writes",
                "19 of 35 opaque API fees",
                "13 publish fee schedules · only 5 reach low commercial friction",
                "4 of 35 runtime EHR MCP",
                "Official EHR-data MCP servers · 5 allow open BYOM R/W AI",
                "76.5% single-EHR apps",
                "Max reach across all 35 ecosystems is 12 public marketplaces",
            ):
                assert expected_fragment in kf_text, f"Missing Key Findings text '{expected_fragment}' in '{kf_text}'"
            assert "nda" not in kf_text.lower(), f"Key findings strip must not mention unverified NDAs: '{kf_text}'"
            assert await page.locator("#key-findings-toggle").get_attribute("aria-expanded") == "true"
            assert "▾" in await page.locator("#key-findings-toggle").inner_text()

            # Verify inline 3-swatch visual key above table
            assert await page.locator("#scorecard-visual-key").is_visible(), "Inline 3-swatch visual key should be visible"
            swatches_text = " ".join((await page.locator("#scorecard-visual-swatches").inner_text()).split())
            for lbl in ("Public Self-Serve", "Partner-Gated", "Unsupported"):
                assert lbl in swatches_text, f"Missing swatch label '{lbl}' in '{swatches_text}'"
            assert await page.locator("#scorecard-visual-swatches .dir-swatch").count() == 3

            # Verify unified filter + count pills bind dynamically to dataset.json
            assert await page.locator("#scorecard-lenses .seg-chip").count() == 6, "Expected 6 unified filter-count pills"
            expected_fhir_w = summary["fhir_public_write_vendors"] + summary["fhir_partner_write_vendors"]
            async def chip_text(lens_id: str) -> str:
                return " ".join((await page.locator(f"#scorecard-lenses .seg-chip[data-lens='{lens_id}']").inner_text()).split())

            assert await chip_text("all") == f"All {summary['vendor_count']}"
            assert await chip_text("fhir_write") == f"FHIR write {expected_fhir_w}"
            assert await chip_text("public_writes") == f"Public write {summary['fhir_public_write_vendors']}"
            assert await chip_text("published_fees") == f"Fees {summary['transparent_pricing_vendors']}"
            assert await chip_text("mcp_byom") == "MCP / AI 7"
            assert await chip_text("facade") == "Metadata-only 8"

            # Default All view has no extra facade caption; Metadata-only shows caption & 8 rows with behavior-first badge
            assert not await page.locator("#facade-lens-caption").is_visible(), "Facade caption should be hidden on default All view"
            await page.click("#scorecard-lenses .seg-chip[data-lens='fhir_write']")
            assert await page.locator("#scorecard-tbody tr[data-vendor]").count() == expected_fhir_w
            await page.click("#scorecard-lenses .seg-chip[data-lens='public_writes']")
            assert await page.locator("#scorecard-tbody tr[data-vendor]").count() == 2
            await page.click("#scorecard-lenses .seg-chip[data-lens='facade']")
            assert await page.locator("#scorecard-tbody tr[data-vendor]").count() == 8
            assert await page.locator("#facade-lens-caption").is_visible(), "Metadata-only filter should display explanation caption"
            cap_text = " ".join((await page.locator("#facade-lens-caption").inner_text()).split())
            assert "8 EHRs expose generic FHIR server engines" in cap_text and "verified here as 0 live writes" in cap_text
            altera_fhir = await page.locator("#scorecard-tbody tr[data-vendor='altera'] td.col-fhir").inner_text()
            assert "Read-only · W disabled" in altera_fhir, f"Expected behavior-first badge on Altera, got '{altera_fhir}'"
            await page.click("#scorecard-lenses .seg-chip[data-lens='all']")
            assert await page.locator("#scorecard-tbody tr[data-vendor]").count() == 35
            assert not await page.locator("#facade-lens-caption").is_visible(), "Facade caption should hide again on All view"

            # Verify 12-workflow floating popover opens without pushing rows down or changing sort
            row1_before = await page.locator("#scorecard-tbody tr").first.bounding_box()
            assert not await page.locator("#wf-rubric-panel").is_visible(), "12-workflow popover should start closed"
            await page.click("#wf-col-info-btn")
            assert await page.locator("#wf-rubric-panel").is_visible(), "Clicking Workflows info button should open floating popover"
            assert await page.locator("#wf-rubric-grid .wf-rubric-item").count() == 12, "Popover should list all 12 evaluated workflows"
            row1_after = await page.locator("#scorecard-tbody tr").first.bounding_box()
            assert abs(row1_after["y"] - row1_before["y"]) <= 1, f"Floating popover must not push table rows down: {row1_before} -> {row1_after}"
            assert await page.locator("#scorecard-table thead th[data-sort-key='name_asc']").get_attribute("aria-sort") == "ascending", "Info button click must not trigger sort"
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_wf_rubric_open.png"), full_page=False)
            await page.click("#wf-col-info-btn")
            assert not await page.locator("#wf-rubric-panel").is_visible(), "Clicking info button again should close popover"

            # Verify pricing column uses 'Opaque fees' for unpublished schedules, preserves published fees & Exempt
            adv_pricing = " ".join((await page.locator("#scorecard-tbody tr[data-vendor='advancedmd'] td.col-pricing").inner_text()).split())
            assert adv_pricing == "Click-Review · Opaque fees", f"Expected 'Click-Review · Opaque fees', got '{adv_pricing}'"
            modmed_pricing = " ".join((await page.locator("#scorecard-tbody tr[data-vendor='modmed'] td.col-pricing").inner_text()).split())
            assert modmed_pricing == "Partner Gate · Opaque fees", f"Expected 'Partner Gate · Opaque fees', got '{modmed_pricing}'"
            athena_pricing = " ".join((await page.locator("#scorecard-tbody tr[data-vendor='athenahealth'] td.col-pricing").inner_text()).split())
            assert athena_pricing == "Self-Serve · Opaque fees", f"Expected 'Self-Serve · Opaque fees', got '{athena_pricing}'"
            curemd_pricing = " ".join((await page.locator("#scorecard-tbody tr[data-vendor='curemd'] td.col-pricing").inner_text()).split())
            assert curemd_pricing == "Email / PDF · Opaque fees", f"Expected 'Email / PDF · Opaque fees', got '{curemd_pricing}'"
            canvas_pricing = " ".join((await page.locator("#scorecard-tbody tr[data-vendor='canvas_medical'] td.col-pricing").inner_text()).split())
            assert "$4k/mo schedule" in canvas_pricing, f"Expected published fee on Canvas, got '{canvas_pricing}'"
            sp_pricing = " ".join((await page.locator("#scorecard-tbody tr[data-vendor='simplepractice'] td.col-pricing").inner_text()).split())
            assert "Exempt" in sp_pricing, f"Expected 'Exempt' on SimplePractice, got '{sp_pricing}'"
            all_pricing_cells = await page.locator("#scorecard-tbody td.col-pricing").all_inner_texts()
            for cell_txt in all_pricing_cells:
                assert "NDA" not in cell_txt and "· Gated" not in cell_txt, f"Unexpected Gated/NDA pricing cell: '{cell_txt}'"

            # Verify Scorecard row 1 is visible above the fold on 1440x960 (expanded Key Findings & collapsed Key Findings)
            first_row_box_exp = await page.locator("#scorecard-tbody tr").first.bounding_box()
            assert first_row_box_exp and first_row_box_exp["y"] < 380, f"First scorecard row too low with Key Findings open: y={first_row_box_exp}"

            # Test Key Findings dismiss via × button, persistence across reload, and re-expand via toolbar toggle
            await page.click("#key-findings-close")
            assert not await page.locator("#key-findings-strip").is_visible(), "Key findings strip should hide after clicking ×"
            assert await page.locator("#key-findings-toggle").get_attribute("aria-expanded") == "false"
            assert "▸" in await page.locator("#key-findings-toggle").inner_text()
            assert await page.evaluate("() => localStorage.getItem('ehr_spelunking_findings_collapsed')") == "1"
            first_row_box_col = await page.locator("#scorecard-tbody tr").first.bounding_box()
            assert first_row_box_col and first_row_box_col["y"] < 300, f"First scorecard row should sit high above the fold when Key Findings collapsed: y={first_row_box_col}"

            await page.reload(wait_until="networkidle", timeout=20000)
            await page.wait_for_selector("#scorecard-tbody tr")
            assert not await page.locator("#key-findings-strip").is_visible(), "Collapsed Key Findings state must persist across reload"
            assert await page.locator("#key-findings-toggle").get_attribute("aria-expanded") == "false"

            # Re-expand Key Findings via toolbar toggle so first-visit screenshot captures the full strip
            await page.click("#key-findings-toggle")
            assert await page.locator("#key-findings-strip").is_visible(), "Key findings toggle should re-expand strip"
            assert await page.evaluate("() => localStorage.getItem('ehr_spelunking_findings_collapsed')") != "1"

            # Verify 6-column equal-footing EHR Directory defaults to A-Z sort, clean single-focus rows, micro-grid, and provenance footer
            tab1_label = (await page.locator("#tab-scorecard").inner_text()).strip()
            assert tab1_label == "EHR Directory", f"Expected 'EHR Directory' tab label, got '{tab1_label}'"
            visible_cols = await page.evaluate("""() => {
                return Array.from(document.querySelectorAll('#scorecard-table thead th'))
                    .filter(th => getComputedStyle(th).display !== 'none').length;
            }""")
            assert visible_cols == 6, f"Expected 6 visible columns in default compact view, got {visible_cols}"
            sc_rows = await page.locator("#scorecard-tbody tr").count()
            assert sc_rows == 35, f"Expected 35 vendor rows in directory, got {sc_rows}"
            first_vendor = await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor")
            assert first_vendor == "advancedmd", f"Expected advancedmd first by default A-Z sort, got {first_vendor}"
            assert await page.locator("#scorecard-tbody .ef-pill").count() == 0, "Legacy ef-pills should not be in directory table cells"
            assert await page.locator("#scorecard-tbody .vendor-summary").count() == 0, "Redundant 2-line row prose summaries should be removed"
            assert await page.locator("#scorecard-tbody .wf-microbar").count() == 35, "Expected 35 12-segment workflow micro-grids"
            assert await page.locator("#scorecard-tbody tr:first-child .wf-seg").count() == 12, "Expected 12 segments in micro-grid"
            azalea_apps = (await page.locator("#scorecard-tbody tr[data-vendor='azalea_health'] td.col-apps").inner_text()).strip()
            assert azalea_apps == "Catalog Gated", f"Expected 'Catalog Gated' pill on Azalea Health, got '{azalea_apps}'"
            altera_apps = await page.locator("#scorecard-tbody tr[data-vendor='altera'] td.col-apps").inner_text()
            assert "133" in altera_apps and "shared legacy" in altera_apps, f"Expected shared legacy context on Altera, got '{altera_apps}'"
            footer_txt = await page.locator("#scorecard-table-footer").inner_text()
            assert "35 of 35 US EHRs" in footer_txt and "309 primary-source URLs · 0 dead" in footer_txt
            no_hscroll_scorecard = await page.evaluate("""() => {
                const wrap = document.querySelector("[data-grid-enhanced='scorecard']");
                return wrap.scrollWidth <= wrap.clientWidth + 2;
            }""")
            assert no_hscroll_scorecard, "Full-width EHR Directory table should fit 1440px desktop width without horizontal scrollbar"
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_scorecard_clean.png"), full_page=False)

            # Verify sort options: fhir_write -> medplum, verified_api -> epic, then back to name_asc
            await page.select_option("#scorecard-sort", "fhir_write")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") == "medplum"
            await page.select_option("#scorecard-sort", "verified_api")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") == "epic"
            await page.select_option("#scorecard-sort", "name_asc")

            # Verify clickable column headers sort all 6 default columns + toggle asc/desc
            assert await page.locator("#scorecard-table thead th.th-sortable").count() == 18, "All 18 directory columns should be sortable"
            await page.click("#scorecard-table thead th[data-sort-key='name_asc'] .th-sort-btn")
            assert await page.locator("#scorecard-table thead th[data-sort-key='name_asc']").get_attribute("aria-sort") == "descending"
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") == "wellsky"
            await page.click("#scorecard-table thead th[data-sort-key='fhir_write'] .th-sort-btn")
            assert await page.locator("#scorecard-table thead th[data-sort-key='fhir_write']").get_attribute("aria-sort") == "descending"
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") == "medplum"
            await page.click("#scorecard-table thead th[data-sort-key='workflow_parity'] .th-sort-btn")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") in ("canvas_medical", "medplum")
            await page.click("#scorecard-table thead th[data-sort-key='signup_pricing'] .th-sort-btn")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") in ("epic", "medplum", "oracle_health")
            await page.click("#scorecard-table thead th[data-sort-key='mcp_byom'] .th-sort-btn")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") in ("charmhealth", "medplum")
            await page.click("#scorecard-table thead th[data-sort-key='verified_api'] .th-sort-btn")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") == "epic"
            await page.click("#scorecard-table thead th[data-sort-key='verified_api'] .th-sort-btn")
            assert await page.locator("#scorecard-table thead th[data-sort-key='verified_api']").get_attribute("aria-sort") == "ascending"
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") != "epic"

            # Verify Expand columns toggle works and expanded columns (including CHPL & Lantern) are sortable too
            await page.click("#scorecard-cols-toggle")
            is_compact = await page.evaluate("() => document.getElementById('scorecard-table').classList.contains('is-compact')")
            assert not is_compact, "Expand columns should remove is-compact"
            await page.click("#scorecard-table thead th[data-sort-key='public_routes'] .th-sort-btn")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") == "healthie"
            await page.click("#scorecard-table thead th[data-sort-key='chpl'] .th-sort-btn")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") == "meditech"
            await page.click("#scorecard-table thead th[data-sort-key='lantern'] .th-sort-btn")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") == "athenahealth"
            await page.click("#scorecard-table thead th[data-sort-key='friction'] .th-sort-btn")
            assert await page.locator("#scorecard-table thead th[data-sort-key='friction']").get_attribute("aria-sort") == "ascending"
            await page.click("#scorecard-cols-toggle")
            await page.click("#scorecard-table thead th[data-sort-key='name_asc'] .th-sort-btn")
            assert await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor") == "advancedmd"

            # Verify dedicated per-EHR editorial dossier landing page (single-column reading spine; zero sidebar/Featured Apps)
            assert await page.locator("#vendor-detail-drawer").count() == 0, "Legacy slide-over drawer should be removed"
            await page.locator("#scorecard-tbody tr[data-vendor='altera']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            assert "/ehr/altera/" in page.url, f"Expected shareable /ehr/altera/ URL, got {page.url}"
            assert await page.locator("#ehr-back-to-directory").is_visible(), "Back to EHR Directory button should be visible"
            assert await page.locator("#ehr-company-facts").count() == 0, "Legacy Company Facts sidebar card should be deconstructed"
            assert await page.locator("#ehr-primary-cta").count() == 0, "Giant external redirect CTA card should be removed"
            assert await page.locator(".dossier-app-row").count() == 0, "Featured Apps rows must not exist"
            altera_txt = await page.locator("#view-ehr-dossier").inner_text()
            assert "Altera Digital Health" in altera_txt and "High Commercial Friction" in altera_txt
            assert "Harris Computer / Constellation Software" in altera_txt
            assert "11 ASTP/ONC §170.315(g)(10) certified modules" in altera_txt
            assert "316 Lantern production FHIR endpoints" in altera_txt
            assert "Primary-Source Verified Dec 17, 2026" in altera_txt
            assert "Metadata-Only Writes Reconciled" in altera_txt
            assert (await page.locator("#meta-generated").inner_text()).strip() == dataset["data_collected_at"]
            assert (await page.locator("#meta-generated").inner_text()).strip().startswith("2026-12-17")
            assert "76.9% Shared Legacy Footprint" in altera_txt
            assert "Commercial Friction Wall" in altera_txt
            assert "featured apps" not in altera_txt.lower(), "Featured Apps concept must be completely removed"
            assert await page.locator("#view-ehr-dossier .ehr-verdict-col").count() == 4, "Expected 4 columns in flat verdict strip"
            assert await page.locator("#view-ehr-dossier .ehr-wf-microgrid .wf-seg").count() == 12, "Expected 12 micro-grid segments in verdict strip"
            assert await page.locator("#view-ehr-dossier .ehr-finding-box").count() == 3, "Expected 3 Primary Audit Findings cards"
            assert await page.locator("#ehr-wf-grid .ehr-wf-tile").count() == 12, "Expected 12 standardized workflow cards"
            assert await page.locator("#ehr-compare-toggle-btn").is_visible(), "+ Add to Compare button should be visible"
            assert "Inspect 31 Routes" in await page.locator("#ehr-inspect-routes-btn").inner_text()
            assert "Browse 133 Apps" in await page.locator("#ehr-browse-apps-btn").inner_text()
            assert await page.locator(".ehr-verified-sources a").count() >= 3, "Expected Verified primary sources links strip"
            foot_txt = await page.locator("#ehr-marketplace-footprint").inner_text()
            for tok in ("147", "133", "14", "109", "View all 133 Apps in App Explorer"):
                assert tok in foot_txt, f"Expected '{tok}' in Ecosystem & Marketplace Footprint, got '{foot_txt}'"
            assert await page.locator("#view-ehr-dossier details.ehr-deep-accordion").count() == 3, "Expected 3 bottom disclosure accordions"
            assert await page.locator("#view-ehr-dossier details.ehr-deep-accordion[open]").count() == 0, "Bottom accordions should start collapsed"
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_ehr_dossier_altera.png"), full_page=True)

            # Verify Medplum dossier (Public W, GA R/W MCP, Open BYOM, Low Commercial Friction, expandable disclosures)
            await page.click("#ehr-back-to-directory")
            await page.wait_for_selector("#view-scorecard:not([hidden])")
            assert await page.locator("#scorecard-tbody tr[data-vendor]").count() == 35
            await page.locator("#scorecard-tbody tr[data-vendor='medplum']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            assert "/ehr/medplum/" in page.url, f"Expected shareable /ehr/medplum/ URL, got {page.url}"
            medplum_txt = await page.locator("#view-ehr-dossier").inner_text()
            assert "Medplum" in medplum_txt and "GA R/W MCP" in medplum_txt and "Open BYOM" in medplum_txt
            assert "Low Commercial Friction" in medplum_txt
            await page.locator("#ehr-acc-certification summary").click()
            assert await page.locator("#ehr-acc-certification").get_attribute("open") is not None
            cert_txt = await page.locator("#ehr-acc-certification").inner_text()
            assert "2021" in cert_txt and "San Francisco, CA" in cert_txt
            await page.locator("#ehr-acc-disclosures summary").click()
            assert await page.locator("#ehr-acc-disclosures").get_attribute("open") is not None

            # Return to EHR Directory via Back button, then open Epic dossier page for screenshot
            await page.click("#ehr-back-to-directory")
            await page.wait_for_selector("#view-scorecard:not([hidden])")
            assert await page.locator("#scorecard-tbody tr[data-vendor]").count() == 35
            await page.locator("#scorecard-tbody tr[data-vendor='epic']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            assert "/ehr/epic/" in page.url
            epic_sources = await page.locator(".ehr-verified-sources").inner_html()
            assert "epic.com" in epic_sources, f"Expected Epic verified primary source link, got {epic_sources}"
            assert await page.locator("#ehr-explore-apps-btn").is_visible(), "View all Apps in App Explorer CTA missing"
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_ehr_dossier.png"), full_page=False)
            await page.click("#ehr-back-to-directory")
            await page.wait_for_selector("#view-scorecard:not([hidden])")

            # Verify Head-to-Head Compare (2-4 EHRs): checkbox click does NOT navigate to EHR page, sticky bar appears, modal opens & closes
            await page.locator("input.compare-row-cb[data-compare-vid='epic']").click()
            assert await page.locator("#view-scorecard").is_visible(), "Checkbox click must not navigate away from directory"
            await page.locator("input.compare-row-cb[data-compare-vid='medplum']").click()
            assert await page.locator("#scorecard-compare-bar").is_visible(), "Floating compare bar should appear for >=2 selected"
            assert "Comparing 2 of 4" in await page.locator("#scorecard-compare-bar").inner_text()
            await page.click("#compare-open-modal-btn")
            assert await page.locator("#compare-modal-backdrop").is_visible(), "Compare modal should open"
            cmp_txt = await page.locator("#compare-modal-backdrop").inner_text()
            assert "Epic" in cmp_txt and "Medplum" in cmp_txt
            await page.click("#compare-close-btn")
            assert not await page.locator("#compare-modal-backdrop").is_visible()
            await page.click("#compare-clear-btn")
            assert not await page.locator("#scorecard-compare-bar").is_visible()

            # Verify Key Findings starts collapsed below scorecard and expands cleanly
            assert await page.locator("#field-findings-band.is-collapsed").count() == 1, "Key findings should start collapsed"
            assert not await page.locator("#field-findings-grid").is_visible()
            await page.click("#findings-toggle-btn")
            assert await page.locator("#field-findings-grid").is_visible()
            assert await page.locator("#field-findings-grid .finding-card").count() == 6
            ff_text = await page.locator("#field-findings-grid").inner_text()
            assert "undefined" not in ff_text.lower() and "nan" not in ff_text.lower()
            await page.click("#findings-toggle-btn")
            await page.evaluate("() => window.scrollTo(0, 0)")

            # Verify '/' shortcut focuses #global-search & instant search filtering + dropdown
            await page.keyboard.press("/")
            focused_id = await page.evaluate("() => document.activeElement && document.activeElement.id")
            assert focused_id == "global-search", f"'/' should focus #global-search, got {focused_id}"
            await page.fill("#global-search", "Elation")
            assert await page.locator("#global-search-results").is_visible(), "Global search dropdown should appear"
            gs_desktop = await page.evaluate("""() => {
                const header = document.getElementById("survey-header");
                const dd = document.getElementById("global-search-results");
                const item = dd ? dd.querySelector(".gs-item") : null;
                if (!header || !dd || !item) return null;
                const hRect = header.getBoundingClientRect();
                const dRect = dd.getBoundingClientRect();
                const iRect = item.getBoundingClientRect();
                const hit = document.elementFromPoint(iRect.left + iRect.width / 2, iRect.top + iRect.height / 2);
                return {
                    headerOverflowY: getComputedStyle(header).overflowY,
                    ddBottom: dRect.bottom,
                    headerBottom: hRect.bottom,
                    itemHitInsideDd: !!(hit && dd.contains(hit)),
                };
            }""")
            assert gs_desktop and gs_desktop["headerOverflowY"] == "visible", f"#survey-header must not clip search dropdown: {gs_desktop}"
            assert gs_desktop["ddBottom"] > gs_desktop["headerBottom"] + 40, f"Search dropdown should extend below header: {gs_desktop}"
            assert gs_desktop["itemHitInsideDd"], f"First search result should be unobstructed and clickable: {gs_desktop}"
            assert await page.locator("#scorecard-tbody tr[data-vendor]").count() == 1, "Search for 'Elation' should filter to 1 row"
            await page.keyboard.press("Escape")
            assert not await page.locator("#global-search-results").is_visible(), "Escape should close global search dropdown"
            await page.fill("#global-search", "")

            # Verify Care Setting select dropdown (API-First -> 4 vendors) & Public API routes sort
            await page.select_option("#scorecard-segment-select", "modern")
            assert await page.locator("#scorecard-tbody tr[data-vendor]").count() == 4, "Expected 4 API-First EHRs"
            await page.select_option("#scorecard-segment-select", "all")
            await page.select_option("#scorecard-sort", "public_routes")
            top_route_vendor = await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor")
            assert top_route_vendor == "healthie", f"Expected healthie #1 when sorted by public_routes, got {top_route_vendor}"
            await page.select_option("#scorecard-sort", "name_asc")

            # Verify PCC Inflation Audit in certification/provenance accordion & footer audit-meta
            assert await page.locator("footer #footer-audit-meta").count() == 1
            await page.locator("#scorecard-tbody tr[data-vendor='pointclickcare']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            await page.locator("#ehr-acc-certification summary").click()
            pcc_dossier = await page.locator("#view-ehr-dossier").inner_text()
            assert "inflation & overcounting audit" in pcc_dossier.lower()
            await page.click("#ehr-back-to-directory")
            await page.wait_for_selector("#view-scorecard:not([hidden])")

            # Verify Epic Dossier Marketplace Footprint CTA & Inspect Routes CTA work cleanly
            await page.locator("#scorecard-tbody tr[data-vendor='epic']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            await page.click("#ehr-inspect-routes-btn")
            await page.wait_for_selector("#view-api-explorer:not([hidden])")
            assert await page.locator("#route-vendor-select").input_value() == "epic"
            await page.click("#subtab-wf-matrix")
            await page.click("#tab-scorecard")
            await page.wait_for_selector("#view-scorecard:not([hidden])")
            await page.locator("#scorecard-tbody tr[data-vendor='epic']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            await page.click("#ehr-explore-apps-btn")
            await page.wait_for_selector("#view-app-explorer:not([hidden])")
            assert await page.locator("#explorer-ehr-tag-pills .ehr-tag-btn[data-ehr-tag='epic'].active").count() == 1
            await page.click("#filter-reset")

            # 2. Verify View 2: Category Heatmap + sorted by most apps (leftmost = epic) + exact 1:1 drill-down + Compare 1-5 EHRs
            await page.click("#tab-heatmap")
            await page.wait_for_selector("#heatmap-table tbody tr")
            assert await page.locator("#heatmap-table tbody tr").count() == 14
            hm_first_vid = await page.locator("#heatmap-table thead th.hm-vcol").first.get_attribute("data-pin-vid")
            assert hm_first_vid == "epic", f"Expected epic leftmost in Category Heatmap, got {hm_first_vid}"

            for vid_chk, cat_chk in (("athenahealth", "patient_engagement_intake"), ("epic", "revenue_cycle_billing")):
                cell = page.locator(f".hm-cell[data-vendor='{vid_chk}'][data-cat='{cat_chk}']")
                cell_num = int((await cell.inner_text()).strip())
                assert cell_num > 0
                await cell.click()
                await page.wait_for_selector("#heatmap-drilldown:not([hidden])")
                dd_text = await page.locator("#heatmap-drilldown").inner_text()
                assert f"{cell_num:,} exact unique apps" in dd_text or f"{cell_num} exact unique apps" in dd_text
            await page.click("#hm-dd-close")

            # Verify sticky corner header & first-column labels stay fully opaque on crosshair hover when scrolled
            await page.evaluate("""() => {
                const wrap = document.querySelector("#heatmap-table")?.closest(".table-wrap.grid-scroll");
                if (wrap) wrap.scrollTop = 60;
            }""")
            await page.locator("#heatmap-table tbody tr").nth(1).locator("td").first.hover()
            hm_hover_bg = await page.evaluate("""() => {
                const th0 = document.querySelector("#heatmap-table thead th[data-col-idx='0']");
                const td0 = document.querySelector("#heatmap-table tbody tr.row-hover td:first-child");
                return {
                    th0HasColHover: !!th0?.classList.contains("col-hover"),
                    th0Bg: th0 ? getComputedStyle(th0).backgroundColor : "",
                    td0Bg: td0 ? getComputedStyle(td0).backgroundColor : "",
                };
            }""")
            assert hm_hover_bg["th0HasColHover"], f"Expected th[data-col-idx='0'] to gain col-hover: {hm_hover_bg}"
            assert hm_hover_bg["th0Bg"].startswith("rgb("), f"Sticky corner header hover bg must be opaque, got {hm_hover_bg['th0Bg']}"
            assert hm_hover_bg["td0Bg"].startswith("rgb("), f"Sticky row label hover bg must be opaque, got {hm_hover_bg['td0Bg']}"
            await page.evaluate("""() => {
                const wrap = document.querySelector("#heatmap-table")?.closest(".table-wrap.grid-scroll");
                if (wrap) wrap.scrollTop = 0;
            }""")
            await page.mouse.move(0, 0)

            await page.screenshot(path=str(AUDITS_DIR / "ui_02_heatmap.png"), full_page=False)

            await page.click("#heatmap-table thead th.col-pinnable[data-pin-vid='epic']")
            pinned_th_bg = await page.evaluate(
                "() => getComputedStyle(document.querySelector(\"#heatmap-table thead th.is-pinned-col\")).backgroundColor"
            )
            assert pinned_th_bg.startswith("rgb("), f"Pinned sticky header bg must be opaque, got {pinned_th_bg}"
            await page.click("#heatmap-table thead th.col-pinnable[data-pin-vid='athenahealth']")
            await page.click("#heatmap-table thead th.col-pinnable[data-pin-vid='healthie']")
            await page.click("#heatmap-compare-bar [data-compare-toggle]")
            await page.wait_for_timeout(120)
            assert await page.locator("#heatmap-table thead th.hm-vcol").count() == 3

            # 3. Verify View 3: Cross-EHR Overlap (inherits 3-vendor Compare mode, sorted by most apps -> pairwise handoff to App Explorer)
            await page.click("#tab-overlap")
            await page.wait_for_selector("#overlap-table tbody tr")
            assert await page.locator("#overlap-table tbody tr").count() == 3
            ov_first_vid = await page.locator("#overlap-table thead th.col-pinnable").first.get_attribute("data-pin-vid")
            assert ov_first_vid == "epic", f"Expected epic leftmost in Cross-EHR Overlap, got {ov_first_vid}"
            pair_cell = page.locator("td.overlap-pair[data-va='epic'][data-vb='athenahealth']")
            pair_num = int((await pair_cell.inner_text()).strip())
            await pair_cell.click()
            await page.wait_for_selector("#view-app-explorer:not([hidden])")
            await page.wait_for_selector("#overlap-active-filter:not([hidden])")
            banner_text = await page.locator("#overlap-active-filter").inner_text()
            assert f"{pair_num}" in banner_text
            await page.locator("#explorer-tbody tr").first.click()
            assert await page.locator("#app-modal-backdrop").is_visible()
            await page.click("#modal-close")

            # 4. Verify View 6: App Explorer (multi-select AND/OR, search, zero h-scroll)
            await page.click("#clear-pair-btn")
            await page.wait_for_timeout(120)
            no_hscroll_explorer = await page.evaluate("""() => {
                const wrap = document.querySelector("[data-grid-enhanced='explorer']");
                return wrap.scrollWidth <= wrap.clientWidth + 2;
            }""")
            assert no_hscroll_explorer, "App Explorer table should fit desktop width without horizontal scrollbar"
            await page.screenshot(path=str(AUDITS_DIR / "ui_06_app_explorer.png"), full_page=False)

            await page.click("#ehr-filter-toggle-btn")
            await page.wait_for_selector("#explorer-ehr-tags-bar:not([hidden])")
            assert await page.locator("#explorer-ehr-tag-pills .ehr-tag-btn").count() == 36
            await page.click(".ehr-tag-btn[data-ehr-tag='epic']")
            await page.click(".ehr-tag-btn[data-ehr-tag='healthie']")
            await page.wait_for_timeout(100)
            and_lbl = await page.locator("#explorer-count-label").inner_text()
            await page.click("#ehr-match-any")
            await page.wait_for_timeout(100)
            or_lbl = await page.locator("#explorer-count-label").inner_text()
            assert and_lbl != or_lbl
            assert await page.locator("#explorer-table thead th.th-sortable").count() == 6, "All 6 App Explorer columns should be sortable"
            await page.click("#explorer-table thead th[data-exp-sort='name_asc'] .th-sort-btn")
            assert await page.locator("#explorer-table thead th[data-exp-sort='name_asc']").get_attribute("aria-sort") == "ascending"
            await page.click("#explorer-table thead th[data-exp-sort='name_asc'] .th-sort-btn")
            assert await page.locator("#explorer-table thead th[data-exp-sort='name_asc']").get_attribute("aria-sort") == "descending"
            await page.click("#filter-reset")

            # 5. Verify View 4: API & Route Explorer (Compare mode persists -> reset -> 2-Axis Workflow Matrix, Head-to-Head Diff, Unit-Typed Route Browser)
            await page.click("#tab-api-explorer")
            await page.wait_for_selector("#wf-matrix-table tbody tr")
            assert await page.locator("#wf-matrix-table thead th.col-pinnable").count() == 3, "Compare mode should persist into Workflow Matrix"
            await page.click("#wf-compare-bar [data-compare-reset]")
            assert await page.locator("#wf-matrix-table thead th.col-pinnable").count() == 35
            assert await page.locator("#wf-matrix-table tbody tr").count() == 12
            assert await page.locator("#wf-matrix-table .tier-access-tag").count() >= 50, "Expected 2-axis PUB/PART tags in workflow matrix"
            wf_cell_display = await page.evaluate("() => getComputedStyle(document.querySelector('#wf-matrix-table td.wf-cell')).display")
            assert wf_cell_display == "table-cell", f"Expected td.wf-cell display=table-cell, got {wf_cell_display}"
            await page.locator(".wf-cell[data-wf='webhooks_events'][data-vid='healthie']").click()
            assert await page.locator("#wf-cell-inspector").is_visible()
            assert "2-Axis Classification" in await page.locator("#wf-cell-inspector").inner_text()
            await page.click("#subtab-gap-diff")
            await page.wait_for_selector("#subpanel-gap_diff:not([hidden])")
            assert await page.locator("#gap-diff-tbody tr").count() == 12
            await page.click("#subtab-route-browser")
            await page.wait_for_selector("#subpanel-route_browser:not([hidden])")
            assert await page.locator("#spec-transparency-ticker").is_visible()
            assert await page.locator("#route-browser-tbody tr").count() >= 50
            await page.select_option("#route-vendor-select", "charmhealth")
            await page.wait_for_timeout(100)
            assert "20 MCP R/W tools" in await page.locator("#route-browser-meta").inner_text()
            await page.select_option("#route-vendor-select", "__all__")
            await page.fill("#route-search", "appointment")
            await page.wait_for_timeout(120)
            assert await page.locator("#route-browser-tbody tr").count() >= 20
            await page.fill("#route-search", "")
            await page.click("#route-mode-fhir")
            await page.wait_for_timeout(120)
            assert await page.locator("#route-browser-tbody tr").count() >= 20
            await page.screenshot(path=str(AUDITS_DIR / "ui_05_api_explorer.png"), full_page=False)

            # 6. Verify Dark Basalt Theme Toggle + Screenshot
            await page.click("#tab-scorecard")
            toggle_before = (await page.locator("#theme-toggle-label").inner_text()).strip()
            assert toggle_before == "Dark Basalt", f"Expected 'Dark Basalt' label in light mode, got '{toggle_before}'"
            await page.click("#theme-toggle-btn")
            theme = await page.evaluate("() => document.documentElement.getAttribute('data-theme')")
            assert theme == "dark", f"Expected dark theme after toggle, got {theme}"
            toggle_after = (await page.locator("#theme-toggle-label").inner_text()).strip()
            assert toggle_after == "Sunlit Limestone", f"Expected 'Sunlit Limestone' label in dark mode, got '{toggle_after}'"
            await page.wait_for_timeout(180)
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_scorecard_dark.png"), full_page=False)
            await page.click("#wf-col-info-btn")
            await page.wait_for_timeout(120)
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_wf_rubric_dark.png"), full_page=False)
            await page.keyboard.press("Escape")
            assert not await page.locator("#wf-rubric-panel").is_visible(), "Escape should close workflow popover"
            await page.wait_for_timeout(120)

            await page.locator("#scorecard-tbody tr[data-vendor='epic']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            await page.wait_for_timeout(150)
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_ehr_dossier_dark.png"), full_page=False)
            await page.click("#ehr-back-to-directory")
            await page.wait_for_selector("#view-scorecard:not([hidden])")
            await page.locator("#scorecard-tbody tr[data-vendor='altera']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            await page.wait_for_timeout(150)
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_ehr_dossier_altera_dark.png"), full_page=True)
            await page.click("#ehr-back-to-directory")
            await page.wait_for_selector("#view-scorecard:not([hidden])")

            # 7. Verify About, Methodology (with relocated Friction/Canary/Depth rubrics), and Correct the Record Modals
            await page.click("#about-trigger-btn")
            assert await page.locator("#about-modal-backdrop").is_visible()
            about_text = await page.locator("#about-modal-backdrop .about-modal").inner_text()
            for token in ("Spelunking", "Muhammad Chebli", "x.com/muhammadc", "CC BY 4.0", "Google Antigravity"):
                assert token in about_text
            await page.click("#about-close-btn")

            await page.click("#methodology-trigger-btn")
            await page.wait_for_selector("#methodology-modal-backdrop:not([hidden])")
            meth_text = await page.locator("#methodology-modal-backdrop").inner_text()
            assert "How This Survey Works" in meth_text and "Marketplace listings ≠ live production footprint" in meth_text
            assert "Commercial friction" in meth_text and "Integration depth" in meth_text
            assert "Primary URLs audited" in meth_text and "Multi-EHR canaries merged" in meth_text
            meth_gh_href = await page.locator("#methodology-modal-backdrop a.meth-gh-primary").get_attribute("href")
            assert meth_gh_href and "METHODOLOGY.md" in meth_gh_href, f"Expected GitHub METHODOLOGY.md link, got {meth_gh_href}"
            await page.click("#methodology-close-btn")

            await page.locator("#scorecard-tbody tr[data-vendor='elation']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            await page.click("#ehr-correct-btn")
            await page.wait_for_selector("#correction-modal-backdrop:not([hidden])")
            assert await page.locator("#corr-vendor").input_value() == "elation"
            await page.fill("#corr-proposed", "Update Elation Partner Hub link.")
            await page.evaluate("() => { window.__origOpen = window.open; window.open = (u) => { window.__openedCorrUrl = u; return null; }; }")
            await page.click("#corr-submit-github-btn")
            opened_url = await page.evaluate("() => { const u = window.__openedCorrUrl; window.open = window.__origOpen; return u; }")
            assert opened_url and "template=correct-the-record.yml" in opened_url and "Elation+Health" in opened_url
            await page.click("#correction-close-btn")
            await page.click("#ehr-back-to-directory")
            await page.wait_for_selector("#view-scorecard:not([hidden])")

            # 8. Verify URL Deep Links (including legacy #api-matrix alias) & Static Shareable /ehr/<id>/ Pages + OG Social Metadata
            deep_page = await browser.new_page(viewport={"width": 1280, "height": 840})
            deep_page.on("pageerror", lambda e: errors.append(f"deep pageerror: {e}"))
            deep_page.on("console", lambda m: errors.append(f"deep console.{m.type}: {m.text}") if m.type == "error" else None)
            await deep_page.goto(f"{url}#api-matrix", wait_until="networkidle", timeout=20000)
            assert await deep_page.locator("#view-scorecard").is_visible(), "Legacy #api-matrix hash should alias to EHR Directory"
            await deep_page.goto(f"{url}?theme=dark&about=1#api-explorer", wait_until="networkidle", timeout=20000)
            assert await deep_page.evaluate("() => document.documentElement.getAttribute('data-theme')") == "dark"
            assert await deep_page.locator("#about-modal-backdrop").is_visible()
            assert await deep_page.locator("#view-api-explorer").is_visible()
            await deep_page.goto(f"{url}?theme=light&correct=elation#scorecard", wait_until="networkidle", timeout=20000)
            assert await deep_page.evaluate("() => document.documentElement.getAttribute('data-theme')") == "light"
            assert await deep_page.locator("#correction-modal-backdrop").is_visible()
            assert await deep_page.locator("#corr-vendor").input_value() == "elation"

            # Direct visit to static shareable /ehr/epic/ page
            await deep_page.goto(f"http://127.0.0.1:{port}/ehr/epic/", wait_until="networkidle", timeout=20000)
            await deep_page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            og_title = await deep_page.locator('meta[property="og:title"]').get_attribute("content")
            og_image = await deep_page.locator('meta[property="og:image"]').get_attribute("content")
            assert og_title and "Epic" in og_title, f"Expected Epic og:title, got {og_title}"
            assert og_image and "/og/epic.png" in og_image, f"Expected /og/epic.png og:image, got {og_image}"
            assert "Epic" in await deep_page.locator("#view-ehr-dossier h2").inner_text()
            await deep_page.click("#ehr-back-to-directory")
            await deep_page.wait_for_selector("#view-scorecard:not([hidden])")
            assert await deep_page.locator("#scorecard-tbody tr[data-vendor]").count() == 35
            await deep_page.close()

            # 9. Mobile Viewport Audit (390x844 iPhone): zero horizontal overflow across all 5 views + EHR dossier page
            await page.set_viewport_size({"width": 390, "height": 844})
            await page.click("#theme-toggle-btn")  # back to light mode
            await page.wait_for_timeout(180)

            async def assert_no_mobile_overflow(label: str) -> None:
                ov = await page.evaluate("() => ({sw: document.documentElement.scrollWidth, iw: window.innerWidth})")
                assert ov["sw"] <= ov["iw"] + 1, f"Mobile horizontal overflow on {label}: scrollWidth={ov['sw']} > innerWidth={ov['iw']}"

            for tab_id, shot in (
                ("#tab-scorecard", "ui_mobile_01_scorecard.png"),
                ("#tab-heatmap", "ui_mobile_02_heatmap.png"),
                ("#tab-overlap", "ui_mobile_03_overlap.png"),
                ("#tab-api-explorer", "ui_mobile_05_api_explorer.png"),
                ("#tab-app-explorer", "ui_mobile_06_app_explorer.png"),
            ):
                await page.click(tab_id)
                await page.wait_for_timeout(180)
                await assert_no_mobile_overflow(tab_id)
                if shot:
                    await page.screenshot(path=str(AUDITS_DIR / shot), full_page=False)

            # Mobile EHR dossier page & compare modal check
            await page.click("#tab-scorecard")
            await page.wait_for_timeout(120)
            await page.locator("#scorecard-tbody tr[data-vendor='epic']").click()
            await page.wait_for_selector("#view-ehr-dossier:not([hidden])")
            await page.wait_for_timeout(180)
            await assert_no_mobile_overflow("mobile-ehr-dossier")
            await page.screenshot(path=str(AUDITS_DIR / "ui_mobile_ehr_dossier.png"), full_page=False)
            await page.click("#ehr-back-to-directory")
            await page.wait_for_selector("#view-scorecard:not([hidden])")
            await page.locator("input.compare-row-cb[data-compare-vid='epic']").click()
            await page.locator("input.compare-row-cb[data-compare-vid='medplum']").click()
            assert await page.locator("#scorecard-compare-bar").is_visible(), "Mobile compare bar should be visible"
            await page.click("#compare-open-modal-btn")
            assert await page.locator("#compare-modal-backdrop").is_visible(), "Mobile compare modal should open"
            await assert_no_mobile_overflow("mobile-compare-modal")
            await page.click("#compare-close-btn")
            await page.click("#compare-clear-btn")

            # Mobile global search dropdown: unobstructed above sticky tab-bar and within viewport
            await page.fill("#global-search", "care")
            assert await page.locator("#global-search-results").is_visible(), "Mobile global search dropdown should appear"
            await assert_no_mobile_overflow("mobile-global-search-dropdown")
            gs_mobile = await page.evaluate("""() => {
                const dd = document.getElementById("global-search-results");
                const item = dd ? dd.querySelector(".gs-item") : null;
                if (!dd || !item) return null;
                const dRect = dd.getBoundingClientRect();
                const iRect = item.getBoundingClientRect();
                const hit = document.elementFromPoint(iRect.left + iRect.width / 2, iRect.top + iRect.height / 2);
                return {
                    left: dRect.left,
                    right: dRect.right,
                    vw: window.innerWidth,
                    itemHitInsideDd: !!(hit && dd.contains(hit)),
                };
            }""")
            assert gs_mobile and gs_mobile["left"] >= 0 and gs_mobile["right"] <= gs_mobile["vw"] + 1, f"Mobile search dropdown out of viewport: {gs_mobile}"
            assert gs_mobile["itemHitInsideDd"], f"Mobile search dropdown should stack above sticky tab bar: {gs_mobile}"
            await page.keyboard.press("Escape")
            await page.fill("#global-search", "")

            await browser.close()

        assert not errors, f"Browser console/page errors detected: {errors}"
        print("[UI-VERIFY] ALL 6 VIEWS (35 EHRs) + KPI STRIP + CAPABILITY MATRIX + GLOBAL SEARCH + LIGHT/DARK + MOBILE PASSED!")
        print(f"[UI-VERIFY] Screenshots saved in {AUDITS_DIR}")
    finally:
        httpd.shutdown()


def test_webapp_ui() -> None:
    """Pytest entrypoint executing the full Playwright desktop & mobile UI audit."""
    asyncio.run(verify_ui())


if __name__ == "__main__":
    asyncio.run(verify_ui())
