/* Shared application state, pure formatting helpers, and cross-view action registry. */

export const DEAD_STATUSES = new Set(["dead_4xx", "dead_5xx", "dns_or_conn_error"]);
export const VERIFIED_TIERS = new Set(["T1", "T2", "T3"]);
export const TIER_RANK = { T3: 4, T2: 3, T1: 2, U: 1, T0: 0 };

export const SEGMENT_LABELS = {
  all: "All",
  acute: "Acute",
  ambulatory: "Ambulatory",
  specialty: "Specialty",
  modern: "API-First",
  behavioral: "Behavioral",
  post_acute: "Post-Acute",
};

export const COMPARE_PRESETS = [
  { id: "acute", label: "Big 3 Acute", vendors: ["epic", "oracle_health", "meditech"] },
  { id: "modern", label: "Modern API-First", vendors: ["healthie", "canvas_medical", "medplum", "elation", "drchrono"] },
  { id: "ambulatory", label: "Top 5 Ambulatory", vendors: ["athenahealth", "eclinicalworks", "veradigm", "nextgen", "modmed"] },
  { id: "post_acute", label: "BH & Post-Acute", vendors: ["pointclickcare", "netsmart", "qualifacts", "homecare_homebase", "matrixcare"] },
];

export const state = {
  data: null,
  allObservations: [],
  vendorModelMap: {},
  activeView: "scorecard",
  scorecardSort: "name_asc",
  scorecardSortDir: "asc",
  scorecardSearch: "",
  scorecardSegment: "all",
  scorecardLens: "all",
  scorecardExpandedCols: false,
  selectedVendorId: null,
  directoryScrollY: 0,
  compareModalOpen: false,
  scorecardCompare: [], // up to 4 vendor_ids for head-to-head compare
  selectedApiVendorId: null,
  apiMatrixSort: null,
  apiMatrixSortDir: "asc",
  heatmapMetric: "verified_api",
  heatmapSelection: null,
  overlapSelection: null,
  explorer: {
    search: "",
    ehrs: [],
    ehrMatchMode: "all", // "all" (AND) | "any" (OR)
    ehrDrawerOpen: false,
    category: "",
    scope: "all",
    tier: "",
    sort: "ehrs_desc",
    sortDir: "desc",
    hideNoise: true,
    fromOverlap: false,
    page: 1,
    pageSize: 50,
  },
  apiExplorer: {
    subtab: "wf_matrix", // "wf_matrix" | "gap_diff" | "route_browser"
    vendorA: "epic",
    vendorB: "nextgen",
    onlyGaps: false,
    selectedWfCell: null, // { wfId, vendorId }
    routeMode: "proprietary", // "proprietary" | "fhir"
    routeVendor: "__all__",
    routeSearch: "",
    routeWriteOnly: false,
  },
  compare: {
    selected: [], // up to 5 vendor_ids
    active: false, // true = side-by-side compare mode (hide unselected EHRs)
    hideEmptyRows: false,
    maxCols: 5,
    notice: "",
  },
};

/**
 * Late-bound cross-view actions populated by main.js so feature modules
 * communicate through a narrow interface without circular ES module imports.
 */
export const actions = {
  switchView: () => {},
  switchApiSubtab: () => {},
  refreshCompareViews: () => {},
  openAppModal: () => {},
  openCorrectionModal: () => {},
  openVendorInAppExplorer: () => {},
  openVendorInRouteBrowser: () => {},
  renderScorecard: () => {},
  renderHeatmap: () => {},
  renderOverlapMatrix: () => {},
  renderApiMatrix: () => {},
  renderWorkflowMatrix: () => {},
  renderExplorer: () => {},
  openEhrPage: () => {},
  backToDirectory: () => {},
  getEhrShareUrl: () => "",
  toggleScorecardCompare: () => {},
};

export const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));

export const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const isDarkTheme = () => document.documentElement.getAttribute("data-theme") === "dark";

export function getDataCollectedAt(data = state.data) {
  if (!data) return "";
  if (data.data_collected_at) return data.data_collected_at;
  const stamps = [];
  for (const v of data.vendors || []) {
    if (v.metrics?.fetched_at) stamps.push(v.metrics.fetched_at);
    if (v.coverage?.audited_at) stamps.push(v.coverage.audited_at);
  }
  for (const r of Object.values(data.api_explorer?.fhir_routes || {})) {
    if (r?.fetched_at) stamps.push(r.fetched_at);
  }
  for (const s of Object.values(data.api_explorer?.proprietary_specs || {})) {
    if (s?.fetched_at) stamps.push(s.fetched_at);
  }
  if (data.audits?.vendor_portals?.audited_at) stamps.push(data.audits.vendor_portals.audited_at);
  if (stamps.length > 0) {
    stamps.sort();
    return stamps[stamps.length - 1];
  }
  return data.generated_at || "";
}

export function formatSurveyDate(isoStr) {
  if (!isoStr) return "Dec 17, 2026";
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return "Dec 17, 2026";
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function vendorNameMap() {
  const m = {};
  if (!state.data) return m;
  for (const v of state.data.vendors) m[v.vendor_id] = v.display_name;
  return m;
}

export function vendorShortNameMap() {
  const m = {};
  if (!state.data) return m;
  for (const v of state.data.vendors) m[v.vendor_id] = v.short_name || v.display_name;
  return m;
}

export function categoryNameMap() {
  const m = {};
  if (!state.data) return m;
  for (const c of state.data.taxonomy) m[c.id] = c.label;
  return m;
}

/** Trim a prose string cleanly at a sentence/word boundary for compact UI tooltips. */
export function conciseTip(text, maxLen = 96) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s || s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,;:\-—\s]+$/, "")}…`;
}

export function renderDomainHtml(app) {
  if (!app || !app.dom) return '<span class="hint-text">—</span>';
  const link = `<a href="https://${esc(app.dom)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(app.dom)}</a>`;
  if (app.ds === "supplemented") {
    return `${link}<span class="supp-tag" title="Domain verified via public search — click row for provenance">Public search</span>`;
  }
  return link;
}

export function coverageBadge(status) {
  if (status === "complete_public") return '<span class="badge badge-complete">Complete Public</span>';
  if (status === "partial_gated") return '<span class="badge badge-partial">Partial / Gated</span>';
  return '<span class="badge badge-gated">Gated / Unavailable</span>';
}

export function frictionBadge(level) {
  if (level === "Low") {
    return '<span class="badge friction-low" title="Self-serve sandbox, $0 API entry, minimal listing barriers">Low</span>';
  }
  if (level === "Moderate") {
    return '<span class="badge friction-moderate" title="$0 certified FHIR read; write or proprietary APIs require paid tier">Moderate</span>';
  }
  return '<span class="badge friction-high" title="Partner-gated access, steep fees, or no public API">High</span>';
}

export function livenessBadge(status) {
  if (status === "live" || status === "redirect_live" || status === "live_waf_403") {
    return '<span class="badge badge-complete">Live</span>';
  }
  if (status === "no_url") return '<span class="badge badge-neutral">No Public URL</span>';
  if (status === "timeout") return '<span class="badge badge-partial">Timeout</span>';
  return `<span class="badge badge-gated">${esc(status)}</span>`;
}

export function metricLabel(metric) {
  if (metric === "verified_api") return "Verified Apps (T1–T3)";
  if (metric === "adjusted_live") return "Unique Live SW";
  return "Raw Listings";
}
