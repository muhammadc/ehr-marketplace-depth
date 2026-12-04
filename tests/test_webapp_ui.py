"""Playwright UI verification & screenshot capture for EHR API Marketplace Spelunking."""
from __future__ import annotations

import asyncio
import http.server
import socketserver
import threading
from pathlib import Path

from playwright.async_api import async_playwright

from pipeline.common import AUDITS_DIR, ROOT_DIR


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

            # 1. Verify View 1: Key Field Findings + Scorecard split layout, right-side vendor panel immediately visible, collapsible columns
            ff_cards = await page.locator("#field-findings-grid .finding-card").count()
            assert ff_cards == 6, f"Expected 6 Key Field Findings cards, got {ff_cards}"
            ff_text = await page.locator("#field-findings-grid").inner_text()
            assert "undefined" not in ff_text.lower() and "nan" not in ff_text.lower(), f"Invalid text in findings: {ff_text}"
            assert "12 / 35" in ff_text and "59.2%" in ff_text and "26 / 35" in ff_text and "DeepScribe" in ff_text, f"Missing expected metrics in findings: {ff_text}"
            assert "vanity inflation" not in ff_text.lower() and "charge posting" not in ff_text.lower() and "post-acute interop chasm" not in ff_text.lower(), f"Dropped findings still present: {ff_text}"
            sc_rows = await page.locator("#scorecard-tbody tr").count()
            assert sc_rows == 35, f"Expected 35 vendor rows in scorecard, got {sc_rows}"
            assert await page.locator("#vendor-detail-drawer").is_visible(), "Right-hand vendor survey panel should be visible immediately"
            # Click second row (eClinicalWorks) and confirm side panel updates
            await page.locator("#scorecard-tbody tr").nth(1).click()
            panel_title = await page.locator("#vendor-detail-drawer .side-panel-title").inner_text()
            assert panel_title.strip(), "Vendor side panel title empty"
            # Verify audit-meta is in footer (not header)
            assert await page.locator("footer #footer-audit-meta").count() == 1, "Audit metadata should be in footer"
            assert await page.locator("header .audit-meta").count() == 0, "Audit metadata should not be in header"
            assert await page.locator("header #header-about-btn").count() == 0, "[about] should be at bottom, not header"
            # Verify Epic ranks #1 after stripping PCC Network Partners & deduplicating tiles, and check PCC Inflation Audit
            first_vendor = await page.locator("#scorecard-tbody tr").first.get_attribute("data-vendor")
            assert first_vendor == "epic", f"Expected epic #1 after deduplication & PCC cleanup, got {first_vendor}"
            await page.locator("#scorecard-tbody tr[data-vendor='pointclickcare']").click()
            pcc_drawer = await page.locator("#vendor-detail-drawer").inner_text()
            assert "inflation & overcounting audit" in pcc_drawer.lower() and "778" in pcc_drawer, (
                f"Expected PCC Inflation Audit with 778 network nodes in drawer: {pcc_drawer[:300]}"
            )
            await page.locator("#scorecard-tbody tr[data-vendor='epic']").click()
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_scorecard.png"), full_page=False)
            # Test column expand toggle
            await page.click("#scorecard-cols-toggle")
            is_compact = await page.evaluate("() => document.getElementById('scorecard-table').classList.contains('is-compact')")
            assert not is_compact, "Expand Columns button should remove is-compact"
            await page.click("#scorecard-cols-toggle")

            # 2. Verify View 2: Unified Category Heatmap + exact 1:1 inline coordinate drill-down (athenahealth + Epic multi-SKU dedup)
            await page.click("#tab-heatmap")
            await page.wait_for_selector("#heatmap-table tbody tr")
            hm_rows = await page.locator("#heatmap-table tbody tr").count()
            assert hm_rows == 14, f"Expected 14 category rows in heatmap, got {hm_rows}"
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
            await page.screenshot(path=str(AUDITS_DIR / "ui_02_heatmap.png"), full_page=False)

            # 3. Verify View 3: Pairwise Overlap Matrix exact coordinate click -> seamless handoff to View 6 App Explorer + modal
            await page.click("#tab-overlap")
            await page.wait_for_selector("#overlap-table tbody tr")
            ov_rows = await page.locator("#overlap-table tbody tr").count()
            assert ov_rows == 35, f"Expected 35x35 overlap matrix rows, got {ov_rows}"
            pair_cell = page.locator("td.overlap-pair[data-va='epic'][data-vb='athenahealth']")
            pair_num = int((await pair_cell.inner_text()).strip())
            await pair_cell.click()
            await page.wait_for_selector("#view-app-explorer:not([hidden])")
            await page.wait_for_selector("#overlap-active-filter:not([hidden])")
            banner_text = await page.locator("#overlap-active-filter").inner_text()
            assert f"{pair_num}" in banner_text, f"Overlap coordinate filter mismatch: expected {pair_num} in '{banner_text}'"
            assert await page.locator("#back-to-overlap-btn").is_visible(), "Back to Overlap Matrix handoff button missing"
            await page.locator("#explorer-tbody tr").first.click()
            assert await page.locator("#app-modal-backdrop").is_visible(), "Provenance modal did not open"
            await page.screenshot(path=str(AUDITS_DIR / "ui_03_overlap_modal.png"), full_page=False)
            await page.click("#modal-close")

            # 3b. Verify View 6: Dedicated App Explorer (35 EHR tag pills, multi-select AND/OR, search, zero horizontal scroll)
            await page.click("#clear-pair-btn")
            await page.wait_for_timeout(120)
            assert not await page.locator("#overlap-active-filter").is_visible(), "Overlap banner should hide after Clear Filter"
            assert not await page.locator("#ehr-tag-mode-wrap").is_visible(), "Clear Tags bar should hide when no EHR tags selected"
            tag_pills = await page.locator("#explorer-ehr-tag-pills .ehr-tag-btn").count()
            assert tag_pills == 36, f"Expected 36 EHR tag buttons (All + 35 EHRs), got {tag_pills}"
            no_hscroll_explorer = await page.evaluate("""() => {
                const wrap = document.querySelector("[data-grid-enhanced='explorer']");
                return wrap.scrollWidth <= wrap.clientWidth + 2;
            }""")
            assert no_hscroll_explorer, "App Explorer table should fit desktop width without horizontal scrollbar"
            await page.screenshot(path=str(AUDITS_DIR / "ui_06_app_explorer.png"), full_page=False)
            # Multi-select EHR tags: Epic + Healthie (AND vs OR)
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
            assert "DeepScribe" in ds_text, f"Expected DeepScribe in App Explorer search results, got: {ds_text[:120]}"
            await page.click("#filter-reset")

            # 4. Verify View 4: Compact 6-Column API Matrix + Sticky Right-Hand API & Commercial Dossier + Collapsible Friction Rubric
            await page.click("#tab-api-matrix")
            await page.wait_for_selector("#api-matrix-tbody tr")
            api_rows = await page.locator("#api-matrix-tbody tr").count()
            assert api_rows == 35, f"Expected 35 vendor rows in API matrix, got {api_rows}"
            assert await page.locator("#api-detail-drawer").is_visible(), "Right-hand API & Commercial Dossier should be visible"
            await page.locator("#api-matrix-tbody tr[data-vendor='canvas_medical']").click()
            api_drawer_text = await page.locator("#api-detail-drawer").inner_text()
            assert "Canvas Medical" in api_drawer_text and "§ 170.404" in api_drawer_text, f"API drawer did not update: {api_drawer_text[:200]}"
            assert not await page.locator(".friction-legend").is_visible(), "Friction rubric should start collapsed by default"
            await page.click("[data-toggle-target='friction-rubric-bar']")
            assert await page.locator(".friction-legend").is_visible(), "Friction rubric did not expand on toggle click"
            await page.click("[data-toggle-target='friction-rubric-bar']")
            await page.screenshot(path=str(AUDITS_DIR / "ui_04_api_matrix.png"), full_page=False)

            # 5. Verify View 5: API & Route Explorer (Transparency Ticker + 3-Sub-Tab Switcher)
            await page.click("#tab-api-explorer")
            await page.wait_for_selector("#wf-matrix-table tbody tr")
            assert await page.locator("#spec-transparency-ticker").is_visible(), "Compact transparency ticker should be visible"
            # Expand Spec Transparency Breakdown and verify 4 cards
            await page.click("[data-toggle-target='spec-transparency-strip']")
            assert await page.locator("#spec-transparency-strip").is_visible(), "Spec transparency breakdown did not expand"
            transp_cards = await page.locator("#spec-transparency-strip .transp-card").count()
            assert transp_cards == 4, f"Expected 4 spec transparency cards, got {transp_cards}"
            await page.click("[data-toggle-target='spec-transparency-strip']")
            # Default sub-tab: Workflow Matrix
            wf_rows = await page.locator("#wf-matrix-table tbody tr").count()
            assert wf_rows == 12, f"Expected 12 workflow rows in 25-EHR matrix, got {wf_rows}"
            await page.locator(".wf-cell[data-wf='webhooks_events'][data-vid='healthie']").click()
            assert await page.locator("#wf-cell-inspector").is_visible(), "Workflow cell inspector did not open"
            await page.screenshot(path=str(AUDITS_DIR / "ui_07_api_explorer.png"), full_page=False)
            # Sub-tab 2: Head-to-Head Diff
            await page.click("#subtab-gap-diff")
            await page.wait_for_selector("#subpanel-gap_diff:not([hidden])")
            diff_rows = await page.locator("#gap-diff-tbody tr").count()
            assert diff_rows == 12, f"Expected 12 workflow rows in Gap Diff, got {diff_rows}"
            # Sub-tab 3: Route Browser (Proprietary search + Live FHIR R4)
            await page.click("#subtab-route-browser")
            await page.wait_for_selector("#subpanel-route_browser:not([hidden])")
            prop_rows = await page.locator("#route-browser-tbody tr").count()
            assert prop_rows >= 50, f"Expected >=50 proprietary routes displayed globally, got {prop_rows}"
            await page.fill("#route-search", "appointment")
            await page.wait_for_timeout(150)
            appt_rows = await page.locator("#route-browser-tbody tr").count()
            assert appt_rows >= 20, f"Expected >=20 proprietary appointment routes across open-spec EHRs, got {appt_rows}"
            await page.fill("#route-search", "")
            await page.click("#route-mode-fhir")
            await page.wait_for_timeout(150)
            fhir_rows = await page.locator("#route-browser-tbody tr").count()
            assert fhir_rows >= 20, f"Expected >=20 live Epic FHIR routes, got {fhir_rows}"
            # Switch back to default Workflow Matrix subtab
            await page.click("#subtab-wf-matrix")

            # 6. Verify Dark Mode toggle on Scorecard (dark basalt banner vs sunlit limestone banner)
            await page.click("#theme-toggle-btn")
            theme = await page.evaluate("() => document.documentElement.getAttribute('data-theme')")
            assert theme == "dark", f"Expected dark theme after toggle, got {theme}"
            await page.click("#tab-scorecard")
            await page.wait_for_timeout(200)
            await page.screenshot(path=str(AUDITS_DIR / "ui_05_dark_mode.png"), full_page=False)

            # 7. Verify [about] Modal (Author/X, GitHub, CC BY 4.0, Google Antigravity, Spelunking title)
            await page.click("#about-trigger-btn")
            assert await page.locator("#about-modal-backdrop").is_visible(), "About modal did not open"
            about_text = await page.locator("#about-modal-backdrop .about-modal").inner_text()
            for token in ("Spelunking", "Muhammad Chebli", "x.com/muhammadc", "CC BY 4.0", "Google Antigravity"):
                assert token in about_text, f"Missing expected token in About modal: {token}"
            await page.screenshot(path=str(AUDITS_DIR / "ui_06_about_modal.png"), full_page=False)
            await page.click("#about-close-btn")
            assert not await page.locator("#about-modal-backdrop").is_visible(), "About modal did not close"

            # 8. Verify Robust Grid Controls: Compact Hero, Non-CAPS headers, Frozen Sticky Headers, Synced Top Scrollbar, Direct Click-to-Pin Compare 1–5 EHRs
            await page.click("#tab-heatmap")
            await page.wait_for_selector("#heatmap-table thead th.hm-vcol")
            is_compact_hero = await page.evaluate("() => document.getElementById('hero-band').classList.contains('is-compact-hero')")
            assert is_compact_hero, "Hero band should collapse to is-compact-hero on analytical tabs (Views 2–5)"
            assert await page.locator("#heatmap-table .hm-cat-desc").count() == 0, "Heatmap rows should be compact single-line without inline descriptions"
            hdr_style = await page.evaluate("""() => {
                const th = document.querySelector('#heatmap-table thead th.hm-vcol');
                const cs = getComputedStyle(th);
                return { textTransform: cs.textTransform, position: cs.position, top: cs.top };
            }""")
            assert hdr_style["textTransform"] != "uppercase", f"Headers should not be ALL CAPS: {hdr_style}"
            assert hdr_style["position"] == "sticky" and hdr_style["top"] == "0px", f"Header not sticky at top: {hdr_style}"

            # Test sleek top range slider sync + confirm no Freeze Headers button or repeating +Pin buttons exist
            assert await page.locator(".grid-freeze-btn").count() == 0, "Freeze Headers button should be removed"
            assert await page.locator(".col-pin-btn").count() == 0, "Repeating +Pin buttons should be replaced by direct clickable headers"
            scroll_sync = await page.evaluate("""() => {
                const wrap = document.querySelector("[data-grid-enhanced='heatmap']");
                const slider = wrap.parentElement.querySelector('.grid-top-slider');
                slider.value = '220';
                slider.dispatchEvent(new Event('input'));
                return { sliderVal: Number(slider.value), wrapLeft: wrap.scrollLeft };
            }""")
            assert scroll_sync["wrapLeft"] > 0, f"Top range slider did not sync to table-wrap: {scroll_sync}"

            # Test Amazon-style Compare 1–5 EHRs: directly click 3 EHR column headers to pin & toggle Compare Selected
            await page.click("#heatmap-table thead th.col-pinnable[data-pin-vid='epic']")
            await page.click("#heatmap-table thead th.col-pinnable[data-pin-vid='athenahealth']")
            await page.click("#heatmap-table thead th.col-pinnable[data-pin-vid='healthie']")
            await page.click("#heatmap-compare-bar [data-compare-toggle]")
            await page.wait_for_timeout(150)
            hm_cols = await page.locator("#heatmap-table thead th.hm-vcol").count()
            assert hm_cols == 3, f"Expected 3 EHR columns in Compare Mode on Heatmap, got {hm_cols}"
            # Top slider bar should auto-hide when 3 columns fit cleanly without horizontal overflow
            top_bar_hidden = await page.evaluate("""() => {
                const wrap = document.querySelector("[data-grid-enhanced='heatmap']");
                return wrap.parentElement.querySelector('.grid-top-bar').hidden;
            }""")
            assert top_bar_hidden, "Top slider bar should auto-hide when table fits horizontally"
            await page.screenshot(path=str(AUDITS_DIR / "ui_08_compare_mode.png"), full_page=False)

            # Verify Compare Mode persists across Overlap (3x3), API Matrix (3 rows), and Workflow Matrix (3 cols)
            await page.click("#tab-overlap")
            ov_cmp_rows = await page.locator("#overlap-table tbody tr").count()
            assert ov_cmp_rows == 3, f"Expected 3x3 Overlap sub-matrix in Compare Mode, got {ov_cmp_rows}"
            await page.click("#tab-api-matrix")
            api_cmp_rows = await page.locator("#api-matrix-tbody tr").count()
            assert api_cmp_rows == 3, f"Expected 3 rows in API Matrix in Compare Mode, got {api_cmp_rows}"
            await page.click("#tab-api-explorer")
            wf_cmp_cols = await page.locator("#wf-matrix-table thead th.hm-vcol").count()
            assert wf_cmp_cols == 3, f"Expected 3 columns in Workflow Matrix in Compare Mode, got {wf_cmp_cols}"

            # Reset to Show All 35
            await page.click("#wf-compare-bar [data-compare-reset]")
            wf_all_cols = await page.locator("#wf-matrix-table thead th.hm-vcol").count()
            assert wf_all_cols == 35, f"Expected 35 columns after Show All 35 reset, got {wf_all_cols}"

            # Verify Modern API-First preset includes Medplum and excludes athenahealth
            await page.click("#wf-compare-bar [data-compare-preset='modern']")
            modern_cols = await page.locator("#wf-matrix-table thead th.hm-vcol").evaluate_all("els => els.map(e => e.dataset.pinVid)")
            assert set(modern_cols) == {"healthie", "canvas_medical", "medplum", "elation", "drchrono"}, (
                f"Unexpected Modern API-First preset vendors: {modern_cols}"
            )
            await page.click("#wf-compare-bar [data-compare-reset]")

            # 9. Verify clickable footer Methodology & Provenance modal
            await page.click("#methodology-trigger-btn")
            await page.wait_for_selector("#methodology-modal-backdrop:not([hidden])")
            meth_text = await page.locator("#methodology-modal-backdrop").inner_text()
            assert "PMC8510286" in meth_text and "Google Gemini Neon 4 High" in meth_text, (
                f"Methodology modal missing expected citation or build tag: {meth_text[:200]}"
            )
            assert "Marketplace listings ≠ live production footprint" in meth_text, (
                "Methodology modal missing JAMIA footprint caveat"
            )
            assert "Data does not include:" in meth_text and "1 Billion Mirth Connect message exchanges / day*" in meth_text, (
                "Methodology modal missing exclusions section"
            )
            assert "*I work at NextGen Healthcare and we build Mirth Connect." in meth_text, (
                "Methodology modal missing NextGen Healthcare / Mirth Connect footnote"
            )
            await page.screenshot(path=str(AUDITS_DIR / "ui_09_methodology_modal.png"), full_page=False)
            await page.click("#methodology-close-btn")
            assert not await page.locator("#methodology-modal-backdrop").is_visible(), "Methodology modal did not close"

            # 9b. Verify "Correct the Record" flow (Footer, Vendor Survey Dossier, Element-level trigger & GitHub Issue URL)
            await page.click("#correct-record-footer-btn")
            await page.wait_for_selector("#correction-modal-backdrop:not([hidden])")
            assert await page.locator("#corr-vendor").input_value() == "__general__", "Footer trigger should default to General/Cohort-wide"
            await page.click("#correction-close-btn")
            assert not await page.locator("#correction-modal-backdrop").is_visible(), "Correction modal did not close"

            await page.click("#tab-scorecard")
            await page.locator("#scorecard-tbody tr[data-vendor='elation']").click()
            await page.wait_for_timeout(120)
            await page.click("#vendor-detail-drawer [data-corr-el='coverage_gates']")
            await page.wait_for_selector("#correction-modal-backdrop:not([hidden])")
            assert await page.locator("#corr-vendor").input_value() == "elation", "Dossier element trigger should pre-select Elation"
            assert await page.locator("#corr-element").input_value() == "coverage_gates", "Element trigger should pre-select coverage_gates"
            snap_txt = await page.locator("#corr-current-snapshot").inner_text()
            assert "complete_public" in snap_txt and "41" in snap_txt, f"Expected live Elation snapshot, got: {snap_txt}"

            await page.fill("#corr-proposed", "Update Elation Partner Hub note with new partner portal link.")
            await page.fill("#corr-source-url", "https://partners.elationhealth.com/")
            await page.evaluate("() => { window.__origOpen = window.open; window.open = (u) => { window.__openedCorrUrl = u; return null; }; }")
            await page.click("#corr-submit-github-btn")
            opened_url = await page.evaluate("() => { const u = window.__openedCorrUrl; window.open = window.__origOpen; return u; }")
            assert opened_url and "github.com/muhammadc/ehr-marketplace-depth/issues/new?" in opened_url, f"Invalid GitHub URL: {opened_url}"
            assert "template=correct-the-record.yml" in opened_url and "correct-the-record" in opened_url and "Elation+Health" in opened_url, (
                f"GitHub URL missing pre-filled YAML form fields: {opened_url}"
            )
            await page.screenshot(path=str(AUDITS_DIR / "ui_10_correct_record_modal.png"), full_page=False)
            await page.click("#correction-close-btn")

            # 10. Mobile Viewport Audit (390x844 iPhone): zero page-level horizontal overflow across all 6 views + modals
            await page.set_viewport_size({"width": 390, "height": 844})
            await page.click("#theme-toggle-btn")  # switch back to light mode for clean mobile screenshots
            await page.wait_for_timeout(180)

            async def assert_no_mobile_overflow(label: str) -> None:
                ov = await page.evaluate("() => ({sw: document.documentElement.scrollWidth, iw: window.innerWidth})")
                assert ov["sw"] <= ov["iw"] + 1, f"Mobile horizontal overflow on {label}: scrollWidth={ov['sw']} > innerWidth={ov['iw']}"

            for tab_id, shot in (
                ("#tab-scorecard", "ui_mobile_01_scorecard.png"),
                ("#tab-heatmap", "ui_mobile_02_heatmap.png"),
                ("#tab-overlap", None),
                ("#tab-api-matrix", None),
                ("#tab-api-explorer", "ui_mobile_03_api_explorer.png"),
                ("#tab-app-explorer", "ui_mobile_04_app_explorer.png"),
            ):
                await page.click(tab_id)
                await page.wait_for_timeout(200)
                await assert_no_mobile_overflow(tab_id)
                if shot:
                    await page.screenshot(path=str(AUDITS_DIR / shot), full_page=False)

            await page.click("#methodology-trigger-btn")
            await page.wait_for_selector("#methodology-modal-backdrop:not([hidden])")
            await assert_no_mobile_overflow("methodology-modal")
            await page.screenshot(path=str(AUDITS_DIR / "ui_mobile_05_methodology.png"), full_page=False)
            await page.click("#methodology-close-btn")

            await page.click("#correct-record-footer-btn")
            await page.wait_for_selector("#correction-modal-backdrop:not([hidden])")
            await assert_no_mobile_overflow("correction-modal")
            await page.screenshot(path=str(AUDITS_DIR / "ui_mobile_06_correct_record.png"), full_page=False)
            await page.click("#correction-close-btn")

            await browser.close()

        assert not errors, f"Browser console/page errors detected: {errors}"
        print("[UI-VERIFY] ALL 6 VIEWS (35 EHRs) + DESKTOP & MOBILE (390x844) + MODALS PASSED!")
        print(f"[UI-VERIFY] Screenshots saved in {AUDITS_DIR}")
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    asyncio.run(verify_ui())
