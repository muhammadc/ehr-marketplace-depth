"""Capture public proprietary API specifications (REST, WebServices/Interconnect, Unity, SOAP WSDL, OpenAPI)
across the 20-vendor EHR cohort with immutable SHA-256 archiving and explicit NDA/gate transparency classification.
"""
from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path
from typing import Any

import httpx
from bs4 import BeautifulSoup

from pipeline.common import RAW_DIR, clean_text, save_raw_artifact, utc_now_iso

PROP_DIR = RAW_DIR / "proprietary_specs"
HEADERS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36"}


def _infer_workflow_tags(text: str) -> list[str]:
    t = text.lower()
    tags = []
    if any(k in t for k in ("charge", "billing", "bill", "line_item", "fee_schedule", "superbill", "payment", "invoice", "cpt", "encoder")):
        tags.append("charge_posting")
    if any(k in t for k in ("claim", "eligibility", "insurance", "coverage", "eob", "remittance", "x12", "837", "835", "270", "prior auth")):
        tags.append("claims_eligibility")
    if any(k in t for k in ("appointment", "schedule", "slot", "availability", "check-in", "checkin", "waitlist", "exam_room")):
        tags.append("scheduling_write")
    if any(k in t for k in ("document", "note", "clinical_note", "ccda", "c-cda", "pdf", "scan", "dictat", "flowsheet", "summary", "mdm", "letter")):
        tags.append("clinical_notes_write")
    if any(k in t for k in ("patient", "demographic", "registration", "intake", "consent", "questionnaire", "person", "guarantor")):
        tags.append("patient_demographics_write")
    if any(k in t for k in ("order", "lab", "diagnostic", "radiology", "imaging", "referral", "service_request", "servicerequest", "result")):
        tags.append("orders_labs_write")
    if any(k in t for k in ("medication", "prescription", "pharmacy", "erx", "ncpdp", "rx", "drug", "formulary")):
        tags.append("medications_erx")
    if any(k in t for k in ("allergy", "allergies", "problem", "condition", "vital", "observation", "immunization", "vaccine", "procedure")):
        tags.append("clinical_chart_write")
    if any(k in t for k in ("message", "messaging", "inbox", "in basket", "inbasket", "task", "communication", "comm_log", "thread", "portal")):
        tags.append("messaging_inbox")
    if any(k in t for k in ("webhook", "subscription", "changed", "event", "notification", "adt")):
        tags.append("webhooks_events")
    if any(k in t for k in ("export", "bulk")):
        tags.append("bulk_export")
    return tags or ["other"]


def capture_athenahealth(client: httpx.Client) -> dict[str, Any]:
    url = "https://docs.athenahealth.com/v1/api/portalNavigation/api-documentation"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/athenahealth", "portal_navigation.json", r.content, url, {"status": r.status_code})
    data = r.json()

    routes: list[dict[str, Any]] = []
    seen: set[str] = set()

    def walk(node: Any, parent_section: str = "") -> None:
        if isinstance(node, list):
            for item in node:
                walk(item, parent_section)
            return
        if not isinstance(node, dict):
            return
        label = clean_text(node.get("linkText") or node.get("title") or "")
        href = (node.get("href") or "").strip()
        filters = node.get("matchesFilter") or []
        sec = parent_section
        if label and not href.startswith("/api/api-ref/"):
            sec = label
        if href.startswith("/api/api-ref/") and href not in seen:
            seen.add(href)
            slug = href.replace("/api/api-ref/", "")
            is_fhir = "FHIR" in " ".join(filters) or "fhir" in slug.lower()
            proto = "FHIR R4" if is_fhir else "athenaOne REST"
            routes.append({
                "route": f"/v1/{{practiceid}}/{slug}",
                "name": label or slug,
                "protocol": proto,
                "methods": ["GET", "POST", "PUT", "DELETE"] if not is_fhir else ["GET"],
                "category": sec or ("FHIR" if is_fhir else "athenaOne REST"),
                "workflows": _infer_workflow_tags(f"{label} {slug} {sec}"),
                "doc_url": f"https://docs.athenahealth.com{href}",
                "provenance": "official_public_spec",
            })
        for child_key in ("navItems", "children", "items", "subNavItems"):
            if child_key in node:
                walk(node[child_key], sec)

    walk(data)
    return {
        "vendor_id": "athenahealth",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Full public athenaOne REST API reference (235+ resource domains covering clinical, scheduling, billing/charges, claims, documents, and changed-data subscriptions) accessible without login.",
        "primary_spec_url": "https://docs.athenahealth.com/api/docs/athenaone-apis",
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_epic(client: httpx.Client) -> dict[str, Any]:
    pages = [
        ("WebServices", "https://open.epic.com/Interface/WebServices", "Interconnect Web Services (REST/SOAP)"),
        ("FHIR", "https://open.epic.com/Interface/FHIR", "Epic on FHIR / SMART"),
        ("HL7v2", "https://open.epic.com/Interface/HL7v2", "HL7v2 Interface"),
        ("X12", "https://open.epic.com/Interface/X12", "X12 EDI"),
        ("NCPDP", "https://open.epic.com/Interface/NCPDP", "NCPDP Pharmacy"),
    ]
    routes: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    first_meta = None

    for key, url, proto in pages:
        r = client.get(url)
        if r.status_code != 200:
            continue
        meta = save_raw_artifact("proprietary_specs/epic", f"interface_{key.lower()}.html", r.content, url, {"status": r.status_code})
        if first_meta is None:
            first_meta = meta
        soup = BeautifulSoup(r.text, "lxml")
        for h3 in soup.select("h3.interface-title"):
            a_spec = h3.select_one("a.readthespec")
            spec_href = a_spec.get("href") if a_spec else None
            # Remove link text from title
            title_parts = [t.strip() for t in h3.find_all(string=True, recursive=False) if t.strip()]
            name = clean_text(" ".join(title_parts) or h3.get_text(" ", strip=True).replace("read the spec", ""))
            if not name or (proto, name) in seen:
                continue
            seen.add((proto, name))
            desc_el = h3.find_next_sibling("div", class_="subSection")
            desc = clean_text(desc_el.get_text(" ", strip=True))[:220] if desc_el else ""
            methods = []
            nl = f"{name} {desc}".lower()
            if any(k in nl for k in ("create", "post", "file", "save", "write", "update", "book", "cancel", "pend", "submit", "send", "push", "bidirectional")):
                methods = ["GET", "POST/PUT"]
            else:
                methods = ["GET"]
            full_doc = f"https://open.epic.com{spec_href}" if (spec_href and spec_href.startswith("/")) else (spec_href or url)
            routes.append({
                "route": name,
                "name": name,
                "protocol": proto,
                "methods": methods,
                "category": proto,
                "description": desc,
                "workflows": _infer_workflow_tags(f"{name} {desc}"),
                "doc_url": full_doc,
                "provenance": "official_public_spec",
            })

    return {
        "vendor_id": "epic",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Public open.epic technical specification catalog enumerates Epic on FHIR, proprietary Interconnect Web Services (REST/SOAP), HL7v2, X12, and NCPDP specs (production private APIs require Vendor Services membership).",
        "primary_spec_url": "https://open.epic.com/Interface/WebServices",
        "source_url": "https://open.epic.com/Interface/WebServices",
        "sha256": first_meta["sha256"][:12] if first_meta else None,
        "fetched_at": first_meta["fetched_at"] if first_meta else utc_now_iso(),
        "route_count": len(routes),
        "routes": routes,
    }


def capture_oracle_health(client: httpx.Client) -> dict[str, Any]:
    url = "https://docs.oracle.com/en/industries/health/millennium-platform-apis/mfrap/rest-endpoints.html"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/oracle_health", "mfrap_rest_endpoints.html", r.content, url, {"status": r.status_code})
    soup = BeautifulSoup(r.text, "lxml")

    by_res: dict[str, dict[str, Any]] = {}
    for a in soup.select("a[href^='op-']"):
        href = a.get("href") or ""
        label = clean_text(a.get_text(" ", strip=True))
        # Pattern: op-<resource>[-id]-<verb>.html
        m = re.match(r"op-([a-z0-9\-]+)-(get|post|put|patch|delete)\.html$", href, re.I)
        if not m:
            continue
        raw_res = m.group(1)
        verb = m.group(2).upper()
        is_id = raw_res.endswith("-id")
        res_slug = raw_res[:-3] if is_id else raw_res
        res_key = res_slug.replace("-", "")
        entry = by_res.setdefault(res_key, {
            "route": f"/r4/{res_slug}",
            "name": res_slug,
            "protocol": "Millennium Provider FHIR R4",
            "methods": set(),
            "descriptions": [],
            "doc_url": f"https://docs.oracle.com/en/industries/health/millennium-platform-apis/mfrap/{href}",
            "provenance": "official_public_spec",
        })
        entry["methods"].add(verb)
        if label and label not in entry["descriptions"]:
            entry["descriptions"].append(label)

    routes: list[dict[str, Any]] = []
    for k in sorted(by_res.keys()):
        e = by_res[k]
        methods = sorted(e["methods"], key=lambda x: ["GET", "POST", "PUT", "PATCH", "DELETE"].index(x) if x in ["GET", "POST", "PUT", "PATCH", "DELETE"] else 9)
        desc = "; ".join(e["descriptions"][:4])
        routes.append({
            "route": e["route"],
            "name": e["name"],
            "protocol": e["protocol"],
            "methods": methods,
            "category": "Millennium Provider FHIR R4",
            "description": desc,
            "workflows": _infer_workflow_tags(f"{e['name']} {desc}"),
            "doc_url": e["doc_url"],
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "oracle_health",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Full public Millennium Provider FHIR R4 REST documentation (123 operations including POST/PUT/PATCH write routes across Appointment, DocumentReference, ChargeItem, Condition, AllergyIntolerance, MedicationRequest, Patient, Observation, and Communication — far broader than the read-only consumer /metadata endpoint).",
        "primary_spec_url": url,
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_veradigm(client: httpx.Client) -> dict[str, Any]:
    url = "https://developer.veradigm.com/Account/ApiDocumentation"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/veradigm", "api_documentation.html", r.content, url, {"status": r.status_code})
    soup = BeautifulSoup(r.text, "lxml")

    routes: list[dict[str, Any]] = []
    seen: set[str] = set()
    for a in soup.select("a.vd-apidoc-rowtitle"):
        name = clean_text(a.get_text(" ", strip=True))
        href = a.get("href") or ""
        if not name or name in seen:
            continue
        seen.add(name)
        parent = a.find_parent("div")
        desc = ""
        if parent and parent.parent:
            p = parent.parent.select_one("p")
            if p:
                desc = clean_text(p.get_text(" ", strip=True))[:220]
        is_write = any(name.startswith(p) for p in ("Save", "Create", "Update", "Delete", "Add", "Post", "Cancel", "Remove", "Set"))
        is_fhir = "fhir" in f"{name} {desc}".lower() and not name.startswith(("Get", "Save"))
        proto = "Veradigm FHIR R4" if is_fhir else "Veradigm Unity / PF API"
        routes.append({
            "route": f"Unity:{name}" if not is_fhir else f"/FHIR/{name}",
            "name": name,
            "protocol": proto,
            "methods": ["POST (Write)"] if is_write else ["POST (Read/Query)"],
            "category": proto,
            "description": desc,
            "workflows": _infer_workflow_tags(f"{name} {desc}"),
            "doc_url": f"https://developer.veradigm.com{href}" if href.startswith("/") else url,
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "veradigm",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Full public Veradigm API Documentation catalog enumerates Unity API actions (including SaveCharge, SaveAppointment, SaveNote, SaveOrder, SavePatient, DeleteTask), Practice Fusion API, and FHIR APIs without login (production Unity requires Veradigm Connect Integrator plan).",
        "primary_spec_url": url,
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_elation(client: httpx.Client) -> dict[str, Any]:
    url = "https://help.elationhealth.com/api-reference"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/elation", "api_reference.html", r.content, url, {"status": r.status_code})

    # Extract resource action links like /appointments/create-appointment, /bills/create-bill, /visit_notes/create-visit-note
    action_links = sorted(set(re.findall(r'/([a-z_]+)/((?:create|update|partially-update|delete|list|retrieve|search|sign|post|get)[a-z0-9\-_]*)', r.text, re.I)))
    by_res: dict[str, dict[str, Any]] = {}
    for res, action in action_links:
        e = by_res.setdefault(res, {"methods": set(), "actions": []})
        al = action.lower()
        if al.startswith(("list", "retrieve", "search", "get")):
            e["methods"].add("GET")
        elif al.startswith(("create", "post", "sign")):
            e["methods"].add("POST")
        elif al.startswith("partially-update"):
            e["methods"].add("PATCH")
        elif al.startswith("update"):
            e["methods"].add("PUT")
        elif al.startswith("delete"):
            e["methods"].add("DELETE")
        if action not in e["actions"]:
            e["actions"].append(action)

    routes: list[dict[str, Any]] = []
    for res in sorted(by_res.keys()):
        e = by_res[res]
        methods = sorted(e["methods"], key=lambda x: ["GET", "POST", "PUT", "PATCH", "DELETE"].index(x) if x in ["GET", "POST", "PUT", "PATCH", "DELETE"] else 9)
        desc = ", ".join(e["actions"][:6])
        routes.append({
            "route": f"/api/2.0/{res}/",
            "name": res.replace("_", " ").title(),
            "protocol": "Elation REST API v2",
            "methods": methods,
            "category": "Elation REST API v2",
            "description": desc,
            "workflows": _infer_workflow_tags(f"{res} {desc}"),
            "doc_url": f"https://help.elationhealth.com/api-reference/{res}/",
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "elation",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Full public Elation REST API v2 documentation at help.elationhealth.com/api-reference covering CRUD endpoints for patients, appointments, visit notes, bills/charges, allergies, problems, medications, lab orders, letters, and webhooks.",
        "primary_spec_url": url,
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_drchrono(client: httpx.Client) -> dict[str, Any]:
    url = "https://app.drchrono.com/api-docs-old/v4/documentation"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/drchrono", "api_v4_documentation.html", r.content, url, {"status": r.status_code})
    soup = BeautifulSoup(r.text, "lxml")

    routes: list[dict[str, Any]] = []
    seen: set[str] = set()
    for h in soup.select("h2, h3, h4"):
        txt = clean_text(h.get_text(" ", strip=True))
        m = re.search(r"(/api/[a-z0-9_:/{}\-]+)", txt, re.I)
        if not m:
            continue
        path = m.group(1).rstrip("/")
        if path in seen:
            continue
        seen.add(path)
        # Inspect following siblings for HTTP methods
        methods = set()
        sib = h.find_next_sibling()
        steps = 0
        while sib and sib.name not in ("h2", "h3") and steps < 6:
            st = sib.get_text(" ", strip=True)
            for v in ("GET", "POST", "PUT", "PATCH", "DELETE"):
                if re.search(rf"\b{v}\b", st):
                    methods.add(v)
            sib = sib.find_next_sibling()
            steps += 1
        if not methods:
            methods = {"GET", "POST", "PATCH"}
        ordered = sorted(methods, key=lambda x: ["GET", "POST", "PUT", "PATCH", "DELETE"].index(x))
        routes.append({
            "route": path,
            "name": path.replace("/api/", "").replace("_", " ").title(),
            "protocol": "DrChrono OAuth REST v4",
            "methods": ordered,
            "category": "DrChrono REST v4",
            "description": f"DrChrono v4 endpoint {path}",
            "workflows": _infer_workflow_tags(path),
            "doc_url": f"https://app.drchrono.com/api-docs/",
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "drchrono",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Full public DrChrono OAuth REST v4 API documentation (67+ endpoints covering appointments, line_items/charges, billing_profiles, clinical_notes, documents, eligibility_checks, lab_orders, patients, and webhooks) accessible without login.",
        "primary_spec_url": "https://app.drchrono.com/api-docs/",
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_tebra(client: httpx.Client) -> dict[str, Any]:
    url = "https://webservice.kareo.com/services/soap/2.1/KareoServices.svc?singleWsdl"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/tebra", "kareo_services_v2_1.wsdl.xml", r.content, url, {"status": r.status_code})
    ops = sorted(set(re.findall(r'<wsdl:operation\s+name="([^"]+)"', r.text)))

    routes: list[dict[str, Any]] = []
    for op in ops:
        is_write = any(op.startswith(p) for p in ("Create", "Update", "Delete", "Register"))
        routes.append({
            "route": f"SOAP:{op}",
            "name": op,
            "protocol": "Tebra / Kareo SOAP v2.1 (Live WSDL)",
            "methods": ["SOAP Write"] if is_write else ["SOAP Read"],
            "category": "Kareo SOAP v2.1",
            "description": f"Live WSDL operation {op} on KareoServices.svc",
            "workflows": _infer_workflow_tags(op),
            "doc_url": url,
            "provenance": "live_probed",
        })

    return {
        "vendor_id": "tebra",
        "spec_transparency": "partial_public_spec",
        "transparency_note": "Live public Kareo SOAP v2.1 WSDL exposes 36 billing, charge, appointment, encounter, and patient operations; modern Tebra REST write APIs remain partner-gated.",
        "primary_spec_url": url,
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_pointclickcare(client: httpx.Client) -> dict[str, Any]:
    url = "https://fhir.pointclickcare.com/PointClickCare.html"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/pointclickcare", "uscdi_openapi_redoc.html", r.content, url, {"status": r.status_code})
    raw_paths = sorted(set(re.findall(r'"(/\{tenantId\}/[A-Za-z0-9_{}/$\-]+)"\s*:\s*\{', r.text)))
    # Group by top resource after /{tenantId}/
    by_res: dict[str, set[str]] = defaultdict(set)
    for p in raw_paths:
        res = p.replace("/{tenantId}/", "").split("/")[0]
        if res == "$export-poll-status":
            res = "Group"
        by_res[res].add("GET")
        if res == "Group" or "$export" in p:
            by_res[res].add("POST")

    routes: list[dict[str, Any]] = []
    for res in sorted(by_res.keys()):
        routes.append({
            "route": f"/{{tenantId}}/{res}",
            "name": res,
            "protocol": "PointClickCare USCDI OpenAPI 4.0",
            "methods": sorted(by_res[res]),
            "category": "USCDI FHIR OpenAPI",
            "description": f"Public PointClickCare USCDI OpenAPI paths for {res} (richer Partner REST write APIs & webhooks are partner-gated)",
            "workflows": _infer_workflow_tags(res),
            "doc_url": url,
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "pointclickcare",
        "spec_transparency": "partial_public_spec",
        "transparency_note": "Public USCDI Connector OpenAPI 4.0 spec (81 paths) is openly published; richer bidirectional Partner API endpoints (/progress-notes, /observations, /medication-orders, real-time webhooks) require Marketplace Partner approval.",
        "primary_spec_url": url,
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_modmed(client: httpx.Client) -> dict[str, Any]:
    url = "https://portal.api.modmed.com/reference/authentication-1"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/modmed", "portal_api_reference.html", r.content, url, {"status": r.status_code})

    soup = BeautifulSoup(r.text, "lxml")
    by_route: dict[str, dict[str, Any]] = {}
    method_re = re.compile(r"^/reference/(get|post|put|patch|delete)_(.+)$", re.I)

    for a in soup.find_all("a", href=True):
        href = a["href"].strip()
        m = method_re.match(href)
        if not m:
            continue
        method = m.group(1).upper()
        slug = m.group(2)
        raw_txt = clean_text(a.get_text(" ", strip=True))
        # Strip trailing ReadMe method pill label ("get", "post", "put", "del")
        label = re.sub(r"\s+(?:get|post|put|patch|del|delete)$", "", raw_txt, flags=re.I).strip()

        is_ema_v2 = slug.startswith("fhir-v2-") or "ema-fhir" in slug or "ws-oauth2" in slug
        if slug.startswith("fhir-v2-"):
            res_part = slug[len("fhir-v2-") :]
            proto = "ModMed EMA FHIR v2"
            cat = "ModMed EMA / PM Commercial API"
            prefix = "/ema/fhir/v2/"
        elif slug.startswith("auth-realms-"):
            res_part = slug
            proto = "OAuth 2.0"
            cat = "Authentication"
            prefix = "/"
        elif slug == "ws-oauth2-grant":
            res_part = "ws/oauth2/grant"
            proto = "OAuth 2.0 (Legacy)"
            cat = "Authentication"
            prefix = "/"
        else:
            res_part = slug
            proto = "ModMed ONC FHIR R4"
            cat = "ModMed ONC FHIR R4"
            prefix = "/fhir/r4/"

        # Normalize "-id" / "-chg-id" suffix into "{id}"
        res_clean = re.sub(r"-(?:chg-)?id$", "/{id}", res_part)
        res_clean = res_clean.replace("fhir-services-export-status/", "services/export-status/")
        route_path = f"{prefix}{res_clean}".replace("//", "/")

        entry = by_route.setdefault(
            route_path,
            {
                "route": route_path,
                "name": label or res_clean,
                "protocol": proto,
                "methods": set(),
                "category": cat,
                "description": label,
                "doc_url": f"https://portal.api.modmed.com{href}",
                "provenance": "official_public_spec",
            },
        )
        entry["methods"].add(method)
        if label and (method == "POST" or len(label) > len(entry["description"])):
            entry["description"] = label

    routes: list[dict[str, Any]] = []
    method_order = ["GET", "POST", "PUT", "PATCH", "DELETE"]
    for rp in sorted(by_route.keys()):
        e = by_route[rp]
        methods = sorted(e["methods"], key=lambda x: method_order.index(x) if x in method_order else 9)
        routes.append({
            "route": e["route"],
            "name": e["name"],
            "protocol": e["protocol"],
            "methods": methods,
            "category": e["category"],
            "description": e["description"],
            "workflows": _infer_workflow_tags(f"{e['route']} {e['name']} {e['description']}"),
            "doc_url": e["doc_url"],
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "modmed",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Full ModMed EMA / PM Commercial API (fhir/v2) and ONC FHIR R4 reference is openly documented at portal.api.modmed.com (including POST/PUT writes for ChargeItem, Appointment, Patient, Coverage, DocumentReference, Composition, Task, Condition, AllergyIntolerance, MedicationStatement, Procedure).",
        "primary_spec_url": url,
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


NDA_GATED_PROFILES: dict[str, dict[str, Any]] = {
    "nextgen": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "NextGen Enterprise REST API docs sit behind developer.nextgen.com login & API Distribution Agreement; public FHIR R4 /metadata is read-only (26 resources).",
        "primary_spec_url": "https://developer.nextgen.com/",
    },
    "altera": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Altera Unity API docs for TouchWorks/Sunrise sit behind the paid Altera Developer Program (developer.adp.ahcentral.com); Helios FHIR R4 /metadata (31 read / 11 write) is publicly probed.",
        "primary_spec_url": "https://developer.adp.ahcentral.com/Home/LearnMore",
    },
    "eclinicalworks": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Proprietary eCW / healow write APIs require a commercial partner agreement; public FHIR R4 /metadata (38 read / 1 write) is openly probed.",
        "primary_spec_url": "https://fhir.eclinicalworks.com/ecwopendev/",
    },
    "greenway": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Proprietary Greenway API (GAPI) write endpoints require commercial Marketplace Partner enrollment; public FHIR R4 /metadata is strictly read-only (28 read / 0 write).",
        "primary_spec_url": "https://devplatform.greenwayhealth.com/",
    },
    "advancedmd": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "AdvancedMD XML/REST Billing & Scheduling API docs require Marketplace Partner enrollment; public FHIR R4 /metadata is read-only (24 read / 0 write).",
        "primary_spec_url": "https://www.advancedmd.com/integrations/marketplace/",
    },
    "meditech": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Expanse FHIR Scheduling & hospital write workflows require Greenfield Workspace EULA approval or licensed per-hospital HL7v2 interfaces; public FHIR R4 /metadata is read-only (21 read / 0 write).",
        "primary_spec_url": "https://home.meditech.com/en/d/restapiresources/pages/apidoc.htm",
    },
    "netsmart": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "CareFabric proprietary APIs require Netsmart partner onboarding; public FHIR R4 /metadata exposes 9 read-only resources.",
        "primary_spec_url": "https://developer.netsmartcloud.com/",
    },
    "trubridge": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Hospital write workflows rely on licensed HL7v2 / strategic partnerships; Unify FHIR portal exposes a generic 145-resource R4 facade.",
        "primary_spec_url": "https://unify-developer.chbase.com/",
    },
    "cgm": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "No public proprietary REST/OpenAPI specification for CGM APRIMA/eMDs; CHPL g(10) FHIR service base URL (port 7443) is unindexed in Lantern.",
        "primary_spec_url": "https://www.cgm.com/usa_en/solutions/third-party-marketplace.html",
    },
    "matrixcare": {
        "spec_transparency": "closed_post_acute",
        "transparency_note": "Closed post-acute Certified Integrator Program with no public API docs, sandbox, or ONC §170.315(g)(10) endpoints.",
        "primary_spec_url": "https://www.matrixcare.com/integrations/",
    },
    "wellsky": {
        "spec_transparency": "closed_post_acute",
        "transparency_note": "Closed post-acute partner integration program with no public REST/FHIR API reference or ONC §170.315(g)(10) endpoints.",
        "primary_spec_url": "https://wellsky.com/about-us/partners/",
    },
}


def run_capture() -> None:
    PROP_DIR.mkdir(parents=True, exist_ok=True)
    summary: dict[str, Any] = {"captured_at": utc_now_iso(), "vendors": {}}

    capturers = [
        ("athenahealth", capture_athenahealth),
        ("epic", capture_epic),
        ("oracle_health", capture_oracle_health),
        ("veradigm", capture_veradigm),
        ("modmed", capture_modmed),
        ("elation", capture_elation),
        ("drchrono", capture_drchrono),
        ("tebra", capture_tebra),
        ("pointclickcare", capture_pointclickcare),
    ]

    with httpx.Client(headers=HEADERS, follow_redirects=True, timeout=20.0) as client:
        for vid, fn in capturers:
            try:
                res = fn(client)
                summary["vendors"][vid] = res
                print(f"[PROP-SPEC] {vid:15s} | {res['spec_transparency']:20s} | routes={res['route_count']:4d} | sha={res['sha256']}")
            except Exception as e:
                print(f"[PROP-SPEC] {vid:15s} | ERROR: {e}")

    for vid, profile in NDA_GATED_PROFILES.items():
        summary["vendors"][vid] = {
            "vendor_id": vid,
            **profile,
            "source_url": profile["primary_spec_url"],
            "sha256": None,
            "fetched_at": utc_now_iso(),
            "route_count": 0,
            "routes": [],
        }
        print(f"[PROP-SPEC] {vid:15s} | {profile['spec_transparency']:20s} | routes=   0 (documented gate)")

    out_path = PROP_DIR / "proprietary_specs_summary.json"
    out_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    total_routes = sum(v["route_count"] for v in summary["vendors"].values())
    print(f"\n[PROP-SPEC] Complete: {total_routes} primary-source proprietary/provider API routes captured across {len(summary['vendors'])} vendors -> {out_path}")


if __name__ == "__main__":
    run_capture()
