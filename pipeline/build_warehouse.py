"""Phase 2: Build normalized DuckDB warehouse with noise separation, cross-EHR entity resolution,
unified 14-category taxonomy mapping, and evidence-backed Integration Depth Rubric (T0-T3, U)."""
from __future__ import annotations

import csv
import json
import random
import re
from collections import Counter, defaultdict
from typing import Any

import duckdb
from rapidfuzz import fuzz

from pipeline.common import (
    AUDITS_DIR,
    CONFIG_DIR,
    DB_DIR,
    RAW_DIR,
    clean_text,
    extract_root_domain,
    normalize_name,
    normalize_url,
    normalize_vendor_core,
    utc_now_iso,
)

# Keywords indicating non-API service/consulting/hardware/legacy-only listings
_SERVICE_PATTERNS = re.compile(
    r"\b(consulting|advisory|implementation\s+partner|managed\s+it|managed\s+services|"
    r"staff\s+augmentation|outsourcing|bpo|reseller|hardware\s+only|kiosk\s+hardware|"
    r"printer|scanner\s+hardware|professional\s+services|business\s+partner)\b",
    re.I,
)
_LEGACY_ONLY_PATTERNS = re.compile(
    r"\b(hl7\s*v?2|sftp|flat\s*file|csv\s+export|batch\s+file|fax\s+only)\b",
    re.I,
)
_API_POSITIVE_PATTERNS = re.compile(
    r"\b(fhir|smart\s+on\s+fhir|rest\s*api|openapi|oauth|webhook|cds\s*hooks|api\s+integrat|interconnect|unity\s+api)\b",
    re.I,
)
_T3_PATTERNS = re.compile(
    r"\b(smart\s+on\s+fhir|smart\s+launch|ehr\s+launch|cds\s*hooks|embedded\s+(?:in|within|inside|app|workflow|experience)|"
    r"launches?\s+(?:directly\s+)?(?:from|inside|within)\s+(?:epic|hyperspace|athenaone|millennium|nextgen|ehr)|"
    r"hyperspace|mychart\s+bedside|native\s+ui|iframe|inline\s+workflow|blueprint)\b",
    re.I,
)
_T2_PATTERNS = re.compile(
    r"\b(bi-?directional|write-?back|writes?\s+(?:back|directly|into|notes?|orders?|charges?|appointments?|data)|"
    r"create\s+and\s+update|post\s*/\s*put|real-?time\s+sync|two-?way|push(?:es|ing)?\s+(?:data|notes?|results?|orders?)|"
    r"files?\s+(?:directly\s+)?into\s+(?:the\s+)?(?:chart|ehr|emr)|unity\s+api|proprietary\s+api|rest\s+api)\b",
    re.I,
)
_T1_PATTERNS = re.compile(
    r"\b(read-?only|fhir\s+r4|uscdi|c-?cda|ccd\s+exchange|direct\s+messaging|hie\b|patient\s+access\s+api|bulk\s+fhir|documentreference)\b",
    re.I,
)


# Unambiguous non-production dev/staging/sandbox/test/demo/localhost listings published in live galleries
_DEV_JUNK_PATTERNS = re.compile(
    r"(?:^vendor\s+test\s+app|^test\s+application|^test\s+app\b|^api-dev$|^mdh\s+test$|^ib_test|^test_dyp|"
    r"\b(?:sandbox|localhost|nonprod|preprod)\b|"
    r"\((?:staging|stage|local|alpha|dev|test|demo)\)|"
    r"(?:^dev-|-dev$|\s+dev$|\s+stage$|\s+test$|-test$|_test\b|_demo\b|\s+demo(?:\s+v\d+)?$|"
    r"sandbox\s+testing|livewell\s+id\s+demo))",
    re.I,
)
_DEV_URL_RE = re.compile(r"https?://(?:dev|staging|stage|test|sandbox|qa|uat|localhost)\.", re.I)

# Single-clinic / individual provider practice self-registrations in open FHIR directories (e.g. eCW OpenDev)
_SINGLE_CLINIC_ORG_RE = re.compile(
    r"\b(medical\s+center|medical\s+group|health\s+center|community\s+health|clinic\b|pediatrics|"
    r"cardiology|dermatology|orthopedics|urology|oncology|hospital\b|physicians\b|"
    r"family\s+practice|family\s+medicine|urgent\s+care|primary\s+care|internal\s+medicine|"
    r"chiropractic|obstetrics|dental\b|eye\s+care|pain\s+management|neurology|"
    r"gastroenterology|podiatry|m\.d\.|p\.c\.|p\.a\.|pllc)\b",
    re.I,
)
_TECH_VENDOR_RE = re.compile(
    r"\b(software|tech|technologies|technology|ai\b|analytics|platform|systems|solutions|digital|cloud|labs|health\s+it|informatics|interop|data|networks?)\b",
    re.I,
)

# Netsmart raw categories that are public health infrastructure, medical supply, or hardware rather than third-party apps
_NETSMART_NON_APP_CATS = {
    "hie",
    "immunization registration",
    "supply",
    "dme",
    "end user devices and peripherals",
    "computing infrastructure",
}

# Netsmart brick-and-mortar diagnostic labs, LTC pharmacies/PBMs, and dispensing pump hardware
_NETSMART_PHYSICAL_NODE_NAMES = {
    "alverno laboratories", "horizon laboratory", "primex clinical laboratories",
    "sterling pathology national laboratories", "reliance labs", "genesislabs",
    "konza lab", "sherpa lab", "finlay", "procare", "labcorp", "quest diagnostics®",
    "omnicare®", "pharmerica®", "pharmcare usa", "onepoint patient care®",
    "pdc rx", "enclara pharmacia", "hospicechoice rx", "wise hospice options",
    "deltacarerx", "avacare, inc.", "ivek", "scilog", "big sky care connect",
}

# Explicit first-party / EHR-owned affiliate products appearing in their own marketplace
_FIRST_PARTY_SELF_LISTINGS: dict[str, tuple[str, ...]] = {
    "veradigm": ("veradigm payer insights", "veradigm followmyhealth", "veradigm ambient scribe"),
    "modmed": ("modernizing medicine", "klara"),
    "drchrono": ("drchrono by everhealth", "everhealth frontoffice +", "everhealth scribe", "drchrono immunization registries"),
    "eclinicalworks": ("sunoh.ai", "healow"),
    "matrixcare": ("brightree",),
    "pointclickcare": ("audacious inquiry",),
}


def classify_noise_and_depth(rec: dict[str, Any]) -> tuple[bool, str | None, bool, str, str]:
    """Return (is_non_api_or_service, noise_reason, is_vendor_native, depth_tier, depth_evidence)."""
    vid = rec["vendor_id"]
    ev = rec.get("integration_evidence") or {}
    raw_cats = rec.get("raw_categories") or []
    cats_lower = {clean_text(c).lower() for c in raw_cats if c}
    cats_str = " ".join(raw_cats)
    tier_str = rec.get("marketplace_tier") or ""
    app_name = clean_text(rec.get("app_name") or "")
    vendor_org = clean_text(rec.get("app_vendor_name") or "")
    app_low = app_name.lower()
    org_low = vendor_org.lower()
    ext_url_str = rec.get("external_url") or ""
    text = f"{app_name} {rec.get('summary', '')} {rec.get('description', '')} {cats_str} {tier_str}"
    is_native = bool(rec.get("is_vendor_native_hint"))

    # 0a. First-party / EHR-owned affiliate self-listings
    fp_matches = _FIRST_PARTY_SELF_LISTINGS.get(vid, ())
    if is_native or any(fp in app_low or fp in org_low for fp in fp_matches):
        is_native = True
        return (
            True,
            f"First-party / EHR-owned affiliate product ({app_name})",
            True,
            "T0",
            f"first_party_self_listing=true; vendor={vid}",
        )

    # 0b. Non-production dev / staging / sandbox / test / demo / localhost junk
    if (
        _DEV_JUNK_PATTERNS.search(app_name)
        or org_low in ("vendor test name", "test", "testing", "demo")
        or (vid == "eclinicalworks" and ev.get("directory_type") == "ecw_opendev_active_products" and _DEV_URL_RE.search(ext_url_str))
    ):
        return (
            True,
            f"Non-production test/dev/staging/sandbox listing ({app_name})",
            is_native,
            "T0",
            f"dev_sandbox_junk=true; app_name={app_name}",
        )

    # 0c. Single-clinic / local practice self-registered FHIR clients (not third-party software apps)
    if (
        vid == "eclinicalworks"
        and ev.get("directory_type") == "ecw_opendev_active_products"
        and _SINGLE_CLINIC_ORG_RE.search(vendor_org)
        and not _TECH_VENDOR_RE.search(vendor_org)
    ):
        return (
            True,
            f"Single-clinic / local practice self-registered FHIR client ({vendor_org})",
            is_native,
            "T0",
            f"ecw_single_clinic_client=true; company={vendor_org}",
        )

    # 1. Explicit non-API / service / consulting / hardware detection
    if rec.get("is_service_or_non_api_hint"):
        if vid == "epic":
            return True, f"Epic Supply Shop / Partner Services stage ({tier_str})", is_native, "T0", f"marketplace_stages={ev.get('stages')}"
        if vid == "pointclickcare":
            return True, "PointClickCare Business Partners tab (consulting/services)", is_native, "T0", "pcc_tab=business_partners"
        if vid == "athenahealth":
            return True, f"Non-product/consulting listing (productType={ev.get('product_type')})", is_native, "T0", f"product_type={ev.get('product_type')}; categories={cats_str[:120]}"
        return True, f"Service/hardware directory category ({cats_str[:100]})", is_native, "T0", f"raw_categories={cats_str[:120]}"

    # 1b. PointClickCare Network Partners (780 brick-and-mortar LTC pharmacies, labs & imaging nodes routed via OpenText/ELLKAY/MediMatrix)
    if vid == "pointclickcare" and ev.get("pcc_tab") == "network_partners":
        combined_pcc = f"{app_low} {org_low} {text.lower()}"
        if "opentext" in combined_pcc:
            return (
                True,
                "PCC Network Partner pass-through (OpenText EMR Integration lab/imaging node)",
                is_native,
                "T0",
                "pcc_tab=network_partners; aggregator=OpenText EMR Integration",
            )
        if "ellkay" in combined_pcc:
            return (
                True,
                "PCC Network Partner pass-through (Powered by ELLKAY lab/diagnostic node)",
                is_native,
                "T0",
                "pcc_tab=network_partners; aggregator=ELLKAY",
            )
        if "medimatrix" in combined_pcc:
            return (
                True,
                "PCC Network Partner pass-through (MediMatrix lab node)",
                is_native,
                "T0",
                "pcc_tab=network_partners; aggregator=MediMatrix",
            )
        return (
            True,
            "PCC Network Partner (local LTC pharmacy / lab / imaging node, not a standalone software app)",
            is_native,
            "T0",
            "pcc_tab=network_partners; local_provider_node=true",
        )

    # 1c. Epic non-software network programs (Payers, Aura diagnostic labs, Community Registries, Supplies on Time)
    if vid == "epic":
        stages = ev.get("stages") or []
        if any(s in stages for s in ("Payer Platform", "Blue Ribbon Payers")):
            return (
                True,
                f"Epic Payer network listing (health plan/insurer, not a third-party app; stages={stages})",
                is_native,
                "T0",
                f"epic_non_app_stage={stages}",
            )
        if "Aura" in stages:
            return (
                True,
                "Epic Aura diagnostic/genetic lab network node (not a standalone software app)",
                is_native,
                "T0",
                f"epic_non_app_stage={stages}",
            )
        if "Community Registries" in stages:
            return (
                True,
                "Epic clinical/quality registry feed (not a standalone software app)",
                is_native,
                "T0",
                f"epic_non_app_stage={stages}",
            )
        if "Supplies on Time" in stages:
            return (
                True,
                "Epic medical supply vendor listing (Supplies on Time)",
                is_native,
                "T0",
                f"epic_non_app_stage={stages}",
            )

    # 1d. Netsmart public health infrastructure (state HIEs & immunization registries), medical supplies/hardware, & brick-and-mortar labs/pharmacies
    if vid == "netsmart":
        if cats_lower & {"hie", "immunization registration"}:
            return (
                True,
                f"Public health infrastructure (state/regional HIE or immunization registry: {cats_str[:80]})",
                is_native,
                "T0",
                f"netsmart_public_health_node={cats_str[:100]}",
            )
        if cats_lower & {"supply", "dme", "end user devices and peripherals", "computing infrastructure"}:
            return (
                True,
                f"Medical supply, DME, or hardware vendor ({cats_str[:80]})",
                is_native,
                "T0",
                f"netsmart_supply_hardware={cats_str[:100]}",
            )
        if app_low in _NETSMART_PHYSICAL_NODE_NAMES:
            return (
                True,
                f"Physical lab, LTC pharmacy/PBM, or dispensing hardware ({app_name})",
                is_native,
                "T0",
                f"netsmart_physical_provider_node={app_name}",
            )

    # 1e. MatrixCare medical supply distributors / pharmacy distribution
    if vid == "matrixcare" and (
        cats_lower == {"supplies"}
        or app_low in ("medline", "mckesson", "cardinal health at-home", "optum hospice pharmacy services")
    ):
        return (
            True,
            f"Medical supply or pharmacy distributor ({app_name})",
            is_native,
            "T0",
            f"matrixcare_supply_distributor={app_name}",
        )

    # Check text for consulting/hardware-only with no API signal
    m_svc = _SERVICE_PATTERNS.search(f"{cats_str} {rec.get('summary', '')}")
    if m_svc and not _API_POSITIVE_PATTERNS.search(text) and not ev.get("has_prod_client_id"):
        return True, f"Service/hardware keyword match ({m_svc.group(0)}) without API evidence", is_native, "T0", f"keyword={m_svc.group(0)} in summary/categories"

    m_leg = _LEGACY_ONLY_PATTERNS.search(text)
    if m_leg and not _API_POSITIVE_PATTERNS.search(text) and not ev.get("has_prod_client_id") and vid not in ("athenahealth", "epic"):
        return True, f"Legacy exchange only ({m_leg.group(0)}) without API evidence", is_native, "T0", f"legacy_keyword={m_leg.group(0)}"

    # 2. Vendor-specific primary technical evidence (highest fidelity)
    if vid == "epic":
        stages = ev.get("stages") or []
        bp_cats = ev.get("blueprint_categories") or []
        if "Toolbox" in stages or bp_cats:
            return False, None, is_native, "T3", f"Epic Toolbox / Blueprint integration (stages={stages}, blueprint_cats={bp_cats[:3]})"
        if "Works with Epic MyChart" in stages or _T3_PATTERNS.search(text):
            m3 = _T3_PATTERNS.search(text)
            return False, None, is_native, "T3", f"Embedded Epic workflow ({m3.group(0) if m3 else stages})"
        if ev.get("has_prod_client_id") or ev.get("has_nonprod_client_id") or "Connection Hub" in stages:
            if _T1_PATTERNS.search(text) and not _T2_PATTERNS.search(text) and not ev.get("has_prod_client_id"):
                return False, None, is_native, "T1", f"Read-only exchange pattern on Epic stage={stages}"
            return (
                False,
                None,
                is_native,
                "T2",
                f"Epic Connection Hub live integration (prodClientId={ev.get('has_prod_client_id')}, stages={stages})",
            )
        return False, None, is_native, "U", f"Epic stage without disclosed API mechanism ({stages})"

    if vid == "athenahealth":
        det_i = ev.get("detail_integration") or {}
        badges = [b.lower() for b in (ev.get("badges") or [])]
        tier_val = (ev.get("tier") or "").lower()
        if det_i.get("embedded") or any("embed" in b for b in badges) or _T3_PATTERNS.search(text):
            m3 = _T3_PATTERNS.search(text)
            return False, None, is_native, "T3", f"Embedded athenaOne workflow (badges={ev.get('badges')}, match={m3.group(0) if m3 else 'embedded'})"
        if ev.get("total_connections") or tier_val in ("advanced", "standard", "basic", "accelerate", "premier") or ev.get("required_athena_products"):
            return (
                False,
                None,
                is_native,
                "T2",
                f"athenaOne REST API product (tier={ev.get('tier')}, connections={ev.get('total_connections')}, badges={ev.get('badges')})",
            )
        return False, None, is_native, "T1", f"athenahealth Marketplace product (designation={ev.get('designation')})"

    if vid == "oracle_health":
        if ev.get("smart_launch_detected") or _T3_PATTERNS.search(text):
            return False, None, is_native, "T3", f"Oracle Healthcare Marketplace SMART Launch / embedded Millennium app (filters={ev.get('product_filters')})"
        if _T2_PATTERNS.search(text):
            m2 = _T2_PATTERNS.search(text)
            return False, None, is_native, "T2", f"Oracle OPN Validated Millennium API app (write/bidirectional match: {m2.group(0)})"
        prods = [p for p in (ev.get("products") or []) if p]
        return False, None, is_native, "T2", f"Oracle OPN Validated Millennium Platform API listing ({', '.join(prods) if prods else 'Oracle Healthcare Marketplace'})"

    if vid == "veradigm":
        track = ev.get("expo_track")
        if track == "fhir_apps":
            return (
                False,
                None,
                is_native,
                "T1",
                f"Veradigm App Expo FHIR track ({ev.get('fhir_type')}, R4={ev.get('fhir_r4')}, R2={ev.get('fhir_r2')}); Veradigm FHIR API is documented read-only",
            )
        if _T3_PATTERNS.search(text):
            m3 = _T3_PATTERNS.search(text)
            return False, None, is_native, "T3", f"Veradigm Certified App with embedded/SMART workflow ({m3.group(0)})"
        return (
            False,
            None,
            is_native,
            "T2",
            f"Veradigm Certified Application (Unity/Practice Fusion proprietary API; compat={ev.get('compatible_ehrs')})",
        )

    if vid == "nextgen":
        if _T3_PATTERNS.search(text):
            m3 = _T3_PATTERNS.search(text)
            return False, None, is_native, "T3", f"NextGen API Marketplace embedded/SMART workflow ({m3.group(0)})"
        if _T2_PATTERNS.search(text):
            m2 = _T2_PATTERNS.search(text)
            return False, None, is_native, "T2", f"NextGen API Marketplace bidirectional/API integration ({m2.group(0)})"
        return False, None, is_native, "T2", "Listed in NextGen API Marketplace (Enterprise/Office proprietary & FHIR APIs)"

    if vid == "pointclickcare":
        if _T3_PATTERNS.search(text):
            m3 = _T3_PATTERNS.search(text)
            return False, None, is_native, "T3", f"PointClickCare Integrated Solution embedded workflow ({m3.group(0)})"
        if _T2_PATTERNS.search(text) or "post" in (ev.get("integration_details") or "").lower() or "put" in (ev.get("integration_details") or "").lower():
            return False, None, is_native, "T2", "PointClickCare Integrated Solution (Partner API bidirectional/write)"
        if "get" in (ev.get("integration_details") or "").lower():
            return False, None, is_native, "T1", "PointClickCare Integrated Solution (GET/read integration details)"
        return False, None, is_native, "T2", "PointClickCare Integrated Solutions Partner API listing"

    if vid == "greenway":
        lt = (ev.get("launch_type") or "").lower()
        if "ehr" in lt or "embedded" in lt or _T3_PATTERNS.search(text):
            return False, None, is_native, "T3", f"Greenway App Gallery SMART EHR Launch app (launch_type={ev.get('launch_type')}, facing={ev.get('facing')}, scopes={ev.get('scopes_count')})"
        if ev.get("has_write_scope"):
            return False, None, is_native, "T2", f"Greenway App Gallery app with write scopes (scopes={ev.get('scopes_count')}, products={ev.get('products')})"
        return (
            False,
            None,
            is_native,
            "T1",
            f"Greenway App Gallery FHIR read-only app (launch_type={ev.get('launch_type')}, facing={ev.get('facing')}, client_id={ev.get('has_client_id')}, scopes={ev.get('scopes_count')})",
        )

    if vid == "altera":
        if _T3_PATTERNS.search(text):
            m3 = _T3_PATTERNS.search(text)
            return False, None, is_native, "T3", f"Altera App Expo Certified App with embedded/SMART workflow ({m3.group(0)})"
        return (
            False,
            None,
            is_native,
            "T2",
            f"Altera App Expo Certified Application (Sunrise/TouchWorks/Paragon/Unity API; products={ev.get('coveo_products')})",
        )

    if vid == "drchrono":
        if _T3_PATTERNS.search(text):
            m3 = _T3_PATTERNS.search(text)
            return False, None, is_native, "T3", f"DrChrono Marketplace App with embedded workflow ({m3.group(0)})"
        if ev.get("oauth_rest_v4_ecosystem"):
            return (
                False,
                None,
                is_native,
                "T2",
                f"DrChrono Partner Marketplace software app (OAuth REST v4 read/write ecosystem; platforms={ev.get('platforms')})",
            )
        return False, None, is_native, "U", "DrChrono listing without disclosed API integration mechanism"

    if vid == "eclinicalworks" and ev.get("directory_type") == "ecw_opendev_active_products":
        if ev.get("is_smart_launch") or _T3_PATTERNS.search(text):
            return (
                False,
                None,
                is_native,
                "T3",
                f"eCW OpenDev Active Product SMART Launch / embedded FHIR R4 app (bulk={ev.get('is_bulk_fhir')})",
            )
        if _T2_PATTERNS.search(text):
            m2 = _T2_PATTERNS.search(text)
            return (
                False,
                None,
                is_native,
                "T2",
                f"eCW OpenDev Active Product stating write/bidirectional integration ({m2.group(0)})",
            )
        return (
            False,
            None,
            is_native,
            "T1",
            f"eCW OpenDev Active Product FHIR R4 read/exchange app (bulk={ev.get('is_bulk_fhir')}; fhir.eclinicalworks.com)",
        )

    if vid == "healthie":
        if _T3_PATTERNS.search(text) or "embedded" in text.lower():
            return False, None, is_native, "T3", "Healthie Harbor embedded workflow app (GraphQL API + embedded Harbor UI)"
        return False, None, is_native, "T2", "Healthie Harbor API integration (Healthie GraphQL read/write API + webhooks)"

    if vid == "elation":
        tl = text.lower()
        if _T3_PATTERNS.search(text) or any(k in tl for k in ("without leaving elation", "inside elation", "through elation", "in the chart before the visit")):
            return False, None, is_native, "T3", "Elation Partner Hub embedded in-chart workflow app (Elation REST v2 + webhooks / SMART on FHIR)"
        return False, None, is_native, "T2", "Elation Partner Hub bidirectional software integration (Elation REST v2 207-path API + webhooks)"

    if vid == "canvas_medical":
        return (
            False,
            None,
            is_native,
            "T3",
            f"Canvas Extensions Python SDK embedded third-party integration (sdk_version={ev.get('sdk_version')}, repo={ev.get('github_url') or 'Canvas Extensions'})",
        )

    if vid == "ontada":
        sver = ev.get("smart_version")
        cats_l = [c.lower() for c in (rec.get("raw_categories") or [])]
        if sver and ("ehr-integ" in cats_l or "provider" in cats_l or _T3_PATTERNS.search(text)):
            return (
                False,
                None,
                is_native,
                "T3",
                f"Ontada App Marketplace SMART on FHIR v{sver} embedded iKnowMed G2 provider app (categories={cats_l[:4]})",
            )
        if sver:
            return (
                False,
                None,
                is_native,
                "T2",
                f"Ontada App Marketplace SMART on FHIR v{sver} app on iKnowMed G2",
            )

    if vid == "medplum":
        if "iframe" in text.lower() or "embedded" in text.lower() or _T3_PATTERNS.search(text):
            return (
                False,
                None,
                is_native,
                "T3",
                "Medplum prebuilt integration with embedded UI + full-CRUD FHIR R4 & Medplum Bots",
            )
        return (
            False,
            None,
            is_native,
            "T2",
            "Medplum prebuilt bidirectional integration using full-CRUD FHIR R4 (146/146 resources) & Medplum Bots",
        )

    # Vendors whose public catalogs do NOT disclose per-app technical API scopes (ModMed, Netsmart, eCW curated, MEDITECH, AdvancedMD, MatrixCare, Tebra, CGM, TruBridge, WellSky, Qualifacts, Nextech, Homecare Homebase)
    if _T3_PATTERNS.search(text):
        m3 = _T3_PATTERNS.search(text)
        return False, None, is_native, "T3", f"Public description states embedded/SMART workflow ({m3.group(0)})"
    if _T2_PATTERNS.search(text):
        m2 = _T2_PATTERNS.search(text)
        return False, None, is_native, "T2", f"Public description states write/bidirectional API ({m2.group(0)})"
    if _T1_PATTERNS.search(text):
        m1 = _T1_PATTERNS.search(text)
        return False, None, is_native, "T1", f"Public description states FHIR/HIE/document exchange ({m1.group(0)})"

    return False, None, is_native, "U", f"Public {vid} listing does not disclose API endpoints, directionality, or auth scopes"


def classify_taxonomy(rec: dict[str, Any], taxonomy: list[dict[str, Any]], is_non_api: bool) -> tuple[str, str]:
    """Map listing to standardized 14-category taxonomy with evidence string."""
    if is_non_api:
        return "services_consulting_other", "Classified as non-API service/consulting/hardware"

    cats_text = " ".join(rec.get("raw_categories") or []).lower()
    title_text = f"{rec.get('app_name', '')} {rec.get('app_vendor_name', '')}".lower()
    body_text = f"{rec.get('summary', '')} {rec.get('description', '')}".lower()

    best_cat = "specialty_clinical_workflows"
    best_score = 0
    best_match = "default_fallback"

    for cat in taxonomy:
        if cat["id"] == "services_consulting_other":
            continue
        score = 0
        matched_kws: list[str] = []
        for kw in cat["keywords"]:
            kw_l = kw.lower()
            # Weight category label matches highest, then title, then body
            if kw_l in cats_text:
                score += 6
                matched_kws.append(f"cat:{kw}")
            elif kw_l in title_text:
                score += 4
                matched_kws.append(f"title:{kw}")
            elif kw_l in body_text:
                score += 2
                matched_kws.append(f"body:{kw}")
        if score > best_score:
            best_score = score
            best_cat = cat["id"]
            best_match = ", ".join(matched_kws[:4])

    if best_score == 0:
        return "workforce_operations", "no_keyword_match_default"
    return best_cat, best_match


def resolve_entities(
    enriched_records: list[dict[str, Any]],
    adjudication: dict[str, Any],
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Cross-EHR entity resolution using post-redirect root domains, adjudicated aliases,
    exact normalized names, and RapidFuzz blocked fuzzy clustering."""
    domain_aliases: dict[str, str] = adjudication.get("domain_aliases") or {}
    name_aliases: dict[str, str] = adjudication.get("name_aliases") or {}
    generic_domains: set[str] = set(adjudication.get("generic_domains_excluded_from_domain_merge") or [])
    never_merge: set[tuple[str, str]] = {
        tuple(sorted((a.lower(), b.lower()))) for a, b in (adjudication.get("never_merge_pairs") or [])
    }

    # Union-Find over record indices
    n = len(enriched_records)
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def _is_isolated_node(rec: dict[str, Any]) -> bool:
        nr = (rec.get("noise_reason") or "").lower()
        return (
            "pcc network partner" in nr
            or "non-production test/dev/staging/sandbox" in nr
            or "single-clinic" in nr
        )

    def union(i: int, j: int, method: str, conf: float) -> bool:
        ri, rj = find(i), find(j)
        if ri == rj:
            return False
        # Never merge PCC Network Partner pass-throughs (ELLKAY/OpenText labs) or dev/sandbox junk into software apps
        if _is_isolated_node(enriched_records[i]) or _is_isolated_node(enriched_records[j]):
            return False
        # Check never_merge guardrails
        ci = enriched_records[i]["_core_key"]
        cj = enriched_records[j]["_core_key"]
        for a, b in never_merge:
            if (a in ci and b in cj) or (b in ci and a in cj):
                return False
        parent[rj] = ri
        for idx in (i, j):
            if conf > enriched_records[idx].get("_res_conf", 0.0):
                enriched_records[idx]["_res_method"] = method
                enriched_records[idx]["_res_conf"] = conf
        return True

    # Precompute keys
    for r in enriched_records:
        raw_dom = r.get("final_root_domain") or extract_root_domain(r.get("external_url"))
        if raw_dom:
            raw_dom = domain_aliases.get(raw_dom, raw_dom)
        r["_resolved_domain"] = None if (not raw_dom or raw_dom in generic_domains) else raw_dom

        nm_app = normalize_name(r.get("app_name"))
        nm_ven = normalize_name(r.get("app_vendor_name"))
        core_app = normalize_vendor_core(r.get("app_name"))
        core_ven = normalize_vendor_core(r.get("app_vendor_name"))

        # Guard against iPaaS / integration-broker pass-through listings (e.g., Healthie apps linking to keragon.com,
        # or eCW/Greenway client FHIR apps submitted under vendor "Redox" like "ElevateHT - Redox FHIR App" / "Cozeva/Vatica^Redox")
        is_keragon_broker = raw_dom == "keragon.com" and "keragon" not in nm_app and "keragon" not in nm_ven
        is_redox_proxy = core_ven == "redox" and not nm_app.startswith("redox")
        if is_keragon_broker or (is_redox_proxy and raw_dom == "redoxengine.com"):
            r["_resolved_domain"] = None

        # For PCC Network Partner pass-throughs (e.g. OpenText / ELLKAY / MediMatrix) and Redox-proxied client apps,
        # key by the client app/lab name rather than the middleware aggregator
        is_pcc_net = r.get("vendor_id") == "pointclickcare" and (r.get("integration_evidence") or {}).get("pcc_tab") == "network_partners"
        is_aggregator_passthrough = is_pcc_net or is_redox_proxy
        r["_is_aggregator_passthrough"] = is_aggregator_passthrough

        # Check explicit alias table
        aliased = None
        if not is_aggregator_passthrough:
            for cand in (nm_app, nm_ven, core_app, core_ven):
                if cand in name_aliases:
                    aliased = name_aliases[cand]
                    break
            if not aliased:
                # Only allow substring matching for explicit multi-word product aliases (e.g. "dax copilot", "applied research works"),
                # never single-word EHR/vendor tokens that appear in third-party connector titles ("LogicNerve Veradigm Pilot")
                for k, v in name_aliases.items():
                    if " " in k and len(k) >= 5 and (k == nm_app or k == nm_ven or f" {k} " in f" {nm_app} "):
                        aliased = v
                        break

        r["_alias_key"] = aliased
        if is_aggregator_passthrough:
            r["_core_key"] = core_app or nm_app
        else:
            r["_core_key"] = aliased or (core_ven if (core_ven and len(core_ven) >= 3) else core_app) or nm_app
        r["_app_core"] = aliased or core_app or nm_app
        r["_res_method"] = "singleton"
        r["_res_conf"] = 0.0

    # Pass 1: Adjudicated alias exact match
    alias_buckets: dict[str, list[int]] = defaultdict(list)
    for i, r in enumerate(enriched_records):
        if r["_alias_key"]:
            alias_buckets[r["_alias_key"]].append(i)
    for idxs in alias_buckets.values():
        for j in idxs[1:]:
            union(idxs[0], j, "adjudicated_alias", 1.0)

    # Pass 2: Exact post-redirect root domain match (highest deterministic precision)
    dom_buckets: dict[str, list[int]] = defaultdict(list)
    for i, r in enumerate(enriched_records):
        if r["_resolved_domain"]:
            dom_buckets[r["_resolved_domain"]].append(i)
    for idxs in dom_buckets.values():
        for j in idxs[1:]:
            union(idxs[0], j, "domain_exact", 0.99)

    # Pass 3: Exact normalized core vendor/app name match (for listings without external URLs, e.g., ModMed/Netsmart)
    name_buckets: dict[str, list[int]] = defaultdict(list)
    for i, r in enumerate(enriched_records):
        for k in {r["_core_key"], r["_app_core"]}:
            if k and len(k) >= 4:
                name_buckets[k].append(i)
    for k, idxs in name_buckets.items():
        if len(idxs) > 20:
            # Skip overly generic words like "health" or "care"
            continue
        for j in idxs[1:]:
            # Avoid merging two records that have DIFFERENT non-null resolved domains!
            d1 = enriched_records[idxs[0]]["_resolved_domain"]
            d2 = enriched_records[j]["_resolved_domain"]
            if d1 and d2 and d1 != d2:
                continue
            union(idxs[0], j, "name_exact", 0.95)

    # Pass 4: RapidFuzz blocked fuzzy matching across distinct EHR vendors
    prefix_blocks: dict[str, list[int]] = defaultdict(list)
    for i, r in enumerate(enriched_records):
        ck = r["_core_key"]
        if len(ck) >= 5:
            prefix_blocks[ck[:4]].append(i)

    for block_idxs in prefix_blocks.values():
        if len(block_idxs) < 2 or len(block_idxs) > 80:
            continue
        for a_pos in range(len(block_idxs)):
            i = block_idxs[a_pos]
            ri = enriched_records[i]
            for b_pos in range(a_pos + 1, len(block_idxs)):
                j = block_idxs[b_pos]
                rj = enriched_records[j]
                if ri["vendor_id"] == rj["vendor_id"]:
                    continue
                if find(i) == find(j):
                    continue
                d1, d2 = ri["_resolved_domain"], rj["_resolved_domain"]
                if d1 and d2 and d1 != d2:
                    continue
                score = fuzz.token_sort_ratio(ri["_core_key"], rj["_core_key"])
                if score >= 93:
                    union(i, j, "rapidfuzz_blocked", round(score / 100.0, 3))

    # Build canonical entities
    clusters: dict[int, list[int]] = defaultdict(list)
    for i in range(n):
        clusters[find(i)].append(i)

    canonical_map: dict[str, dict[str, Any]] = {}
    for root_idx, member_idxs in clusters.items():
        members = [enriched_records[m] for m in member_idxs]
        # Pick best display name (prefer shortest clean vendor/app name from high-metadata EHRs)
        domains = Counter(m["_resolved_domain"] for m in members if m["_resolved_domain"])
        best_domain = domains.most_common(1)[0][0] if domains else None
        # Prefer name from canonical alias or most common vendor/app name
        alias_names = [m["_alias_key"] for m in members if m["_alias_key"]]
        cand_names = [
            (m["app_name"] if m.get("_is_aggregator_passthrough") else (m["app_vendor_name"] or m["app_name"]))
            for m in members
            if (m.get("app_vendor_name") or m.get("app_name"))
        ]
        # Pick the shortest non-empty reasonable name or most frequent
        name_counts = Counter(cand_names)
        best_name = name_counts.most_common(1)[0][0] if name_counts else f"Entity_{root_idx}"
        if alias_names:
            # Prefer a nice display name matching the alias
            for cn in sorted(cand_names, key=len):
                if alias_names[0] in normalize_name(cn):
                    best_name = cn
                    break

        cat_counts = Counter(m["taxonomy_category"] for m in members)
        primary_cat = cat_counts.most_common(1)[0][0]
        ehr_set = sorted({m["vendor_id"] for m in members})
        tier_rank = {"T3": 4, "T2": 3, "T1": 2, "U": 1, "T0": 0}
        max_tier = max((m["depth_tier"] for m in members), key=lambda t: tier_rank.get(t, 0))
        any_live = any(m["liveness_status"] in ("live", "redirect_live", "live_waf_403") for m in members)
        all_service = all(m["is_non_api_or_service"] for m in members)

        slug_base = re.sub(r"[^a-z0-9]+", "-", (best_domain or normalize_vendor_core(best_name) or f"ent-{root_idx}").lower()).strip("-")
        cid = f"app_{slug_base[:48]}_{root_idx}"

        canonical_map[cid] = {
            "canonical_app_id": cid,
            "canonical_name": best_name,
            "primary_domain": best_domain,
            "primary_category": primary_cat,
            "ehr_count": len(ehr_set),
            "ehr_list": ehr_set,
            "observation_count": len(members),
            "max_depth_tier": max_tier,
            "is_non_api_or_service": all_service,
            "has_live_url": any_live,
        }
        for m in members:
            m["canonical_app_id"] = cid
            m["resolution_method"] = m["_res_method"]
            m["resolution_confidence"] = m["_res_conf"] if m["_res_conf"] > 0 else 1.0

    return enriched_records, canonical_map


def build_warehouse() -> None:
    vendors_cfg = json.loads((CONFIG_DIR / "vendors.json").read_text(encoding="utf-8"))["vendors"]
    taxonomy_cfg = json.loads((CONFIG_DIR / "taxonomy.json").read_text(encoding="utf-8"))["categories"]
    adjudication_cfg = json.loads((CONFIG_DIR / "entity_adjudication.json").read_text(encoding="utf-8"))

    raw_listings = json.loads((RAW_DIR / "marketplaces" / "all_raw_listings.json").read_text(encoding="utf-8"))
    crawl_manifest = json.loads((AUDITS_DIR / "crawl_manifest.json").read_text(encoding="utf-8"))
    reg_summary = json.loads((RAW_DIR / "regulatory" / "regulatory_summary.json").read_text(encoding="utf-8"))

    liveness_path = RAW_DIR / "liveness" / "liveness_audit.json"
    liveness_by_url: dict[str, dict[str, Any]] = {}
    if liveness_path.exists():
        liveness_by_url = json.loads(liveness_path.read_text(encoding="utf-8")).get("results") or {}

    # Enrich every raw listing with noise flags, depth tier + evidence, taxonomy, and liveness
    enriched: list[dict[str, Any]] = []
    for rec in raw_listings:
        is_noise, noise_reason, is_native, depth_tier, depth_evidence = classify_noise_and_depth(rec)
        tax_cat, tax_evidence = classify_taxonomy(rec, taxonomy_cfg, is_noise)
        ext_u = normalize_url(rec.get("external_url"))
        liv = liveness_by_url.get(ext_u) if ext_u else None
        liv_status = liv["liveness_status"] if liv else "no_url"
        final_u = liv.get("final_url") if liv else ext_u
        final_dom = (liv.get("final_root_domain") if liv else None) or extract_root_domain(ext_u)

        item = dict(rec)
        item.update({
            "is_non_api_or_service": is_noise,
            "noise_reason": noise_reason,
            "is_vendor_native": is_native,
            "depth_tier": depth_tier,
            "depth_tier_evidence": depth_evidence,
            "taxonomy_category": tax_cat,
            "taxonomy_evidence": tax_evidence,
            "liveness_status": liv_status,
            "http_status": liv.get("http_status") if liv else None,
            "final_url": final_u,
            "final_root_domain": final_dom,
            "liveness_checked_at": liv.get("checked_at") if liv else None,
        })
        enriched.append(item)

    enriched, canonical_map = resolve_entities(enriched, adjudication_cfg)

    # Write DuckDB database with all 7 required relational tables
    db_path = DB_DIR / "ehr_marketplaces.duckdb"
    if db_path.exists():
        db_path.unlink()
    con = duckdb.connect(str(db_path))

    con.execute("""
        CREATE TABLE ehr_vendors (
            vendor_id VARCHAR PRIMARY KEY,
            display_name VARCHAR NOT NULL,
            legal_name VARCHAR NOT NULL,
            primary_segment VARCHAR,
            marketplace_name VARCHAR,
            portal_url VARCHAR,
            developer_portal_url VARCHAR,
            section_170_404_url VARCHAR,
            proprietary_api_docs_url VARCHAR,
            proprietary_api_summary VARCHAR,
            developer_registration_url VARCHAR,
            registration_mechanism VARCHAR,
            registration_notes VARCHAR,
            product_scope_note VARCHAR
        );

        CREATE TABLE raw_listings (
            vendor_id VARCHAR NOT NULL,
            external_id VARCHAR NOT NULL,
            app_name VARCHAR NOT NULL,
            app_vendor_name VARCHAR,
            summary VARCHAR,
            description VARCHAR,
            raw_categories_json VARCHAR,
            marketplace_tier VARCHAR,
            listing_url VARCHAR,
            external_url VARCHAR,
            created_at VARCHAR,
            updated_at VARCHAR,
            integration_evidence_json VARCHAR,
            source_url VARCHAR NOT NULL,
            raw_payload_sha256 VARCHAR NOT NULL,
            fetched_at VARCHAR NOT NULL,
            PRIMARY KEY (vendor_id, external_id)
        );

        CREATE TABLE canonical_apps (
            canonical_app_id VARCHAR PRIMARY KEY,
            canonical_name VARCHAR NOT NULL,
            primary_domain VARCHAR,
            primary_category VARCHAR NOT NULL,
            ehr_count INTEGER NOT NULL,
            ehr_list_json VARCHAR NOT NULL,
            observation_count INTEGER NOT NULL,
            max_depth_tier VARCHAR NOT NULL,
            is_non_api_or_service BOOLEAN NOT NULL,
            has_live_url BOOLEAN NOT NULL
        );

        CREATE TABLE marketplace_observations (
            vendor_id VARCHAR NOT NULL,
            external_id VARCHAR NOT NULL,
            canonical_app_id VARCHAR NOT NULL,
            app_name VARCHAR NOT NULL,
            app_vendor_name VARCHAR,
            taxonomy_category VARCHAR NOT NULL,
            taxonomy_evidence VARCHAR,
            depth_tier VARCHAR NOT NULL,
            depth_tier_evidence VARCHAR NOT NULL,
            is_non_api_or_service BOOLEAN NOT NULL,
            noise_reason VARCHAR,
            is_vendor_native BOOLEAN NOT NULL,
            resolution_method VARCHAR NOT NULL,
            resolution_confidence DOUBLE NOT NULL,
            liveness_status VARCHAR NOT NULL,
            http_status INTEGER,
            final_url VARCHAR,
            final_root_domain VARCHAR,
            listing_url VARCHAR,
            source_url VARCHAR NOT NULL,
            raw_payload_sha256 VARCHAR NOT NULL,
            fetched_at VARCHAR NOT NULL,
            PRIMARY KEY (vendor_id, external_id)
        );

        CREATE TABLE api_capabilities (
            vendor_id VARCHAR PRIMARY KEY,
            chpl_active_g10_count INTEGER,
            chpl_products_json VARCHAR,
            lantern_total_endpoints INTEGER,
            lantern_http_200_endpoints INTEGER,
            lantern_fhir_r4_endpoints INTEGER,
            lantern_smart_200_endpoints INTEGER,
            lantern_median_response_sec DOUBLE,
            lantern_list_sources_json VARCHAR,
            probed_fhir_base_url VARCHAR,
            fhir_version VARCHAR,
            fhir_total_resources INTEGER,
            fhir_read_resource_count INTEGER,
            fhir_write_resource_count INTEGER,
            fhir_write_resources_json VARCHAR,
            smart_supports_ehr_launch BOOLEAN,
            smart_supports_standalone_launch BOOLEAN,
            smart_supports_v2 BOOLEAN,
            smart_scopes_count INTEGER,
            smart_write_scopes_count INTEGER,
            smart_capabilities_json VARCHAR,
            fhir_artifact_sha256 VARCHAR,
            smart_artifact_sha256 VARCHAR,
            captured_at VARCHAR,
            fhir_raw_metadata_write_count INTEGER,
            fhir_public_write_count INTEGER,
            fhir_partner_write_count INTEGER,
            fhir_write_access_tier VARCHAR,
            is_fhir_engine_facade BOOLEAN,
            fhir_facade_note VARCHAR,
            open_consumer_read_count INTEGER,
            open_consumer_write_count INTEGER
        );

        CREATE TABLE commercial_terms (
            vendor_id VARCHAR PRIMARY KEY,
            sandbox_access VARCHAR,
            developer_membership_fee VARCHAR,
            marketplace_listing_fee VARCHAR,
            provider_api_fee_note VARCHAR,
            commercial_friction_level VARCHAR,
            section_170_404_url VARCHAR,
            proprietary_api_summary VARCHAR,
            published_benchmark_source VARCHAR,
            published_benchmark_note VARCHAR,
            pricing_transparency VARCHAR,
            write_fee_model VARCHAR,
            pricing_json VARCHAR
        );

        CREATE TABLE vendor_mcp_ai (
            vendor_id VARCHAR PRIMARY KEY,
            mcp_classification VARCHAR NOT NULL,
            mcp_stage VARCHAR NOT NULL,
            mcp_direction VARCHAR NOT NULL,
            mcp_access_tier VARCHAR NOT NULL,
            mcp_url VARCHAR,
            mcp_summary VARCHAR NOT NULL,
            third_party_mcp_wrappers_json VARCHAR NOT NULL,
            native_ai_products_json VARCHAR NOT NULL,
            byom_posture VARCHAR NOT NULL,
            byom_summary VARCHAR NOT NULL,
            citations_json VARCHAR NOT NULL
        );

        CREATE TABLE vendor_public_claims (
            vendor_id VARCHAR NOT NULL,
            claim_index INTEGER NOT NULL,
            category VARCHAR NOT NULL,
            claim_summary VARCHAR NOT NULL,
            source_title VARCHAR NOT NULL,
            source_date VARCHAR NOT NULL,
            source_url VARCHAR NOT NULL,
            empirical_verification_note VARCHAR NOT NULL,
            PRIMARY KEY (vendor_id, claim_index)
        );

        CREATE TABLE coverage_audits (
            vendor_id VARCHAR PRIMARY KEY,
            portal_url VARCHAR NOT NULL,
            backing_endpoints_json VARCHAR NOT NULL,
            capture_method VARCHAR NOT NULL,
            portal_reported_total INTEGER,
            unique_retrieved_count INTEGER NOT NULL,
            pagination_limits VARCHAR,
            coverage_status VARCHAR NOT NULL,
            gate_notes VARCHAR,
            artifact_count INTEGER NOT NULL,
            audited_at VARCHAR NOT NULL
        );
    """)

    # Populate ehr_vendors, commercial_terms, vendor_mcp_ai & vendor_public_claims
    for v in vendors_cfg:
        con.execute(
            "INSERT INTO ehr_vendors VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                v["vendor_id"], v["display_name"], v["legal_name"], v["primary_segment"],
                v["marketplace_name"], v["portal_url"], v["developer_portal_url"],
                v["section_170_404_url"], v["proprietary_api_docs_url"], v["proprietary_api_summary"],
                v.get("developer_registration_url"),
                v.get("registration_mechanism"),
                v.get("registration_notes"),
                v.get("product_scope_note"),
            ],
        )
        bm = v.get("published_benchmark") or {}
        pr = v.get("pricing") or {}
        wp = pr.get("write_and_partner_apis") or {}
        con.execute(
            "INSERT INTO commercial_terms VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                v["vendor_id"], v["sandbox_access"], v["developer_membership_fee"],
                v["marketplace_listing_fee"], v["provider_api_fee_note"], v["commercial_friction_level"],
                v["section_170_404_url"], v["proprietary_api_summary"],
                bm.get("source"), bm.get("reported_note"),
                pr.get("pricing_transparency"),
                wp.get("fee_model"),
                json.dumps(pr),
            ],
        )
        ma = v.get("mcp_and_ai") or {}
        con.execute(
            "INSERT INTO vendor_mcp_ai VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                v["vendor_id"],
                ma.get("mcp_classification", "none"),
                ma.get("mcp_stage", "n_a"),
                ma.get("mcp_direction", "none"),
                ma.get("mcp_access_tier", "n_a"),
                ma.get("mcp_url"),
                ma.get("mcp_summary", ""),
                json.dumps(ma.get("third_party_mcp_wrappers") or []),
                json.dumps(ma.get("native_ai_products") or []),
                ma.get("byom_posture", "partner_gated_3p_ai"),
                ma.get("byom_summary", ""),
                json.dumps(ma.get("citations") or []),
            ],
        )
        for c_idx, clm in enumerate(v.get("public_claims") or []):
            con.execute(
                "INSERT INTO vendor_public_claims VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    v["vendor_id"],
                    c_idx,
                    clm.get("category", "ecosystem"),
                    clm.get("claim_summary", ""),
                    clm.get("source_title", ""),
                    clm.get("source_date", ""),
                    clm.get("source_url", ""),
                    clm.get("empirical_verification_note", ""),
                ],
            )

    # Populate raw_listings & marketplace_observations inside a single transaction
    con.begin()
    con.executemany(
        "INSERT INTO raw_listings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            [
                item["vendor_id"], item["external_id"], item["app_name"], item.get("app_vendor_name"),
                item.get("summary"), item.get("description"), json.dumps(item.get("raw_categories") or []),
                item.get("marketplace_tier"), item.get("listing_url"), item.get("external_url"),
                item.get("created_at"), item.get("updated_at"), json.dumps(item.get("integration_evidence") or {}),
                item["source_url"], item["raw_payload_sha256"], item["fetched_at"],
            ]
            for item in enriched
        ],
    )
    con.executemany(
        "INSERT INTO marketplace_observations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            [
                item["vendor_id"], item["external_id"], item["canonical_app_id"], item["app_name"],
                item.get("app_vendor_name"), item["taxonomy_category"], item["taxonomy_evidence"],
                item["depth_tier"], item["depth_tier_evidence"], item["is_non_api_or_service"],
                item["noise_reason"], item["is_vendor_native"], item["resolution_method"],
                item["resolution_confidence"], item["liveness_status"], item["http_status"],
                item["final_url"], item["final_root_domain"], item.get("listing_url"),
                item["source_url"], item["raw_payload_sha256"], item["fetched_at"],
            ]
            for item in enriched
        ],
    )

    # Populate canonical_apps
    con.executemany(
        "INSERT INTO canonical_apps VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            [
                c["canonical_app_id"], c["canonical_name"], c["primary_domain"], c["primary_category"],
                c["ehr_count"], json.dumps(c["ehr_list"]), c["observation_count"],
                c["max_depth_tier"], c["is_non_api_or_service"], c["has_live_url"],
            ]
            for c in canonical_map.values()
        ],
    )
    con.commit()

    # Populate api_capabilities
    chpl_vendors = (reg_summary.get("chpl") or {}).get("vendors") or {}
    for vid, rdata in (reg_summary.get("vendors") or {}).items():
        lan = rdata.get("lantern") or {}
        fcap = rdata.get("fhir_capability") or {}
        sconf = rdata.get("smart_configuration") or {}
        ch = chpl_vendors.get(vid) or {}
        con.execute(
            "INSERT INTO api_capabilities VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                vid,
                ch.get("active_g10_listings_count"),
                json.dumps([x.get("product") for x in (ch.get("listings") or [])]),
                lan.get("total_endpoints"),
                lan.get("http_200_endpoints"),
                lan.get("fhir_r4_endpoints"),
                lan.get("smart_200_endpoints"),
                lan.get("median_response_sec"),
                json.dumps(lan.get("list_sources") or []),
                fcap.get("probed_base_url"),
                fcap.get("fhir_version"),
                fcap.get("total_resources"),
                fcap.get("read_resource_count"),
                fcap.get("write_resource_count"),
                json.dumps(fcap.get("write_resources") or []),
                sconf.get("supports_ehr_launch"),
                sconf.get("supports_standalone_launch"),
                sconf.get("supports_smart_v2"),
                sconf.get("scopes_count"),
                sconf.get("write_scopes_count"),
                json.dumps(sconf.get("capabilities") or []),
                (fcap.get("artifact") or {}).get("sha256"),
                (sconf.get("artifact") or {}).get("sha256"),
                rdata.get("captured_at"),
                fcap.get("raw_metadata_write_count", fcap.get("write_resource_count", 0)),
                fcap.get("public_write_resource_count", 0),
                fcap.get("partner_write_resource_count", 0),
                fcap.get("write_access_tier", "no_write"),
                bool(fcap.get("is_engine_facade", False)),
                fcap.get("facade_or_policy_note"),
                fcap.get("open_consumer_read_count"),
                fcap.get("open_consumer_write_count"),
            ],
        )

    # Populate coverage_audits
    for m in crawl_manifest.get("vendors") or []:
        con.execute(
            "INSERT INTO coverage_audits VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                m["vendor_id"], m["portal_url"], json.dumps(m.get("backing_endpoints") or []),
                m["capture_method"], m.get("portal_reported_total"), m["unique_retrieved_count"],
                m.get("pagination_limits"), m["coverage_status"], m.get("gate_notes"),
                len(m.get("artifacts") or []), crawl_manifest.get("generated_at") or utc_now_iso(),
            ],
        )

    # Generate 50-record stratified audit sample CSV (Phase 3.4 deliverable)
    rng = random.Random(20261130)
    by_vendor: dict[str, list[dict[str, Any]]] = defaultdict(list)
    multi_ehr_obs: list[dict[str, Any]] = []
    for item in enriched:
        by_vendor[item["vendor_id"]].append(item)
        if canonical_map[item["canonical_app_id"]]["ehr_count"] >= 2:
            multi_ehr_obs.append(item)

    sample: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, str]] = set()
    vendor_pools: dict[str, list[dict[str, Any]]] = {}
    # Pass 1: Guarantee at least 1 record from EVERY active vendor with captured observations
    for vid in sorted(by_vendor.keys()):
        pool = list(by_vendor[vid])
        rng.shuffle(pool)
        vendor_pools[vid] = pool
        multi_p = [x for x in pool if canonical_map[x["canonical_app_id"]]["ehr_count"] >= 2]
        first = (multi_p[:1] or pool[:1])
        for item in first:
            key = (item["vendor_id"], item["external_id"])
            if key not in seen_pairs and len(sample) < 50:
                seen_pairs.add(key)
                sample.append(item)
    # Pass 2: Add a second diverse record per vendor where space allows
    for vid in sorted(vendor_pools.keys()):
        if len(sample) >= 50:
            break
        for item in vendor_pools[vid]:
            key = (item["vendor_id"], item["external_id"])
            if key not in seen_pairs:
                seen_pairs.add(key)
                sample.append(item)
                break
    # Pass 3: Fill any remaining slots up to 50 with multi-EHR merged observations for entity-resolution precision auditing
    rng.shuffle(multi_ehr_obs)
    for item in multi_ehr_obs:
        if len(sample) >= 50:
            break
        key = (item["vendor_id"], item["external_id"])
        if key not in seen_pairs:
            seen_pairs.add(key)
            sample.append(item)
    sample = sample[:50]

    audit_csv_path = AUDITS_DIR / "stratified_audit_sample_50.csv"
    with audit_csv_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow([
            "vendor_id", "external_id", "app_name", "app_vendor_name", "canonical_app_id",
            "canonical_ehr_count", "resolution_method", "resolution_confidence",
            "taxonomy_category", "depth_tier", "depth_tier_evidence",
            "is_non_api_or_service", "liveness_status", "listing_url", "final_url",
        ])
        for item in sample:
            w.writerow([
                item["vendor_id"], item["external_id"], item["app_name"], item.get("app_vendor_name"),
                item["canonical_app_id"], canonical_map[item["canonical_app_id"]]["ehr_count"],
                item["resolution_method"], item["resolution_confidence"],
                item["taxonomy_category"], item["depth_tier"], item["depth_tier_evidence"],
                item["is_non_api_or_service"], item["liveness_status"],
                item.get("listing_url"), item.get("final_url"),
            ])

    # Print summary stats from DuckDB
    print("\n=== DuckDB Warehouse Built Successfully ===")
    summary_rows = con.execute("""
        SELECT o.vendor_id,
               COUNT(*) AS raw_total,
               SUM(CASE WHEN NOT o.is_non_api_or_service THEN 1 ELSE 0 END) AS software_apps,
               SUM(CASE WHEN o.is_non_api_or_service THEN 1 ELSE 0 END) AS noise_t0,
               SUM(CASE WHEN o.depth_tier = 'T3' THEN 1 ELSE 0 END) AS t3,
               SUM(CASE WHEN o.depth_tier = 'T2' THEN 1 ELSE 0 END) AS t2,
               SUM(CASE WHEN o.depth_tier = 'T1' THEN 1 ELSE 0 END) AS t1,
               SUM(CASE WHEN o.depth_tier = 'U' THEN 1 ELSE 0 END) AS undisc,
               SUM(CASE WHEN o.liveness_status IN ('dead_4xx','dead_5xx','dns_or_conn_error') THEN 1 ELSE 0 END) AS dead_links
        FROM marketplace_observations o
        GROUP BY o.vendor_id
        ORDER BY raw_total DESC
    """).fetchall()
    print(f"{'VENDOR':15s} | {'RAW':>5s} | {'SW':>5s} | {'T0':>4s} | {'T3':>4s} | {'T2':>4s} | {'T1':>4s} | {'U':>4s} | {'DEAD':>4s}")
    print("-" * 76)
    for row in summary_rows:
        print(f"{row[0]:15s} | {row[1]:5d} | {row[2]:5d} | {row[3]:4d} | {row[4]:4d} | {row[5]:4d} | {row[6]:4d} | {row[7]:4d} | {row[8]:4d}")

    multi_cnt = con.execute("SELECT COUNT(*) FROM canonical_apps WHERE ehr_count >= 2").fetchone()[0]
    total_canon = con.execute("SELECT COUNT(*) FROM canonical_apps").fetchone()[0]
    print(f"\nCanonical entities: {total_canon} total ({multi_cnt} span >= 2 EHR marketplaces)")
    print(f"Stratified 50-record audit CSV written to {audit_csv_path}")
    con.close()


if __name__ == "__main__":
    build_warehouse()
