"""End-to-end reproducible orchestrator for the EHR API Marketplace Depth pipeline."""
from __future__ import annotations

import asyncio
import subprocess
import sys

from pipeline.build_warehouse import build_warehouse
from pipeline.capture_regulatory import main as run_regulatory
from pipeline.discover_and_capture import run_capture
from pipeline.export_webapp_data import export_dataset
from pipeline.liveness_audit import run_liveness_audit


def main() -> None:
    print("=== Step 1: Regulatory Baseline (Lantern, CHPL g(10), Live FHIR /metadata & SMART) ===")
    run_regulatory()

    print("\n=== Step 2: 9-Vendor Marketplace Capture (API-First + Blind-Spot Manifest) ===")
    asyncio.run(run_capture())

    print("\n=== Step 3: Async External URL Liveness & Redirect Audit ===")
    asyncio.run(run_liveness_audit())

    print("\n=== Step 4: DuckDB Warehouse, Entity Resolution & Depth Rubric ===")
    build_warehouse()

    print("\n=== Step 5: Phase 3 Automated Verification Suite (pytest) ===")
    res = subprocess.run([sys.executable, "-m", "pytest", "-v", "tests/test_verification_suite.py"], check=False)
    if res.returncode != 0:
        raise SystemExit(res.returncode)

    print("\n=== Step 6: Export Verified Dataset for Web Application ===")
    export_dataset()
    print("\nALL PHASES COMPLETE AND VERIFIED.")


if __name__ == "__main__":
    main()
