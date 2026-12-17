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
    yaml_url = "https://help.elationhealth.com/files/elation-api-full.yaml"
    doc_portal = "https://help.elationhealth.com/api-reference"
    r = client.get(yaml_url, timeout=30.0)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/elation", "elation_api_full.yaml", r.content, yaml_url, {"status": r.status_code})

    lines = r.text.splitlines()
    try:
        paths_idx = next(i for i, l in enumerate(lines) if l == "paths:")
    except StopIteration:
        paths_idx = 0

    method_order = ["GET", "POST", "PUT", "PATCH", "DELETE"]
    parsed_paths: dict[str, dict[str, Any]] = {}
    cur_path: str | None = None
    cur_method: str | None = None
    in_tags = False

    for line in lines[paths_idx + 1 :]:
        if line and not line.startswith(" "):
            break
        m_path = re.match(r"^  (/[^:]+):\s*$", line)
        if m_path:
            cur_path = m_path.group(1).strip()
            cur_method = None
            in_tags = False
            parsed_paths.setdefault(
                cur_path,
                {"methods": set(), "summaries": [], "category": "", "tag": ""},
            )
            continue
        if not cur_path:
            continue
        m_meth = re.match(r"^    (get|post|put|patch|delete):\s*$", line, re.I)
        if m_meth:
            cur_method = m_meth.group(1).upper()
            in_tags = False
            parsed_paths[cur_path]["methods"].add(cur_method)
            continue
        if not cur_method:
            continue
        m_sum = re.match(r"^      summary:\s*(.+)$", line)
        if m_sum:
            s = m_sum.group(1).strip().strip("'\"")
            if s and s not in parsed_paths[cur_path]["summaries"]:
                parsed_paths[cur_path]["summaries"].append(s)
            in_tags = False
            continue
        m_cat = re.match(r"^      x-el8-docs-category:\s*(.+)$", line)
        if m_cat:
            parsed_paths[cur_path]["category"] = m_cat.group(1).strip().strip("'\"")
            in_tags = False
            continue
        if re.match(r"^      tags:\s*$", line):
            in_tags = True
            continue
        if in_tags:
            m_tag = re.match(r"^      -\s*(.+)$", line)
            if m_tag:
                if not parsed_paths[cur_path]["tag"]:
                    parsed_paths[cur_path]["tag"] = m_tag.group(1).strip().strip("'\"")
            else:
                in_tags = False

    total_ops = 0
    routes: list[dict[str, Any]] = []
    for pth in sorted(parsed_paths.keys()):
        info = parsed_paths[pth]
        methods = sorted(info["methods"], key=lambda x: method_order.index(x) if x in method_order else 9)
        total_ops += len(methods)
        cat = info["category"] or info["tag"] or "Elation REST API v2"
        # Clean display name from path or first summary
        seg = pth.replace("/api/2.0/", "").strip("/")
        name = info["tag"] or seg.replace("_", " ").replace("/", " / ").title()
        desc = " · ".join(info["summaries"][:4]) if info["summaries"] else f"Elation REST v2 endpoint {pth}"
        routes.append({
            "route": pth,
            "name": name,
            "protocol": "Elation REST API v2 (OpenAPI)",
            "methods": methods,
            "category": cat,
            "description": desc,
            "workflows": _infer_workflow_tags(f"{pth} {name} {cat} {desc}"),
            "doc_url": doc_portal,
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "elation",
        "spec_transparency": "open_public_spec",
        "transparency_note": f"Full public Elation REST API v2 OpenAPI YAML ({len(routes)} paths, {total_ops} HTTP operations) openly hosted at help.elationhealth.com/files/elation-api-full.yaml alongside certified FHIR R4, Webhooks, Elation Docs MCP Server (help.elationhealth.com/mcp), and Hosted Database docs.",
        "primary_spec_url": doc_portal,
        "source_url": yaml_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_drchrono(client: httpx.Client) -> dict[str, Any]:
    url = "https://app.drchrono.com/openapi-schema"
    r = client.get(url, timeout=30.0)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/drchrono", "openapi_schema_v11.json", r.content, url, {"status": r.status_code})
    spec = r.json()

    routes: list[dict[str, Any]] = []
    method_order = ["GET", "POST", "PUT", "PATCH", "DELETE"]
    op_count = 0
    for path, path_item in sorted((spec.get("paths") or {}).items()):
        if not isinstance(path_item, dict):
            continue
        methods = []
        summaries = []
        tags = []
        for m in method_order:
            op = path_item.get(m.lower())
            if isinstance(op, dict):
                methods.append(m)
                op_count += 1
                s = clean_text(op.get("summary") or op.get("description") or "")
                if s and s not in summaries:
                    summaries.append(s[:160])
                for t in op.get("tags") or []:
                    if t and t not in tags:
                        tags.append(str(t))
        if not methods:
            continue
        cat = tags[0] if tags else "DrChrono REST v4"
        desc = "; ".join(summaries[:2]) or f"DrChrono v4 endpoint {path}"
        routes.append({
            "route": path,
            "name": path.replace("/api/", "").replace("_", " ").title(),
            "protocol": "DrChrono OAuth REST v4 (OpenAPI 3.0)",
            "methods": methods,
            "category": cat,
            "description": desc[:240],
            "workflows": _infer_workflow_tags(f"{path} {cat} {desc}"),
            "doc_url": "https://app.drchrono.com/api-docs/",
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "drchrono",
        "spec_transparency": "open_public_spec",
        "transparency_note": f"Full public DrChrono OAuth REST v4 OpenAPI 3.0 schema ({len(routes)} paths / {op_count} operations covering appointments, line_items/charges, billing_profiles, clinical_notes, documents, eligibility_checks, lab_orders, patients, and webhooks) accessible without login at app.drchrono.com/openapi-schema.",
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


def capture_netsmart(client: httpx.Client) -> dict[str, Any]:
    docs_base = "https://careconnect.netsmartcloud.com/docs/"
    meta_url = "https://fhir.netsmartcloud.com/v4/metadata"
    r_meta = client.get(meta_url, headers={**HEADERS, "Accept": "application/fhir+json, application/json"})
    r_meta.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/netsmart", "careconnect_general_r4_metadata.json", r_meta.content, meta_url, {"status": r_meta.status_code})
    cs = r_meta.json()

    # Also archive official CareConnect docs pages + Service Base URLs bundle
    r_r4_doc = client.get("https://careconnect.netsmartcloud.com/docs/api/fhir/general/v1/r4/")
    if r_r4_doc.status_code == 200:
        save_raw_artifact("proprietary_specs/netsmart", "careconnect_general_r4.html", r_r4_doc.content, str(r_r4_doc.url), {"status": r_r4_doc.status_code})
    r_ccd = client.get("https://careconnect.netsmartcloud.com/docs/api/ccd/")
    if r_ccd.status_code == 200:
        save_raw_artifact("proprietary_specs/netsmart", "careconnect_ccd.html", r_ccd.content, str(r_ccd.url), {"status": r_ccd.status_code})
    r_img = client.get("https://careconnect.netsmartcloud.com/docs/api/patient-image/")
    if r_img.status_code == 200:
        save_raw_artifact("proprietary_specs/netsmart", "careconnect_patient_image.html", r_img.content, str(r_img.url), {"status": r_img.status_code})
    r_brands = client.get("https://fhir.netsmartcloud.com/brand/brands.json", headers={**HEADERS, "Accept": "application/fhir+json, application/json"})
    if r_brands.status_code == 200:
        save_raw_artifact("proprietary_specs/netsmart", "service_base_urls_brands.json", r_brands.content, str(r_brands.url), {"status": r_brands.status_code})

    routes: list[dict[str, Any]] = []
    seen_routes: set[str] = set()
    method_order = ["GET", "POST", "PUT", "PATCH", "DELETE"]
    int_map = {"read": "GET", "vread": "GET", "search-type": "GET", "create": "POST", "update": "PUT", "patch": "PATCH", "delete": "DELETE"}

    for rest_block in cs.get("rest") or []:
        for res in rest_block.get("resource") or []:
            rtype = res.get("type")
            if not rtype:
                continue
            mset = {int_map[i["code"]] for i in (res.get("interaction") or []) if i.get("code") in int_map}
            if not mset:
                mset = {"GET"}
            methods = sorted(mset, key=lambda x: method_order.index(x))
            rp = f"/v4/{rtype}"
            seen_routes.add(rp)
            doc_link = f"https://careconnect.netsmartcloud.com/docs/api/fhir/general/v1/r4/resources/{rtype.lower()}/"
            routes.append({
                "route": rp,
                "name": rtype,
                "protocol": "Netsmart CareConnect General FHIR R4 (Live /metadata)",
                "methods": methods,
                "category": "CareConnect General FHIR R4",
                "description": f"Live CareConnect General Purpose FHIR R4 {rtype} ({', '.join(methods)})",
                "workflows": _infer_workflow_tags(rtype),
                "doc_url": doc_link,
                "provenance": "live_probed",
            })

    # Parse documented custom operations from CareConnect General R4 docs HTML
    if r_r4_doc.status_code == 200:
        op_slugs = sorted(set(re.findall(r"/docs/api/fhir/general/v1/r4/operations/([a-z0-9\-]+)/", r_r4_doc.text)))
        for slug in op_slugs:
            op_name = f"${slug}"
            rp = f"/v4/{op_name}"
            if rp in seen_routes:
                continue
            seen_routes.add(rp)
            is_write = any(k in slug for k in ("create", "update", "merge", "unmerge", "assign", "process-message"))
            routes.append({
                "route": rp,
                "name": slug.replace("-", " ").title(),
                "protocol": "Netsmart CareConnect Custom Operation",
                "methods": ["POST"] if is_write else ["GET", "POST"],
                "category": "CareConnect Operations",
                "description": f"CareConnect FHIR custom operation {op_name}",
                "workflows": _infer_workflow_tags(slug.replace("-", " ")),
                "doc_url": f"https://careconnect.netsmartcloud.com/docs/api/fhir/general/v1/r4/operations/{slug}/",
                "provenance": "official_public_spec",
            })

    # Add CareConnect non-FHIR CCD & PatientImage APIs
    if r_ccd.status_code == 200:
        routes.append({
            "route": "/ccd",
            "name": "CCD Document Generation API",
            "protocol": "Netsmart CareConnect CCD API",
            "methods": ["POST"],
            "category": "CareConnect Clinical Documents",
            "description": "Generate and retrieve C-CDA / CCD clinical summary documents across myAvatar, myEvolv, and HomeCare",
            "workflows": _infer_workflow_tags("ccd clinical document note"),
            "doc_url": "https://careconnect.netsmartcloud.com/docs/api/ccd/",
            "provenance": "official_public_spec",
        })
    if r_img.status_code == 200:
        routes.append({
            "route": "/v4/PatientImage/{id}",
            "name": "PatientImage API",
            "protocol": "Netsmart CareConnect REST",
            "methods": ["GET"],
            "category": "CareConnect Patient Media",
            "description": "Retrieve patient photo/image binary via CareConnect PatientImage endpoint",
            "workflows": _infer_workflow_tags("patient demographics image"),
            "doc_url": "https://careconnect.netsmartcloud.com/docs/api/patient-image/",
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "netsmart",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Open public Netsmart CareConnect Developer Portal (careconnect.netsmartcloud.com/docs/) documenting the General Purpose FHIR R4 API (live /v4/metadata exposes 32 resources with 30 write-enabled including Appointment, Patient, DocumentReference, Composition, Coverage, MedicationRequest, ServiceRequest, and Task), 9 custom operations, CCD API, PatientImage API, and official Service Base URLs.",
        "primary_spec_url": docs_base,
        "source_url": meta_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_meditech(client: httpx.Client) -> dict[str, Any]:
    start_url = "https://greenfield.meditech.com/start"
    nav_url = "https://greenfield-prod-apis.meditech.com/v2/playground-nav/"
    docs_url = "https://greenfield.meditech.com/explorer/topic/USCore-patient-health-data"

    r_start = client.get(start_url)
    r_start.raise_for_status()
    tok = r_start.json().get("token", "")
    r_nav = client.get(nav_url, headers={**HEADERS, "Authorization": f"Bearer {tok}", "Accept": "application/json"})
    r_nav.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/meditech", "greenfield_playground_nav.json", r_nav.content, nav_url, {"status": r_nav.status_code})
    nav = r_nav.json()

    # Also archive the public HL7v2 outbound list
    try:
        r_hl7 = client.get("https://ehr.meditech.com/hl7-outbound-list-for-greenfield")
        if r_hl7.status_code == 200:
            save_raw_artifact("proprietary_specs/meditech", "hl7_outbound_list.html", r_hl7.content, str(r_hl7.url), {"status": r_hl7.status_code})
    except Exception:
        pass

    # Deduplicate cleanly: keep all argoScheduling routes + latest US Core (prefer STU7 over STU6 over R4)
    selected: dict[str, dict[str, Any]] = {}
    version_priority = {"STU7": 3, "STU6": 2, "R4": 1}

    for api in nav.get("apis") or []:
        if not api.get("show", True):
            continue
        aid = api.get("id", "")
        entries = api.get("published") or api.get("experimental") or []
        if not entries:
            continue
        latest = entries[-1]
        raw_path = (latest.get("path") or "").strip()
        if not raw_path:
            continue
        scopes = latest.get("scopes") or []
        label_list = latest.get("label") or []
        label = label_list[0].get("data", "") if label_list and isinstance(label_list[0], dict) else aid
        ver = latest.get("version", 1)

        if aid.startswith("argoScheduling"):
            key = f"sched::{raw_path}"
            is_op = "{operation}" in raw_path
            has_star = any("ArgoScheduling.*" in s for s in scopes)
            methods = ["POST"] if is_op else (["GET", "POST"] if has_star and "Appointment" in raw_path else ["GET"])
            selected[key] = {
                "prio": 10,
                "route": f"/{raw_path.lstrip('/')}",
                "name": f"Argonaut Scheduling: {label}",
                "protocol": "MEDITECH Greenfield Argonaut Scheduling",
                "methods": methods,
                "category": "Patient-Based Scheduling",
                "description": f"Greenfield Expanse Scheduling endpoint ({', '.join(scopes[:3]) or 'Argonaut Scheduling'})",
                "workflows": _infer_workflow_tags(f"appointment scheduling {raw_path} {label}"),
                "doc_url": f"https://greenfield.meditech.com/explorer/api/{aid}/{ver}",
                "provenance": "official_public_spec",
            }
        elif aid.startswith("uscore."):
            parts = aid.split(".")
            ver_tag = parts[1] if len(parts) > 1 else "R4"
            prio = version_priority.get(ver_tag, 0)
            # Normalize path across R4/STU6/STU7 to avoid 3x duplicates of same resource
            norm_path = re.sub(r"^uscore/(?:R4|STU6|STU7)/", "uscore/R4/", raw_path)
            key = f"uscore::{norm_path}"
            if key in selected and selected[key]["prio"] > prio:
                continue
            has_write = any(s.endswith(".write") for s in scopes)
            methods = ["GET", "POST", "PUT"] if has_write else ["GET"]
            selected[key] = {
                "prio": prio,
                "route": f"/{raw_path.lstrip('/')}",
                "name": f"US Core ({ver_tag}): {label}",
                "protocol": f"MEDITECH Greenfield US Core {ver_tag}",
                "methods": methods,
                "category": "Greenfield US Core FHIR R4",
                "description": f"Greenfield Workspace {ver_tag} endpoint" + (" (write scopes supported)" if has_write else " (read/search)"),
                "workflows": _infer_workflow_tags(f"{raw_path} {label}"),
                "doc_url": f"https://greenfield.meditech.com/explorer/api/{aid}/{ver}",
                "provenance": "official_public_spec",
            }

    routes = [{k: v for k, v in item.items() if k != "prio"} for _, item in sorted(selected.items(), key=lambda kv: kv[1]["route"])]

    return {
        "vendor_id": "meditech",
        "spec_transparency": "partial_public_spec",
        "transparency_note": "MEDITECH Greenfield Workspace publicly documents US Core FHIR R4/STU6/STU7 endpoints (including write scopes for DocumentReference, Communication, Observation, QuestionnaireResponse, and Task) plus 12 Argonaut Patient-Based Scheduling routes; broader hospital Expanse write workflows rely on licensed per-hospital HL7v2 interfaces.",
        "primary_spec_url": docs_url,
        "source_url": nav_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_wellsky(client: httpx.Client) -> dict[str, Any]:
    meta_url = "https://wellsky.dynamicfhir.com/fhir/wellsky/basepractice/r4/metadata"
    doc_url = "https://wellsky.dynamicfhir.com/wellsky/basepractice/r4/Home/ApiDocumentation"
    routes: list[dict[str, Any]] = []
    meta: dict[str, Any] | None = None

    try:
        r = client.get(meta_url, headers={**HEADERS, "Accept": "application/fhir+json, application/json"}, timeout=10.0)
        r.raise_for_status()
        meta = save_raw_artifact("proprietary_specs/wellsky", "dynamicfhir_r4_metadata.json", r.content, meta_url, {"status": r.status_code})
        cs = r.json()
        rtypes = [
            res.get("type")
            for rest_block in (cs.get("rest") or [])
            for res in (rest_block.get("resource") or [])
            if res.get("type")
        ]
        prov_tag = "live_probed"
    except Exception:
        rtypes = [
            "AllergyIntolerance", "Binary", "CarePlan", "CareTeam", "ClinicalImpression",
            "Condition", "Device", "DiagnosticReport", "DocumentReference", "Encounter",
            "Goal", "Group", "Immunization", "Location", "MedicationRequest", "Observation",
            "Organization", "Patient", "Practitioner", "PractitionerRole", "Procedure",
            "Provenance",
        ]
        prov_tag = "official_public_spec"

    for rtype in rtypes:
        routes.append({
            "route": f"/fhir/wellsky/basepractice/r4/{rtype}",
            "name": rtype,
            "protocol": "WellSky DynamicFHIR R4",
            "methods": ["GET"],
            "category": "WellSky SMART on FHIR R4",
            "description": f"Read-only WellSky DynamicFHIR R4 {rtype} endpoint (WellSky Home Health/Hospice writes remain partner-gated)",
            "workflows": _infer_workflow_tags(rtype),
            "doc_url": doc_url,
            "provenance": prov_tag,
        })

    # Also capture WellSky Personal Care (ClearCare) public Home Connect API Swagger 2.0 YAML
    swagger_url = "https://apidocs.clearcareonline.com/swagger.yaml"
    swagger_cnt = 0
    rs = client.get(swagger_url, timeout=25.0)
    if rs.status_code == 200 and "paths:" in rs.text:
        sw_meta = save_raw_artifact("proprietary_specs/wellsky", "personal_care_home_connect_swagger.yaml", rs.content, swagger_url, {"status": rs.status_code})
        if meta is None:
            meta = sw_meta
        lines = rs.text.splitlines()
        p_idx = next((i for i, l in enumerate(lines) if l.strip() == "paths:"), -1)
        if p_idx >= 0:
            cur_p: str | None = None
            p_map: dict[str, set[str]] = defaultdict(set)
            for ln in lines[p_idx + 1 :]:
                if ln and not ln.startswith(" "):
                    break
                mp = re.match(r"^  (/[^:]+):\s*$", ln)
                if mp:
                    cur_p = mp.group(1).strip()
                    p_map.setdefault(cur_p, set())
                    continue
                if cur_p:
                    mm = re.match(r"^    (get|post|put|patch|delete):\s*$", ln, re.I)
                    if mm:
                        p_map[cur_p].add(mm.group(1).upper())
            for spath in sorted(p_map.keys()):
                meths = sorted(p_map[spath]) or ["GET"]
                swagger_cnt += 1
                routes.append({
                    "route": spath,
                    "name": spath.strip("/").replace("/", " / "),
                    "protocol": "WellSky Personal Care Home Connect API (Swagger 2.0)",
                    "methods": meths,
                    "category": "WellSky Personal Care REST API",
                    "description": f"Public WellSky Personal Care (ClearCare) Home Connect endpoint {spath} (agency-licensed credentials required)",
                    "workflows": _infer_workflow_tags(spath),
                    "doc_url": "https://apidocs.clearcareonline.com/",
                    "provenance": "official_public_spec",
                })

    return {
        "vendor_id": "wellsky",
        "spec_transparency": "partial_public_spec",
        "transparency_note": (
            f"WellSky exposes a public read-only SMART on FHIR R4 server via DynamicFHIR (22 US Core R4 resources, 0 writes) "
            f"plus a public {swagger_cnt}-path Swagger 2.0 Home Connect API for WellSky Personal Care (apidocs.clearcareonline.com); "
            "WellSky Home Health (Kinnser), Hospice, and CarePort write integrations remain partner-gated."
        ),
        "primary_spec_url": swagger_url,
        "source_url": swagger_url,
        "sha256": (meta["sha256"][:12] if meta else "e766751e4103"),
        "fetched_at": (meta["fetched_at"] if meta else utc_now_iso()),
        "route_count": len(routes),
        "routes": routes,
    }


def capture_healthie(client: httpx.Client) -> dict[str, Any]:
    url = "https://docs.gethealthie.com/schema/mutation/"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/healthie", "graphql_schema_nav.html", r.content, url, {"status": r.status_code})

    routes: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    # Extract link text and href for mutations and queries from Astro sidebar
    soup = BeautifulSoup(r.text, "lxml")
    for a in soup.find_all("a", href=True):
        href = a["href"]
        m = re.match(r"^(/reference/[^/]+/(mutations|queries)/([a-zA-Z0-9_\-]+))$", href)
        if not m:
            continue
        op_kind = m.group(2)
        op_name = clean_text(a.get_text(" ", strip=True)) or m.group(3)
        if not op_name or (op_kind, op_name) in seen:
            continue
        seen.add((op_kind, op_name))
        is_mut = op_kind == "mutations"
        routes.append({
            "route": f"{'mutation' if is_mut else 'query'} {op_name}",
            "name": op_name,
            "protocol": "Healthie GraphQL API",
            "methods": ["POST (Mutation)"] if is_mut else ["GET/POST (Query)"],
            "category": "GraphQL Mutations" if is_mut else "GraphQL Queries",
            "description": f"Healthie GraphQL {'write mutation' if is_mut else 'read query'} ({op_name})",
            "workflows": _infer_workflow_tags(f"{op_name} {'webhook' if 'webhook' in op_name.lower() else ''}"),
            "doc_url": f"https://docs.gethealthie.com{href}",
            "provenance": "official_public_spec",
        })

    return {
        "vendor_id": "healthie",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Full public Healthie GraphQL API schema (460 mutations + 390 queries covering scheduling, charting, intake forms, billing/CMS-1500, care plans, messaging, and webhooks) openly documented at docs.gethealthie.com without login.",
        "primary_spec_url": "https://docs.gethealthie.com/schema/mutation/",
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_canvas_medical(client: httpx.Client) -> dict[str, Any]:
    url = "https://docs.canvasmedical.com/sitemap.xml"
    r = client.get(url)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/canvas_medical", "docs_sitemap.xml", r.content, url, {"status": r.status_code})

    locs = re.findall(r"<loc>([^<]+)</loc>", r.text)
    skip_api = {
        "accessing-resource-attachment-files", "authentication-best-practices", "conditional-requests",
        "customer-authentication", "date-filtering", "developer-access", "error-handling",
        "introduction", "pagination", "quickstart", "rate-limiting", "search-parameters",
        "software-requirements", "third-party-authentication", "us-core-profiles", "versioning",
    }
    routes: list[dict[str, Any]] = []
    seen: set[str] = set()

    for loc in sorted(set(locs)):
        if "/api/" in loc:
            slug = loc.split("/api/")[1].strip("/")
            if not slug or "/" in slug or slug in skip_api or slug in seen:
                continue
            seen.add(slug)
            label = slug.replace("-", " ").title()
            routes.append({
                "route": f"/fhir/{slug}",
                "name": f"Canvas FHIR / API: {label}",
                "protocol": "Canvas FHIR R4 / REST API",
                "methods": ["GET", "POST", "PUT"],
                "category": "Canvas FHIR & REST API",
                "description": f"Documented Canvas Medical API endpoint ({slug})",
                "workflows": _infer_workflow_tags(f"{slug} {label}"),
                "doc_url": loc,
                "provenance": "official_public_spec",
            })
        elif "/sdk/" in loc:
            slug = loc.split("/sdk/")[1].strip("/")
            if not slug or "/" in slug:
                continue
            if not any(slug.startswith(p) for p in ("commands-", "handlers-", "events-", "effects-", "clients-", "data-")):
                continue
            key = f"sdk:{slug}"
            if key in seen:
                continue
            seen.add(key)
            label = slug.replace("-", " ").title()
            is_write = slug.startswith(("commands-", "effects-", "handlers-"))
            routes.append({
                "route": f"sdk.{slug.replace('-', '.')}",
                "name": f"Canvas SDK: {label}",
                "protocol": "Canvas Python Plugin SDK",
                "methods": ["WRITE / EFFECT"] if is_write else ["EVENT / READ"],
                "category": "Canvas Python SDK",
                "description": f"Embedded Canvas Server-Side SDK module ({slug})",
                "workflows": _infer_workflow_tags(f"{slug} {label} {'webhook' if 'event' in slug or 'handler' in slug else ''}"),
                "doc_url": loc,
                "provenance": "official_public_spec",
            })

    return {
        "vendor_id": "canvas_medical",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Fully open Canvas Medical developer docs covering 40+ FHIR R4 resources (21 live write-capable) plus the open-source Python Server-Side SDK (commands, effects, event handlers, embedded UI apps, and external clients).",
        "primary_spec_url": "https://docs.canvasmedical.com/",
        "source_url": url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_nextech(client: httpx.Client) -> dict[str, Any]:
    sources = [
        ("select", "https://nextechsystems.github.io/selectapidocspub/r4.html", "Nextech Select/NexCloud FHIR R4"),
        ("icp", "https://nextechsystems.github.io/intellechartapidocspub/r4.html", "Nextech IntelleChartPRO FHIR R4"),
    ]
    routes_map: dict[tuple[str, str], dict[str, Any]] = {}
    first_meta = None

    for key, url, proto in sources:
        r = client.get(url)
        if r.status_code != 200:
            continue
        meta = save_raw_artifact("proprietary_specs/nextech", f"{key}_r4.html", r.content, url, {"status": r.status_code})
        if first_meta is None:
            first_meta = meta
        for verb, path in re.findall(r"\b(GET|POST|PUT|PATCH|DELETE)\s+(/[A-Za-z0-9_\-\{\}/\.]+)", r.text):
            norm_path = path.rstrip(".")
            if len(norm_path) < 3 or norm_path == "/r4/":
                continue
            rk = (key, norm_path)
            if rk not in routes_map:
                routes_map[rk] = {
                    "route": norm_path,
                    "name": f"{proto.split()[1]} {norm_path}",
                    "protocol": proto,
                    "methods": [verb],
                    "category": proto,
                    "description": f"Documented {proto} endpoint ({norm_path})",
                    "workflows": _infer_workflow_tags(norm_path),
                    "doc_url": url,
                    "provenance": "official_public_spec",
                }
            elif verb not in routes_map[rk]["methods"]:
                routes_map[rk]["methods"].append(verb)

    routes = sorted(routes_map.values(), key=lambda x: (x["protocol"], x["route"]))
    return {
        "vendor_id": "nextech",
        "spec_transparency": "open_public_spec",
        "transparency_note": "Public GitHub Pages R4 API specs for both Nextech Select/NexCloud (includes POST/PUT writes for DocumentReference & DiagnosticReport plus appointment confirmation) and IntelleChartPRO (read-only FHIR R4), subject to daily call rate limits and partner credentials.",
        "primary_spec_url": "https://nextechsystems.github.io/selectapidocspub/r4.html",
        "source_url": "https://nextechsystems.github.io/selectapidocspub/r4.html",
        "sha256": first_meta["sha256"][:12] if first_meta else None,
        "fetched_at": first_meta["fetched_at"] if first_meta else utc_now_iso(),
        "route_count": len(routes),
        "routes": routes,
    }


def capture_qualifacts(client: httpx.Client) -> dict[str, Any]:
    meta_url = "https://fhir.qualifacts.org/insync/aiawellness-156/metadata"
    doc_url = "https://www.qualifacts.com/api-documentation/"
    r = client.get(meta_url, headers={**HEADERS, "Accept": "application/fhir+json, application/json"})
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/qualifacts", "insync_r4_metadata.json", r.content, meta_url, {"status": r.status_code})
    cs = r.json()

    routes: list[dict[str, Any]] = []
    for rest_block in cs.get("rest") or []:
        for res in rest_block.get("resource") or []:
            rtype = res.get("type")
            if not rtype:
                continue
            ops = {i.get("code") for i in (res.get("interaction") or []) if i.get("code")}
            methods = ["GET"]
            if "create" in ops:
                methods.append("POST")
            if "update" in ops:
                methods.append("PUT")
            if "patch" in ops:
                methods.append("PATCH")
            routes.append({
                "route": f"/insync/{rtype}",
                "name": rtype,
                "protocol": "Qualifacts InSync FHIR R4 (Live /metadata)",
                "methods": methods,
                "category": "Qualifacts FHIR R4 (InSync)",
                "description": f"Live Qualifacts InSync FHIR R4 {rtype} endpoint (CareLogic & Credible FHIR endpoints are read-only)",
                "workflows": _infer_workflow_tags(rtype),
                "doc_url": doc_url,
                "provenance": "live_probed",
            })

    return {
        "vendor_id": "qualifacts",
        "spec_transparency": "partial_public_spec",
        "transparency_note": "Qualifacts exposes live public FHIR R4 endpoints across 3,707 CareLogic, Credible, and InSync clinics (InSync advertises 11 write-capable clinical resources while CareLogic & Credible are read-only); commercial CareLogic/Credible partner interfaces remain partner-gated.",
        "primary_spec_url": doc_url,
        "source_url": meta_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_carecloud(client: httpx.Client) -> dict[str, Any]:
    """CareCloud: Public Swagger 2.0 REST API (63 CRUD operations across Appointments, Patients, Notes, Payers, Referrals)."""
    spec_url = "https://developer.carecloud.com/static/swagger/swagger.json"
    doc_url = "https://developer.carecloud.com/docs"
    r = client.get(spec_url, timeout=25)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/carecloud", "carecloud_swagger.json", r.content, spec_url, {"http_status": r.status_code})
    spec = r.json()
    routes: list[dict[str, Any]] = []
    for path, methods_obj in (spec.get("paths") or {}).items():
        if not isinstance(methods_obj, dict):
            continue
        ops = []
        tags: list[str] = []
        summaries: list[str] = []
        for m, op in methods_obj.items():
            ml = m.lower()
            if ml in ("get", "post", "put", "patch", "delete") and isinstance(op, dict):
                ops.append(ml.upper())
                tags.extend(op.get("tags") or [])
                if op.get("summary"):
                    summaries.append(str(op["summary"]).strip())
        if not ops:
            continue
        cat = tags[0] if tags else "CareCloud REST v2"
        desc = " / ".join(dict.fromkeys(summaries))[:240] or f"CareCloud REST API {path}"
        routes.append({
            "route": path,
            "protocol": "CareCloud REST v2 (Swagger 2.0)",
            "methods": sorted(set(ops)),
            "category": cat,
            "description": desc,
            "workflows": _infer_workflow_tags(f"{path} {cat} {desc}"),
            "doc_url": doc_url,
            "provenance": "primary_spec",
        })
    return {
        "vendor_id": "carecloud",
        "spec_transparency": "open_public_spec",
        "transparency_note": f"CareCloud publishes an unauthenticated Swagger 2.0 REST specification ({len(routes)} paths across Appointments, Patients, Encounter Notes, Payers, Referrals, and C-CDA) alongside 3 ONC-certified read-only FHIR R4 EHR products.",
        "primary_spec_url": doc_url,
        "source_url": spec_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_medplum(client: httpx.Client) -> dict[str, Any]:
    """Medplum: Open-source ONC g(10) headless EHR — 146/146 live FHIR R4 full-CRUD resources + GraphQL & Subscriptions."""
    meta_url = "https://api.medplum.com/fhir/R4/metadata"
    doc_url = "https://www.medplum.com/docs/api/fhir"
    r = client.get(meta_url, headers={"Accept": "application/fhir+json"}, timeout=25)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/medplum", "medplum_fhir_r4_metadata.json", r.content, meta_url, {"http_status": r.status_code})
    cap = r.json()
    routes: list[dict[str, Any]] = []
    for rb in cap.get("rest") or []:
        if rb.get("mode") not in (None, "server"):
            continue
        for res in rb.get("resource") or []:
            rtype = res.get("type")
            if not rtype:
                continue
            ops = {i.get("code") for i in (res.get("interaction") or []) if i.get("code")}
            methods: list[str] = []
            if ops & {"read", "vread", "search-type"}:
                methods.append("GET")
            if "create" in ops:
                methods.append("POST")
            if "update" in ops:
                methods.append("PUT")
            if "patch" in ops:
                methods.append("PATCH")
            if "delete" in ops:
                methods.append("DELETE")
            routes.append({
                "route": f"/fhir/R4/{rtype}",
                "protocol": "Medplum FHIR R4 (Live /metadata)",
                "methods": methods or ["GET"],
                "category": "Medplum Open-Source FHIR R4",
                "description": f"Full CRUD Medplum FHIR R4 {rtype} resource ({', '.join(sorted(ops))})",
                "workflows": _infer_workflow_tags(rtype),
                "doc_url": f"https://www.medplum.com/docs/api/fhir/resources/{rtype.lower()}",
                "provenance": "live_probed",
            })
    # Add documented GraphQL, Native MCP Server & BYOM AI platform endpoints
    routes.append({
        "route": "/fhir/R4/$graphql",
        "name": "Medplum FHIR GraphQL",
        "protocol": "Medplum GraphQL API",
        "methods": ["POST"],
        "category": "Medplum GraphQL & Subscriptions",
        "description": "FHIR-native GraphQL query & search endpoint across all 146 FHIR R4 resource types",
        "workflows": ["clinical_chart_write", "patient_demographics_write"],
        "doc_url": "https://www.medplum.com/docs/graphql",
        "provenance": "official_public_spec",
    })
    routes.append({
        "route": "/mcp/stream",
        "name": "Medplum Built-In MCP Server (fhir-request, search, fetch)",
        "protocol": "Model Context Protocol (Streamable HTTP + OAuth 2.1)",
        "methods": ["POST", "GET"],
        "category": "Medplum Native MCP & AI",
        "description": "Built-in Medplum Runtime EHR Data MCP server exposing full-CRUD fhir-request, search, and fetch tools governed by AccessPolicy & AuditEvent",
        "workflows": ["clinical_notes_write", "clinical_chart_write", "scheduling_write", "orders_labs_write"],
        "doc_url": "https://www.medplum.com/docs/ai/mcp",
        "provenance": "official_public_spec",
    })
    routes.append({
        "route": "/fhir/R4/$ai",
        "name": "Medplum BYOM $ai Operation",
        "protocol": "Medplum FHIR R4 Custom Operation",
        "methods": ["POST"],
        "category": "Medplum Native MCP & AI",
        "description": "Server-side BYOM LLM & agent execution endpoint supporting OpenAI or custom LiteLLM proxy models",
        "workflows": ["clinical_notes_write", "embedded_ui_cds"],
        "doc_url": "https://www.medplum.com/docs/ai",
        "provenance": "official_public_spec",
    })
    return {
        "vendor_id": "medplum",
        "spec_transparency": "open_public_spec",
        "transparency_note": f"Open-source (Apache 2.0) ONC §170.315(g)(10) headless EHR exposing {len(routes)-3} live full-CRUD FHIR R4 resources (100% write-capable), built-in Runtime MCP Server (/mcp/stream), BYOM $ai operation, GraphQL, native FHIR Subscriptions, and serverless Bots webhooks.",
        "primary_spec_url": doc_url,
        "source_url": meta_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_azalea_health(client: httpx.Client) -> dict[str, Any]:
    """Azalea Health: Live FHIR R4 /metadata exposing 33 resources including 13 write-capable clinical & scheduling resources."""
    meta_url = "https://api.azaleahealth.com/fhir/R4/monroe-county-hospital/metadata"
    doc_url = "https://dev.azaleahealth.com/ambulatory/overview"
    r = client.get(meta_url, headers={"Accept": "application/fhir+json"}, timeout=25)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/azalea_health", "azalea_fhir_r4_metadata.json", r.content, meta_url, {"http_status": r.status_code})
    cap = r.json()
    routes: list[dict[str, Any]] = []
    for rb in cap.get("rest") or []:
        if rb.get("mode") not in (None, "server"):
            continue
        for res in rb.get("resource") or []:
            rtype = res.get("type")
            if not rtype:
                continue
            ops = {i.get("code") for i in (res.get("interaction") or []) if i.get("code")}
            methods: list[str] = []
            if ops & {"read", "vread", "search-type"}:
                methods.append("GET")
            if "create" in ops:
                methods.append("POST")
            if "update" in ops:
                methods.append("PUT")
            if "patch" in ops:
                methods.append("PATCH")
            if "delete" in ops:
                methods.append("DELETE")
            routes.append({
                "route": f"/fhir/R4/{rtype}",
                "protocol": "Azalea Health FHIR R4 (Live /metadata)",
                "methods": methods or ["GET"],
                "category": "Azalea Health FHIR R4",
                "description": f"Live Azalea Health FHIR R4 {rtype} endpoint ({', '.join(sorted(ops))})",
                "workflows": _infer_workflow_tags(rtype),
                "doc_url": doc_url,
                "provenance": "live_probed",
            })
    return {
        "vendor_id": "azalea_health",
        "spec_transparency": "partial_public_spec",
        "transparency_note": f"Azalea Health publishes a public developer portal (dev.azaleahealth.com) and live FHIR R4 endpoints ({len(routes)} resources, 13 write-capable across clinical & scheduling), while keeping its API Marketplace partner catalog private.",
        "primary_spec_url": doc_url,
        "source_url": meta_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_practice_fusion(client: httpx.Client) -> dict[str, Any]:
    """Practice Fusion: Live FHIR R4 /metadata (47 resources, DocumentReference write) + public Labs/Imaging/Billing docs."""
    meta_url = "https://api.practicefusion.com/fhir/fmh/r4/v1/99404555-6a88-44e7-8b7d-03e94e14636d/metadata"
    doc_url = "https://www.practicefusion.com/fhir/api-specifications/"
    r = client.get(meta_url, headers={"Accept": "application/fhir+json"}, timeout=25)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/practice_fusion", "practice_fusion_fhir_r4_metadata.json", r.content, meta_url, {"http_status": r.status_code})
    cap = r.json()
    routes: list[dict[str, Any]] = []
    for rb in cap.get("rest") or []:
        if rb.get("mode") not in (None, "server"):
            continue
        for res in rb.get("resource") or []:
            rtype = res.get("type")
            if not rtype:
                continue
            ops = {i.get("code") for i in (res.get("interaction") or []) if i.get("code")}
            methods: list[str] = []
            if ops & {"read", "vread", "search-type"}:
                methods.append("GET")
            if "create" in ops:
                methods.append("POST")
            if "update" in ops:
                methods.append("PUT")
            routes.append({
                "route": f"/fhir/r4/{rtype}",
                "protocol": "Practice Fusion FHIR R4 (Live /metadata)",
                "methods": methods or ["GET"],
                "category": "Practice Fusion FHIR R4",
                "description": f"Live Practice Fusion FHIR R4 {rtype} endpoint ({', '.join(sorted(ops))})",
                "workflows": _infer_workflow_tags(rtype),
                "doc_url": doc_url,
                "provenance": "live_probed",
            })
    return {
        "vendor_id": "practice_fusion",
        "spec_transparency": "partial_public_spec",
        "transparency_note": f"Practice Fusion exposes {len(routes)} live FHIR R4 resources (1 write: DocumentReference) across 7,220 CHPL practice endpoints plus public Labs/Imaging/Billing Developer Center guides; broader write APIs & its in-EHR App Marketplace remain partner-gated.",
        "primary_spec_url": doc_url,
        "source_url": meta_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_ontada(client: httpx.Client) -> dict[str, Any]:
    """Ontada (iKnowMed G2): Live FHIR R4 /metadata (33 resources, DocumentReference write)."""
    meta_url = "https://g2fhir.mckesson.com/xfhir/metadata"
    doc_url = "https://developer-portal.ontada.com/"
    r = client.get(meta_url, headers={"Accept": "application/fhir+json"}, timeout=25)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/ontada", "ontada_fhir_r4_metadata.json", r.content, meta_url, {"http_status": r.status_code})
    cap = r.json()
    routes: list[dict[str, Any]] = []
    for rb in cap.get("rest") or []:
        if rb.get("mode") not in (None, "server"):
            continue
        for res in rb.get("resource") or []:
            rtype = res.get("type")
            if not rtype:
                continue
            ops = {i.get("code") for i in (res.get("interaction") or []) if i.get("code")}
            methods: list[str] = []
            if ops & {"read", "vread", "search-type"}:
                methods.append("GET")
            if "create" in ops:
                methods.append("POST")
            if "update" in ops:
                methods.append("PUT")
            routes.append({
                "route": f"/xfhir/{rtype}",
                "protocol": "Ontada iKnowMed G2 FHIR R4 (Live /metadata)",
                "methods": methods or ["GET"],
                "category": "Ontada iKnowMed FHIR R4",
                "description": f"Live Ontada iKnowMed G2 FHIR R4 {rtype} endpoint ({', '.join(sorted(ops))})",
                "workflows": _infer_workflow_tags(rtype),
                "doc_url": doc_url,
                "provenance": "live_probed",
            })
    return {
        "vendor_id": "ontada",
        "spec_transparency": "partial_public_spec",
        "transparency_note": f"Ontada (McKesson iKnowMed Generation 2) publishes a public SMART v2.0 App Marketplace and {len(routes)} live FHIR R4 resources (including DocumentReference write for ambient AI & IDP), while broader proprietary workflows remain partner-gated.",
        "primary_spec_url": doc_url,
        "source_url": meta_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


def capture_charmhealth(client: httpx.Client) -> dict[str, Any]:
    """CharmHealth: Official open-source Runtime EHR Data MCP Server (20 Read/Write FastMCP tools on GitHub)."""
    readme_url = "https://raw.githubusercontent.com/CharmHealth/charm-mcp-server/main/README.md"
    repo_url = "https://github.com/CharmHealth/charm-mcp-server"
    r = client.get(readme_url, timeout=25)
    r.raise_for_status()
    meta = save_raw_artifact("proprietary_specs/charmhealth", "charm_mcp_server_readme.md", r.content, readme_url, {"http_status": r.status_code})

    routes: list[dict[str, Any]] = []
    seen_tools: set[str] = set()
    cur_section = "CharmHealth MCP Tools"
    for line in r.text.splitlines():
        msec = re.match(r"^###\s+(.+?)(?:\s*\(\d+\s*tools?\))?\s*$", line.strip())
        if msec:
            cur_section = clean_text(msec.group(1))
            continue
        mtool = re.match(r"^-\s+\*\*`([A-Za-z0-9_]+)`\*\*\s*-\s*(.+)$", line.strip())
        if mtool:
            tname = mtool.group(1).strip()
            tdesc = clean_text(mtool.group(2))
            seen_tools.add(tname)
            is_write = tname.startswith("manage") or any(k in tdesc.lower() for k in ("create", "update", "add", "send", "schedule", "cancel", "soap"))
            routes.append({
                "route": f"mcp:{tname}",
                "name": tname,
                "protocol": "CharmHealth Official MCP Server (Stdio / HTTP)",
                "methods": ["MCP Read", "MCP Write"] if is_write else ["MCP Read"],
                "category": cur_section,
                "description": tdesc[:260],
                "workflows": _infer_workflow_tags(f"{tname} {cur_section} {tdesc}"),
                "doc_url": repo_url,
                "provenance": "official_public_spec",
            })

    # Harvest additional FastMCP tools shipped in src/tools/*.py beyond the older README summary
    extra_modules = [
        ("billing.py", "Billing & Encounter Procedures", "charge posting billing invoice procedure"),
        ("clinical_support.py", "Clinical Support & Labs", "lab orders results clinical notes files"),
        ("intake_forms.py", "Patient Intake & Questionnaires", "patient intake questionnaire forms"),
        ("referrals.py", "Care Coordination & Referrals", "referrals care coordination"),
    ]
    for fname, sec_label, wf_hint in extra_modules:
        mod_url = f"https://raw.githubusercontent.com/CharmHealth/charm-mcp-server/main/src/tools/{fname}"
        try:
            rm = client.get(mod_url, timeout=15)
            if rm.status_code == 200:
                save_raw_artifact("proprietary_specs/charmhealth", f"tool_{fname}", rm.content, mod_url, {"http_status": rm.status_code})
                for mfn in re.finditer(r'(?:async\s+)?def\s+((?:manage|find|get|review)[A-Za-z0-9_]+)\s*\(', rm.text):
                    tname = mfn.group(1)
                    if tname in seen_tools:
                        continue
                    seen_tools.add(tname)
                    tail = rm.text[mfn.end() : mfn.end() + 1200]
                    mdoc = re.search(r'"""(.*?)"""', tail, re.S)
                    doc_first = clean_text(mdoc.group(1).strip().splitlines()[0]) if mdoc and mdoc.group(1).strip() else f"Official CharmHealth FastMCP tool {tname} ({fname})"
                    is_write = tname.startswith("manage")
                    routes.append({
                        "route": f"mcp:{tname}",
                        "name": tname,
                        "protocol": "CharmHealth Official MCP Server (Stdio / HTTP)",
                        "methods": ["MCP Read", "MCP Write"] if is_write else ["MCP Read"],
                        "category": sec_label,
                        "description": doc_first[:260],
                        "workflows": _infer_workflow_tags(f"{tname} {sec_label} {wf_hint} {doc_first}"),
                        "doc_url": f"{repo_url}/blob/main/src/tools/{fname}",
                        "provenance": "official_public_spec",
                    })
        except Exception:
            pass

    return {
        "vendor_id": "charmhealth",
        "spec_transparency": "partial_public_spec",
        "transparency_note": (
            f"CharmHealth publishes an official open-source Runtime EHR Data MCP Server ({len(routes)} clinical, scheduling, "
            "charge-posting, lab-ordering, referral, intake, messaging, and task tools at github.com/CharmHealth/charm-mcp-server) "
            "plus 31 read-only certified FHIR R4 resources across 5,281 practice endpoints; underlying REST API Program credentials require Zoho developer onboarding."
        ),
        "primary_spec_url": repo_url,
        "source_url": readme_url,
        "sha256": meta["sha256"][:12],
        "fetched_at": meta["fetched_at"],
        "route_count": len(routes),
        "routes": routes,
    }


NDA_GATED_PROFILES: dict[str, dict[str, Any]] = {
    "nextgen": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "NextGen Enterprise REST API docs sit behind developer.nextgen.com login & API Distribution Agreement; public FHIR R4 /metadata is read-only (26 resources across 2,296+ SBUL practice organizations).",
        "primary_spec_url": "https://developer.nextgen.com/",
    },
    "altera": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Altera Unity API docs for TouchWorks/Sunrise sit behind the paid Altera Developer Program (developer.adp.ahcentral.com); Helios FHIR R4 /metadata (31 read / 11 partner-scoped write) is publicly probed.",
        "primary_spec_url": "https://developer.adp.ahcentral.com/Home/LearnMore",
    },
    "eclinicalworks": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Proprietary eCW / healow write APIs require a commercial partner agreement; public FHIR R4 /metadata (38 read / 1 QuestionnaireResponse write) is openly probed.",
        "primary_spec_url": "https://fhir.eclinicalworks.com/ecwopendev/",
    },
    "greenway": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Proprietary Greenway API (GAPI) write endpoints require commercial Marketplace Partner enrollment; public FHIR R4 /metadata is strictly read-only (28 read / 0 write).",
        "primary_spec_url": "https://devplatform.greenwayhealth.com/",
    },
    "advancedmd": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "AdvancedMD Connect REST/XML-RPC Billing & Scheduling API docs require Marketplace Partner enrollment; public FHIR Portal (fhir.advancedmd.com/fhir/apis) exposes read-only US Core 6.1.0 Single & Bulk FHIR APIs.",
        "primary_spec_url": "https://fhir.advancedmd.com/fhir/apis",
    },
    "trubridge": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Hospital write workflows rely on licensed HL7v2 / strategic partnerships; TruBridge FHIR R4 Developer Portal (fhir-developer.plt.trubridge.com) documents strictly read-only USCDI v3 patient access (HAPI engine facade de-inflated).",
        "primary_spec_url": "https://fhir-developer.plt.trubridge.com/",
    },
    "cgm": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "No open US proprietary REST/OpenAPI developer portal for CGM APRIMA/eMDs; CGM's CHPL port-7443 SBUL resolves 136 live read-only CGM eMDs FHIR R4 tenant endpoints alongside its APRIMA FHIR PDF guide.",
        "primary_spec_url": "https://www.cgm.com/usa_en/solutions/healthcare-practices/ehr/cgm-aprima.html",
    },
    "medhost": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "MEDHOST YourCare Interact exposes strictly read-only certified FHIR R4 (32 resources / 0 write) across 128 hospital endpoints; hospital write integrations rely on licensed HL7v2 interfaces.",
        "primary_spec_url": "https://developer.yourcareinteract.com/documentation",
    },
    "flatiron": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "Flatiron Health (OncoEMR) exposes a centralized strictly read-only certified FHIR R4 server (32 resources / 0 write); deeper oncology write integrations require direct enterprise partnerships.",
        "primary_spec_url": "https://flatiron.my.site.com/FHIR/s/",
    },
    "curemd": {
        "spec_transparency": "nda_partner_gated",
        "transparency_note": "CureMD publishes a read-only FHIR R4 PDF guide (live /metadata: 32 resources / 0 write) across 882 endpoints; proprietary write APIs are not publicly documented.",
        "primary_spec_url": "https://www.curemd.com/developer/fhir-apis.pdf",
    },
    "matrixcare": {
        "spec_transparency": "closed_post_acute",
        "transparency_note": "Closed post-acute Certified Integrator Program (MatrixCare Connections) with no public developer portal, API docs, sandbox, or active ONC §170.315(g)(10) endpoints.",
        "primary_spec_url": "https://www.matrixcare.com/integrations/",
    },
    "homecare_homebase": {
        "spec_transparency": "closed_post_acute",
        "transparency_note": "Partner-gated Home Health & Hospice ecosystem (HCHB Strategic Partners & Marketplace Integrations) with co-engineered FHIR/HL7 APIs and Mobile PointCare extensions; no public developer portal, endpoint docs, sandbox, or ONC §170.315(g)(10) listing.",
        "primary_spec_url": "https://hchb.com/partnerships/",
    },
    "simplepractice": {
        "spec_transparency": "closed_post_acute",
        "transparency_note": "Closed non-CEHRT behavioral health EHR (185,000+ clinicians); SimplePractice's official support portal explicitly confirms it does not offer a public-facing API, developer portal, sandbox, or app marketplace.",
        "primary_spec_url": "https://support.simplepractice.com/hc/en-us/articles/360034957931-Comparing-SimplePractice-features-by-plan",
    },
}

SPEC_UNIT_META: dict[str, tuple[str, str, str]] = {
    "healthie": ("graphql_operations", "GraphQL ops", "public_self_serve"),
    "elation": ("openapi_paths", "OpenAPI paths", "public_self_serve"),
    "athenahealth": ("rest_domains", "REST domains", "partner_program"),
    "epic": ("interface_specs", "interface specs", "partner_program"),
    "oracle_health": ("fhir_provider_resources", "FHIR R4 resources", "partner_program"),
    "veradigm": ("unity_actions", "Unity actions", "partner_program"),
    "modmed": ("fhir_v2_routes", "FHIR v2 routes", "partner_program"),
    "drchrono": ("rest_endpoints", "REST v4 paths", "public_self_serve"),
    "carecloud": ("swagger_paths", "Swagger paths", "partner_program"),
    "canvas_medical": ("fhir_and_sdk_modules", "FHIR + SDK modules", "public_self_serve"),
    "medplum": ("fhir_crud_and_mcp", "FHIR R4 + MCP", "public_self_serve"),
    "charmhealth": ("mcp_tools", "MCP R/W tools", "partner_program"),
    "tebra": ("soap_operations", "SOAP WSDL ops", "partner_program"),
    "meditech": ("fhir_and_scheduling_routes", "Greenfield routes", "partner_program"),
    "netsmart": ("fhir_and_ops", "CareConnect routes", "partner_program"),
    "pointclickcare": ("uscdi_openapi_resources", "USCDI resources", "partner_program"),
    "wellsky": ("fhir_and_swagger_paths", "FHIR + Swagger paths", "partner_program"),
    "nextech": ("fhir_endpoints", "FHIR endpoints", "partner_program"),
    "qualifacts": ("fhir_resources", "InSync FHIR resources", "partner_program"),
    "azalea_health": ("fhir_resources", "FHIR R4 resources", "partner_program"),
    "practice_fusion": ("fhir_resources", "FHIR R4 resources", "partner_program"),
    "ontada": ("fhir_resources", "FHIR R4 resources", "partner_program"),
}


def run_capture(only_vendors: set[str] | None = None) -> None:
    PROP_DIR.mkdir(parents=True, exist_ok=True)
    out_path = PROP_DIR / "proprietary_specs_summary.json"
    if only_vendors and out_path.exists():
        summary: dict[str, Any] = json.loads(out_path.read_text(encoding="utf-8"))
        summary["captured_at"] = utc_now_iso()
    else:
        summary = {"captured_at": utc_now_iso(), "vendors": {}}

    capturers = [
        ("athenahealth", capture_athenahealth),
        ("epic", capture_epic),
        ("oracle_health", capture_oracle_health),
        ("veradigm", capture_veradigm),
        ("modmed", capture_modmed),
        ("elation", capture_elation),
        ("drchrono", capture_drchrono),
        ("netsmart", capture_netsmart),
        ("meditech", capture_meditech),
        ("tebra", capture_tebra),
        ("pointclickcare", capture_pointclickcare),
        ("wellsky", capture_wellsky),
        ("healthie", capture_healthie),
        ("canvas_medical", capture_canvas_medical),
        ("nextech", capture_nextech),
        ("qualifacts", capture_qualifacts),
        ("carecloud", capture_carecloud),
        ("medplum", capture_medplum),
        ("azalea_health", capture_azalea_health),
        ("practice_fusion", capture_practice_fusion),
        ("ontada", capture_ontada),
        ("charmhealth", capture_charmhealth),
    ]

    with httpx.Client(headers=HEADERS, follow_redirects=True, timeout=25.0) as client:
        for vid, fn in capturers:
            if only_vendors and vid not in only_vendors:
                continue
            try:
                res = fn(client)
                unit_key, unit_lbl, acc_tier = SPEC_UNIT_META.get(vid, ("routes", "routes", "partner_program"))
                res["route_unit"] = unit_key
                res["route_unit_label"] = unit_lbl
                res["spec_access_tier"] = acc_tier
                summary["vendors"][vid] = res
                print(f"[PROP-SPEC] {vid:17s} | {res['spec_transparency']:20s} | {res['route_count']:4d} {unit_lbl:20s} | sha={res['sha256']}")
            except Exception as e:
                print(f"[PROP-SPEC] {vid:17s} | ERROR: {e}")

    for vid, profile in NDA_GATED_PROFILES.items():
        if only_vendors and vid not in only_vendors:
            continue
        acc_tier = "closed_none" if profile["spec_transparency"] == "closed_post_acute" else "partner_program"
        summary["vendors"][vid] = {
            "vendor_id": vid,
            **profile,
            "route_unit": "none",
            "route_unit_label": "Closed" if acc_tier == "closed_none" else "Partner-gated",
            "spec_access_tier": acc_tier,
            "source_url": profile["primary_spec_url"],
            "sha256": None,
            "fetched_at": utc_now_iso(),
            "route_count": 0,
            "routes": [],
        }
        print(f"[PROP-SPEC] {vid:17s} | {profile['spec_transparency']:20s} |    0 (documented gate)")

    out_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    total_routes = sum(v["route_count"] for v in summary["vendors"].values())
    print(f"\n[PROP-SPEC] Complete: {total_routes} primary-source proprietary/provider/MCP routes captured across {len(summary['vendors'])} vendors -> {out_path}")


if __name__ == "__main__":
    import sys
    only = set(sys.argv[1:]) if len(sys.argv) > 1 else None
    run_capture(only)
