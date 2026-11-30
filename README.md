# EHR API Marketplace Depth — 20-Vendor Primary-Source Comparison

A verifiable, primary-source pipeline and comparison web application measuring real EHR API ecosystem depth across a 20-vendor US EHR cohort spanning acute hospitals (**Epic, Oracle Health (Cerner), MEDITECH, Altera Digital Health, TruBridge**), ambulatory & specialty (**athenahealth, eClinicalWorks, NextGen Healthcare, Veradigm, Greenway Health, AdvancedMD, ModMed, Elation Health, DrChrono, Tebra, CompuGroup Medical US**), and behavioral health / post-acute care (**PointClickCare, MatrixCare, Netsmart, WellSky**).

**Live site:** [muhammadc.github.io/ehr-marketplace-depth](https://muhammadc.github.io/ehr-marketplace-depth/)

Made by **Muhammad C** ([x.com/muhammadc](https://x.com/muhammadc)) with **Google Antigravity**.

## Design Principles

1. **Primary sources over marketing tiles:** Captures backing marketplace JSON/OCI/Coveo/GraphQL/Impartner/Salesforce Aura APIs (with immutable raw archives + SHA-256 hashes), ASTP/ONC CHPL § 170.315(g)(10) certified modules, ASTP/ONC Lantern production FHIR endpoints, live FHIR R4 `/metadata` CapabilityStatements, and `/.well-known/smart-configuration` payloads.
2. **Noise separation & explicit blind spots:** Separates non-API consulting, hardware, and legacy listings (`T0`) from software integrations and never silently displays `0` for gated or bot-challenged catalogs (`complete_public`, `partial_gated`, `gated_unavailable`).
3. **Cross-EHR entity resolution:** Resolves canonical app entities across all 20 marketplaces using post-redirect root domains, version-controlled manual adjudications (`config/entity_adjudication.json`), normalized names, and RapidFuzz blocked clustering.
4. **Evidence-backed Integration Depth Rubric:** Every observation carries an explicit tier (`T3` Embedded Workflow, `T2` Bidirectional/Write API, `T1` Read-Only FHIR/Exchange, `U` Undisclosed API Scope, `T0` Non-API/Service Noise) plus the exact source evidence justifying it.
5. **External verification harness:** Automated `pytest` + SQL checks enforce completeness reconciliation (`unique_retrieved_count == portal_reported_total`), a 25-app multi-EHR canary test suite, regulatory triangulation against CHPL/Lantern, referential invariants, and a 50-record stratified audit sample CSV.

## Repository Structure

```text
ehr-marketplace-depth/
├── config/
│   ├── vendors.json              # 20-vendor US EHR cohort, CHPL/Lantern names & §170.404 disclosures
│   ├── taxonomy.json             # Unified 14-domain Healthcare IT functional taxonomy
│   ├── canary_apps.json          # 25 independently documented multi-EHR canary apps
│   └── entity_adjudication.json  # Manual alias & non-merge guardrails
├── pipeline/
│   ├── common.py                 # Immutable SHA-256 artifact archiving & normalizers
│   ├── capture_regulatory.py     # Phase 1.3: CHPL g(10), Lantern, live FHIR /metadata & SMART
│   ├── discover_and_capture.py   # Phase 1.1–1.2: 20-vendor API-first capture & blind-spot manifest
│   ├── capture_extended.py       # Tier 1 & Tier 2 EHR marketplace capturers (11 additional vendors)
│   ├── liveness_audit.py         # Phase 2.4: Async HTTP liveness & redirect audit
│   ├── build_warehouse.py        # Phase 2.1–2.3: 7-table DuckDB warehouse & audit CSV
│   ├── export_webapp_data.py     # Exports verified JSON dataset for the frontend
│   └── run_all.py                # End-to-end reproducible orchestrator
├── tests/
│   └── test_verification_suite.py # Phase 3 automated verification harness
├── data/
│   ├── raw/                      # Immutable raw payloads + .meta.json SHA-256 sidecars
│   ├── db/ehr_marketplaces.duckdb # Normalized 7-table DuckDB warehouse
│   └── audits/                   # crawl_manifest.json, canary_audit_report.json, triangulation_report.json, stratified_audit_sample_50.csv
├── web/                          # Phase 4 comparison web application (4 views, light/dark mode, [about])
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── data/dataset.json
└── LICENSE                       # Creative Commons Attribution 4.0 International (CC BY 4.0)
```

## Running the Pipeline & Verification Suite

```bash
# Run full end-to-end capture, liveness audit, DuckDB build, pytest verification, and web export
PYTHONPATH=. .venv/bin/python -m pipeline.run_all

# Run only the Phase 3 verification suite against the DuckDB warehouse
PYTHONPATH=. .venv/bin/pytest -v tests/test_verification_suite.py

# Serve the Phase 4 comparison web app locally
python3 -m http.server 8765 --directory web
```

### Shareable URL Parameters
- `#scorecard`, `#heatmap`, `#overlap`, `#api-matrix` — deep-link directly to any analytical view
- `?theme=dark` or `?theme=light` — force dark or light theme
- `?about=1` (add `&prompt=1` to expand the prompt history drawer) — open the `[about]` modal

## License

This project and dataset are licensed under the [Creative Commons Attribution 4.0 International License (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/) — see [LICENSE](LICENSE) for details. You are free to share and adapt the material for any purpose with appropriate attribution.
