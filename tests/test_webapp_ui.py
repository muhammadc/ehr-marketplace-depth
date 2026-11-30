"""Playwright UI verification & screenshot capture for the Phase 4 comparison web app."""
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

            # 1. Verify View 1: Scorecard has all 20 vendors & drawer opens on click
            sc_rows = await page.locator("#scorecard-tbody tr").count()
            assert sc_rows == 20, f"Expected 20 vendor rows in scorecard, got {sc_rows}"
            await page.locator("#scorecard-tbody tr").first.click()
            assert await page.locator("#vendor-detail-drawer").is_visible(), "Vendor provenance drawer did not open"
            await page.screenshot(path=str(AUDITS_DIR / "ui_01_scorecard.png"), full_page=False)

            # 2. Verify View 2: Unified Category Heatmap (14 categories x 20 vendors)
            await page.click("#tab-heatmap")
            await page.wait_for_selector("#heatmap-table tbody tr")
            hm_rows = await page.locator("#heatmap-table tbody tr").count()
            assert hm_rows == 14, f"Expected 14 category rows in heatmap, got {hm_rows}"
            await page.screenshot(path=str(AUDITS_DIR / "ui_02_heatmap.png"), full_page=False)

            # 3. Verify View 3: Overlap & Explorer + Search + Modal drill-down
            await page.click("#tab-overlap")
            await page.wait_for_selector("#overlap-table tbody tr")
            ov_rows = await page.locator("#overlap-table tbody tr").count()
            assert ov_rows == 20, f"Expected 20x20 overlap matrix rows, got {ov_rows}"
            await page.fill("#filter-search", "Luma")
            await page.wait_for_timeout(300)
            exp_rows = await page.locator("#explorer-tbody tr").count()
            assert exp_rows >= 1, "Expected Luma Health in canonical app explorer"
            await page.locator("#explorer-tbody tr").first.click()
            assert await page.locator("#app-modal-backdrop").is_visible(), "Provenance modal did not open"
            await page.screenshot(path=str(AUDITS_DIR / "ui_03_overlap_modal.png"), full_page=False)
            await page.click("#modal-close")

            # 4. Verify View 4: API Surface & Commercial Friction Matrix + Friction Rubric
            await page.click("#tab-api-matrix")
            await page.wait_for_selector("#api-matrix-tbody tr")
            api_rows = await page.locator("#api-matrix-tbody tr").count()
            assert api_rows == 20, f"Expected 20 vendor rows in API matrix, got {api_rows}"
            assert await page.locator(".friction-legend").is_visible(), "Commercial Friction rubric bar not visible"
            await page.screenshot(path=str(AUDITS_DIR / "ui_04_api_matrix.png"), full_page=False)

            # 5. Verify Dark Mode toggle + Dark Mode Heatmap contrast
            await page.click("#theme-toggle-btn")
            theme = await page.evaluate("() => document.documentElement.getAttribute('data-theme')")
            assert theme == "dark", f"Expected dark theme after toggle, got {theme}"
            await page.click("#tab-heatmap")
            await page.wait_for_timeout(200)
            await page.screenshot(path=str(AUDITS_DIR / "ui_05_dark_mode.png"), full_page=False)

            # 6. Verify [about] Modal (Author/X, GitHub, CC BY 4.0, Google Antigravity)
            await page.click("#about-trigger-btn")
            assert await page.locator("#about-modal-backdrop").is_visible(), "About modal did not open"
            about_text = await page.locator(".about-modal").inner_text()
            for token in ("Muhammad C", "x.com/muhammadc", "CC BY 4.0", "Google Antigravity"):
                assert token in about_text, f"Missing expected token in About modal: {token}"
            await page.screenshot(path=str(AUDITS_DIR / "ui_06_about_modal.png"), full_page=False)
            await page.click("#about-close-btn")
            assert not await page.locator("#about-modal-backdrop").is_visible(), "About modal did not close"

            await browser.close()

        assert not errors, f"Browser console/page errors detected: {errors}"
        print("[UI-VERIFY] ALL 4 VIEWS + DARK MODE + FRICTION RUBRIC + ABOUT MODAL PASSED WITH ZERO ERRORS!")
        print(f"[UI-VERIFY] Screenshots saved in {AUDITS_DIR}")
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    asyncio.run(verify_ui())
