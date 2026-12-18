"""Declarative collector registry for all 35 US EHR marketplace capture adapters."""
from pipeline.collectors.registry import (
    COLLECTOR_REGISTRY,
    CollectorSpec,
    build_collector_runners,
    list_collectors_by_platform,
)

__all__ = [
    "COLLECTOR_REGISTRY",
    "CollectorSpec",
    "build_collector_runners",
    "list_collectors_by_platform",
]
