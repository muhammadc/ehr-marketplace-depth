"""Bundle web/index.html + styles.css + app.js + data/dataset.json into a self-contained HTML artifact."""
from __future__ import annotations

import sys
from pathlib import Path

from pipeline.common import ROOT_DIR


def build_standalone(out_path: Path) -> None:
    web_dir = ROOT_DIR / "web"
    html = (web_dir / "index.html").read_text(encoding="utf-8")
    css = (web_dir / "styles.css").read_text(encoding="utf-8")
    js = (web_dir / "app.js").read_text(encoding="utf-8")
    dataset_json = (web_dir / "data" / "dataset.json").read_text(encoding="utf-8")
    # Escape closing script tags inside embedded JSON safely
    safe_json = dataset_json.replace("</script>", "<\\/script>").replace("</SCRIPT>", "<\\/SCRIPT>")

    bundled = html.replace(
        '<link rel="stylesheet" href="styles.css" />',
        f"<style>\n{css}\n</style>",
    ).replace(
        '<script src="app.js"></script>',
        f"<script>window.__EMBEDDED_DATASET__ = {safe_json};</script>\n<script>\n{js}\n</script>",
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(bundled, encoding="utf-8")
    print(f"[BUNDLE] Wrote standalone preview HTML: {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT_DIR / "web" / "standalone.html"
    build_standalone(target)
