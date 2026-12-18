# EHR API Marketplace Spelunking

**Interactive Explorer:** [muhammadc.github.io/ehr-marketplace-depth](https://muhammadc.github.io/ehr-marketplace-depth/)  
**License:** [CC BY 4.0](LICENSE) · **Cohort:** 35 US EHR Ecosystems · **Audited:** December 17, 2026 · **Data:** Primary-Source Verified

A verifiable, primary-source EHR API survey and interactive comparison web application comparing **35 major US EHR ecosystems on equal footing** — measuring verified FHIR R4 read/write capabilities (separating public self-serve from partner-gated writes and reconciling generic FHIR engine facades), 12 standardized clinical/operational workflows, actual developer registration pages & §170.404/partner pricing transparency, official Model Context Protocol (MCP) & Bring-Your-Own-Model (BYOM) AI posture, public vendor claims vs. empirical evidence, and cross-EHR marketplace depth:

- **Acute & Rural Hospital (7):** Epic, Oracle Health (Cerner), MEDITECH, Altera Digital Health, TruBridge (CPSI), MEDHOST, Azalea Health
- **Ambulatory, Specialty & Oncology (17):** athenahealth, eClinicalWorks, NextGen Healthcare, Veradigm, Greenway Health, AdvancedMD, ModMed, Nextech, CareCloud, Practice Fusion, CharmHealth, CureMD, Flatiron Health (OncoEMR), Ontada (iKnowMed), DrChrono, Tebra (Kareo), CompuGroup Medical (CGM)
- **Modern API-First & Headless (4):** Elation Health, Healthie, Canvas Medical, Medplum
- **Behavioral Health, Post-Acute & Home Health (7):** PointClickCare, MatrixCare, Netsmart, Qualifacts, WellSky, Homecare Homebase, SimplePractice

Made by **Muhammad Chebli** ([x.com/muhammadc](https://x.com/muhammadc)) using **Google Gemini** in **Google Antigravity**.

---

## Dataset at a Glance (December 17, 2026 Audit)

| Dimension | Verified Count |
|---|---:|
| US EHR ecosystems surveyed | **35** |
| Verified FHIR R4 write-capable EHRs | **13 / 35** (`2` public self-serve · `11` partner-gated · `19` read-only · `3` exempt/none) |
| Generic FHIR engine facades reconciled to `0` verified writes | **8** (Elation, Tebra, TruBridge, Healthie, Veradigm, Altera, PointClickCare, Practice Fusion) |
| Developer registration openness | **17 / 35** open signup (`4` instant self-serve · `13` click-through review · `12` partner gate · `3` email/PDF · `3` closed) |
| Pricing transparency | **13 / 35** published concrete fee schedules (`19` opaque/NDA quote · `3` exempt/closed) |
| Official MCP & BYOM AI posture | **4** runtime EHR MCP · **1** outbound MCP client · **2** docs-only MCP · **5** Open BYOM R/W |
| Primary vendor URLs audited (portals, signups, §170.404, MCP, claims) | **309** (`245` live · `63` WAF/auth-gated · `1` timeout · **`0` dead**) |
| Primary-source API specs harvested (unit-typed routes/ops/tools) | **3,148** across **22** open/partial-spec EHRs (`13` partner-gated/closed) |
| Raw marketplace observations captured | **6,964** |
| Unique live software apps (deduplicated, excluding `T0` non-API noise) | **4,160** (`3,455` verified API live apps `T1–T3` · `1,654` `T0` noise · `1,019` duplicate tiles) |
| Canonical entities resolved across marketplaces | **4,552** (`2,990` unique software apps · `702` multi-EHR · `3,158` domains) |
| Functional taxonomy domains & 2-axis workflow matrix | **14** HIT domains · **12** standardized workflows (`420` 2-axis vendor × workflow cells) |

## Key Field Findings

1. **Public vs. Partner FHIR R4 Writes (`2` vs. `11`) & Facade Reconciliation (`8`):** Only **2 of 35** EHRs — **Medplum** (`146/146` full CRUD) and **Canvas Medical** (`39` read / `21` write) — allow public self-serve FHIR R4 writes. Eleven incumbents/specialists offer partner-gated FHIR R4 writes (led by Netsmart `30`, Oracle Health Millennium `fhir-ehr-code` `21`, eClinicalWorks OpenDev `16`, Azalea `14` Hospital / `22` Ambulatory, Epic `13`, ModMed `13`, athenahealth `athenaFlow` `11`, Qualifacts InSync `11`, MEDITECH `6`, Nextech Select `2`, Ontada `1`). Eight vendors expose generic FHIR server facades (Kodjin, SmileCDR, Aidbox, FHIRPoint, or `$export` group stubs) whose `/metadata` advertises raw write interactions that are policy-disabled or read-only in production — explicitly reconciled to `0` verified writes so real write surfaces like Medplum stand out cleanly.
2. **Official MCP & Bring-Your-Own-Model AI (`4` Runtime MCP · `5` Open BYOM R/W):** Under a strict 4-category MCP taxonomy (excluding third-party integration wrappers like Unified.to, CData, Keragon, or Composio), only **4 EHRs** have an official runtime EHR-data MCP server: **Medplum** (GA, R/W, public self-serve `/mcp/stream`), **CharmHealth** (GA, R/W, 20 official FastMCP tools on GitHub), **athenahealth** (live `athenaPatient MCP` for Claude read-only + unshipped `athenaOne` pilot), and **Epic** (announced Q1 2027 read-only FHIR MCP + March 2027 outbound Agent Factory Connectors). **Oracle Health** ships an official **outbound MCP client** (`Customer MCP Server Registration` in Semantic Agent Builder 2026.07), while **Elation** (`help.elationhealth.com/mcp`) and **Healthie** (`healthie-dev-assist`) publish **docs-only MCP** servers. Only **5 EHRs** (**Medplum**, **Canvas Medical**, **CharmHealth**, **Elation**, **Healthie**) support Open BYOM read/write workflows without partner-program walls.
3. **Pricing Transparency (`13 / 35`) & Commercial Friction Wall (`22 / 35` High):** Synthesizing mandatory ASTP/ONC §170.404 disclosures, actual registration flows, and partner fee schedules, **13 of 35** EHRs publish concrete dollar schedules (e.g., Epic Showroom `$4.5k–$47k/yr`, Oracle OPN + Millennium `$18.5k` Yr-1 + `$10k` setup, Veradigm Connect Gold–Platinum Plus `$499–$2,499/mo`, PointClickCare `$65/app/facility/mo`, Elation Core Dev `$150/provider/mo`, Tebra `$3k/yr + $0.005–$0.01/call`, Ontada `$13k–$325k/yr`, Medplum `$0` OSS / `$2k–$6k/mo`, Canvas `$4k/mo` Builder), while **19/35** remain NDA/quote-only and only **5/35** (**Canvas Medical**, **DrChrono**, **Elation Health**, **Healthie**, **Medplum**) achieve Low commercial friction.
4. **Public Webhook / Event Gap (`25 / 35`):** Regulation standardized reads (**31/35** SMART Launch, **29/35** Bulk FHIR `$export`), yet **25 of 35** EHRs still lack public self-serve event streams or webhooks.
5. **Multi-EHR Ecosystem Ceiling (`12 / 35`):** No third-party app connects to all 35 EHRs. **Phreesia** and **RevSpring** tie at **12** public EHR marketplaces, and **76.5%** (`2,288 / 2,990`) of unique software apps remain single-EHR exclusive.
6. **Unit-Typed Open-Spec Paradox (`3,148` specs across `22` EHRs):** API specifications are never conflated into a single raw "route count" — every vendor is unit-typed: **Healthie** (`960` GraphQL operations), **Medplum** (`146` full-CRUD FHIR R4 resources + MCP/GraphQL), **Elation** (`207` OpenAPI paths), **DrChrono** (`168` OpenAPI 3.0 paths), **WellSky** (`86` Swagger + DynamicFHIR endpoints), **CareCloud** (`56` Swagger REST paths), and **CharmHealth** (`20` official FastMCP tools).

---

## 35-EHR Equal-Footing Capability Matrix (Sorted A–Z)

| EHR Vendor | Verified FHIR R4 (R / W) | 12-Workflow Parity (R/W) | Developer Signup | Pricing Transparency | Official MCP | BYOM AI Posture | Verified Apps *(Context)* |
|---|---:|---:|---|---|---|---|---:|
| **AdvancedMD** | 24 / 0 *(RO)* | 5/12 *(2 pub / 3 part)* | Click-through review | Opaque / NDA | None | Partner-gated 3P AI | 1 |
| **Altera Digital Health** | 31 / 0 *(Facade → 0)* | 10/12 *(2 pub / 8 part)* | Click-through review | Opaque / NDA | None | Partner-gated 3P AI | 133 |
| **athenahealth** | 41 / 11 *(Partner W)* | 12/12 *(2 pub / 10 part)* | Instant self-serve | Opaque / NDA | Runtime MCP *(Pilot RO)* | Partner-gated 3P AI | 548 |
| **Azalea Health** | 37 / 14 *(Partner W)* | 12/12 *(2 pub / 10 part)* | Click-through review | Opaque / NDA | None | Partner-gated 3P AI | Gated |
| **Canvas Medical** | 39 / 21 *(Public W)* | 12/12 *(12 pub / 0 part)* | Click-through review | Published `$` schedule | None | Open BYOM R/W | 20 |
| **CareCloud** | 29 / 0 *(RO)* | 7/12 *(2 pub / 5 part)* | Click-through review | Opaque / NDA | None | Partner-gated 3P AI | Gated |
| **CharmHealth** | 30 / 0 *(RO)* | 11/12 *(0 pub / 11 part)* | Partner application | Opaque / NDA | Runtime MCP *(GA R/W)* | Open BYOM R/W | 7 |
| **CompuGroup Medical (CGM)** | 20 / 0 *(RO · 136 SBUL)* | 0/12 *(0 pub / 0 part)* | Partner application | Published `$` schedule | None | Internal AI walled garden | 0 |
| **CureMD** | 32 / 0 *(RO)* | 2/12 *(0 pub / 2 part)* | Email / PDF packet | Opaque / NDA | None | Internal AI walled garden | Gated |
| **DrChrono** | 26 / 0 *(RO)* | 12/12 *(0 pub / 12 part)* | Partner application | Opaque / NDA | None | Partner-gated 3P AI | 44 |
| **eClinicalWorks** | 38 / 16 *(Partner W)* | 11/12 *(2 pub / 9 part)* | Click-through review | Opaque / NDA | None | Partner-gated 3P AI | 682 |
| **Elation Health** | 143 / 0 *(Facade → 0)* | 12/12 *(0 pub / 12 part)* | Partner application | Published `$` schedule | Docs MCP *(GA)* | Open BYOM R/W | 37 |
| **Epic** | 59 / 13 *(Partner W)* | 12/12 *(2 pub / 10 part)* | Instant self-serve | Published `$` schedule | Runtime MCP *(2027 RO)* | Partner-gated 3P AI | 813 |
| **Flatiron Health (OncoEMR)** | 32 / 0 *(RO)* | 2/12 *(0 pub / 2 part)* | Partner application | Published `$` schedule | None | Partner-gated 3P AI | Gated |
| **Greenway Health** | 28 / 0 *(RO)* | 2/12 *(2 pub / 0 part)* | Click-through review | Opaque / NDA | None | Partner-gated 3P AI | 169 |
| **Healthie** | 18 / 0 *(Facade → 0)* | 12/12 *(7 pub / 5 part)* | Click-through review | Plan-gated published | Docs MCP *(GA)* | Open BYOM R/W | 51 |
| **Homecare Homebase** | 0 / 0 *(Exempt)* | 1/12 *(0 pub / 1 part)* | Closed / no signup | Exempt / closed | None | Partner-gated 3P AI | 0 |
| **MatrixCare** | 0 / 0 *(Exempt)* | 0/12 *(0 pub / 0 part)* | Closed / no signup | Exempt / closed | None | Partner-gated 3P AI | 0 |
| **MEDHOST** | 32 / 0 *(RO)* | 2/12 *(2 pub / 0 part)* | Click-through review | Opaque / NDA | None | Internal AI walled garden | Gated |
| **MEDITECH** | 21 / 6 *(Partner W)* | 6/12 *(0 pub / 6 part)* | Partner application | Opaque / NDA | None | Partner-gated 3P AI | 5 |
| **Medplum** | 146 / 146 *(Public W)* | 12/12 *(12 pub / 0 part)* | Instant self-serve | Published `$` schedule | Runtime MCP *(GA R/W)* | Open BYOM R/W | 7 |
| **ModMed** | 31 / 13 *(Partner W)* | 10/12 *(0 pub / 10 part)* | Partner application | Opaque / NDA | None | Partner-gated 3P AI | 8 |
| **Netsmart** | 32 / 30 *(Partner W)* | 11/12 *(2 pub / 9 part)* | Click-through review | Published `$` schedule | None | Partner-gated 3P AI | 4 |
| **Nextech** | 23 / 2 *(Partner W)* | 5/12 *(0 pub / 5 part)* | Partner application | Opaque / NDA | None | Partner-gated 3P AI | 0 |
| **NextGen Healthcare** | 28 / 0 *(RO)* | 9/12 *(0 pub / 9 part)* | Partner application | Opaque / NDA | None | Partner-gated 3P AI | 98 |
| **Ontada (iKnowMed)** | 31 / 1 *(Partner W)* | 3/12 *(2 pub / 1 part)* | Click-through review | Published `$` schedule | None | Partner-gated 3P AI | 6 |
| **Oracle Health (Cerner)** | 42 / 21 *(Partner W)* | 11/12 *(2 pub / 9 part)* | Instant self-serve | Published `$` schedule | Outbound MCP Client *(GA)* | Partner-gated 3P AI | 49 |
| **PointClickCare** | 26 / 0 *(Facade → 0)* | 10/12 *(0 pub / 10 part)* | Partner application | Published `$` schedule | None | Partner-gated 3P AI | 526 |
| **Practice Fusion** | 47 / 0 *(Facade → 0)* | 5/12 *(0 pub / 5 part)* | Partner application | Opaque / NDA | None | Partner-gated 3P AI | Gated |
| **Qualifacts** | 27 / 11 *(Partner W)* | 6/12 *(0 pub / 6 part)* | Email / PDF packet | Opaque / NDA | None | Partner-gated 3P AI | 5 |
| **SimplePractice** | 0 / 0 *(Exempt)* | 0/12 *(0 pub / 0 part)* | Closed / no signup | Exempt / closed | None | Internal AI walled garden | Gated |
| **Tebra (Kareo)** | 146 / 0 *(Facade → 0)* | 6/12 *(2 pub / 4 part)* | Click-through review | Published `$` schedule | None | Partner-gated 3P AI | 0 |
| **TruBridge (CPSI)** | 45 / 0 *(Facade → 0)* | 2/12 *(0 pub / 2 part)* | Email / PDF packet | Opaque / NDA | None | Partner-gated 3P AI | 0 |
| **Veradigm** | 31 / 0 *(Facade → 0)* | 11/12 *(2 pub / 9 part)* | Click-through review | Published `$` schedule | None | Partner-gated 3P AI | 242 |
| **WellSky** | 21 / 0 *(RO)* | 1/12 *(0 pub / 1 part)* | Partner application | Opaque / NDA | None | Partner-gated 3P AI | 0 |

---

## Design Principles

1. **Equal-footing capability profiles over app-count footraces:** Defaults to alphabetical (`A–Z`) comparison across verified FHIR R4 read/write capability, 2-axis 12-workflow parity (`Public Self-Serve` vs. `Partner-Gated`), registration mechanism & pricing transparency, and official MCP/BYOM AI posture — while keeping raw and verified marketplace app counts in expanded columns and dossiers for context.
2. **Primary sources & facade reconciliation:** Captures backing marketplace JSON/OCI/Coveo/GraphQL/Impartner/Salesforce Aura APIs (with immutable raw archives + SHA-256 hashes), ASTP/ONC CHPL §170.315(g)(10) certified modules, official CHPL Service Base URL Lists / Lantern production FHIR endpoints (including CGM's port-7443 SBUL and Veradigm/Practice Fusion de-duplication), live FHIR R4 `/metadata` CapabilityStatements (both consumer `fhir-open` and provider `fhir-ehr` endpoints), `/.well-known/smart-configuration` payloads, and verified developer registration/pricing/MCP/claim URLs (`309` URLs audited, `0` dead).
3. **Noise separation & explicit blind spots:** Separates non-API consulting, hardware, and legacy listings (`T0`) from software integrations and never silently displays `0` for gated or bot-challenged catalogs (`complete_public`, `partial_gated`, `gated_unavailable`).
4. **Cross-EHR entity resolution & transparent domain supplementation:** Resolves canonical app entities across all 35 marketplaces using post-redirect root domains, version-controlled manual adjudications (`config/entity_adjudication.json`), normalized names, and RapidFuzz blocked clustering. Missing vendor app domains are supplemented via verified exact-match public company search (`pipeline/enrich_domains.py`) and explicitly tagged `Public search` in the UI.
5. **External verification harness:** Automated `pytest` + DuckDB SQL invariants enforce completeness reconciliation, a 25-app multi-EHR canary test suite, Veradigm/Practice Fusion non-overlap, FHIR facade de-inflation (preserving Medplum's `146/146` real writes), 100% registration/pricing/MCP/claims coverage, 420 2-axis workflow cells, regulatory triangulation against CHPL/Lantern, and a 50-record stratified audit sample CSV.

## Repository Structure

```text
ehr-marketplace-depth/
├── config/
│   ├── vendors.json                 # 35-vendor cohort: CHPL/Lantern, registration URLs, structured pricing, MCP/BYOM & public claims
│   ├── taxonomy.json                # Unified 14-domain Healthcare IT functional taxonomy
│   ├── api_workflows.json           # 2-axis 12-workflow × 35-EHR matrix (protocol/FHIR × public/partner access tier)
│   ├── canary_apps.json             # 25 independently documented multi-EHR canary apps
│   └── entity_adjudication.json     # Manual alias & non-merge guardrails
├── pipeline/
│   ├── common.py                    # Immutable SHA-256 artifact archiving & normalizers
│   ├── capture_regulatory.py        # CHPL g(10), SBUL/Lantern, dual public/provider FHIR /metadata, facade reconciliation & SMART
│   ├── capture_proprietary_specs.py # Unit-typed primary-source API spec harvester (3,148 routes/ops/tools)
│   ├── verify_vendor_portals.py     # Live HTTP verifier for 309 portal, registration, §170.404, MCP & claim URLs
│   ├── discover_and_capture.py      # Core EHR marketplace API-first capture & blind-spot manifest
│   ├── capture_extended.py          # Tier 1 & Tier 2 EHR marketplace capturers
│   ├── capture_tier3.py             # Tier 3 capturers (Healthie, Canvas, Qualifacts, Nextech, HCHB)
│   ├── capture_tier4.py             # Tier 4 capturers (CharmHealth, CareCloud, Azalea, Practice Fusion, MEDHOST, Flatiron, Ontada, CureMD, Medplum, SimplePractice)
│   ├── capture_elation_snapshot.py  # Verified Elation Partner Hub browser snapshot ingestion (41/41 partners)
│   ├── liveness_audit.py            # Async HTTP liveness & redirect audit (2,404 external app URLs)
│   ├── enrich_domains.py            # Exact-match public search domain supplementation with provenance
│   ├── build_warehouse.py           # Normalized 9-table DuckDB warehouse & stratified audit CSV
│   ├── export_webapp_data.py        # Exports verified equal-footing JSON dataset + live FHIR/proprietary route catalogs
│   └── run_all.py                   # End-to-end 9-stage reproducible 35-vendor orchestrator
├── tests/
│   ├── test_verification_suite.py   # Automated DuckDB, facade, registration/MCP & completeness verification harness
│   └── test_webapp_ui.py            # Playwright end-to-end UI verification across all 6 views (desktop + mobile)
├── data/
│   ├── raw/                         # Immutable raw payloads + .meta.json SHA-256 sidecars (gitignored; regenerate via run_all)
│   ├── db/ehr_marketplaces.duckdb   # Normalized 9-table DuckDB warehouse
│   └── audits/                      # crawl_manifest.json, vendor_portals_audit.json, supplemented_domains.json, canary_audit_report.json, triangulation_report.json, stratified_audit_sample_50.csv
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
# Run full 9-stage end-to-end capture, portal & liveness audits, DuckDB build, pytest verification, and web export
PYTHONPATH=. .venv/bin/python -m pipeline.run_all

# Run the DuckDB verification suite (10 invariants)
PYTHONPATH=. .venv/bin/pytest -v tests/test_verification_suite.py

# Run the Playwright UI verification suite across all 6 views (desktop + mobile)
PYTHONPATH=. .venv/bin/pytest -v tests/test_webapp_ui.py

# Serve the comparison web app locally
python3 -m http.server 8765 --directory web
```

### Shareable URL Parameters
- `#scorecard`, `#heatmap`, `#overlap`, `#api-explorer`, `#app-explorer` — deep-link directly to any analytical view
- `?theme=dark` or `?theme=light` — force dark or light theme
- `?about=1` (add `&prompt=1` to expand the prompt history drawer) — open the **About** modal
- `?methodology=1` — open the concise **Methodology** overview modal (full technical methodology, scoring rubrics, audit invariants, references, and stack live in [METHODOLOGY.md](METHODOLOGY.md))
- `?correct=1` (or `?correct=<vendor_id>`, e.g., `?correct=medplum`) — open the **Suggest edit** modal to submit a pre-filled `correct-the-record` GitHub triage issue

## License & Attribution

This dataset, methodology, visuals, and codebase are licensed under the [Creative Commons Attribution 4.0 International License (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/) — see [LICENSE](LICENSE) for details. You are free to share, reuse, and adapt the material for any purpose (including commercially) with appropriate attribution and an indication if changes were made.

**Suggested attribution:**
> Chebli, Muhammad (2026). *EHR API Marketplace Spelunking — 35-Vendor Primary-Source US EHR API Survey*. https://muhammadc.github.io/ehr-marketplace-depth/ (Licensed under CC BY 4.0).

Machine-readable citation metadata is also available in [`CITATION.cff`](CITATION.cff) (use GitHub's **"Cite this repository"** button on the right sidebar).
