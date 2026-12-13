"""Playwright UI verification & screenshot capture for EHR API Marketplace Spelunking."""
from __future__ import annotations

import asyncio
import http.server
import socketserver
import threading
from pathlib import Path

from playwright.async_api import async_playwright

ROOT_DIR = Path(__file__).resolve().parent.parent
AUDITS_DIR = ROOT_DIR / "data" / "audits"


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

            # 1. Verify View 1: Calm masthead, 4 top-level tabs, Find your EHR, Scorecard above the fold, Unified Dossier, collapsed-below Key Findings
            tab_count = await page.locator(".tab-btn").count()
            assert tab_count == 4, f"Expected 4 top-level tabs, got {tab_count}"
            assert await page.locator("#kpi-strip").count() == 0, "Old crowded header KPI ticker should be removed"

            # Verify Scorecard row 1 is visible above the fold on 1440x960
            first_row_box = await page.locator("#scorecard-tbody tr").first.bounding_box()
            assert first_row_box and first_row_box["y"] < 460, f"First scorecard row should be well above the fold, got y={first_row_box}"

            # Screenshot Page 1 default light mode at scroll top
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_scorecard.png"), full_page=False)

            # Verify Key Findings starts collapsed below the scorecard and expands cleanly
            assert await page.locator("#field-findings-band.is-collapsed").count() == 1, "Key findings should start collapsed by default"
            assert not await page.locator("#field-findings-grid").is_visible(), "Key findings grid should be hidden while collapsed"
            await page.click("#findings-toggle-btn")
            assert await page.locator("#field-findings-grid").is_visible(), "Key findings grid should expand on click"
            ff_cards = await page.locator("#field-findings-grid .finding-card").count()
            assert ff_cards == 6, f"Expected 6 Key findings cards, got {ff_cards}"
            ff_text = await page.locator("#field-findings-grid").inner_text()
            assert "undefined" not in ff_text.lower() and "nan" not in ff_text.lower(), f"Invalid text in findings: {ff_text}"
            assert "12 / 35" in ff_text and "59.2%" in ff_text and "26 / 35" in ff_text and "DeepScribe" in ff_text, f"Missing expected metrics: {ff_text}"
            await page.click("#findings-toggle-btn")  # collapse again
            await page.evaluate("() => window.scrollTo(0, 0)")

            # Verify 35 vendor rows & Epic #1
            sc_rows = await page.locator("#scorecard-tbody tr").count()
            assert sc_rows == 35, f"Expected 35 vendor rows in scorecard, got {sc_rows}"
            first_vendor = await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor")
            assert first_vendor == "epic", f"Expected epic #1, got {first_vendor}"
            assert await page.locator("#vendor-detail-drawer").is_visible(), "Unified EHR dossier should be visible immediately"

            # Verify "Find your EHR" instant search auto-selects matching EHR and updates Unified Dossier
            await page.fill("#scorecard-search", "Elation")
            assert await page.locator("#scorecard-tbody tr[data-vendor]").count() == 1, "Search for 'Elation' should filter to 1 row"
            el_title = await page.locator("#vendor-detail-drawer .side-panel-title").inner_text()
            assert "Elation" in el_title, f"Dossier should auto-select Elation on search, got: {el_title}"
            # Switch Unified Dossier to API & Fees tab
            await page.click("#vendor-detail-drawer [data-dossier-tab='api']")
            api_tab_txt = await page.locator("#vendor-detail-drawer").inner_text()
            assert "§ 170.404" in api_tab_txt and "FHIR" in api_tab_txt, f"Dossier API & Fees tab missing content: {api_tab_txt[:220]}"
            await page.click("#vendor-detail-drawer [data-dossier-tab='marketplace']")
            await page.fill("#scorecard-search", "")

            # Verify care-setting segment filter chips
            await page.click("#scorecard-segments .seg-chip[data-segment='modern']")
            modern_rows = await page.locator("#scorecard-tbody tr[data-vendor]").count()
            assert modern_rows == 4, f"Expected 4 Modern API EHRs, got {modern_rows}"
            await page.click("#scorecard-segments .seg-chip[data-segment='all']")

            # Verify PCC Inflation Audit in dossier & footer audit-meta
            assert await page.locator("footer #footer-audit-meta").count() == 1, "Audit metadata should be in footer"
            assert await page.locator("header .audit-meta").count() == 0, "Audit metadata should not be in header"
            await page.locator("#scorecard-tbody tr[data-vendor='pointclickcare']").click()
            pcc_drawer = await page.locator("#vendor-detail-drawer").inner_text()
            assert "inflation & overcounting audit" in pcc_drawer.lower() and "778" in pcc_drawer, (
                f"Expected PCC Inflation Audit with 778 network nodes: {pcc_drawer[:300]}"
            )
            await page.locator("#scorecard-tbody tr[data-vendor='epic']").click()

            # Test column expand toggle
            await page.click("#scorecard-cols-toggle")
            is_compact = await page.evaluate("() => document.getElementById('scorecard-table').classList.contains('is-compact')")
            assert not is_compact, "Expand columns button should remove is-compact"
            await page.click("#scorecard-cols-toggle")

            # 2. Verify View 2: Unified Ecosystem page (Category Heatmap + Cross-EHR Overlap stacked with one shared Compare bar)
            await page.click("#tab-ecosystem")
            await page.wait_for_selector("#heatmap-table tbody tr")
            await page.wait_for_selector("#overlap-table tbody tr")
            is_compact_hero = await page.evaluate("() => document.getElementById('hero-band').classList.contains('is-compact-hero')")
            assert is_compact_hero, "Hero band should collapse to is-compact-hero on secondary tabs"

            hm_rows = await page.locator("#heatmap-table tbody tr").count()
            assert hm_rows == 14, f"Expected 14 category rows in heatmap, got {hm_rows}"
            ov_rows = await page.locator("#overlap-table tbody tr").count()
            assert ov_rows == 35, f"Expected 35x35 overlap matrix rows on same Ecosystem page, got {ov_rows}"

            # Heatmap exact 1:1 inline coordinate drill-down
            for vid_chk, cat_chk in (("athenahealth", "patient_engagement_intake"), ("epic", "revenue_cycle_billing")):
                cell = page.locator(f".hm-cell[data-vendor='{vid_chk}'][data-cat='{cat_chk}']")
                cell_num = int((await cell.inner_text()).strip())
                assert cell_num > 0, f"Expected >0 for {vid_chk} x {cat_chk}, got {cell_num}"
                await cell.click()
                await page.wait_for_selector("#heatmap-drilldown:not([hidden])")
                dd_text = await page.locator("#heatmap-drilldown").inner_text()
                assert f"{cell_num:,} exact unique apps" in dd_text or f"{cell_num} exact unique apps" in dd_text, (
                    f"Heatmap drill-down count mismatch for {vid_chk}x{cat_chk} cell {cell_num}: {dd_text[:200]}"
                )
            await page.click("#hm-dd-close")
            await page.screenshot(path=str(AUDITS_DIR / "ui_02_ecosystem.png"), full_page=False)

            # Verify sticky headers, synced top range slider, and shared Compare 1-5 EHRs updating BOTH Heatmap & Overlap at once
            hdr_style = await page.evaluate("""() => {
                const th = document.querySelector('#heatmap-table thead th.hm-vcol');
                const cs = getComputedStyle(th);
                return { textTransform: cs.textTransform, position: cs.position, top: cs.top };
            }""")
            assert hdr_style["textTransform"] != "uppercase", f"Headers should not be ALL CAPS: {hdr_style}"
            assert hdr_style["position"] == "sticky" and hdr_style["top"] == "0px", f"Header not sticky: {hdr_style}"

            scroll_sync = await page.evaluate("""() => {
                const wrap = document.querySelector("[data-grid-enhanced='heatmap']");
                const slider = wrap.parentElement.querySelector('.grid-top-slider');
                slider.value = '220';
                slider.dispatchEvent(new Event('input'));
                return { sliderVal: Number(slider.value), wrapLeft: wrap.scrollLeft };
            }""")
            assert scroll_sync["wrapLeft"] > 0, f"Top range slider did not sync to table-wrap: {scroll_sync}"

            await page.click("#heatmap-table thead th.col-pinnable[data-pin-vid='epic']")
            await page.click("#heatmap-table thead th.col-pinnable[data-pin-vid='athenahealth']")
            await page.click("#heatmap-table thead th.col-pinnable[data-pin-vid='healthie']")
            await page.click("#ecosystem-compare-bar [data-compare-toggle]")
            await page.wait_for_timeout(150)
            assert await page.locator("#heatmap-table thead th.hm-vcol").count() == 3, "Heatmap should shrink to 3 EHRs"
            assert await page.locator("#overlap-table tbody tr").count() == 3, "Overlap matrix on same page should shrink to 3x3 simultaneously"
            top_bar_hidden = await page.evaluate("""() => {
                const wrap = document.querySelector("[data-grid-enhanced='heatmap']");
                return wrap.parentElement.querySelector('.grid-top-bar').hidden;
            }""")
            assert top_bar_hidden, "Top slider bar should auto-hide when 3 columns fit horizontally"
            await page.screenshot(path=str(AUDITS_DIR / "ui_08_compare_mode.png"), full_page=False)

            # Pairwise overlap click -> seamless handoff to App Explorer + Back to Ecosystem
            pair_cell = page.locator("td.overlap-pair[data-va='epic'][data-vb='athenahealth']")
            pair_num = int((await pair_cell.inner_text()).strip())
            await pair_cell.click()
            await page.wait_for_selector("#view-app-explorer:not([hidden])")
            await page.wait_for_selector("#overlap-active-filter:not([hidden])")
            banner_text = await page.locator("#overlap-active-filter").inner_text()
            assert f"{pair_num}" in banner_text, f"Overlap coordinate filter mismatch: expected {pair_num} in '{banner_text}'"
            assert await page.locator("#back-to-overlap-btn").is_visible(), "Back to Ecosystem button missing"
            await page.locator("#explorer-tbody tr").first.click()
            assert await page.locator("#app-modal-backdrop").is_visible(), "Provenance modal did not open"
            await page.click("#modal-close")

            # 3. Verify View 4: Streamlined App Explorer (collapsible EHR drawer, inline summary line, multi-select AND/OR, search, zero h-scroll)
            await page.click("#clear-pair-btn")
            await page.wait_for_timeout(120)
            assert not await page.locator("#overlap-active-filter").is_visible(), "Overlap banner should hide after Clear"
            assert not await page.locator("#explorer-ehr-tags-bar").is_visible(), "EHR tag drawer should collapse after Clear"
            no_hscroll_explorer = await page.evaluate("""() => {
                const wrap = document.querySelector("[data-grid-enhanced='explorer']");
                return wrap.scrollWidth <= wrap.clientWidth + 2;
            }""")
            assert no_hscroll_explorer, "App Explorer table should fit desktop width without horizontal scrollbar"
            await page.screenshot(path=str(AUDITS_DIR / "ui_04_app_explorer.png"), full_page=False)

            await page.click("#ehr-filter-toggle-btn")
            await page.wait_for_selector("#explorer-ehr-tags-bar:not([hidden])")
            tag_pills = await page.locator("#explorer-ehr-tag-pills .ehr-tag-btn").count()
            assert tag_pills == 36, f"Expected 36 EHR tag buttons (All + 35 EHRs), got {tag_pills}"
            await page.click(".ehr-tag-btn[data-ehr-tag='epic']")
            await page.click(".ehr-tag-btn[data-ehr-tag='healthie']")
            await page.wait_for_timeout(120)
            and_lbl = await page.locator("#explorer-count-label").inner_text()
            await page.click("#ehr-match-any")
            await page.wait_for_timeout(120)
            or_lbl = await page.locator("#explorer-count-label").inner_text()
            assert and_lbl != or_lbl, f"Expected AND vs OR counts to differ: AND='{and_lbl}', OR='{or_lbl}'"
            await page.click("#filter-reset")
            await page.fill("#filter-search", "DeepScribe")
            await page.wait_for_timeout(120)
            ds_text = await page.locator("#explorer-tbody").inner_text()
            assert "DeepScribe" in ds_text, f"Expected DeepScribe in search results, got: {ds_text[:120]}"
            await page.click("#filter-reset")

            # 4. Verify View 3: Unified APIs & Routes (4 sub-tabs: API & Friction, Workflow Matrix, Head-to-Head Diff, Route Browser)
            await page.click("#tab-api-routes")
            await page.wait_for_selector("#api-matrix-tbody tr")
            # Compare mode persisted from Ecosystem -> 3 rows here
            assert await page.locator("#api-matrix-tbody tr").count() == 3, "Compare mode should persist into API & Friction"
            await page.click("#api-compare-bar [data-compare-reset]")
            assert await page.locator("#api-matrix-tbody tr").count() == 35, "Expected 35 vendor rows after reset"
            assert await page.locator("#api-detail-drawer").is_visible(), "Right-hand API & Commercial dossier should be visible"
            await page.locator("#api-matrix-tbody tr[data-vendor='canvas_medical']").click()
            api_drawer_text = await page.locator("#api-detail-drawer").inner_text()
            assert "Canvas Medical" in api_drawer_text and "§ 170.404" in api_drawer_text, f"API drawer did not update: {api_drawer_text[:200]}"
            # Test unified Rubric & key toggle
            assert not await page.locator("#api-key-bar").is_visible(), "API Rubric & key should start collapsed"
            await page.click("[data-toggle-target='api-key-bar']")
            assert await page.locator("#api-key-bar").is_visible(), "API Rubric & key should open on toggle"
            await page.click("[data-toggle-target='api-key-bar']")
            await page.screenshot(path=str(AUDITS_DIR / "ui_03_api_routes.png"), full_page=False)

            # Sub-tab 2: Workflow Matrix + Modern API-First preset
            await page.click("#subtab-wf-matrix")
            await page.wait_for_selector("#wf-matrix-table tbody tr")
            assert await page.locator("#wf-matrix-table tbody tr").count() == 12, "Expected 12 workflow rows"
            await page.locator(".wf-cell[data-wf='webhooks_events'][data-vid='healthie']").click()
            assert await page.locator("#wf-cell-inspector").is_visible(), "Workflow cell inspector did not open"
            await page.click("#wf-compare-bar [data-compare-preset='modern']")
            modern_cols = await page.locator("#wf-matrix-table thead th.hm-vcol").evaluate_all("els => els.map(e => e.dataset.pinVid)")
            assert set(modern_cols) == {"healthie", "canvas_medical", "medplum", "elation", "drchrono"}, f"Unexpected preset: {modern_cols}"
            await page.click("#wf-compare-bar [data-compare-reset]")

            # Sub-tab 3: Head-to-Head Diff
            await page.click("#subtab-gap-diff")
            await page.wait_for_selector("#subpanel-gap_diff:not([hidden])")
            assert await page.locator("#gap-diff-tbody tr").count() == 12, "Expected 12 workflow rows in Gap Diff"

            # Sub-tab 4: Route Browser + Spec transparency breakdown
            await page.click("#subtab-route-browser")
            await page.wait_for_selector("#subpanel-route_browser:not([hidden])")
            assert await page.locator("#spec-transparency-ticker").is_visible(), "Transparency ticker should be visible in Route Browser"
            await page.click("[data-toggle-target='spec-transparency-strip']")
            assert await page.locator("#spec-transparency-strip .transp-card").count() == 4, "Expected 4 spec transparency cards"
            await page.click("[data-toggle-target='spec-transparency-strip']")
            assert await page.locator("#route-browser-tbody tr").count() >= 50, "Expected >=50 proprietary routes"
            await page.fill("#route-search", "appointment")
            await page.wait_for_timeout(150)
            assert await page.locator("#route-browser-tbody tr").count() >= 20, "Expected >=20 appointment routes"
            await page.fill("#route-search", "")
            await page.click("#route-mode-fhir")
            await page.wait_for_timeout(150)
            assert await page.locator("#route-browser-tbody tr").count() >= 20, "Expected >=20 live FHIR routes"
            await page.click("#subtab-api-friction")

            # 5. Verify Dark Mode on Page 1 Scorecard
            await page.click("#theme-toggle-btn")
            theme = await page.evaluate("() => document.documentElement.getAttribute('data-theme')")
            assert theme == "dark", f"Expected dark theme after toggle, got {theme}"
            await page.click("#tab-scorecard")
            await page.wait_for_timeout(200)
            await page.screenshot(path=str(AUDITS_DIR / "ui_05_dark_mode.png"), full_page=False)

            # 6. Verify About, Methodology, and Correct the Record Modals
            await page.click("#about-trigger-btn")
            assert await page.locator("#about-modal-backdrop").is_visible(), "About modal did not open"
            about_text = await page.locator("#about-modal-backdrop .about-modal").inner_text()
            for token in ("Spelunking", "Muhammad Chebli", "x.com/muhammadc", "CC BY 4.0", "Google Antigravity"):
                assert token in about_text, f"Missing token in About modal: {token}"
            await page.click("#about-close-btn")

            await page.click("#methodology-trigger-btn")
            await page.wait_for_selector("#methodology-modal-backdrop:not([hidden])")
            meth_text = await page.locator("#methodology-modal-backdrop").inner_text()
            assert "PMC8510286" in meth_text and "Marketplace listings ≠ live production footprint" in meth_text
            await page.click("#methodology-close-btn")

            await page.locator("#scorecard-tbody tr[data-vendor='elation']").click()
            await page.wait_for_timeout(100)
            await page.click("#vendor-detail-drawer [data-corr-el='coverage_gates']")
            await page.wait_for_selector("#correction-modal-backdrop:not([hidden])")
            assert await page.locator("#corr-vendor").input_value() == "elation"
            await page.fill("#corr-proposed", "Update Elation Partner Hub link.")
            await page.evaluate("() => { window.__origOpen = window.open; window.open = (u) => { window.__openedCorrUrl = u; return null; }; }")
            await page.click("#corr-submit-github-btn")
            opened_url = await page.evaluate("() => { const u = window.__openedCorrUrl; window.open = window.__origOpen; return u; }")
            assert opened_url and "template=correct-the-record.yml" in opened_url and "Elation+Health" in opened_url
            await page.click("#correction-close-btn")

            # 7. Mobile Viewport Audit (390x844 iPhone): zero horizontal overflow across all 4 views + modals
            await page.set_viewport_size({"width": 390, "height": 844})
            await page.click("#theme-toggle-btn")  # back to light mode
            await page.wait_for_timeout(180)

            async def assert_no_mobile_overflow(label: str) -> None:
                ov = await page.evaluate("() => ({sw: document.documentElement.scrollWidth, iw: window.innerWidth})")
                assert ov["sw"] <= ov["iw"] + 1, f"Mobile horizontal overflow on {label}: scrollWidth={ov['sw']} > innerWidth={ov['iw']}"

            for tab_id, shot in (
                ("#tab-scorecard", "ui_mobile_01_scorecard.png"),
                ("#tab-ecosystem", "ui_mobile_02_ecosystem.png"),
                ("#tab-api-routes", "ui_mobile_03_api_routes.png"),
                ("#tab-app-explorer", "ui_mobile_04_app_explorer.png"),
            ):
                await page.click(tab_id)
                await page.wait_for_timeout(200)
                await assert_no_mobile_overflow(tab_id)
                if shot:
                    await page.screenshot(path=str(AUDITS_DIR / shot), full_page=False)

            await browser.close()

        assert not errors, f"Browser console/page errors detected: {errors}"
        print("[UI-VERIFY] ALL 4 VIEWS (35 EHRs) + FIND YOUR EHR + DESKTOP & MOBILE (390x844) + MODALS PASSED!")
        print(f"[UI-VERIFY] Screenshots saved in {AUDITS_DIR}")
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    asyncio.run(verify_ui())
