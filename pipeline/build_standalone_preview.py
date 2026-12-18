"""Bundle web/index.html + modular web/css/*.css + ES modules (web/js/**) + data/dataset.json into a self-contained HTML artifact."""
from __future__ import annotations

import re
import sys
from pathlib import Path

from pipeline.common import ROOT_DIR

LINK_CSS_RE = re.compile(r'<link\s+rel="stylesheet"\s+href="(css/[^"]+\.css)"\s*/?>')
MODULE_SCRIPT_RE = re.compile(r'<script\s+type="module"\s+src="(js/[^"]+\.js)"></script>')
IMPORT_STMT_RE = re.compile(
    r'^\s*import\s+(?:[\s\S]*?\s+from\s+)?["\'](\.[^"\']+)["\'];?\s*$',
    re.MULTILINE,
)
EXPORT_PREFIX_RE = re.compile(r"^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)", re.MULTILINE)


def _bundle_es_modules(entry_path: Path, web_dir: Path) -> str:
    """Resolve relative ES module imports in topological order and emit a single IIFE script."""
    ordered: list[Path] = []
    visiting: set[Path] = set()
    visited: set[Path] = set()

    def visit(mod_path: Path) -> None:
        resolved = mod_path.resolve()
        if resolved in visited:
            return
        if resolved in visiting:
            raise RuntimeError(f"Circular ES module import detected involving {resolved}")
        visiting.add(resolved)
        src = resolved.read_text(encoding="utf-8")
        for match in IMPORT_STMT_RE.finditer(src):
            rel = match.group(1)
            dep = (resolved.parent / rel).resolve()
            if not dep.exists():
                raise FileNotFoundError(f"Imported module not found: {rel} (from {resolved})")
            visit(dep)
        visiting.remove(resolved)
        visited.add(resolved)
        ordered.append(resolved)

    visit(entry_path)

    chunks: list[str] = ["(() => {", '  "use strict";']
    for mod in ordered:
        rel_label = mod.relative_to(web_dir.resolve()).as_posix()
        src = mod.read_text(encoding="utf-8")
        stripped = IMPORT_STMT_RE.sub("", src)
        stripped = EXPORT_PREFIX_RE.sub("", stripped)
        chunks.append(f"\n  /* ===== {rel_label} ===== */\n{stripped.strip()}\n")
    chunks.append("})();")
    return "\n".join(chunks)


def build_standalone(out_path: Path) -> None:
    web_dir = ROOT_DIR / "web"
    html = (web_dir / "index.html").read_text(encoding="utf-8")
    dataset_json = (web_dir / "data" / "dataset.json").read_text(encoding="utf-8")
    # Escape closing script tags inside embedded JSON safely
    safe_json = dataset_json.replace("</script>", "<\\/script>").replace("</SCRIPT>", "<\\/SCRIPT>")

    # 1. Inline all linked local CSS layers in declared cascade order
    css_links = LINK_CSS_RE.findall(html)
    if not css_links:
        raise RuntimeError("No local css/*.css <link> tags found in web/index.html")
    css_parts = []
    for href in css_links:
        css_file = web_dir / href
        css_parts.append(f"/* ===== {href} ===== */\n{css_file.read_text(encoding='utf-8').strip()}")
    merged_css = "\n\n".join(css_parts)

    first_replaced = False

    def _replace_css(match: re.Match[str]) -> str:
        nonlocal first_replaced
        if not first_replaced:
            first_replaced = True
            return f"<style>\n{merged_css}\n</style>"
        return ""

    bundled = LINK_CSS_RE.sub(_replace_css, html)

    # 2. Bundle the ES module graph starting from the declared entry script
    entry_match = MODULE_SCRIPT_RE.search(bundled)
    if not entry_match:
        raise RuntimeError('No <script type="module" src="js/..."> entry found in web/index.html')
    entry_rel = entry_match.group(1)
    merged_js = _bundle_es_modules(web_dir / entry_rel, web_dir)
    # Escape any accidental </script> literals inside JS template strings
    safe_js = merged_js.replace("</script>", "<\\/script>").replace("</SCRIPT>", "<\\/SCRIPT>")

    bundled = MODULE_SCRIPT_RE.sub(
        lambda _: f"<script>window.__EMBEDDED_DATASET__ = {safe_json};</script>\n<script>\n{safe_js}\n</script>",
        bundled,
        count=1,
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(bundled, encoding="utf-8")
    print(
        f"[BUNDLE] Wrote standalone preview HTML: {out_path} ({out_path.stat().st_size / 1024:.1f} KB, "
        f"{len(css_links)} CSS layers + modular JS bundled)"
    )


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT_DIR / "web" / "standalone.html"
    build_standalone(target)
