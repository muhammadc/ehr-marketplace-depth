"""Declarative registry mapping all 35 US EHR vendors to their marketplace collector adapters.

Centralizes vendor -> (platform, tier, module, callable) metadata in one place so
pipeline/discover_and_capture.py and verification tests never hardcode parallel
per-vendor import chains.
"""
from __future__ import annotations

import importlib
from dataclasses import dataclass
from typing import Any, Awaitable, Callable

RunnerFn = Callable[[], Awaitable[tuple[list[dict[str, Any]], dict[str, Any]]]]


@dataclass(frozen=True)
class CollectorSpec:
    vendor_id: str
    platform: str  # rest_json | coveo | salesforce_aura | graphql | webflow | html_crawl | playwright_dom | snapshot | gated
    tier: str      # core | extended | tier3 | tier4 | gated
    module: str
    callable_name: str
    gated: bool = False


COLLECTOR_REGISTRY: tuple[CollectorSpec, ...] = (
    # Core 9 (pipeline/discover_and_capture.py)
    CollectorSpec("epic", "rest_json", "core", "pipeline.discover_and_capture", "capture_epic"),
    CollectorSpec("athenahealth", "rest_json", "core", "pipeline.discover_and_capture", "capture_athenahealth"),
    CollectorSpec("oracle_health", "rest_json", "core", "pipeline.discover_and_capture", "capture_oracle_health"),
    CollectorSpec("eclinicalworks", "rest_json", "core", "pipeline.discover_and_capture", "capture_eclinicalworks"),
    CollectorSpec("nextgen", "html_crawl", "core", "pipeline.discover_and_capture", "capture_nextgen"),
    CollectorSpec("veradigm", "html_crawl", "core", "pipeline.discover_and_capture", "capture_veradigm"),
    CollectorSpec("modmed", "salesforce_aura", "core", "pipeline.discover_and_capture", "capture_modmed"),
    CollectorSpec("netsmart", "html_crawl", "core", "pipeline.discover_and_capture", "capture_netsmart"),
    CollectorSpec("pointclickcare", "salesforce_aura", "core", "pipeline.discover_and_capture", "capture_pointclickcare"),
    # Extended 11 (pipeline/capture_extended.py + Elation snapshot)
    CollectorSpec("meditech", "html_crawl", "extended", "pipeline.capture_extended", "capture_meditech"),
    CollectorSpec("altera", "coveo", "extended", "pipeline.capture_extended", "capture_altera"),
    CollectorSpec("greenway", "rest_json", "extended", "pipeline.capture_extended", "capture_greenway"),
    CollectorSpec("advancedmd", "playwright_dom", "extended", "pipeline.capture_extended", "capture_advancedmd"),
    CollectorSpec("elation", "snapshot", "extended", "pipeline.capture_elation_snapshot", "capture_elation_partner_hub"),
    CollectorSpec("matrixcare", "playwright_dom", "extended", "pipeline.capture_extended", "capture_matrixcare"),
    CollectorSpec("trubridge", "playwright_dom", "extended", "pipeline.capture_extended", "capture_trubridge"),
    CollectorSpec("drchrono", "graphql", "extended", "pipeline.capture_extended", "capture_drchrono"),
    CollectorSpec("tebra", "rest_json", "extended", "pipeline.capture_extended", "capture_tebra"),
    CollectorSpec("cgm", "html_crawl", "extended", "pipeline.capture_extended", "capture_cgm"),
    CollectorSpec("wellsky", "playwright_dom", "extended", "pipeline.capture_extended", "capture_wellsky"),
    # Tier 3 (pipeline/capture_tier3.py)
    CollectorSpec("healthie", "webflow", "tier3", "pipeline.capture_tier3", "capture_healthie"),
    CollectorSpec("canvas_medical", "rest_json", "tier3", "pipeline.capture_tier3", "capture_canvas_medical"),
    CollectorSpec("qualifacts", "html_crawl", "tier3", "pipeline.capture_tier3", "capture_qualifacts"),
    CollectorSpec("nextech", "webflow", "tier3", "pipeline.capture_tier3", "capture_nextech"),
    CollectorSpec("homecare_homebase", "html_crawl", "tier3", "pipeline.capture_tier3", "capture_homecare_homebase"),
    # Tier 4 public (pipeline/capture_tier4.py)
    CollectorSpec("charmhealth", "graphql", "tier4", "pipeline.capture_tier4", "capture_charmhealth"),
    CollectorSpec("ontada", "rest_json", "tier4", "pipeline.capture_tier4", "capture_ontada"),
    CollectorSpec("medplum", "html_crawl", "tier4", "pipeline.capture_tier4", "capture_medplum"),
    # Tier 4 gated (documented_gated_no_public_catalog in pipeline/capture_tier4.py)
    CollectorSpec("carecloud", "gated", "gated", "pipeline.capture_tier4", "capture_gated_vendor", gated=True),
    CollectorSpec("azalea_health", "gated", "gated", "pipeline.capture_tier4", "capture_gated_vendor", gated=True),
    CollectorSpec("practice_fusion", "gated", "gated", "pipeline.capture_tier4", "capture_gated_vendor", gated=True),
    CollectorSpec("medhost", "gated", "gated", "pipeline.capture_tier4", "capture_gated_vendor", gated=True),
    CollectorSpec("flatiron", "gated", "gated", "pipeline.capture_tier4", "capture_gated_vendor", gated=True),
    CollectorSpec("curemd", "gated", "gated", "pipeline.capture_tier4", "capture_gated_vendor", gated=True),
    CollectorSpec("simplepractice", "gated", "gated", "pipeline.capture_tier4", "capture_gated_vendor", gated=True),
)

COLLECTOR_BY_VENDOR: dict[str, CollectorSpec] = {spec.vendor_id: spec for spec in COLLECTOR_REGISTRY}


def build_collector_runners() -> dict[str, RunnerFn]:
    """Resolve every registered CollectorSpec into an executable async runner."""
    from pipeline.capture_tier4 import GATED_TIER4_SPECS, capture_gated_vendor

    gated_by_vid = {s["vendor_id"]: s for s in GATED_TIER4_SPECS}
    runners: dict[str, RunnerFn] = {}
    for spec in COLLECTOR_REGISTRY:
        if spec.gated:
            g_spec = gated_by_vid[spec.vendor_id]
            runners[spec.vendor_id] = lambda s=g_spec: capture_gated_vendor(s)
        else:
            mod = importlib.import_module(spec.module)
            runners[spec.vendor_id] = getattr(mod, spec.callable_name)
    return runners


def list_collectors_by_platform() -> dict[str, list[str]]:
    """Group registered vendor IDs by collector platform family."""
    grouped: dict[str, list[str]] = {}
    for spec in COLLECTOR_REGISTRY:
        grouped.setdefault(spec.platform, []).append(spec.vendor_id)
    return grouped
