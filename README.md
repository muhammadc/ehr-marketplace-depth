# EHR API Marketplace Spelunking

**Interactive Explorer:** [muhammadc.github.io/ehr-marketplace-depth](https://muhammadc.github.io/ehr-marketplace-depth/)  
**License:** [CC BY 4.0](LICENSE) · **Cohort:** 35 US EHR Ecosystems · **Data:** Primary-Source Verified

A verifiable, primary-source EHR API survey and interactive comparison web application measuring real EHR API ecosystem depth, route-level read/write gaps, commercial friction, and cross-EHR app overlap across **35 major US EHR ecosystems**:

- **Acute & Rural Hospital (7):** Epic, Oracle Health (Cerner), MEDITECH, Altera Digital Health, TruBridge (CPSI), MEDHOST, Azalea Health
- **Ambulatory, Specialty & Oncology (17):** athenahealth, eClinicalWorks, NextGen Healthcare, Veradigm, Greenway Health, AdvancedMD, ModMed, Nextech, CareCloud, Practice Fusion, CharmHealth, CureMD, Flatiron Health (OncoEMR), Ontada (iKnowMed), DrChrono, Tebra (Kareo), CompuGroup Medical (CGM)
- **Modern API-First & Headless (4):** Elation Health, Healthie, Canvas Medical, Medplum
- **Behavioral Health, Post-Acute & Home Health (7):** PointClickCare, MatrixCare, Netsmart, Qualifacts, WellSky, Homecare Homebase, SimplePractice

Made by **Muhammad Chebli** ([x.com/muhammadc](https://x.com/muhammadc)) using **Google Gemini Neon 4 High** in **Google Antigravity**.

---

## Dataset at a Glance

| Metric | Verified Count |
|---|---:|
| US EHR ecosystems surveyed | **35** |
| Raw marketplace observations captured | **6,924** |
| Unique live software apps (deduplicated, excluding `T0` non-API noise) | **4,186** |
| Verified API live apps (`T1–T3`) | **3,439** |
| Canonical app entities resolved across marketplaces | **4,519** (`2,956` unique software apps · `711` multi-EHR) |
| Primary-source API routes harvested (FHIR R4, OpenAPI/Swagger, GraphQL, REST, SDK) | **2,943** across **21** open/partial-spec EHRs (`14` partner-gated/closed) |
| Functional taxonomy domains & API workflow matrix | **14** HIT domains · **12** clinical/admin/RCM workflows |

## Key Field Findings

1. **The Multi-EHR Ceiling (`12 / 35`):** Nobody connects to all 35 EHRs. Phreesia and RevSpring tie at **12** public EHR marketplaces (followed by DeepScribe, Curogram, and Zocdoc at **9**); **75.9%** of unique software vendors are single-EHR exclusive.
2. **Top-3 Marketplace Concentration (`59.2%`):** Epic (812), eClinicalWorks (676), and athenahealth (547) account for **2,035 of 3,439** verified API apps; top 5 marketplaces hold **81.4%**.
3. **High Commercial Friction Wall (`22 / 35`):** Synthesizing ASTP/ONC §170.404 fee disclosures and developer portals, only **5 of 35** EHRs (DrChrono, Healthie, Canvas Medical, Medplum, Elation Health) offer Low-friction self-serve entry; **22/35** impose High commercial friction.
4. **Public Webhook / Event Gap (`26 / 35`):** Regulation standardized reads (**31/35** SMART Launch, **29/35** Bulk FHIR `$export`), yet public webhooks/event streams exist on only **9 of 35** EHRs.
5. **Ambient AI Multi-EHR Velocity (`36.0%`):** Clinical Documentation & Ambient AI spans **89** unique apps yet achieves the #1 multi-EHR rate (**36.0%** vs. **24.1%** overall average), with **DeepScribe** leading public galleries at **9 EHRs**.
6. **The Open-Spec Paradox (`2,943 routes`):** API-first challengers out-document incumbents — Healthie (**875** public GraphQL operations + native webhooks), Medplum (**146/146** full-CRUD live FHIR R4 resources + GraphQL & Bots), CareCloud (**56** public Swagger REST paths), Canvas Medical (**21/40** live FHIR writes + SDK), Azalea Health (**13** live FHIR writes), and Elation (**207** OpenAPI paths + **41** Partner Hub listings) — while **14** EHRs stay partner-gated or closed.

---

## Design Principles

1. **Primary sources over marketing tiles:** Captures backing marketplace JSON/OCI/Coveo/GraphQL/Impartner/Salesforce Aura APIs (with immutable raw archives + SHA-256 hashes), ASTP/ONC CHPL §170.315(g)(10) certified modules, official CHPL Service Base URL Lists / Lantern production FHIR endpoints, live FHIR R4 `/metadata` CapabilityStatements, and `/.well-known/smart-configuration` payloads.
2. **Noise separation & explicit blind spots:** Separates non-API consulting, hardware, and legacy listings (`T0`) from software integrations and never silently displays `0` for gated or bot-challenged catalogs (`complete_public`, `partial_gated`, `gated_unavailable`).
3. **Cross-EHR entity resolution & transparent domain supplementation:** Resolves canonical app entities across all 35 marketplaces using post-redirect root domains, version-controlled manual adjudications (`config/entity_adjudication.json`), normalized names, and RapidFuzz blocked clustering. Missing vendor app domains are supplemented via verified exact-match public company search (`pipeline/enrich_domains.py`) and explicitly tagged `Public search` in the UI.
4. **Evidence-backed Integration Depth Rubric & Route-Level API Gap Explorer:** Every app observation carries an explicit tier (`T3` Embedded Workflow, `T2` Bidirectional/Write API, `T1` Read-Only FHIR/Exchange, `U` Undisclosed API Scope, `T0` Non-API/Service Noise) plus source evidence, while View 05 compares route-level clinical, scheduling, messaging, and billing capabilities side-by-side across all 35 EHRs.
5. **External verification harness:** Automated `pytest` + SQL checks enforce completeness reconciliation (`unique_retrieved_count == portal_reported_total`), a 25-app multi-EHR canary test suite, regulatory triangulation against CHPL/Lantern, referential invariants, and a 50-record stratified audit sample CSV.

## Repository Structure

```text
ehr-marketplace-depth/
├── config/
│   ├── vendors.json                 # 35-vendor US EHR cohort, CHPL/Lantern names & §170.404 disclosures
│   ├── taxonomy.json                # Unified 14-domain Healthcare IT functional taxonomy
│   ├── api_workflows.json           # 12-workflow × 35-EHR proprietary & FHIR route gap matrix
│   ├── canary_apps.json             # 25 independently documented multi-EHR canary apps
│   └── entity_adjudication.json     # Manual alias & non-merge guardrails
├── pipeline/
│   ├── common.py                    # Immutable SHA-256 artifact archiving & normalizers
│   ├── capture_regulatory.py        # CHPL g(10), SBUL/Lantern, live FHIR /metadata & SMART discovery
│   ├── capture_proprietary_specs.py # Primary-source API spec harvester (2,943 REST/GraphQL/FHIR/SDK routes)
│   ├── discover_and_capture.py      # Core EHR marketplace API-first capture & blind-spot manifest
│   ├── capture_extended.py          # Tier 1 & Tier 2 EHR marketplace capturers
│   ├── capture_tier3.py             # Tier 3 capturers (Healthie, Canvas, Qualifacts, Nextech, HCHB)
│   ├── capture_tier4.py             # Tier 4 capturers (CharmHealth, CareCloud, Azalea, Practice Fusion, MEDHOST, Flatiron, Ontada, CureMD, Medplum, SimplePractice)
│   ├── capture_elation_snapshot.py  # Verified Elation Partner Hub browser snapshot ingestion (41/41 partners)
│   ├── liveness_audit.py            # Async HTTP liveness & redirect audit
│   ├── enrich_domains.py            # Exact-match public search domain supplementation with provenance
│   ├── build_warehouse.py           # Normalized 7-table DuckDB warehouse & stratified audit CSV
│   ├── export_webapp_data.py        # Exports verified JSON dataset + live FHIR/proprietary route catalogs
│   └── run_all.py                   # End-to-end reproducible orchestrator
├── tests/
│   ├── test_verification_suite.py   # Automated DuckDB & completeness verification harness
│   └── test_webapp_ui.py            # Playwright end-to-end UI verification across all 6 views
├── data/
│   ├── raw/                         # Immutable raw payloads + .meta.json SHA-256 sidecars (gitignored; regenerate via run_all)
│   ├── db/ehr_marketplaces.duckdb   # Normalized 7-table DuckDB warehouse
│   └── audits/                      # crawl_manifest.json, supplemented_domains.json, canary_audit_report.json, triangulation_report.json, stratified_audit_sample_50.csv
├── web/                             # Static comparison web application (6 views, light/dark cave themes, [about])
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── assets/                      # Sunlit limestone (light) & dark basalt cavern (dark) hero banners
│   └── data/dataset.json
└── LICENSE                          # Creative Commons Attribution 4.0 International (CC BY 4.0)
```

## Running the Pipeline & Verification Suite

```bash
# Run full end-to-end capture, liveness audit, DuckDB build, pytest verification, and web export
PYTHONPATH=. .venv/bin/python -m pipeline.run_all

# Run the DuckDB verification suite (7 invariants)
PYTHONPATH=. .venv/bin/pytest -v tests/test_verification_suite.py

# Run the Playwright UI verification suite across all 6 views
PYTHONPATH=. .venv/bin/pytest -v tests/test_webapp_ui.py

# Serve the comparison web app locally
python3 -m http.server 8765 --directory web
```

### Shareable URL Parameters
- `#scorecard`, `#heatmap`, `#overlap`, `#api-matrix`, `#api-explorer`, `#app-explorer` — deep-link directly to any analytical view
- `?theme=dark` or `?theme=light` — force dark or light cave theme
- `?about=1` (add `&prompt=1` to expand the prompt history drawer) — open the `[about]` modal
- `?methodology=1` — open the **Methodology & Provenance** modal (data collection, verifiability examples, citations, and stack)
- `?correct=1` (or `?correct=<vendor_id>`, e.g., `?correct=elation`) — open the **Correct the Record** modal to submit a pre-filled `correct-the-record` GitHub triage issue

## License & Attribution

This dataset, methodology, visuals, and codebase are licensed under the [Creative Commons Attribution 4.0 International License (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/) — see [LICENSE](LICENSE) for details. You are free to share, reuse, and adapt the material for any purpose (including commercially) with appropriate attribution and an indication if changes were made.

**Suggested attribution:**
> Chebli, Muhammad (2026). *EHR API Marketplace Spelunking — 35-Vendor Primary-Source US EHR API Survey*. https://muhammadc.github.io/ehr-marketplace-depth/ (Licensed under CC BY 4.0).

Machine-readable citation metadata is also available in [`CITATION.cff`](CITATION.cff) (use GitHub's **"Cite this repository"** button on the right sidebar).
