/* Single source of truth for vendor view-models, declarative lenses, columns, and sorting. */

import {
  DEAD_STATUSES,
  SEGMENT_LABELS,
  TIER_RANK,
  VERIFIED_TIERS,
  conciseTip,
  esc,
  fmt,
  state,
} from "./state.js";

export const REG_MECH_META = {
  instant_self_serve: { label: "Instant Self-Serve", short: "Self-Serve", tone: "teal", rank: 4 },
  click_through_review: { label: "Click-Through Review", short: "Click-Review", tone: "slate", rank: 3 },
  partner_application_gate: { label: "Partner Application Gate", short: "Partner Gate", tone: "amber", rank: 2 },
  email_or_pdf_packet: { label: "Email / PDF Packet", short: "Email / PDF", tone: "crimson", rank: 1 },
  closed_no_registration: { label: "Closed (No Signup)", short: "Closed", tone: "crimson", rank: 0 },
};

export const PRICE_TRANSP_META = {
  verified_zero: { label: "Verified $0", short: "$0 Verified", tone: "teal", rank: 4 },
  published_dollar_schedule: { label: "Published $ Schedule", short: "Published $", tone: "teal", rank: 3 },
  plan_gated_published: { label: "Plan-Gated Published", short: "Plan-Gated $", tone: "slate", rank: 2 },
  opaque_nda_quote: { label: "Gated / Agreement required", short: "Gated", tone: "amber", rank: 1 },
  exempt_closed: { label: "Exempt / Closed", short: "Exempt", tone: "muted", rank: 0 },
};

export const MCP_CLASS_META = {
  runtime_data_mcp: { label: "Official EHR MCP", tone: "teal", rank: 4 },
  outbound_mcp_client: { label: "Outbound MCP Client", tone: "slate", rank: 3 },
  docs_mcp_only: { label: "Docs MCP Only", tone: "amber", rank: 2 },
  none: { label: "No Official MCP", tone: "muted", rank: 0 },
};

export const BYOM_META = {
  open_byom_rw: { label: "Open BYOM R/W", short: "Open BYOM", tone: "teal", rank: 3 },
  partner_gated_3p_ai: { label: "Partner-Gated 3P AI", short: "Partner 3P AI", tone: "amber", rank: 2 },
  internal_ai_walled_garden: { label: "Internal AI Walled Garden", short: "Internal AI Only", tone: "crimson", rank: 1 },
};

export const FRICTION_RANK = { Low: 1, Moderate: 2, High: 3 };
export const COVERAGE_RANK = { complete_public: 3, partial_gated: 2, gated_unavailable: 1 };

export const WF_META = {
  fhir_rw: { label: "FHIR R/W", short: "FHIR R/W", rank: 4 },
  prop_write: { label: "Prop. Write", short: "Prop W", rank: 3 },
  prop_only: { label: "Prop. Only", short: "Prop", rank: 2 },
  fhir_read: { label: "FHIR Read", short: "Read", rank: 1 },
  none_gated: { label: "Gap / Gated", short: "Gap", rank: 0 },
};

export const PROV_META = {
  live_probed: "Live Probed",
  official_public_spec: "Official Public Spec",
  nda_triangulated: "Partner-Gated / Inferred",
};

/** Declarative filter-count pills for the EHR Directory toolbar. */
export const DIRECTORY_LENSES = [
  {
    id: "all",
    label: "All",
    predicate: () => true,
  },
  {
    id: "fhir_write",
    label: "FHIR Write",
    predicate: (v) => (v.api_capabilities?.fhir_write_resource_count || 0) > 0,
  },
  {
    id: "public_writes",
    label: "Public Writes",
    predicate: (v) =>
      v.api_capabilities?.fhir_write_access_tier === "public_self_serve" &&
      (v.api_capabilities?.fhir_write_resource_count || 0) > 0,
  },
  {
    id: "published_fees",
    label: "Published Fees",
    predicate: (v) => {
      const pt = v.pricing?.pricing_transparency;
      return pt === "published_dollar_schedule" || pt === "plan_gated_published";
    },
  },
  {
    id: "mcp_byom",
    label: "MCP & Open BYOM",
    predicate: (v) => Boolean(v.mcp_and_ai?.mcp_classification && v.mcp_and_ai.mcp_classification !== "none"),
  },
  {
    id: "facade",
    label: "Metadata-Only Writes",
    predicate: (v) => Boolean(v.api_capabilities?.is_fhir_engine_facade),
    caption: (count) =>
      `${count} EHRs expose generic FHIR server engines (e.g., SmileCDR, Kodjin, Aidbox, FHIRPoint, or $export stubs) whose <code>/metadata</code> advertises write operations that are disabled in production&mdash;verified here as 0 live writes.`,
  },
];

/** Single declarative specification for all 16 columns in the EHR Directory table. */
export const DIRECTORY_COLUMNS = [
  { key: "name_asc", defaultDir: "asc" },
  { key: "fhir_write", defaultDir: "desc" },
  { key: "workflow_parity", defaultDir: "desc" },
  { key: "signup_pricing", defaultDir: "desc" },
  { key: "mcp_byom", defaultDir: "desc" },
  { key: "verified_api", defaultDir: "desc" },
  { key: "public_routes", defaultDir: "desc" },
  { key: "raw_count", defaultDir: "desc" },
  { key: "adjusted_live", defaultDir: "desc" },
  { key: "dup_tiles", defaultDir: "desc" },
  { key: "t0_noise", defaultDir: "desc" },
  { key: "inflation_pct", defaultDir: "desc" },
  { key: "dead_urls", defaultDir: "desc" },
  { key: "multi_ehr", defaultDir: "desc" },
  { key: "friction", defaultDir: "asc" },
  { key: "coverage", defaultDir: "desc" },
  { key: "t3_count", defaultDir: "desc" },
];

export const SCORECARD_DEFAULT_DIR = Object.fromEntries(
  DIRECTORY_COLUMNS.map((c) => [c.key, c.defaultDir])
);

export function matchesScorecardLens(v, lensId) {
  if (!lensId || lensId === "all") return true;
  if (lensId === "open_signup") {
    return v.registration_mechanism === "instant_self_serve" || v.registration_mechanism === "click_through_review";
  }
  const def = DIRECTORY_LENSES.find((l) => l.id === lensId);
  return def ? def.predicate(v) : true;
}

export function getVendorRouteCount(vendorId) {
  const pspecs = state.data?.api_explorer?.proprietary_specs || {};
  return pspecs[vendorId]?.route_count || 0;
}

export function extractFeeSnippet(v) {
  const pr = v.pricing || {};
  const pt = pr.pricing_transparency;
  if (pt !== "published_dollar_schedule" && pt !== "plan_gated_published") return null;
  if (v.fee_display_snippet) return v.fee_display_snippet;
  const txt = `${pr.write_and_partner_apis?.provider_fee || ""} ${pr.write_and_partner_apis?.developer_fee || ""} ${pr.certified_fhir_read?.provider_fee || ""}`;
  const m = txt.match(/\$[0-9,.]+(?:\s*[–-]\s*\$?[0-9,.]+)?(?:\/(?:mo|yr|year))?/i);
  return m ? m[0] : null;
}

export function getVendorCapabilities(v, data = state.data) {
  const vid = v.vendor_id;
  const matrix = data?.api_explorer?.matrix || {};
  const a = v.api_capabilities || {};
  const cellOf = (wfId) => (matrix[wfId] || {})[vid] || { status: "none_gated", route: "Not publicly available" };
  const statusRank = { fhir_rw: 4, prop_write: 3, prop_only: 2, fhir_read: 1, none_gated: 0 };

  const mapRw = (cell) => {
    const st = cell.status || "none_gated";
    if (st === "fhir_rw" || st === "prop_write" || st === "prop_only") {
      return { tone: "rw", short: "R/W", full: "Read + Write", route: cell.route };
    }
    if (st === "fhir_read") {
      return { tone: "r", short: "R", full: "Read-Only", route: cell.route };
    }
    return { tone: "none", short: "—", full: "None", route: cell.route };
  };

  const clinCell = cellOf("clinical_notes_write");
  const schedCell = cellOf("scheduling_write");
  const chargeCell = cellOf("charge_posting");
  const claimCell = cellOf("claims_eligibility");
  const billCell =
    (statusRank[chargeCell.status] || 0) >= (statusRank[claimCell.status] || 0) ? chargeCell : claimCell;
  const hookCell = cellOf("webhooks_events");
  const bulkCell = cellOf("bulk_export");
  const smartCell = cellOf("embedded_ui_cds");

  const hook =
    hookCell.status && hookCell.status !== "none_gated"
      ? { tone: "rw", short: "Yes", full: "Yes", route: hookCell.route }
      : { tone: "none", short: "—", full: "None", route: hookCell.route };

  let smart;
  if (a.smart_supports_ehr_launch && a.smart_supports_standalone_launch) {
    smart = { tone: "rw", full: a.smart_supports_v2 ? "EHR + App v2" : "EHR + App", route: smartCell.route };
  } else if (a.smart_supports_ehr_launch) {
    smart = { tone: "rw", full: "EHR Launch", route: smartCell.route };
  } else if (a.smart_supports_standalone_launch) {
    smart = { tone: "r", full: "Standalone", route: smartCell.route };
  } else if (smartCell.status === "prop_only") {
    smart = { tone: "r", full: "Proprietary", route: smartCell.route };
  } else {
    smart = { tone: "none", full: "None", route: smartCell.route };
  }

  let bulk;
  if (bulkCell.status === "fhir_rw") {
    bulk = { tone: "rw", full: "Yes ($export)", route: bulkCell.route };
  } else if (bulkCell.status === "fhir_read") {
    bulk = { tone: "r", full: "Group Read", route: bulkCell.route };
  } else {
    bulk = { tone: "none", full: "None", route: bulkCell.route };
  }

  return { clin: mapRw(clinCell), sched: mapRw(schedCell), bill: mapRw(billCell), hook, smart, bulk };
}

const WF_SHORT_LABEL = {
  charge_posting: "Charges",
  claims_eligibility: "Claims",
  scheduling_write: "Scheduling",
  clinical_notes_write: "Notes",
  patient_demographics_write: "Intake",
  orders_labs_write: "Orders/Labs",
  medications_erx: "eRx",
  clinical_chart_write: "Vitals/Chart",
  messaging_inbox: "Messaging",
  webhooks_events: "Webhooks",
  bulk_export: "Bulk $export",
  embedded_ui_cds: "SMART/CDS",
};

function buildWorkflowTooltip(vendorId, pubCount, partCount, data) {
  const total = pubCount + partCount;
  const unsup = Math.max(0, 12 - total);
  if (total === 0) return "0/12 write/action workflows supported — click row for details";
  if (pubCount === 12) return "All 12 workflows support public self-serve write/action — click row for details";

  const exp = data?.api_explorer;
  const pubShort = [];
  if (vendorId && exp?.workflows && exp?.matrix && pubCount > 0 && pubCount <= 3) {
    for (const wf of exp.workflows) {
      const c = (exp.matrix[wf.id] || {})[vendorId];
      const st = c?.status || "none_gated";
      const writeable = st === "fhir_rw" || st === "prop_write" || st === "prop_only";
      if (!writeable) continue;
      const tier = c.write_access_tier && c.write_access_tier !== "no_write" ? c.write_access_tier : c.access_tier;
      if (tier === "public_self_serve") pubShort.push(WF_SHORT_LABEL[wf.id] || wf.label);
    }
  }

  const parts = [];
  if (pubCount > 0) {
    parts.push(pubShort.length ? `${pubCount} public (${pubShort.join(", ")})` : `${pubCount} public`);
  }
  if (partCount > 0) parts.push(`${partCount} partner-gated`);
  if (unsup > 0) parts.push(`${unsup} read-only/none`);
  return `${parts.join(" · ")} — click row for details`;
}

export function renderWorkflowMicroBar(pubCount, partCount, vendorId = null) {
  const vm = vendorId ? state.vendorModelMap[vendorId] : null;
  const total = pubCount + partCount;
  let segments = "";
  for (let i = 0; i < 12; i++) {
    const cls = i < pubCount ? "seg-pub" : i < total ? "seg-part" : "seg-none";
    segments += `<span class="wf-seg ${cls}"></span>`;
  }
  const sub =
    total === 0
      ? "0 / 12"
      : partCount === 0
      ? `${pubCount} public`
      : pubCount === 0
      ? `${partCount} part`
      : `${pubCount} pub · ${partCount} part`;
  const tip = vm ? vm.workflows.tooltip : buildWorkflowTooltip(vendorId, pubCount, partCount, state.data);

  return `
    <div class="wf-micro-cell" title="${esc(tip)}">
      <div class="wf-microbar" aria-hidden="true">${segments}</div>
      <div class="wf-readout">
        <span class="wf-ratio">${total} / 12</span>
        <span class="wf-sub">${sub}</span>
      </div>
    </div>
  `;
}

/**
 * Canonical single-pass derivation of every presentation label, pill, tooltip,
 * and sort score for a vendor — shared across Directory, Drawer, Compare Modal,
 * API Matrix, and Global Search.
 */
export function deriveVendorModel(v, data = state.data) {
  const a = v.api_capabilities || {};
  const ef = v.equal_footing || {};
  const pr = v.pricing || {};
  const ma = v.mcp_and_ai || {};
  const m = v.metrics || {};
  const cov = v.coverage || {};
  const pspecs = data?.api_explorer?.proprietary_specs || {};
  const pMeta = v.proprietary_spec_meta || pspecs[v.vendor_id] || {};

  const careSettingGroup = v.care_setting_group || "ambulatory";
  const careSettingLabel = SEGMENT_LABELS[careSettingGroup] || careSettingGroup;
  const shortName = v.short_name || v.display_name;
  const isExempt = Boolean(v.is_g10_exempt) && !a.chpl_active_g10_count;

  // 1. Verified FHIR R4 status (single source of truth for behavior-first labels)
  const rCnt = a.fhir_read_resource_count || 0;
  const wCnt = a.fhir_write_resource_count || 0;
  let fhirStatus = "none";
  let fhirPillText = "No FHIR";
  let fhirPillClass = "dir-pill dir-pill-muted";
  let fhirDrawerMode = "No public FHIR";
  let fhirTooltip = "No publicly reachable FHIR R4 endpoint";
  let fhirSummaryPart = "No public FHIR API";

  if (wCnt > 0 && a.fhir_write_access_tier === "public_self_serve") {
    fhirStatus = "public_write";
    fhirPillText = "Public W";
    fhirPillClass = "dir-pill dir-pill-pub";
    fhirDrawerMode = "Public W";
    fhirTooltip = `Verified FHIR R4: ${rCnt} read, ${wCnt} public self-serve write`;
    fhirSummaryPart = `Public FHIR writes (${wCnt})`;
  } else if (wCnt > 0) {
    fhirStatus = "partner_write";
    fhirPillText = "Partner W";
    fhirPillClass = "dir-pill dir-pill-part";
    fhirDrawerMode = "Partner W";
    fhirTooltip = `Verified FHIR R4: ${rCnt} read, ${wCnt} partner-gated write`;
    fhirSummaryPart = `Partner-gated FHIR writes (${wCnt})`;
  } else if (a.is_fhir_engine_facade) {
    const rawW = a.fhir_raw_metadata_write_count || 0;
    fhirStatus = "metadata_only";
    fhirPillText = "Read-only · W disabled ⓘ";
    fhirPillClass = "dir-pill dir-pill-neutral dir-pill-help";
    fhirDrawerMode = "Read-only · W disabled";
    fhirTooltip = rawW > 0
      ? `/metadata lists ${rawW} generic write stubs disabled in production (0 live writes) — click row for details`
      : `/metadata lists generic write stubs disabled in production (0 live writes) — click row for details`;
    fhirSummaryPart = "Read-only FHIR (metadata writes disabled)";
  } else if (isExempt && !rCnt && !wCnt) {
    fhirStatus = "exempt";
    fhirPillText = "Exempt";
    fhirPillClass = "dir-pill dir-pill-muted";
    fhirDrawerMode = "Exempt";
    fhirTooltip = "Exempt from ONC §170.315(g)(10) certified FHIR R4 requirements";
    fhirSummaryPart = "No FHIR API (exempt)";
  } else if (rCnt > 0) {
    fhirStatus = "read_only";
    fhirPillText = "Read-only";
    fhirPillClass = "dir-pill dir-pill-muted";
    fhirDrawerMode = "Read-only";
    fhirTooltip = `Verified FHIR R4: ${rCnt} read, 0 write`;
    fhirSummaryPart = `Read-only FHIR (${rCnt} R)`;
  }

  // 2. 12-Workflow depth
  const wfPub = ef.workflows_public_rw_count || 0;
  const wfPart = ef.workflows_partner_rw_count || 0;
  const wfTotal = wfPub + wfPart;
  const wfTooltip = buildWorkflowTooltip(v.vendor_id, wfPub, wfPart, data);
  const wfSummaryPart =
    wfPub === 12
      ? "full 12/12 public workflows"
      : wfTotal >= 10
      ? wfPub > 0
        ? `${wfTotal}/12 workflows (${wfPub} pub)`
        : `${wfTotal}/12 partner workflows`
      : wfTotal > 0
      ? `${wfTotal}/12 workflows`
      : "0/12 API workflows";

  // 3. Signup & Pricing
  const signup = REG_MECH_META[v.registration_mechanism] || REG_MECH_META.partner_application_gate;
  const pricingMeta = PRICE_TRANSP_META[pr.pricing_transparency] || PRICE_TRANSP_META.opaque_nda_quote;
  const feeSnippet = extractFeeSnippet(v);
  const signupPricingScore = signup.rank * 10 + pricingMeta.rank;

  // 4. MCP & BYOM AI (single canonical classification + badge rule + sort score)
  const mcpCls = ma.mcp_classification || "none";
  const mcpStage = ma.mcp_stage || "n_a";
  const mcpDir = ma.mcp_direction || "none";
  const byomPosture = ma.byom_posture || "partner_gated_3p_ai";
  const byomMeta = BYOM_META[byomPosture] || BYOM_META.partner_gated_3p_ai;
  const mcpMeta = MCP_CLASS_META[mcpCls] || MCP_CLASS_META.none;
  const isOpenByom = byomPosture === "open_byom_rw";
  const isGaRwMcp = mcpCls === "runtime_data_mcp" && mcpStage === "ga" && mcpDir === "read_write";

  let dirMcpLabel = "Partner 3P AI";
  let dirMcpIsTealBadge = false;
  let aiSummaryPart = null;

  if (isGaRwMcp && isOpenByom) {
    dirMcpLabel = "GA R/W MCP · Open BYOM";
    dirMcpIsTealBadge = true;
    aiSummaryPart = "GA R/W MCP + open BYOM";
  } else if (isGaRwMcp) {
    dirMcpLabel = "GA R/W MCP";
    dirMcpIsTealBadge = true;
    aiSummaryPart = "GA runtime MCP";
  } else if (mcpCls === "docs_mcp_only" && isOpenByom) {
    dirMcpLabel = "Docs MCP · Open BYOM";
    dirMcpIsTealBadge = true;
    aiSummaryPart = "docs MCP + open BYOM";
  } else if (isOpenByom) {
    dirMcpLabel = "Open BYOM R/W";
    dirMcpIsTealBadge = true;
    aiSummaryPart = "open BYOM AI";
  } else if (mcpCls === "runtime_data_mcp" && mcpStage === "pilot_beta") {
    dirMcpLabel = "Pilot RO MCP · Partner AI";
    aiSummaryPart = "pilot RO MCP";
  } else if (mcpCls === "runtime_data_mcp" && mcpStage === "announced_2027") {
    dirMcpLabel = "2027 RO MCP · Partner AI";
    aiSummaryPart = "planned 2027 RO MCP";
  } else if (mcpCls === "outbound_mcp_client") {
    dirMcpLabel = "Outbound MCP · Partner AI";
    aiSummaryPart = "outbound MCP client";
  } else if (mcpCls === "docs_mcp_only") {
    dirMcpLabel = "Docs MCP · Partner AI";
  } else if (byomPosture === "internal_ai_walled_garden") {
    dirMcpLabel = "Internal AI";
    aiSummaryPart = "walled internal AI";
  }

  const mcpSnap =
    mcpCls === "runtime_data_mcp"
      ? `MCP ${mcpStage === "ga" ? "GA" : mcpStage === "pilot_beta" ? "Pilot" : "2027"}`
      : mcpCls === "outbound_mcp_client"
      ? "MCP Client"
      : mcpCls === "docs_mcp_only"
      ? "Docs MCP"
      : "No MCP";

  const mcpRank =
    mcpCls === "runtime_data_mcp"
      ? mcpStage === "ga"
        ? 50
        : mcpStage === "pilot_beta"
        ? 35
        : 30
      : mcpCls === "outbound_mcp_client"
      ? 25
      : mcpCls === "docs_mcp_only"
      ? 20
      : 0;
  const mcpByomScore = mcpRank + (isOpenByom ? 12 : byomPosture === "partner_gated_3p_ai" ? 2 : 1);

  // 5. Concise 1-line narrative summary for the slide-over dossier drawer
  const signupLower = {
    instant_self_serve: "instant signup",
    click_through_review: "click-review",
    partner_application_gate: "partner gate",
    email_or_pdf_packet: "email/PDF signup",
    closed_no_registration: "closed signup",
  }[v.registration_mechanism] || "partner gate";
  const priceSummaryPart =
    pr.pricing_transparency === "published_dollar_schedule" || pr.pricing_transparency === "plan_gated_published"
      ? feeSnippet
        ? `fees ${feeSnippet}`
        : "published fees"
      : pr.pricing_transparency === "exempt_closed"
      ? null
      : "gated pricing";
  const commercialSummary = [signupLower, priceSummaryPart].filter(Boolean).join(", ");
  const leftSummary = `${fhirSummaryPart} & ${wfSummaryPart}`;
  const rightSummary = [commercialSummary, aiSummaryPart].filter(Boolean).join(", ");
  let summary = `${leftSummary}; ${rightSummary}.`;
  if (summary.length >= 120) summary = `${leftSummary}; ${commercialSummary}.`;

  return {
    vendorId: v.vendor_id,
    displayName: v.display_name,
    shortName,
    careSettingGroup,
    careSettingLabel,
    isExempt,
    fhir: {
      readCount: rCnt,
      writeCount: wCnt,
      publicWriteCount: a.fhir_public_write_count || 0,
      hasAnyResources: Boolean(a.fhir_total_resources || wCnt),
      status: fhirStatus,
      pillText: fhirPillText,
      pillClass: fhirPillClass,
      drawerMode: fhirDrawerMode,
      tooltip: fhirTooltip,
    },
    workflows: {
      pubCount: wfPub,
      partCount: wfPart,
      totalCount: wfTotal,
      tooltip: wfTooltip,
    },
    signup,
    pricing: {
      meta: pricingMeta,
      snippet: feeSnippet,
      drawerSnap: feeSnippet || pricingMeta.short,
      score: signupPricingScore,
    },
    mcpAi: {
      meta: mcpMeta,
      byomMeta,
      dirLabel: dirMcpLabel,
      dirIsTealBadge: dirMcpIsTealBadge,
      drawerSnap: mcpSnap,
      tooltip: (() => {
        const wCnt = (ma.third_party_mcp_wrappers || []).length;
        const stageLbl =
          mcpCls === "runtime_data_mcp"
            ? `${mcpMeta.label} (${mcpStage === "ga" ? "GA" : mcpStage === "pilot_beta" ? "Pilot" : "2027"}, ${mcpDir === "read_write" ? "R/W" : "Read"})`
            : mcpMeta.label;
        const wrapPart = wCnt > 0 ? ` · ${wCnt} 3P wrapper${wCnt === 1 ? "" : "s"}` : "";
        return `${stageLbl} · ${byomMeta.label}${wrapPart} — click row for details`;
      })(),
      score: mcpByomScore,
    },
    apps: {
      isGated: cov.coverage_status === "gated_unavailable",
      isPartial: cov.coverage_status === "partial_gated",
      verifiedCount: m.verified_api_live_apps || 0,
      undisclosedCount: m.tiers?.U || 0,
      legacyCarryover: m.inflation?.legacy_carryover || null,
    },
    routes: {
      count: pMeta.route_count || 0,
      unitLabel: pMeta.route_unit_label || "routes",
      specTransparency: pMeta.spec_transparency || "",
    },
    capabilities: getVendorCapabilities(v, data),
    summary,
    searchHaystack: `${v.display_name} ${shortName} ${v.marketplace_name || ""} ${v.primary_segment || ""} ${v.vendor_id} ${careSettingLabel}`.toLowerCase(),
  };
}

export function buildVendorModels(data) {
  const models = {};
  for (const v of data.vendors) {
    models[v.vendor_id] = deriveVendorModel(v, data);
  }
  state.vendorModelMap = models;
}

export function getVendorModel(v) {
  return state.vendorModelMap[v.vendor_id] || deriveVendorModel(v, state.data);
}

export function buildVendorTopAppsIndex() {
  const byVendor = {};
  for (const v of state.data.vendors) byVendor[v.vendor_id] = [];

  for (const app of state.data.canonical_apps) {
    if (app.svc) continue;
    const vObs = {};
    for (const o of app.obs) {
      if (o.svc) continue;
      const vid = o.v;
      if (!vObs[vid]) {
        vObs[vid] = { bestTier: o.t, isLive: !DEAD_STATUSES.has(o.liv) };
      } else {
        if (!DEAD_STATUSES.has(o.liv)) vObs[vid].isLive = true;
        if ((TIER_RANK[o.t] || 0) > (TIER_RANK[vObs[vid].bestTier] || 0)) {
          vObs[vid].bestTier = o.t;
        }
      }
    }
    for (const [vid, info] of Object.entries(vObs)) {
      if (!info.isLive || !byVendor[vid]) continue;
      byVendor[vid].push({ app, id: app.id, name: app.name, ec: app.ec || 1, tier: info.bestTier, cat: app.cat });
    }
  }

  const index = {};
  for (const v of state.data.vendors) {
    const list = byVendor[v.vendor_id] || [];
    list.sort((a, b) => {
      const av = VERIFIED_TIERS.has(a.tier) ? 1 : 0;
      const bv = VERIFIED_TIERS.has(b.tier) ? 1 : 0;
      if (bv !== av) return bv - av;
      if (b.ec !== a.ec) return b.ec - a.ec;
      const br = TIER_RANK[b.tier] || 0;
      const ar = TIER_RANK[a.tier] || 0;
      if (br !== ar) return br - ar;
      if (a.name.length !== b.name.length) return a.name.length - b.name.length;
      return a.name.localeCompare(b.name);
    });
    const totalNonNoise = state.data.canonical_apps.reduce(
      (acc, a) => acc + (!a.svc && a.ehrs.includes(v.vendor_id) ? 1 : 0),
      0
    );
    index[v.vendor_id] = { apps: list, totalExplorerCount: totalNonNoise };
  }
  state.vendorAppsMap = index;
}

export function compareVendorsByKey(a, b, sortKey, dir) {
  const mult = dir === "asc" ? 1 : -1;
  const va = getVendorModel(a);
  const vb = getVendorModel(b);

  if (sortKey === "name_asc" || sortKey === "name") {
    return mult * a.display_name.localeCompare(b.display_name);
  }
  if (sortKey === "workflow_parity") {
    const cmp =
      va.workflows.pubCount - vb.workflows.pubCount ||
      va.workflows.totalCount - vb.workflows.totalCount;
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }
  if (sortKey === "signup_pricing") {
    const cmp = va.pricing.score - vb.pricing.score;
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }
  if (sortKey === "mcp_byom") {
    const cmp = va.mcpAi.score - vb.mcpAi.score;
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }
  if (sortKey === "fhir_write" || sortKey === "fhir") {
    const cmp =
      va.fhir.publicWriteCount - vb.fhir.publicWriteCount ||
      va.fhir.writeCount - vb.fhir.writeCount ||
      va.fhir.readCount - vb.fhir.readCount;
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }
  if (sortKey === "public_routes") {
    const cmp = va.routes.count - vb.routes.count || va.fhir.writeCount - vb.fhir.writeCount;
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }
  if (sortKey === "friction") {
    const fa = FRICTION_RANK[a.commercial_terms?.commercial_friction_level] || 2;
    const fb = FRICTION_RANK[b.commercial_terms?.commercial_friction_level] || 2;
    const cmp = fa - fb;
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }
  if (sortKey === "coverage") {
    const ca = COVERAGE_RANK[a.coverage?.coverage_status] || 0;
    const cb = COVERAGE_RANK[b.coverage?.coverage_status] || 0;
    const cmp = ca - cb;
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }
  if (sortKey === "chpl") {
    const cmp = (a.api_capabilities.chpl_active_g10_count || 0) - (b.api_capabilities.chpl_active_g10_count || 0);
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }
  if (sortKey === "lantern") {
    const cmp = (a.api_capabilities.lantern_total_endpoints || 0) - (b.api_capabilities.lantern_total_endpoints || 0);
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }

  // Catalog metrics keep gated_unavailable at the bottom regardless of asc/desc
  if (va.apps.isGated !== vb.apps.isGated) return va.apps.isGated ? 1 : -1;

  let cmp = 0;
  if (sortKey === "verified_api") cmp = (a.metrics.verified_api_live_apps || 0) - (b.metrics.verified_api_live_apps || 0);
  else if (sortKey === "adjusted_live") cmp = (a.metrics.adjusted_live_apps || 0) - (b.metrics.adjusted_live_apps || 0);
  else if (sortKey === "raw_count") cmp = (a.metrics.raw_count || 0) - (b.metrics.raw_count || 0);
  else if (sortKey === "dup_tiles") cmp = (a.metrics.duplicate_tiles || 0) - (b.metrics.duplicate_tiles || 0);
  else if (sortKey === "t0_noise") cmp = (a.metrics.non_api_noise || 0) - (b.metrics.non_api_noise || 0);
  else if (sortKey === "inflation_pct") cmp = (a.metrics.inflation_pct || 0) - (b.metrics.inflation_pct || 0);
  else if (sortKey === "dead_urls") cmp = (a.metrics.liveness?.dead || 0) - (b.metrics.liveness?.dead || 0);
  else if (sortKey === "multi_ehr") {
    cmp =
      (a.metrics.multi_ehr_apps || 0) - (b.metrics.multi_ehr_apps || 0) ||
      (a.metrics.exclusive_apps || 0) - (b.metrics.exclusive_apps || 0);
  } else if (sortKey === "t3_count") cmp = (a.metrics.tiers.T3 || 0) - (b.metrics.tiers.T3 || 0);
  else return a.display_name.localeCompare(b.display_name);

  return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
}

export function renderCapPill(cap, useShort = true, prefix = "") {
  const label = useShort ? cap.short : cap.full;
  const routeShort = conciseTip(cap.route, 84);
  const tip = prefix ? `${prefix}: ${cap.full} — ${routeShort}` : `${cap.full} — ${routeShort}`;
  return `<span class="cap-pill cap-${cap.tone}" title="${esc(tip)}">${esc(label)}</span>`;
}

export function mcpShortBadge(ma) {
  const m = ma || {};
  const cls = m.mcp_classification || "none";
  if (cls === "runtime_data_mcp") {
    const stage = m.mcp_stage === "ga" ? "GA" : m.mcp_stage === "pilot_beta" ? "Pilot" : "2027";
    const dir = m.mcp_direction === "read_write" ? "R/W" : "Read";
    return `<span class="ef-pill ef-pill-teal" title="Official vendor runtime MCP (${stage}, ${dir})">MCP ${stage} ${dir}</span>`;
  }
  if (cls === "outbound_mcp_client") {
    return `<span class="ef-pill ef-pill-slate" title="EHR acts as outbound MCP client to external tools">MCP Client</span>`;
  }
  if (cls === "docs_mcp_only") {
    return `<span class="ef-pill ef-pill-amber" title="Documentation-only MCP server (no runtime patient data)">Docs MCP</span>`;
  }
  const wCnt = (m.third_party_mcp_wrappers || []).length;
  const tip = wCnt > 0 ? `No official vendor MCP (${wCnt} third-party wrapper${wCnt === 1 ? "" : "s"})` : "No official vendor MCP server";
  return `<span class="ef-pill ef-pill-muted" title="${esc(tip)}">${wCnt > 0 ? `No MCP (${wCnt} 3P)` : "No MCP"}</span>`;
}

export function accessTierTag(tier) {
  if (tier === "public_self_serve") return '<span class="tier-access-tag tier-access-pub" title="Public self-serve access">PUB</span>';
  if (tier === "partner_program") return '<span class="tier-access-tag tier-access-part" title="Partner program / contract-gated access">PART</span>';
  if (tier === "customer_bilateral") return '<span class="tier-access-tag" title="Customer bilateral interface">BILAT</span>';
  return "";
}

export function wfPill(status, compact = false) {
  const m = WF_META[status] || WF_META.none_gated;
  return `<span class="wf-pill wf-${esc(status)}">${esc(compact ? m.short : m.label)}</span>`;
}

export function provPill(prov) {
  const lbl = PROV_META[prov] || "Partner-Gated / Inferred";
  return `<span class="prov-pill prov-${esc(prov || "nda_triangulated")}">${esc(lbl)}</span>`;
}
