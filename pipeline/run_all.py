"""End-to-end reproducible orchestrator for the 35-vendor EHR API & Capability Survey pipeline."""
from __future__ import annotations

import asyncio
import subprocess
import sys

from pipeline.build_warehouse import build_warehouse
from pipeline.capture_proprietary_specs import run_capture as run_proprietary_specs
from pipeline.capture_regulatory import main as run_regulatory
from pipeline.discover_and_capture import run_capture as run_marketplace_capture
from pipeline.enrich_domains import run_enrichment
from pipeline.build_ehr_pages import build_ehr_pages
from pipeline.export_webapp_data import export_dataset
from pipeline.liveness_audit import run_liveness_audit
from pipeline.verify_vendor_portals import run_vendor_portal_verification


def main() -> None:
    print("=== Step 1: Regulatory Baseline (CHPL g(10), Lantern, Full SBUL, Dual Live FHIR & SMART) ===")
    run_regulatory()

    print("\n=== Step 2: 35-Vendor Marketplace Capture (Tiers 1-4 + Anti-Bot Snapshot Provenance) ===")
    asyncio.run(run_marketplace_capture())

    print("\n=== Step 3: Primary-Source API & MCP Spec Harvester (Unit-Typed Routes) ===")
    run_proprietary_specs()

    print("\n=== Step 4: 35-Vendor Portal, Registration URL, §170.404 & Claim Citation Verifier ===")
    asyncio.run(run_vendor_portal_verification())

    print("\n=== Step 5: Async External App URL Liveness & Redirect Audit ===")
    asyncio.run(run_liveness_audit())

    print("\n=== Step 6: DuckDB Normalized Warehouse, Entity Resolution & Capability Rubric ===")
    build_warehouse()

    print("\n=== Step 7: Verified Public-Search Domain Supplementation & ID Re-Linking ===")
    asyncio.run(run_enrichment())

    print("\n=== Step 8: Export Verified Equal-Footing Dataset for Web Application ===")
    export_dataset()

    print("\n=== Step 9: Build 35 Static Per-EHR Dossier Pages & 1200x630 OG Preview Cards ===")
    build_ehr_pages()

    print("\n=== Step 10: Automated Verification Suite (pytest) ===")
    res = subprocess.run([sys.executable, "-m", "pytest", "-v", "tests/test_verification_suite.py"], check=False)
    if res.returncode != 0:
        raise SystemExit(res.returncode)

    print("\nALL 10 PIPELINE STAGES COMPLETE AND VERIFIED ACROSS ALL 35 EHR ECOSYSTEMS.")


if __name__ == "__main__":
    main()
