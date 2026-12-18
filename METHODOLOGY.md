# Methodology & Provenance

This document details how the **EHR API Marketplace Spelunking** dataset was collected, reconciled, scored, and verified across 35 US EHR developer ecosystems.

- **Interactive Explorer:** [muhammadc.github.io/ehr-marketplace-depth](https://muhammadc.github.io/ehr-marketplace-depth/)
- **License:** [Creative Commons Attribution 4.0 International (CC BY 4.0)](LICENSE)
- **Built with:** Google Gemini in Google Antigravity

---

## 1. Data Collection Pipeline

1. **Primary-Source Marketplace Capture (35 US EHRs):** Automated collectors query each EHR's backing public marketplace JSON, GraphQL, Coveo, Impartner, Salesforce Aura, or paginated HTML endpoints directly — capturing **6,964 raw observations** and archiving immutable payloads with `.meta.json` SHA-256 sidecars.
2. **Regulatory, Live FHIR & Engine-Facade Reconciliation:** Cross-references ASTP/ONC CHPL `§170.315(g)(10)` certified modules and official CHPL Service Base URL Lists / Lantern registries (including CGM's port-7443 SBUL and Veradigm/Practice Fusion de-duplication), then probes live FHIR R4 `/metadata` and `/.well-known/smart-configuration` endpoints — explicitly separating genuine FHIR R4 writes (Public Self-Serve vs. Partner-Gated) from generic HAPI, SmileCDR, Kodjin, Aidbox, and FHIRPoint engine facades whose `/metadata` advertises raw write interactions that are policy-disabled in production.
3. **Registration, Pricing, MCP/BYOM & Unit-Typed Spec Harvesting:** Audits actual developer registration URLs and gates across all 35 EHRs (**309** verified primary vendor links; `0` dead), parses `§170.404` certified read vs. partner write pricing schedules, classifies official runtime MCP servers vs. outbound MCP clients vs. docs-only MCP vs. third-party wrappers and BYOM AI posture, and harvests **3,148 unit-labeled API specs & MCP tools** across 22 open/partial-spec EHRs.
4. **Cross-EHR Entity Resolution, Domain Enrichment & Liveness:** Deduplicates multi-SKU tiles per EHR (**1,019** duplicate tiles collapsed) and resolves canonical software entities across all 35 marketplaces using post-redirect root domains, version-controlled manual adjudications (`config/entity_adjudication.json`), and RapidFuzz blocked clustering — supplemented by exact-match public domain lookup (explicitly tagged *Public search* in the UI) and async HTTP liveness checks.

---

## 2. Verifiability & Audit Artifacts

- **Per-Listing SHA-256 Audit Trail:** Every observation carries its exact source API URL, UTC capture timestamp, and SHA-256 payload hash. In the web explorer, click any row in **App Explorer** (e.g., *Phreesia*, *RevSpring*, or *DeepScribe*) and expand **Audit Trail & SHA-256** to inspect raw provenance.
- **Automated `pytest` + DuckDB Invariant Suite:** [`tests/test_verification_suite.py`](tests/test_verification_suite.py) enforces completeness reconciliation (`unique_retrieved_count == portal_reported_total` on public galleries), zero duplicate keys, Veradigm/Practice Fusion non-overlap, generic FHIR engine facade de-inflation, 100% registration/pricing/MCP/claims coverage, and a **25-app multi-EHR canary entity-resolution audit** (`data/audits/canary_audit_report.json`).
- **50-Record Stratified Audit Sample & Explicit Blind Spots:** Every build emits [`data/audits/stratified_audit_sample_50.csv`](data/audits/stratified_audit_sample_50.csv) and [`data/audits/vendor_portals_audit.json`](data/audits/vendor_portals_audit.json) for spot-checking. Non-API services, hardware, and templates are separated into `T0`, and partner-gated catalogs are labeled explicitly rather than silently displayed as `0`.
- **Open DuckDB Warehouse & Reproducible Pipeline:** Inspect the normalized 9-table DuckDB database (`data/db/ehr_marketplaces.duckdb`) or re-run the full 35-vendor pipeline locally:

```bash
python -m pipeline.run_all
pytest -v tests/test_verification_suite.py
pytest -v tests/test_webapp_ui.py
```

---

## 3. Scoring Rubrics

### Commercial Friction & Pricing Transparency

Each vendor's **Friction** rating synthesizes four primary-source criteria extracted from its mandatory ASTP/ONC `§170.404` API fee/business-practice disclosures, actual developer registration flow, and partner fee schedules:

1. **Sandbox & signup self-service**
2. **Developer membership & setup fees**
3. **Marketplace validation & listing gates**
4. **Per-call, per-provider, or per-facility production fees** for write-capable APIs

| Tier | Definition & Criteria | Representative Examples |
|---|---|---|
| **Low Friction** | Open self-serve developer registration with immediate API credentials, `$0` developer entry for read and write endpoints (or transparent OSS/self-hosted tier), and minimal commercial gating to test or launch integrations. | Medplum, Canvas Medical, DrChrono, Elation Health, Healthie |
| **Medium Friction** | Public `$0` registration for ONC-certified FHIR R4 and transparent documentation, *but* production proprietary/write APIs or official Marketplace placement require a paid developer tier, commercial partner contract, or review-gated sandbox credentials. | Epic (`$4.5k–$47k/yr` Showroom), athenahealth, NextGen, eClinicalWorks, CharmHealth |
| **High Friction** | One or more major structural barriers: partner-gated / no public sandbox, steep upfront or annual fees, per-facility or per-call production fees, or closed post-acute APIs exempt from ONC `§170.315(g)(10)`. | Oracle Health (`$18.5k` Yr-1 + `$10k` setup), Veradigm (`$499–$2,499/mo`), Ontada (`$13k–$325k/yr`), PointClickCare (`$65/app/facility/mo`), Tebra (`$3k/yr + $0.005–$0.01/call`), ModMed, AdvancedMD, Netsmart, MEDITECH, MatrixCare, WellSky, Homecare Homebase, SimplePractice |

### Integration Depth Rubric (`T3`–`T0`)

| Tier | Label | Scope |
|---|---|---|
| `T3` | **Embedded Workflow** | SMART EHR Launch, CDS Hooks, native EHR UI (e.g., Epic Toolbox / Hyperspace) |
| `T2` | **Bidirectional / Write API** | Write/update APIs, Epic `prodClientId`, athenahealth / Veradigm / Altera / DrChrono / PCC APIs |
| `T1` | **Read-Only FHIR / Exchange** | Veradigm / Greenway / Altera read-only FHIR tracks, Epic read-only apps, USCDI / C-CDA exchange |
| `U` | **Undisclosed API Scope** | Public directory omits technical API mechanism (e.g., ModMed, MatrixCare, MEDITECH) |
| `T0` | **Non-API / Service / Noise** | PCC Network Partners, Epic Payers/Aura/Supply, Netsmart HIEs/Registries, dev/sandbox junk, first-party apps (excluded from verified counts) |

### Key Audit Invariants

- **Metadata-Only Writes Audit:** Separates production-disabled write stubs advertised by generic FHIR engines (Kodjin, SmileCDR, Aidbox, FHIRPoint) from verified write surfaces (e.g., Medplum `146/146`, Canvas Medical `39/21`).
- **Canonical Deduplication:** Directory and Heatmap views collapse multi-SKU and dual-listing tiles (`1,019` duplicate tiles) into unique software apps per EHR.
- **Provenance & Link Liveness:** 100% of rows carry a SHA-256 payload hash and UTC timestamp; `309` primary vendor URLs audited (`0` dead).

---

## 4. Scope & Limitations

> **Marketplace listings ≠ live production footprint:** Just like the 2021 *JAMIA* study, scraping public galleries measures listed marketing presence, not actual hospital or clinic deployment volume.

**Data does not include:**
- National network connections
- Integrations with HIEs, HL7 v2, medical devices, etc.
- Faxing volume (not yet axed)
- That one server Bob built…
- 1 Billion Mirth Connect message exchanges / day\*

*\*I work at NextGen Healthcare and we build Mirth Connect.*

---

## 5. Further Reading & Prior Research

- **Barker W, Johnson C (HHS / ONC).** *The ecosystem of apps and software integrated with certified health information technology.* *JAMIA* 2021; 28(11):2379–2384 — [PMC8510286](https://pmc.ncbi.nlm.nih.gov/articles/PMC8510286/) *(2020 baseline crawling 4 EHR galleries + SMART across 734 unique apps prior to §g(10).)*
- **Ritchie J, Welch B.** *Categorization of third-party apps in electronic health record app marketplaces: systematic search and analysis.* *JMIR Med Inform* 2020; 8(5):e16980 — [PMC7293052](https://pmc.ncbi.nlm.nih.gov/articles/PMC7293052/)
- **UCSF, ONC & CHCF (2024).** *A national survey of digital health company experiences with standards-based EHR APIs.* — [PMC10990546](https://pmc.ncbi.nlm.nih.gov/articles/PMC10990546/)
- **ASTP/ONC Federal Registries:** [CHPL (§170.315(g)(10))](https://chpl.healthit.gov/) · [Lantern FHIR Endpoint Monitor](https://lantern.healthit.gov/)
- **Technical Standards:** [SMART on FHIR & Bulk Data](https://docs.smarthealthit.org/) · [HL7 FHIR R4 Specification](https://hl7.org/fhir/R4/)
- **Brendan Keeler (Health API Guy).** *App Stores and Power Laws* — [Substack](https://healthapiguy.substack.com/p/app-stores-and-power-laws)

---

## 6. Tools & Stack

- **AI Model & Agentic IDE:** Google Gemini, Google Antigravity
- **Data Capture, Warehouse & Verification:** Python 3.12, DuckDB, Playwright (Chromium), `httpx`, BeautifulSoup4 & `lxml`, RapidFuzz, Pydantic & `tldextract`, `pytest`
- **Web Explorer & Deployment:** Vanilla HTML5 / CSS3 / ES2022 (zero runtime dependencies), GitHub Actions, GitHub Pages
