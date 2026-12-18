/* EHR API Marketplace Spelunking — Interactive 4-View Cave Survey Client */
(() => {
  "use strict";

  const DEAD_STATUSES = new Set(["dead_4xx", "dead_5xx", "dns_or_conn_error"]);
  const VERIFIED_TIERS = new Set(["T1", "T2", "T3"]);

  const VENDOR_SEGMENT_GROUP = {
    epic: "acute",
    oracle_health: "acute",
    meditech: "acute",
    altera: "acute",
    trubridge: "acute",
    medhost: "acute",
    azalea_health: "acute",
    athenahealth: "ambulatory",
    eclinicalworks: "ambulatory",
    nextgen: "ambulatory",
    veradigm: "ambulatory",
    greenway: "ambulatory",
    advancedmd: "ambulatory",
    carecloud: "ambulatory",
    practice_fusion: "ambulatory",
    charmhealth: "ambulatory",
    curemd: "ambulatory",
    drchrono: "ambulatory",
    tebra: "ambulatory",
    cgm: "ambulatory",
    modmed: "specialty",
    nextech: "specialty",
    flatiron: "specialty",
    ontada: "specialty",
    healthie: "modern",
    canvas_medical: "modern",
    elation: "modern",
    medplum: "modern",
    netsmart: "behavioral",
    qualifacts: "behavioral",
    simplepractice: "behavioral",
    pointclickcare: "post_acute",
    matrixcare: "post_acute",
    wellsky: "post_acute",
    homecare_homebase: "post_acute",
  };

  const SEGMENT_LABELS = {
    all: "All",
    acute: "Acute",
    ambulatory: "Ambulatory",
    specialty: "Specialty",
    modern: "API-First",
    behavioral: "Behavioral",
    post_acute: "Post-Acute",
  };

  const state = {
    data: null,
    allObservations: [],
    vendorAppsMap: {},
    activeView: "scorecard",
    scorecardSort: "name_asc",
    scorecardSortDir: "asc",
    scorecardSearch: "",
    scorecardSegment: "all",
    scorecardLens: "all",
    scorecardExpandedCols: false,
    selectedVendorId: null,
    drawerOpen: false,
    compareModalOpen: false,
    scorecardCompare: [], // up to 4 vendor_ids for head-to-head compare
    dossierTab: "capabilities", // "capabilities" | "api" | "audit"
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

  const COMPARE_PRESETS = [
    { id: "acute", label: "Big 3 Acute", vendors: ["epic", "oracle_health", "meditech"] },
    { id: "modern", label: "Modern API-First", vendors: ["healthie", "canvas_medical", "medplum", "elation", "drchrono"] },
    { id: "ambulatory", label: "Top 5 Ambulatory", vendors: ["athenahealth", "eclinicalworks", "veradigm", "nextgen", "modmed"] },
    { id: "post_acute", label: "BH & Post-Acute", vendors: ["pointclickcare", "netsmart", "qualifacts", "homecare_homebase", "matrixcare"] },
  ];

  const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const isDarkTheme = () => document.documentElement.getAttribute("data-theme") === "dark";

  const vendorNameMap = () => {
    const m = {};
    for (const v of state.data.vendors) m[v.vendor_id] = v.display_name;
    return m;
  };

  const categoryNameMap = () => {
    const m = {};
    for (const c of state.data.taxonomy) m[c.id] = c.label;
    return m;
  };

  const shortVendorLabel = (name) =>
    name
      .replace(" (Cerner)", "")
      .replace(" (CPSI)", "")
      .replace(" (Kareo)", "")
      .replace(" (OncoEMR)", "")
      .replace(" (iKnowMed)", "")
      .replace(" Digital Health", "")
      .replace(" Healthcare", "")
      .replace(" Health", "")
      .replace("Canvas Medical", "Canvas")
      .replace("Homecare Homebase", "HCHB")
      .replace("CompuGroup Medical (CGM)", "CGM")
      .replace("CompuGroup Medical US", "CGM");

  // ---------------- SHARED GRID CONTROLS: COMPARE 1–5 EHRs, TOP SCROLLBAR, CROSSHAIR ----------------
  const gridRegistry = [];

  function getVisibleVendors() {
    if (!state.data) return [];
    const all = state.data.vendors;
    if (!state.compare.active || state.compare.selected.length === 0) return all;
    const byId = {};
    for (const v of all) byId[v.vendor_id] = v;
    return state.compare.selected.map((id) => byId[id]).filter(Boolean);
  }

  function toggleCompareVendor(vid) {
    const sel = state.compare.selected;
    const idx = sel.indexOf(vid);
    state.compare.notice = "";
    if (idx >= 0) {
      sel.splice(idx, 1);
      if (sel.length === 0) state.compare.active = false;
    } else {
      if (sel.length >= state.compare.maxCols) {
        state.compare.notice = `Max ${state.compare.maxCols} EHRs can be compared side by side. Unpin one to add another.`;
        renderAllCompareToolbars();
        return;
      }
      sel.push(vid);
    }
    refreshCompareViews();
  }

  function applyComparePreset(vendorIds) {
    state.compare.selected = vendorIds.slice(0, state.compare.maxCols);
    state.compare.active = true;
    state.compare.notice = "";
    refreshCompareViews();
  }

  function clearCompare() {
    state.compare.selected = [];
    state.compare.active = false;
    state.compare.hideEmptyRows = false;
    state.compare.notice = "";
    refreshCompareViews();
  }

  function refreshCompareViews() {
    if (!state.data) return;
    renderAllCompareToolbars();
    renderHeatmap();
    renderOverlapMatrix();
    renderApiMatrix();
    renderWorkflowMatrix();
    syncAllGridScrollbars();
  }

  function renderVendorColHeader(v, colIdx, extraClass = "") {
    const isPinned = state.compare.selected.includes(v.vendor_id);
    const cls = [extraClass, "col-pinnable", isPinned ? "is-pinned-col" : ""].filter(Boolean).join(" ");
    const tip = isPinned
      ? `${v.display_name} (Pinned) — Click to unpin`
      : `${v.display_name} — Click header to pin for side-by-side compare`;
    return `<th class="${cls}" data-col-idx="${colIdx}" data-pin-vid="${esc(v.vendor_id)}" title="${esc(tip)}" aria-pressed="${isPinned ? "true" : "false"}">${isPinned ? '<span class="col-pin-check" aria-hidden="true">&#10003;</span>' : ""}${esc(shortVendorLabel(v.display_name))}</th>`;
  }

  function bindHeaderPinButtons(tbl) {
    tbl.querySelectorAll("th.col-pinnable[data-pin-vid]").forEach((th) => {
      th.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleCompareVendor(th.dataset.pinVid);
      });
    });
  }

  function attachCrosshairHover(tbl) {
    if (!tbl || tbl.dataset.crosshairBound === "1") return;
    tbl.dataset.crosshairBound = "1";
    let lastCol = null;
    let lastRow = null;
    const clear = () => {
      if (lastCol) lastCol.classList.remove("col-hover");
      if (lastRow) lastRow.classList.remove("row-hover");
      lastCol = null;
      lastRow = null;
    };
    tbl.addEventListener("mouseover", (e) => {
      const td = e.target.closest("tbody td");
      if (!td) return;
      const tr = td.parentElement;
      const idx = td.cellIndex;
      if (lastRow && lastRow !== tr) lastRow.classList.remove("row-hover");
      if (tr) {
        tr.classList.add("row-hover");
        lastRow = tr;
      }
      const th = tbl.querySelector(`thead th[data-col-idx="${idx}"]`);
      if (lastCol && lastCol !== th) lastCol.classList.remove("col-hover");
      if (th) {
        th.classList.add("col-hover");
        lastCol = th;
      } else {
        lastCol = null;
      }
    });
    tbl.addEventListener("mouseleave", clear);
  }

  function renderAllCompareToolbars() {
    if (!state.data) return;
    const vmap = vendorNameMap();
    const sel = state.compare.selected;
    const active = state.compare.active && sel.length > 0;
    const unselected = state.data.vendors.filter((v) => !sel.includes(v.vendor_id));

    document.querySelectorAll("[data-compare-bar]").forEach((bar) => {
      const mode = bar.dataset.compareBar;
      bar.classList.toggle("is-active", active);

      const addOpts =
        sel.length < state.compare.maxCols
          ? `<select class="compare-add-select" aria-label="Add EHR to compare">
               <option value="">+ Add EHR (${sel.length}/${state.compare.maxCols})...</option>
               ${unselected.map((v) => `<option value="${esc(v.vendor_id)}">${esc(v.display_name)}</option>`).join("")}
             </select>`
          : "";

      const presetsHtml = COMPARE_PRESETS.map(
        (p) => `<button type="button" class="preset-btn" data-compare-preset="${esc(p.id)}">${esc(p.label)}</button>`
      ).join("");

      if (sel.length === 0) {
        bar.innerHTML = `
          <div class="compare-inline-bar">
            <div class="compare-inline-left">
              <span class="compare-label">Compare 1&ndash;5 EHRs:</span>
              ${presetsHtml}
            </div>
            <div class="compare-inline-right">
              ${addOpts}
            </div>
          </div>
        `;
      } else {
        const chipsHtml = sel
          .map(
            (id) =>
              `<span class="compare-chip">${esc(shortVendorLabel(vmap[id] || id))}<button type="button" data-unpin-vid="${esc(id)}" aria-label="Remove ${esc(vmap[id] || id)}">&times;</button></span>`
          )
          .join("");

        const hideEmptyHtml =
          (mode === "ecosystem" || mode === "heatmap") && active
            ? `<label class="checkbox-inline">
                 <input type="checkbox" class="compare-hide-empty"${state.compare.hideEmptyRows ? " checked" : ""} />
                 Hide empty categories
               </label>`
            : "";

        bar.innerHTML = `
          <div class="compare-inline-bar">
            <div class="compare-inline-left">
              <span class="compare-label">Pinned (${sel.length}/${state.compare.maxCols}):</span>
              <div class="compare-chips">${chipsHtml}</div>
              ${addOpts}
            </div>
            <div class="compare-inline-right">
              ${hideEmptyHtml}
              <button type="button" class="compare-cta-btn${active ? " active" : ""}" data-compare-toggle>
                ${active ? `Comparing ${sel.length} of ${state.data.vendors.length} EHRs` : `Compare selected (${sel.length})`}
              </button>
              <button type="button" class="ghost-btn btn-sm" data-compare-reset>Show all ${state.data.vendors.length}</button>
            </div>
          </div>
          ${state.compare.notice ? `<div class="hint-text" style="color:var(--crimson);">${esc(state.compare.notice)}</div>` : ""}
        `;
      }

      bar.querySelectorAll("[data-unpin-vid]").forEach((btn) => {
        btn.addEventListener("click", () => toggleCompareVendor(btn.dataset.unpinVid));
      });
      const addSel = bar.querySelector(".compare-add-select");
      if (addSel) {
        addSel.addEventListener("change", (e) => {
          if (e.target.value) toggleCompareVendor(e.target.value);
        });
      }
      const toggleBtn = bar.querySelector("[data-compare-toggle]");
      if (toggleBtn) {
        toggleBtn.addEventListener("click", () => {
          if (state.compare.selected.length === 0) return;
          state.compare.active = !state.compare.active;
          state.compare.notice = "";
          refreshCompareViews();
        });
      }
      const resetBtn = bar.querySelector("[data-compare-reset]");
      if (resetBtn) {
        resetBtn.addEventListener("click", clearCompare);
      }
      const hideCb = bar.querySelector(".compare-hide-empty");
      if (hideCb) {
        hideCb.addEventListener("change", (e) => {
          state.compare.hideEmptyRows = e.target.checked;
          renderHeatmap();
          syncAllGridScrollbars();
        });
      }
      bar.querySelectorAll("[data-compare-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const preset = COMPARE_PRESETS.find((p) => p.id === btn.dataset.comparePreset);
          if (preset) applyComparePreset(preset.vendors);
        });
      });
    });
  }

  function enhanceGridWrap(wrap) {
    if (!wrap || wrap.dataset.gridInit === "1") return;
    wrap.dataset.gridInit = "1";

    const shell = document.createElement("div");
    shell.className = "grid-shell";
    wrap.parentNode.insertBefore(shell, wrap);

    const topBar = document.createElement("div");
    topBar.className = "grid-top-bar";
    topBar.hidden = true;
    topBar.innerHTML = `<input type="range" class="grid-top-slider" min="0" max="0" value="0" aria-label="Scroll table horizontally" />`;

    shell.appendChild(topBar);
    shell.appendChild(wrap);

    const slider = topBar.querySelector(".grid-top-slider");

    slider.addEventListener("input", () => {
      wrap.scrollLeft = Number(slider.value);
    });

    wrap.addEventListener("scroll", () => {
      if (Number(slider.value) !== Math.round(wrap.scrollLeft)) {
        slider.value = String(Math.round(wrap.scrollLeft));
      }
    });

    function sync() {
      const sw = wrap.scrollWidth;
      const cw = wrap.clientWidth;
      if (cw === 0) return;
      const maxScroll = Math.max(0, sw - cw);
      const hasOverflow = maxScroll > 2;
      topBar.hidden = !hasOverflow;
      if (hasOverflow) {
        slider.max = String(Math.round(maxScroll));
        slider.value = String(Math.round(wrap.scrollLeft));
      }
    }

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(sync);
      ro.observe(wrap);
      const tbl = wrap.querySelector("table");
      if (tbl) ro.observe(tbl);
    }

    gridRegistry.push({ wrap, sync });
    sync();
  }

  function initAllGridEnhancements() {
    document.querySelectorAll("[data-grid-enhanced]").forEach(enhanceGridWrap);
  }

  function syncAllGridScrollbars() {
    requestAnimationFrame(() => {
      for (const entry of gridRegistry) entry.sync();
    });
  }

  function renderDomainHtml(app) {
    if (!app || !app.dom) return '<span class="hint-text">—</span>';
    const link = `<a href="https://${esc(app.dom)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(app.dom)}</a>`;
    if (app.ds === "supplemented") {
      return `${link}<span class="supp-tag" title="${esc(app.dsn || "Supplemented via public search")}">Public search</span>`;
    }
    return link;
  }

  function coverageBadge(status) {
    if (status === "complete_public") return '<span class="badge badge-complete">Complete Public</span>';
    if (status === "partial_gated") return '<span class="badge badge-partial">Partial / Gated</span>';
    return '<span class="badge badge-gated">Gated / Unavailable</span>';
  }

  function frictionBadge(level) {
    if (level === "Low") {
      return '<span class="badge friction-low" title="Low friction: self-serve sandbox, $0 entry for read/write APIs, and minimal marketplace listing barriers.">Low</span>';
    }
    if (level === "Moderate") {
      return '<span class="badge friction-moderate" title="Moderate friction: $0 certified FHIR entry, but proprietary/write APIs or marketplace listing require paid tiers or commercial revenue-share.">Moderate</span>';
    }
    return '<span class="badge friction-high" title="High friction: partner-gated/no public sandbox, steep annual/setup fees ($5k–$15k+), per-facility/per-call fees, or closed post-acute APIs.">High</span>';
  }

  function livenessBadge(status) {
    if (status === "live" || status === "redirect_live" || status === "live_waf_403") {
      return '<span class="badge badge-complete">Live</span>';
    }
    if (status === "no_url") return '<span class="badge badge-neutral">No Public URL</span>';
    if (status === "timeout") return '<span class="badge badge-partial">Timeout</span>';
    return `<span class="badge badge-gated">${esc(status)}</span>`;
  }

  function metricLabel(metric) {
    if (metric === "verified_api") return "Verified Apps (T1–T3)";
    if (metric === "adjusted_live") return "Unique Live SW";
    return "Raw Listings";
  }

  const TIER_RANK = { T3: 4, T2: 3, T1: 2, U: 1, T0: 0 };

  function shortAppName(name) {
    return String(name || "")
      .replace(/,?\s+(Inc\.?|LLC|Ltd\.?|Corp\.?|Corporation|Technologies|Healthcare|Health|Solutions)$/i, "")
      .trim();
  }

  function buildVendorTopAppsIndex() {
    const byVendor = {};
    for (const v of state.data.vendors) {
      byVendor[v.vendor_id] = [];
    }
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
        byVendor[vid].push({
          app,
          id: app.id,
          name: app.name,
          ec: app.ec || 1,
          tier: info.bestTier,
          cat: app.cat,
        });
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
      index[v.vendor_id] = {
        apps: list,
        totalExplorerCount: totalNonNoise,
      };
    }
    state.vendorAppsMap = index;
  }

  function getVendorRouteCount(vendorId) {
    const pspecs = (state.data && state.data.api_explorer && state.data.api_explorer.proprietary_specs) || {};
    return (pspecs[vendorId] && pspecs[vendorId].route_count) || 0;
  }

  function getVendorCapabilities(v) {
    const vid = v.vendor_id;
    const matrix = (state.data && state.data.api_explorer && state.data.api_explorer.matrix) || {};
    const a = v.api_capabilities || {};
    const cellOf = (wfId) => ((matrix[wfId] || {})[vid]) || { status: "none_gated", route: "Not publicly available" };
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

    return {
      clin: mapRw(clinCell),
      sched: mapRw(schedCell),
      bill: mapRw(billCell),
      hook,
      smart,
      bulk,
    };
  }

  function renderCapPill(cap, useShort = true, prefix = "") {
    const label = useShort ? cap.short : cap.full;
    const tip = prefix ? `${prefix}: ${cap.full} — ${cap.route}` : `${cap.full} — ${cap.route}`;
    return `<span class="cap-pill cap-${cap.tone}" title="${esc(tip)}">${esc(label)}</span>`;
  }

  function openVendorInAppExplorer(vendorId) {
    state.overlapSelection = null;
    state.explorer.search = "";
    state.explorer.ehrs = [vendorId];
    state.explorer.ehrMatchMode = "all";
    state.explorer.ehrDrawerOpen = true;
    state.explorer.category = "";
    state.explorer.scope = "all";
    state.explorer.tier = "";
    state.explorer.hideNoise = true;
    state.explorer.fromOverlap = false;
    state.explorer.page = 1;
    syncExplorerInputs();
    renderOverlapMatrix();
    renderExplorer();
    switchView("app-explorer");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openVendorInRouteBrowser(vendorId, searchTerm = "", mode = "proprietary") {
    state.selectedApiVendorId = vendorId;
    state.apiExplorer.routeMode = mode;
    state.apiExplorer.routeVendor = vendorId;
    state.apiExplorer.routeSearch = searchTerm;
    document.querySelectorAll("[data-route-mode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.routeMode === mode);
    });
    const rSearch = document.getElementById("route-search");
    if (rSearch) rSearch.value = searchTerm;
    populateRouteVendorSelect();
    renderApiMatrix();
    renderRouteBrowser();
    switchApiSubtab("route_browser");
    switchView("api-explorer");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------------- HEADER, PROVENANCE & FOOTER META ----------------
  function formatSurveyDate(isoStr) {
    if (!isoStr) return "Dec 17, 2026";
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return "Dec 17, 2026";
    return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  }

  function renderHeader() {
    const s = state.data.summary;
    const nVendors = s.vendor_count || state.data.vendors.length;

    const pillEl = document.getElementById("brand-verified-pill");
    if (pillEl) {
      pillEl.textContent = `${nVendors} US EHRs · Primary-Source Verified`;
    }

    const gSearch = document.getElementById("global-search");
    if (gSearch) {
      gSearch.placeholder = `Search ${nVendors} EHRs, apps, or FHIR routes...`;
    }

    const wfCountEl = document.getElementById("subtab-wf-count");
    if (wfCountEl && state.data.api_explorer) {
      wfCountEl.textContent = String((state.data.api_explorer.workflows || []).length);
    }
    const rtCountEl = document.getElementById("subtab-route-count");
    if (rtCountEl) {
      rtCountEl.textContent = fmt(s.total_proprietary_spec_routes);
    }

    const footerRight = document.getElementById("scorecard-footer-right");
    if (footerRight) {
      footerRight.textContent = `${fmt(s.portal_urls_checked)} primary-source URLs audited · ${fmt(s.portal_urls_dead)} dead links`;
    }

    const metaGen = document.getElementById("meta-generated");
    if (metaGen) metaGen.textContent = state.data.generated_at;
    const footerStats = document.getElementById("footer-stats");
    if (footerStats) {
      footerStats.textContent =
        `${fmt(s.total_raw_observations)} observations · ${fmt(s.total_canonical_entities)} canonical entities (${fmt(s.primary_domains_supplemented)} domains supplemented via public search) · ${nVendors} EHRs`;
    }
  }

  const REG_MECH_META = {
    instant_self_serve: { label: "Instant Self-Serve", short: "Self-Serve", tone: "teal", rank: 4 },
    click_through_review: { label: "Click-Through Review", short: "Click-Review", tone: "slate", rank: 3 },
    partner_application_gate: { label: "Partner Application Gate", short: "Partner Gate", tone: "amber", rank: 2 },
    email_or_pdf_packet: { label: "Email / PDF Packet", short: "Email / PDF", tone: "crimson", rank: 1 },
    closed_no_registration: { label: "Closed (No Signup)", short: "Closed", tone: "crimson", rank: 0 },
  };

  const PRICE_TRANSP_META = {
    verified_zero: { label: "Verified $0", short: "$0 Verified", tone: "teal" },
    published_dollar_schedule: { label: "Published $ Schedule", short: "Published $", tone: "teal" },
    plan_gated_published: { label: "Plan-Gated Published", short: "Plan-Gated $", tone: "slate" },
    opaque_nda_quote: { label: "Opaque / NDA Quote", short: "NDA / Quote", tone: "amber" },
    exempt_closed: { label: "Exempt / Closed", short: "Exempt", tone: "muted" },
  };

  const MCP_CLASS_META = {
    runtime_data_mcp: { label: "Official EHR MCP", tone: "teal", rank: 4 },
    outbound_mcp_client: { label: "Outbound MCP Client", tone: "slate", rank: 3 },
    docs_mcp_only: { label: "Docs MCP Only", tone: "amber", rank: 2 },
    none: { label: "No Official MCP", tone: "muted", rank: 0 },
  };

  const BYOM_META = {
    open_byom_rw: { label: "Open BYOM R/W", short: "Open BYOM", tone: "teal", rank: 3 },
    partner_gated_3p_ai: { label: "Partner-Gated 3P AI", short: "Partner 3P AI", tone: "amber", rank: 2 },
    internal_ai_walled_garden: { label: "Internal AI Walled Garden", short: "Internal AI Only", tone: "crimson", rank: 1 },
  };

  function mcpShortBadge(ma) {
    const m = ma || {};
    const cls = m.mcp_classification || "none";
    if (cls === "runtime_data_mcp") {
      const stage = m.mcp_stage === "ga" ? "GA" : m.mcp_stage === "pilot_beta" ? "Pilot" : "2027";
      const dir = m.mcp_direction === "read_write" ? "R/W" : "Read";
      return `<span class="ef-pill ef-pill-teal" title="${esc(m.mcp_summary || "")}">MCP ${stage} ${dir}</span>`;
    }
    if (cls === "outbound_mcp_client") {
      return `<span class="ef-pill ef-pill-slate" title="${esc(m.mcp_summary || "")}">MCP Client</span>`;
    }
    if (cls === "docs_mcp_only") {
      return `<span class="ef-pill ef-pill-amber" title="${esc(m.mcp_summary || "")}">Docs MCP</span>`;
    }
    const wCnt = (m.third_party_mcp_wrappers || []).length;
    return `<span class="ef-pill ef-pill-muted" title="${esc(m.mcp_summary || "No official vendor MCP server")}">${wCnt > 0 ? `No MCP (${wCnt} 3P)` : "No MCP"}</span>`;
  }

  function byomBadge(posture, short = false) {
    const bm = BYOM_META[posture] || BYOM_META.partner_gated_3p_ai;
    return `<span class="ef-pill ef-pill-${bm.tone}">${esc(short ? bm.short : bm.label)}</span>`;
  }

  function accessTierTag(tier) {
    if (tier === "public_self_serve") return '<span class="tier-access-tag tier-access-pub" title="Public self-serve access">PUB</span>';
    if (tier === "partner_program") return '<span class="tier-access-tag tier-access-part" title="Partner program / contract-gated access">PART</span>';
    if (tier === "customer_bilateral") return '<span class="tier-access-tag" title="Customer bilateral interface">BILAT</span>';
    return "";
  }

  const FEE_SNIPPET_MAP = {
    canvas_medical: "$4k/mo schedule",
    cgm: "$1.2k–$3.6k/yr",
    elation: "$150/prov/mo",
    epic: "$4.5k–$47k/yr",
    flatiron: "$5k setup / $3k SSO",
    healthie: "$49.99+/mo",
    medplum: "$0–$2k/mo",
    netsmart: "$495–$715/mo",
    ontada: "$13k–$325k/yr",
    oracle_health: "$10k + $1.5k–$30k/yr",
    pointclickcare: "$65/fac/mo",
    tebra: "$3k/yr + usage",
    veradigm: "$49–$499/mo",
  };

  function extractFeeSnippet(v) {
    const pr = v.pricing || {};
    const pt = pr.pricing_transparency;
    if (pt !== "published_dollar_schedule" && pt !== "plan_gated_published") return null;
    if (FEE_SNIPPET_MAP[v.vendor_id]) return FEE_SNIPPET_MAP[v.vendor_id];
    const txt = `${(pr.write_and_partner_apis || {}).provider_fee || ""} ${(pr.write_and_partner_apis || {}).developer_fee || ""} ${(pr.certified_fhir_read || {}).provider_fee || ""}`;
    const m = txt.match(/\$[0-9,.]+(?:\s*[–-]\s*\$?[0-9,.]+)?(?:\/(?:mo|yr|year))?/i);
    return m ? m[0] : null;
  }

  function generateVendorSummary(v) {
    const a = v.api_capabilities || {};
    const ef = v.equal_footing || {};
    const pr = v.pricing || {};
    const ma = v.mcp_and_ai || {};
    const postAcuteExempt = new Set(["matrixcare", "wellsky", "homecare_homebase", "simplepractice"]);
    const isExempt = postAcuteExempt.has(v.vendor_id) && !a.chpl_active_g10_count;
    const fhirRead = a.fhir_read_resource_count || 0;
    const fhirWrite = a.fhir_write_resource_count || 0;

    // 1. FHIR Write Reality
    let fhirPart;
    if (isExempt || (fhirRead === 0 && fhirWrite === 0)) {
      fhirPart = isExempt ? "No FHIR API (exempt)" : "No public FHIR API";
    } else if (a.is_fhir_engine_facade) {
      fhirPart = "Read-only FHIR (metadata writes disabled)";
    } else if (a.fhir_write_access_tier === "public_self_serve" && fhirWrite > 0) {
      fhirPart = `Public FHIR writes (${fhirWrite})`;
    } else if (fhirWrite > 0) {
      fhirPart = `Partner-gated FHIR writes (${fhirWrite})`;
    } else {
      fhirPart = `Read-only FHIR (${fhirRead} R)`;
    }

    // 2. 12-Workflow Coverage
    const wfPub = ef.workflows_public_rw_count || 0;
    const wfPart = ef.workflows_partner_rw_count || 0;
    const totalWf = wfPub + wfPart;
    let wfPartStr;
    if (wfPub === 12) {
      wfPartStr = "full 12/12 public workflows";
    } else if (totalWf >= 10) {
      wfPartStr = wfPub > 0
        ? `${totalWf}/12 workflows (${wfPub} pub)`
        : `${totalWf}/12 partner workflows`;
    } else if (totalWf > 0) {
      wfPartStr = `${totalWf}/12 workflows`;
    } else {
      wfPartStr = "0/12 API workflows";
    }

    // 3. Commercial Gate (Signup + Pricing)
    const signupMap = {
      instant_self_serve: "instant signup",
      click_through_review: "click-review",
      partner_application_gate: "partner gate",
      email_or_pdf_packet: "email/PDF signup",
      closed_no_registration: "closed signup",
    };
    const signupText = signupMap[v.registration_mechanism] || "partner gate";
    const pt = pr.pricing_transparency;
    const feeSnippet = extractFeeSnippet(v);
    const priceText =
      pt === "published_dollar_schedule" || pt === "plan_gated_published"
        ? (feeSnippet ? `fees ${feeSnippet}` : "published fees")
        : pt === "exempt_closed"
        ? null
        : "NDA pricing";
    const commercialPart = [signupText, priceText].filter(Boolean).join(", ");

    // 4. AI / MCP Differentiator (omit baseline "No MCP + Partner 3P AI")
    let aiPart = null;
    const mcpCls = ma.mcp_classification || "none";
    const mcpStage = ma.mcp_stage || "n_a";
    const byom = ma.byom_posture || "partner_gated_3p_ai";
    if (mcpCls === "runtime_data_mcp" && mcpStage === "ga" && byom === "open_byom_rw") {
      aiPart = "GA R/W MCP + open BYOM";
    } else if (mcpCls === "runtime_data_mcp" && mcpStage === "ga") {
      aiPart = "GA runtime MCP";
    } else if (mcpCls === "runtime_data_mcp" && mcpStage === "pilot_beta") {
      aiPart = "pilot RO MCP";
    } else if (mcpCls === "runtime_data_mcp" && mcpStage === "announced_2027") {
      aiPart = "planned 2027 RO MCP";
    } else if (mcpCls === "outbound_mcp_client") {
      aiPart = "outbound MCP client";
    } else if (mcpCls === "docs_mcp_only" && byom === "open_byom_rw") {
      aiPart = "docs MCP + open BYOM";
    } else if (byom === "open_byom_rw") {
      aiPart = "open BYOM AI";
    } else if (byom === "internal_ai_walled_garden") {
      aiPart = "walled internal AI";
    }

    const left = `${fhirPart} & ${wfPartStr}`;
    const right = [commercialPart, aiPart].filter(Boolean).join(", ");
    let summary = `${left}; ${right}.`;
    if (summary.length >= 120) {
      summary = `${left}; ${commercialPart}.`;
    }
    return summary;
  }

  function buildWorkflowTooltip(vendorId, pubCount, partCount) {
    const exp = state.data && state.data.api_explorer;
    if (!vendorId || !exp || !exp.workflows || !exp.matrix) {
      return `${pubCount} public self-serve, ${partCount} partner-gated, ${Math.max(0, 12 - pubCount - partCount)} unsupported of 12 workflows`;
    }
    const pubList = [];
    const partList = [];
    const unsupList = [];
    for (const wf of exp.workflows) {
      const c = (exp.matrix[wf.id] || {})[vendorId];
      const st = (c && c.status) || "none_gated";
      const writeable = st === "fhir_rw" || st === "prop_write" || st === "prop_only";
      if (!writeable) {
        unsupList.push(wf.label);
      } else {
        const tier = (c.write_access_tier && c.write_access_tier !== "no_write") ? c.write_access_tier : c.access_tier;
        if (tier === "public_self_serve") pubList.push(wf.label);
        else partList.push(wf.label);
      }
    }
    const lines = [];
    if (pubList.length) lines.push(`Public Self-Serve (${pubList.length}): ${pubList.join(", ")}`);
    if (partList.length) lines.push(`Partner-Gated (${partList.length}): ${partList.join(", ")}`);
    if (unsupList.length) lines.push(`Unsupported / Read-only (${unsupList.length}): ${unsupList.join(", ")}`);
    return lines.join(" | ");
  }

  function renderWorkflowMicroBar(pubCount, partCount, vendorId = null) {
    const total = pubCount + partCount;
    let segments = "";
    for (let i = 0; i < 12; i++) {
      const cls = i < pubCount ? "seg-pub" : i < total ? "seg-part" : "seg-none";
      segments += `<span class="wf-seg ${cls}"></span>`;
    }
    const sub = total === 0
      ? "0 / 12"
      : partCount === 0
      ? `${pubCount} public`
      : pubCount === 0
      ? `${partCount} part`
      : `${pubCount} pub · ${partCount} part`;
    const tip = buildWorkflowTooltip(vendorId, pubCount, partCount);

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

  function renderDirectoryMcpCell(ma) {
    const m = ma || {};
    const cls = m.mcp_classification || "none";
    const stage = m.mcp_stage || "n_a";
    const dir = m.mcp_direction || "none";
    const byom = m.byom_posture || "partner_gated_3p_ai";
    const isOpenByom = byom === "open_byom_rw";
    const isGaRwMcp = cls === "runtime_data_mcp" && stage === "ga" && dir === "read_write";
    const tip = m.mcp_summary || m.byom_summary || "";

    if (isGaRwMcp && isOpenByom) {
      return `<span class="dir-mcp-badge" title="${esc(tip)}">GA R/W MCP &middot; Open BYOM</span>`;
    }
    if (isGaRwMcp) {
      return `<span class="dir-mcp-badge" title="${esc(tip)}">GA R/W MCP</span>`;
    }
    if (cls === "docs_mcp_only" && isOpenByom) {
      return `<span class="dir-mcp-badge" title="${esc(tip)}">Docs MCP &middot; Open BYOM</span>`;
    }
    if (isOpenByom) {
      return `<span class="dir-mcp-badge" title="${esc(tip)}">Open BYOM R/W</span>`;
    }
    if (cls === "runtime_data_mcp" && stage === "pilot_beta") {
      return `<span class="dir-mcp-text" title="${esc(tip)}">Pilot RO MCP &middot; Partner AI</span>`;
    }
    if (cls === "runtime_data_mcp" && stage === "announced_2027") {
      return `<span class="dir-mcp-text" title="${esc(tip)}">2027 RO MCP &middot; Partner AI</span>`;
    }
    if (cls === "outbound_mcp_client") {
      return `<span class="dir-mcp-text" title="${esc(tip)}">Outbound MCP &middot; Partner AI</span>`;
    }
    if (cls === "docs_mcp_only") {
      return `<span class="dir-mcp-text" title="${esc(tip)}">Docs MCP &middot; Partner AI</span>`;
    }
    if (byom === "internal_ai_walled_garden") {
      return `<span class="dir-mcp-text" title="${esc(tip)}">Internal AI</span>`;
    }
    return `<span class="dir-mcp-text" title="${esc(tip)}">Partner 3P AI</span>`;
  }

  function matchesScorecardLens(v, lens) {
    const a = v.api_capabilities || {};
    const pr = v.pricing || {};
    const ma = v.mcp_and_ai || {};
    if (!lens || lens === "all") return true;
    if (lens === "fhir_write") return (a.fhir_write_resource_count || 0) > 0;
    if (lens === "public_writes") return a.fhir_write_access_tier === "public_self_serve" && (a.fhir_write_resource_count || 0) > 0;
    if (lens === "published_fees") return pr.pricing_transparency === "published_dollar_schedule" || pr.pricing_transparency === "plan_gated_published";
    if (lens === "mcp_byom") return Boolean(ma.mcp_classification && ma.mcp_classification !== "none");
    if (lens === "facade") return Boolean(a.is_fhir_engine_facade);
    if (lens === "open_signup") return v.registration_mechanism === "instant_self_serve" || v.registration_mechanism === "click_through_review";
    return true;
  }

  // ---------------- VIEW 1: EHR DIRECTORY (EQUAL-FOOTING CAPABILITY PROFILE + VENDOR DOSSIER) ----------------
  const SCORECARD_DEFAULT_DIR = {
    name_asc: "asc",
    friction: "asc",
  };

  const PRICE_TRANSP_RANK = {
    verified_zero: 4,
    published_dollar_schedule: 3,
    plan_gated_published: 2,
    opaque_nda_quote: 1,
    exempt_closed: 0,
  };

  const FRICTION_RANK = {
    Low: 1,
    Moderate: 2,
    High: 3,
  };

  const COVERAGE_RANK = {
    complete_public: 3,
    partial_gated: 2,
    gated_unavailable: 1,
  };

  function getMcpByomScore(v) {
    const ma = v.mcp_and_ai || {};
    const cls = ma.mcp_classification || "none";
    let mcpRank = 0;
    if (cls === "runtime_data_mcp") {
      mcpRank = ma.mcp_stage === "ga" ? 50 : ma.mcp_stage === "pilot_beta" ? 35 : 30;
    } else if (cls === "outbound_mcp_client") {
      mcpRank = 25;
    } else if (cls === "docs_mcp_only") {
      mcpRank = 20;
    }
    const byomRank =
      ma.byom_posture === "open_byom_rw"
        ? 12
        : ma.byom_posture === "partner_gated_3p_ai"
        ? 2
        : 1;
    return mcpRank + byomRank;
  }

  function getSignupPricingScore(v) {
    const regRank = (REG_MECH_META[v.registration_mechanism] || REG_MECH_META.partner_application_gate).rank;
    const prRank = PRICE_TRANSP_RANK[(v.pricing || {}).pricing_transparency] ?? 1;
    return regRank * 10 + prRank;
  }

  function compareVendorsByKey(a, b, sortKey, dir) {
    const mult = dir === "asc" ? 1 : -1;
    if (sortKey === "name_asc" || sortKey === "name") {
      return mult * a.display_name.localeCompare(b.display_name);
    }
    if (sortKey === "workflow_parity") {
      const ea = a.equal_footing || {};
      const eb = b.equal_footing || {};
      const cmp =
        (ea.workflows_public_rw_count || 0) - (eb.workflows_public_rw_count || 0) ||
        (ea.workflows_total_rw_count || 0) - (eb.workflows_total_rw_count || 0);
      return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
    }
    if (sortKey === "signup_pricing") {
      const cmp = getSignupPricingScore(a) - getSignupPricingScore(b);
      return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
    }
    if (sortKey === "mcp_byom") {
      const cmp = getMcpByomScore(a) - getMcpByomScore(b);
      return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
    }
    if (sortKey === "fhir_write" || sortKey === "fhir") {
      const aa = a.api_capabilities || {};
      const ab = b.api_capabilities || {};
      const cmp =
        (aa.fhir_public_write_count || 0) - (ab.fhir_public_write_count || 0) ||
        (aa.fhir_write_resource_count || 0) - (ab.fhir_write_resource_count || 0) ||
        (aa.fhir_read_resource_count || 0) - (ab.fhir_read_resource_count || 0);
      return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
    }
    if (sortKey === "public_routes") {
      const cmp =
        getVendorRouteCount(a.vendor_id) - getVendorRouteCount(b.vendor_id) ||
        (a.api_capabilities.fhir_write_resource_count || 0) - (b.api_capabilities.fhir_write_resource_count || 0);
      return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
    }
    if (sortKey === "friction") {
      const fa = FRICTION_RANK[(a.commercial_terms || {}).commercial_friction_level] || 2;
      const fb = FRICTION_RANK[(b.commercial_terms || {}).commercial_friction_level] || 2;
      const cmp = fa - fb;
      return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
    }
    if (sortKey === "coverage") {
      const ca = COVERAGE_RANK[(a.coverage || {}).coverage_status] || 0;
      const cb = COVERAGE_RANK[(b.coverage || {}).coverage_status] || 0;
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

    // Catalog metrics: always keep gated_unavailable at the bottom regardless of asc/desc
    const aGated = a.coverage.coverage_status === "gated_unavailable";
    const bGated = b.coverage.coverage_status === "gated_unavailable";
    if (aGated !== bGated) {
      return aGated ? 1 : -1;
    }
    let cmp = 0;
    if (sortKey === "verified_api") cmp = (a.metrics.verified_api_live_apps || 0) - (b.metrics.verified_api_live_apps || 0);
    else if (sortKey === "adjusted_live") cmp = (a.metrics.adjusted_live_apps || 0) - (b.metrics.adjusted_live_apps || 0);
    else if (sortKey === "raw_count") cmp = (a.metrics.raw_count || 0) - (b.metrics.raw_count || 0);
    else if (sortKey === "dup_tiles") cmp = (a.metrics.duplicate_tiles || 0) - (b.metrics.duplicate_tiles || 0);
    else if (sortKey === "t0_noise") cmp = (a.metrics.non_api_noise || 0) - (b.metrics.non_api_noise || 0);
    else if (sortKey === "inflation_pct") cmp = (a.metrics.inflation_pct || 0) - (b.metrics.inflation_pct || 0);
    else if (sortKey === "dead_urls") cmp = ((a.metrics.liveness && a.metrics.liveness.dead) || 0) - ((b.metrics.liveness && b.metrics.liveness.dead) || 0);
    else if (sortKey === "multi_ehr") {
      cmp =
        (a.metrics.multi_ehr_apps || 0) - (b.metrics.multi_ehr_apps || 0) ||
        (a.metrics.exclusive_apps || 0) - (b.metrics.exclusive_apps || 0);
    } else if (sortKey === "t3_count") cmp = (a.metrics.tiers.T3 || 0) - (b.metrics.tiers.T3 || 0);
    else return a.display_name.localeCompare(b.display_name);
    return cmp ? mult * cmp : a.display_name.localeCompare(b.display_name);
  }

  function getSortedVendors() {
    const vendors = [...state.data.vendors];
    const sortKey = state.scorecardSort;
    const dir = state.scorecardSortDir || SCORECARD_DEFAULT_DIR[sortKey] || "desc";
    vendors.sort((a, b) => compareVendorsByKey(a, b, sortKey, dir));
    return vendors;
  }

  function syncScorecardSortUi() {
    const key = state.scorecardSort;
    const dir = state.scorecardSortDir || SCORECARD_DEFAULT_DIR[key] || "desc";
    document.querySelectorAll("#scorecard-table thead th.th-sortable[data-sort-key]").forEach((th) => {
      const active = th.dataset.sortKey === key;
      th.setAttribute("aria-sort", active ? (dir === "asc" ? "ascending" : "descending") : "none");
    });
    const sortSel = document.getElementById("scorecard-sort");
    if (sortSel && Array.from(sortSel.options).some((opt) => opt.value === key)) {
      sortSel.value = key;
    }
  }

  function openVendorDrawer(vendorId) {
    if (!vendorId) return;
    state.selectedVendorId = vendorId;
    state.drawerOpen = true;
    renderScorecard();
    renderVendorDrawer();
    const backdrop = document.getElementById("drawer-backdrop");
    const drawer = document.getElementById("vendor-detail-drawer");
    if (backdrop) {
      backdrop.hidden = false;
      requestAnimationFrame(() => backdrop.classList.add("open"));
    }
    if (drawer) {
      drawer.setAttribute("aria-hidden", "false");
      requestAnimationFrame(() => drawer.classList.add("open"));
    }
  }

  function closeVendorDrawer() {
    state.drawerOpen = false;
    const backdrop = document.getElementById("drawer-backdrop");
    const drawer = document.getElementById("vendor-detail-drawer");
    if (backdrop) {
      backdrop.classList.remove("open");
      setTimeout(() => {
        if (!state.drawerOpen) backdrop.hidden = true;
      }, 200);
    }
    if (drawer) {
      drawer.classList.remove("open");
      drawer.setAttribute("aria-hidden", "true");
    }
  }

  function toggleScorecardCompare(vendorId) {
    const idx = state.scorecardCompare.indexOf(vendorId);
    if (idx >= 0) {
      state.scorecardCompare.splice(idx, 1);
    } else if (state.scorecardCompare.length < 4) {
      state.scorecardCompare.push(vendorId);
    }
    renderScorecard();
    renderScorecardCompareBar();
  }

  function renderScorecardCompareBar() {
    const bar = document.getElementById("scorecard-compare-bar");
    if (!bar) return;
    const sel = state.scorecardCompare;
    if (sel.length < 2) {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }
    const vMap = vendorNameMap();
    const names = sel.map((id) => shortVendorLabel(vMap[id] || id)).join(", ");
    bar.hidden = false;
    bar.innerHTML = `
      <span class="compare-bar-names">Comparing ${sel.length} of 4: <strong>${esc(names)}</strong></span>
      <button type="button" class="compare-bar-btn" id="compare-open-modal-btn">Compare Side-by-Side</button>
      <button type="button" class="compare-bar-clear" id="compare-clear-btn">Clear</button>
    `;
    const openBtn = document.getElementById("compare-open-modal-btn");
    if (openBtn) openBtn.onclick = openCompareModal;
    const clearBtn = document.getElementById("compare-clear-btn");
    if (clearBtn) {
      clearBtn.onclick = () => {
        state.scorecardCompare = [];
        closeCompareModal();
        renderScorecard();
        renderScorecardCompareBar();
      };
    }
  }

  function openCompareModal() {
    const backdrop = document.getElementById("compare-modal-backdrop");
    const body = document.getElementById("compare-modal-body");
    if (!backdrop || !body || state.scorecardCompare.length < 2) return;
    const vendors = state.scorecardCompare
      .map((id) => state.data.vendors.find((v) => v.vendor_id === id))
      .filter(Boolean);
    if (vendors.length < 2) return;

    const regLabels = {
      instant_self_serve: "Instant Self-Serve",
      click_through_review: "Click-Through Review",
      partner_application_gate: "Partner Gate",
      email_or_pdf_packet: "Email / PDF Packet",
      closed_no_registration: "Closed",
    };

    const rowSpec = (label, fn) =>
      `<tr><td class="compare-row-label">${esc(label)}</td>${vendors.map((v) => `<td>${fn(v)}</td>`).join("")}</tr>`;

    body.innerHTML = `
      <table class="compare-table">
        <thead>
          <tr>
            <th>Capability</th>
            ${vendors.map((v) => `<th>${esc(v.display_name)}<div class="cell-sub">${esc(SEGMENT_LABELS[VENDOR_SEGMENT_GROUP[v.vendor_id] || "ambulatory"])}</div></th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${rowSpec("FHIR R4 (R / W)", (v) => {
            const a = v.api_capabilities || {};
            const r = a.fhir_read_resource_count || 0;
            const w = a.fhir_write_resource_count || 0;
            if (!r && !w) return "None / Exempt";
            const mode = a.is_fhir_engine_facade ? "Read-only · W disabled" : w > 0 ? (a.fhir_write_access_tier === "public_self_serve" ? "Public W" : "Partner W") : "Read-only";
            return `<strong>${fmt(r)} R / ${fmt(w)} W</strong><div class="cell-sub">${esc(mode)}</div>`;
          })}
          ${rowSpec("12-Workflow Depth", (v) => {
            const ef = v.equal_footing || {};
            return renderWorkflowMicroBar(ef.workflows_public_rw_count || 0, ef.workflows_partner_rw_count || 0, v.vendor_id);
          })}
          ${rowSpec("Signup Gate", (v) => esc(regLabels[v.registration_mechanism] || "Partner Gate"))}
          ${rowSpec("Pricing / §170.404", (v) => {
            const snip = extractFeeSnippet(v);
            const pr = v.pricing || {};
            const pm = PRICE_TRANSP_META[pr.pricing_transparency] || PRICE_TRANSP_META.opaque_nda_quote;
            return snip ? `<strong>${esc(snip)}</strong><div class="cell-sub">${esc(pm.short)}</div>` : esc(pm.label);
          })}
          ${rowSpec("SMART / Bulk / Hooks", (v) => {
            const caps = getVendorCapabilities(v);
            return `<div>SMART: <strong>${esc(caps.smart.full || "—")}</strong></div><div>Bulk: <strong>${esc(caps.bulk.full || "—")}</strong></div><div>Webhooks: <strong>${esc(caps.hook.full || "—")}</strong></div>`;
          })}
          ${rowSpec("MCP & BYOM AI", (v) => {
            const ma = v.mcp_and_ai || {};
            const bm = BYOM_META[ma.byom_posture] || BYOM_META.partner_gated_3p_ai;
            const mc = MCP_CLASS_META[ma.mcp_classification || "none"] || MCP_CLASS_META.none;
            return `<strong>${esc(mc.label)}</strong><div class="cell-sub">${esc(bm.label)}</div>`;
          })}
          ${rowSpec("Verified Apps", (v) => {
            const m = v.metrics || {};
            if (v.coverage?.coverage_status === "gated_unavailable") return "Catalog Gated";
            return `<strong>${fmt(m.verified_api_live_apps)}</strong> verified<div class="cell-sub">${fmt(m.adjusted_live_apps)} unique · ${fmt(m.raw_count)} raw</div>`;
          })}
        </tbody>
      </table>
    `;

    state.compareModalOpen = true;
    backdrop.hidden = false;
  }

  function closeCompareModal() {
    state.compareModalOpen = false;
    const backdrop = document.getElementById("compare-modal-backdrop");
    if (backdrop) backdrop.hidden = true;
  }

  function renderScorecard() {
    syncScorecardSortUi();
    const allSorted = getSortedVendors();
    const q = (state.scorecardSearch || "").trim().toLowerCase();
    const seg = state.scorecardSegment || "all";
    const lens = state.scorecardLens || "all";

    // Update dynamic counts on unified filter + count pills
    const lensDefs = [
      { id: "all", label: "All" },
      { id: "fhir_write", label: "FHIR Write" },
      { id: "public_writes", label: "Public Writes" },
      { id: "published_fees", label: "Published Fees" },
      { id: "mcp_byom", label: "MCP & Open BYOM" },
      { id: "facade", label: "Metadata-Only Writes" },
    ];
    let facadeCount = 0;
    document.querySelectorAll("#scorecard-lenses .seg-chip").forEach((btn) => {
      const lid = btn.dataset.lens;
      const def = lensDefs.find((d) => d.id === lid);
      if (def) {
        const cnt = allSorted.filter((v) => matchesScorecardLens(v, lid)).length;
        if (lid === "facade") facadeCount = cnt;
        btn.textContent = `${def.label} · ${cnt}`;
      }
      btn.classList.toggle("active", lid === lens);
    });

    // Show conditional explanation caption ONLY when Metadata-Only Writes filter is active
    const facadeCaption = document.getElementById("facade-lens-caption");
    if (facadeCaption) {
      facadeCaption.hidden = lens !== "facade";
      if (lens === "facade") {
        facadeCaption.innerHTML = `${facadeCount} EHRs expose generic FHIR server engines (e.g., SmileCDR, Kodjin, Aidbox, FHIRPoint, or $export stubs) whose <code>/metadata</code> advertises write operations that are disabled in production&mdash;verified here as 0 live writes.`;
      }
    }

    const filtered = allSorted.filter((v) => {
      if (!matchesScorecardLens(v, lens)) return false;
      const grp = VENDOR_SEGMENT_GROUP[v.vendor_id] || "ambulatory";
      if (seg !== "all" && grp !== seg) return false;
      if (q) {
        const grpLbl = SEGMENT_LABELS[grp] || grp;
        const ma = v.mcp_and_ai || {};
        const hay = `${v.display_name} ${v.marketplace_name} ${v.primary_segment} ${v.vendor_id} ${grpLbl} ${ma.mcp_classification || ""} ${ma.byom_posture || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const matchCountEl = document.getElementById("scorecard-match-count");
    if (matchCountEl) {
      matchCountEl.textContent = "";
    }

    // Update Provenance Table Footer dynamically
    const footerLeft = document.getElementById("scorecard-footer-left");
    if (footerLeft) {
      const dateStr = formatSurveyDate(state.data.generated_at);
      footerLeft.textContent = `Showing ${filtered.length} of ${allSorted.length} US EHR ecosystems · Equal-footing capability matrix · Data current through ${dateStr} · CC BY 4.0`;
    }

    if (filtered.length > 0 && !filtered.some((v) => v.vendor_id === state.selectedVendorId)) {
      state.selectedVendorId = filtered[0].vendor_id;
    } else if (!state.selectedVendorId && allSorted.length > 0) {
      state.selectedVendorId = allSorted[0].vendor_id;
    }

    const table = document.getElementById("scorecard-table");
    if (table) {
      table.classList.toggle("is-compact", !state.scorecardExpandedCols);
    }
    const colsBtn = document.getElementById("scorecard-cols-toggle");
    if (colsBtn) {
      colsBtn.textContent = state.scorecardExpandedCols ? "Compact columns" : "Expand columns";
      colsBtn.setAttribute("aria-expanded", String(state.scorecardExpandedCols));
      colsBtn.classList.toggle("is-active", state.scorecardExpandedCols);
    }

    const tbody = document.getElementById("scorecard-tbody");
    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="16" style="text-align:center;padding:32px;color:var(--ink-muted);">
            No EHR matches the active filters.
            <button type="button" class="ghost-btn btn-sm" id="scorecard-clear-search" style="margin-left:8px;">Clear filter</button>
          </td>
        </tr>`;
      const clearBtn = document.getElementById("scorecard-clear-search");
      if (clearBtn) {
        clearBtn.onclick = () => {
          state.scorecardSearch = "";
          state.scorecardSegment = "all";
          state.scorecardLens = "all";
          const gIn = document.getElementById("global-search");
          if (gIn) gIn.value = "";
          const segSel = document.getElementById("scorecard-segment-select");
          if (segSel) segSel.value = "all";
          renderScorecard();
        };
      }
      if (state.drawerOpen) renderVendorDrawer();
      renderScorecardCompareBar();
      return;
    }

    const postAcuteExempt = new Set(["matrixcare", "wellsky", "homecare_homebase", "simplepractice"]);
    const pspecs = (state.data.api_explorer && state.data.api_explorer.proprietary_specs) || {};

    tbody.innerHTML = filtered
      .map((v) => {
        const m = v.metrics;
        const a = v.api_capabilities;
        const ef = v.equal_footing || {};
        const pr = v.pricing || {};
        const ma = v.mcp_and_ai || {};
        const covStatus = v.coverage.coverage_status;
        const isGated = covStatus === "gated_unavailable";
        const isExempt = postAcuteExempt.has(v.vendor_id) && !a.chpl_active_g10_count;
        const grp = VENDOR_SEGMENT_GROUP[v.vendor_id] || "ambulatory";
        const grpLabel = SEGMENT_LABELS[grp] || grp;
        const dup = m.duplicate_tiles || 0;
        const inflPct = m.inflation_pct || 0;
        const lc = m.inflation && m.inflation.legacy_carryover;
        const isSel = state.drawerOpen && state.selectedVendorId === v.vendor_id;
        const isChecked = state.scorecardCompare.includes(v.vendor_id);
        const disableCb = !isChecked && state.scorecardCompare.length >= 4;

        const pMeta = v.proprietary_spec_meta || pspecs[v.vendor_id] || {};
        const propRoutes = pMeta.route_count || 0;
        const unitLbl = pMeta.route_unit_label || "routes";

        // Column 2: VERIFIED FHIR R4 (R / W)
        const rCnt = a.fhir_read_resource_count || 0;
        const wCnt = a.fhir_write_resource_count || 0;
        let fhirPillHtml = "";
        let fhirTitle = `Verified FHIR R4: ${rCnt} read, ${wCnt} write`;
        if (wCnt > 0 && a.fhir_write_access_tier === "public_self_serve") {
          fhirPillHtml = '<span class="dir-pill dir-pill-pub">Public W</span>';
        } else if (wCnt > 0) {
          fhirPillHtml = '<span class="dir-pill dir-pill-part">Partner W</span>';
        } else if (a.is_fhir_engine_facade) {
          fhirTitle = `Production /metadata advertises raw write interactions from an underlying FHIR engine stub that are policy-disabled in production (verified 0 live writes).${a.fhir_facade_note ? " " + a.fhir_facade_note : ""}`;
          fhirPillHtml = `<span class="dir-pill dir-pill-neutral dir-pill-help" title="${esc(fhirTitle)}">Read-only &middot; W disabled &#9432;</span>`;
        } else if (isExempt && !rCnt && !wCnt) {
          fhirTitle = "Exempt from ONC §170.315(g)(10) certified FHIR R4 requirements";
          fhirPillHtml = '<span class="dir-pill dir-pill-muted">Exempt</span>';
        } else if (rCnt > 0) {
          fhirPillHtml = '<span class="dir-pill dir-pill-muted">Read-only</span>';
        } else {
          fhirTitle = "No publicly reachable FHIR R4 endpoint";
          fhirPillHtml = '<span class="dir-pill dir-pill-muted">No FHIR</span>';
        }
        const fhirHtml = `<div class="dir-fhir-cell" title="${esc(fhirTitle)}">
          <span class="dir-fhir-rw${!rCnt && !wCnt ? " is-exempt" : ""}">${fmt(rCnt)} / ${fmt(wCnt)}</span>
          ${fhirPillHtml}
        </div>`;

        // Column 3: 12-WORKFLOW DEPTH (PUBLIC VS. PARTNER)
        const wfPub = ef.workflows_public_rw_count || 0;
        const wfPart = ef.workflows_partner_rw_count || 0;
        const wfHtml = renderWorkflowMicroBar(wfPub, wfPart, v.vendor_id);

        // Column 4: SIGNUP & PRICING (single-line, zero status dots)
        const regMeta = REG_MECH_META[v.registration_mechanism] || REG_MECH_META.partner_application_gate;
        const prMeta = PRICE_TRANSP_META[pr.pricing_transparency] || PRICE_TRANSP_META.opaque_nda_quote;
        const feeSnippet = extractFeeSnippet(v);
        const priceSpan = feeSnippet
          ? `<span class="dir-fee-num">${esc(feeSnippet)}</span>`
          : `<span class="dir-pricing-sub">${esc(prMeta.short)}</span>`;
        const regPriceHtml = `<div class="dir-pricing-cell" title="${esc(v.registration_notes || "")}"><span class="dir-pricing-primary">${esc(regMeta.short)}</span><span class="dir-pricing-sep">&middot;</span>${priceSpan}</div>`;

        // Column 5: MCP & BYOM AI
        const mcpHtml = renderDirectoryMcpCell(ma);

        // Column 6: VERIFIED APPS (Context) — promoted to default view, non-leaderboard
        let appsHtml = "";
        if (isGated) {
          appsHtml = `<div class="dir-apps-cell"><span class="dir-pill dir-pill-neutral dir-apps-pill" title="${esc(v.coverage.gate_notes)}">Catalog Gated</span></div>`;
        } else if ((m.verified_api_live_apps || 0) === 0 && (m.tiers.U || 0) > 0) {
          appsHtml = `<div class="dir-apps-cell" title="${esc(v.coverage.gate_notes)}"><span class="dir-apps-num">0</span><span class="dir-apps-sub">${fmt(m.tiers.U)} undisclosed</span></div>`;
        } else {
          appsHtml = `<div class="dir-apps-cell"><span class="dir-apps-num">${fmt(m.verified_api_live_apps)}</span>${lc ? `<span class="dir-apps-sub" title="${esc(lc.note)}">shared legacy</span>` : ""}</div>`;
        }

        // Expanded columns
        let routesHtml = "";
        if (propRoutes > 0) {
          routesHtml = `<span class="dir-routes-val">${fmt(propRoutes)}</span><div class="cell-sub">${esc(unitLbl)}</div>`;
        } else if (pMeta.spec_transparency === "closed_post_acute") {
          routesHtml = `<span class="dir-muted-cell">Closed</span>`;
        } else {
          routesHtml = `<span class="dir-muted-cell">Partner</span>`;
        }

        return `
        <tr data-vendor="${esc(v.vendor_id)}" class="${isSel ? "selected-row" : ""}">
          <td class="col-ecosystem">
            <div class="dir-eco-cell">
              <span class="col-check-slot">
                <input type="checkbox" class="compare-row-cb" data-compare-vid="${esc(v.vendor_id)}" aria-label="Compare ${esc(v.display_name)}" ${isChecked ? "checked" : ""} ${disableCb ? "disabled" : ""} />
              </span>
              <span class="dir-eco-text">
                <span class="vendor-cell-name">${esc(v.display_name)}</span> <span class="dir-eco-sep">&middot;</span> <span class="vendor-setting-label">${esc(grpLabel)}</span>
              </span>
            </div>
          </td>
          <td class="col-fhir">${fhirHtml}</td>
          <td class="col-wf">${wfHtml}</td>
          <td class="col-pricing">${regPriceHtml}</td>
          <td class="col-mcp">${mcpHtml}</td>
          <td class="col-apps">${appsHtml}</td>
          <td class="num sc-extra-col">${routesHtml}</td>
          <td class="num sc-extra-col">${isGated ? "—" : fmt(m.raw_count)}</td>
          <td class="num sc-extra-col"><strong>${isGated ? "—" : fmt(m.adjusted_live_apps)}</strong></td>
          <td class="num sc-extra-col">${isGated ? "—" : fmt(dup)}</td>
          <td class="num sc-extra-col">${isGated ? "—" : fmt(m.non_api_noise)}</td>
          <td class="num sc-extra-col">${isGated ? "—" : (inflPct > 0 ? `&minus;${inflPct.toFixed(1)}%` : "0.0%")}</td>
          <td class="num sc-extra-col">${isGated ? "—" : fmt(m.liveness.dead)}</td>
          <td class="num sc-extra-col">${isGated ? "—" : `${fmt(m.multi_ehr_apps)} / ${fmt(m.exclusive_apps)}`}</td>
          <td class="sc-extra-col">${frictionBadge(v.commercial_terms.commercial_friction_level)}</td>
          <td class="sc-extra-col">${coverageBadge(covStatus)}</td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("tr[data-vendor]").forEach((tr) => {
      tr.addEventListener("click", (e) => {
        if (e.target.closest(".col-check-slot, .compare-row-cb")) return;
        openVendorDrawer(tr.dataset.vendor);
      });
    });

    tbody.querySelectorAll(".compare-row-cb").forEach((cb) => {
      cb.addEventListener("click", (e) => e.stopPropagation());
      cb.addEventListener("change", () => toggleScorecardCompare(cb.dataset.compareVid));
    });

    if (state.drawerOpen) {
      renderVendorDrawer();
    }
    renderScorecardCompareBar();
  }

  function renderRegistrationPricingBlock(v) {
    const t = v.commercial_terms || {};
    const pr = v.pricing || {};
    const cRead = pr.certified_fhir_read || {};
    const wPart = pr.write_and_partner_apis || {};
    const regMeta = REG_MECH_META[v.registration_mechanism] || REG_MECH_META.partner_application_gate;
    const prMeta = PRICE_TRANSP_META[pr.pricing_transparency] || PRICE_TRANSP_META.opaque_nda_quote;
    const regUrl = v.developer_registration_url;

    return `
      <div class="side-section">
        <div class="side-section-head">
          <h4>Developer registration &amp; onboarding</h4>
          <span class="ef-pill ef-pill-${regMeta.tone}">${esc(regMeta.label)}</span>
        </div>
        <p>${esc(v.registration_notes || t.sandbox_access || "")}</p>
        <div class="side-panel-actions" style="margin:6px 0 0;">
          ${
            regUrl
              ? `<a href="${esc(regUrl)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Register / Sign Up &nearr;</a>`
              : `<span class="ef-pill ef-pill-crimson">No public developer signup</span>`
          }
          <a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Developer docs &nearr;</a>
        </div>
      </div>

      <div class="side-section">
        <div class="side-section-head">
          <h4>API Pricing (&sect; 170.404 &amp; Partner)</h4>
          <span class="ef-pill ef-pill-${prMeta.tone}">${esc(prMeta.label)}</span>
        </div>
        <table class="pricing-mini-table">
          <thead>
            <tr>
              <th>Track</th>
              <th>Developer Fee</th>
              <th>Provider / Practice Fee</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Certified FHIR Read</strong></td>
              <td>${esc(cRead.developer_fee || "—")}</td>
              <td>${esc(cRead.provider_fee || "—")}</td>
            </tr>
            <tr>
              <td><strong>Write &amp; Partner APIs</strong></td>
              <td>${esc(wPart.developer_fee || "—")}</td>
              <td>${esc(wPart.provider_fee || "—")}</td>
            </tr>
          </tbody>
        </table>
        <div style="margin-top:6px;display:flex;gap:10px;flex-wrap:wrap;font-size:11px;">
          ${cRead.source_url ? `<a href="${esc(cRead.source_url)}" target="_blank" rel="noopener">Certified fee source &nearr;</a>` : ""}
          ${wPart.source_url && wPart.source_url !== cRead.source_url ? `<a href="${esc(wPart.source_url)}" target="_blank" rel="noopener">Partner fee source &nearr;</a>` : ""}
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="commercial_terms" data-corr-type="API / FHIR / Commercial Fee Update">Suggest edit</button>
        </div>
      </div>
    `;
  }

  function renderMcpAiBlock(v, compact = false) {
    const ma = v.mcp_and_ai || {};
    const bm = BYOM_META[ma.byom_posture] || BYOM_META.partner_gated_3p_ai;
    const wrappers = ma.third_party_mcp_wrappers || [];
    const nativeAi = ma.native_ai_products || [];
    const cites = ma.citations || [];

    return `
      <div class="side-section">
        <div class="side-section-head">
          <h4>MCP &amp; AI Model Posture (BYOM vs. Internal)</h4>
          <div style="display:flex;gap:4px;flex-wrap:wrap;">
            ${mcpShortBadge(ma)}
            <span class="ef-pill ef-pill-${bm.tone}">${esc(bm.short)}</span>
          </div>
        </div>
        <p>${esc(ma.mcp_summary || "No official MCP server announced.")}</p>
        ${
          ma.mcp_url
            ? `<p style="margin-top:4px;"><strong>Official MCP URL:</strong> <a href="${esc(ma.mcp_url)}" target="_blank" rel="noopener" class="mono" style="word-break:break-all;">${esc(ma.mcp_url)} &nearr;</a></p>`
            : ""
        }
        <p style="margin-top:5px;"><strong>BYOM Posture (${esc(bm.label)}):</strong> ${esc(ma.byom_summary || "")}</p>
        ${
          !compact && nativeAi.length
            ? `<p style="margin-top:5px;"><strong>Native AI:</strong> ${esc(nativeAi.slice(0, 4).join(" · "))}</p>`
            : ""
        }
        ${
          wrappers.length
            ? `<p style="margin-top:5px;"><strong>3rd-Party MCP Wrappers (${wrappers.length}, not vendor-official):</strong> ${esc(wrappers.slice(0, 3).join("; "))}${wrappers.length > 3 ? ` (+${wrappers.length - 3} more)` : ""}</p>`
            : ""
        }
        ${
          !compact && cites.length
            ? `<div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;font-size:11px;">
                ${cites
                  .slice(0, 3)
                  .map((c) => `<a href="${esc(c.url)}" target="_blank" rel="noopener" title="${esc(c.title)}">${esc(c.date || "")} ${esc((c.title || "Source").slice(0, 34))}${c.title && c.title.length > 34 ? "…" : ""} &nearr;</a>`)
                  .join("")}
              </div>`
            : ""
        }
      </div>
    `;
  }

  function renderPublicClaimsBlock(v) {
    const claims = v.public_claims || [];
    if (!claims.length) return "";
    const catLabel = { ecosystem: "Ecosystem", fhir_api: "FHIR / API", ai_mcp: "AI / MCP" };
    return `
      <div class="side-section">
        <div class="side-section-head">
          <h4>Public Claims vs. Empirical Verification (${claims.length})</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="general_vendor" data-corr-type="Incorrect / Outdated Information">Suggest edit</button>
        </div>
        ${claims
          .map(
            (clm) => `
          <div class="claim-card">
            <div class="claim-card-head">
              <span class="ef-pill ef-pill-slate">${esc(catLabel[clm.category] || clm.category)}</span>
              <a href="${esc(clm.source_url)}" target="_blank" rel="noopener" class="mono" style="font-size:10.5px;">${esc(clm.source_date)} &middot; ${esc((clm.source_title || "Source").slice(0, 38))}${clm.source_title && clm.source_title.length > 38 ? "…" : ""} &nearr;</a>
            </div>
            <div><strong>Claim:</strong> ${esc(clm.claim_summary)}</div>
            <div class="claim-verify-note"><strong>Verified:</strong> ${esc(clm.empirical_verification_note)}</div>
          </div>`
          )
          .join("")}
      </div>
    `;
  }

  function renderVendorDrawer() {
    const drawer = document.getElementById("vendor-detail-drawer");
    if (!drawer) return;
    const v = state.data.vendors.find((x) => x.vendor_id === state.selectedVendorId) || state.data.vendors[0];
    if (!v) return;
    const m = v.metrics;
    const a = v.api_capabilities;
    const ma = v.mcp_and_ai || {};
    const ef = v.equal_footing || {};
    const pr = v.pricing || {};
    const pMeta = v.proprietary_spec_meta || {};
    const covStatus = v.coverage.coverage_status;
    const isGated = covStatus === "gated_unavailable";
    const isPartial = covStatus === "partial_gated";
    const grp = VENDOR_SEGMENT_GROUP[v.vendor_id] || "ambulatory";
    const grpLabel = SEGMENT_LABELS[grp] || grp;
    const postAcuteExempt = new Set(["matrixcare", "wellsky", "homecare_homebase", "simplepractice"]);
    const isExempt = postAcuteExempt.has(v.vendor_id) && !a.chpl_active_g10_count;
    const dup = m.duplicate_tiles || 0;
    const inflPct = m.inflation_pct || 0;
    const infl = m.inflation || {};
    const tb = infl.t0_breakdown || {};
    const lc = infl.legacy_carryover || null;
    const cmap = categoryNameMap();

    const caps = getVendorCapabilities(v);
    const propRoutes = getVendorRouteCount(v.vendor_id);
    const unitLbl = pMeta.route_unit_label || "routes";
    const vApps = state.vendorAppsMap[v.vendor_id] || { apps: [], totalExplorerCount: 0 };
    const featuredApps = vApps.apps.slice(0, 4);

    // 4-tile numeric snapshot
    const fhirR = a.fhir_read_resource_count || 0;
    const fhirW = a.fhir_write_resource_count || 0;
    const fhirMode = isExempt
      ? "Exempt"
      : a.is_fhir_engine_facade
      ? "Read-only · W disabled"
      : fhirW > 0
      ? (a.fhir_write_access_tier === "public_self_serve" ? "Public W" : "Partner W")
      : a.fhir_total_resources
      ? "Read-only"
      : "No public FHIR";

    const wfPub = ef.workflows_public_rw_count || 0;
    const wfPart = ef.workflows_partner_rw_count || 0;
    const wfTot = wfPub + wfPart;

    const regMeta = REG_MECH_META[v.registration_mechanism] || REG_MECH_META.partner_application_gate;
    const prMeta = PRICE_TRANSP_META[pr.pricing_transparency] || PRICE_TRANSP_META.opaque_nda_quote;
    const feeSnap = extractFeeSnippet(v) || prMeta.short;

    const mcpCls = ma.mcp_classification || "none";
    const bm = BYOM_META[ma.byom_posture] || BYOM_META.partner_gated_3p_ai;
    const mcpSnap =
      mcpCls === "runtime_data_mcp"
        ? `MCP ${ma.mcp_stage === "ga" ? "GA" : ma.mcp_stage === "pilot_beta" ? "Pilot" : "2027"}`
        : mcpCls === "outbound_mcp_client"
        ? "MCP Client"
        : mcpCls === "docs_mcp_only"
        ? "Docs MCP"
        : "No MCP";

    // Inflation rows for provenance accordion
    const inflRows = [];
    if (tb.network_nodes > 0) {
      inflRows.push(`<li><span>Network / lab / payer / HIE nodes (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.network_nodes)}</strong></li>`);
    }
    if (dup > 0) inflRows.push(`<li><span>Multi-SKU / duplicate tiles</span><strong class="mono">+${fmt(dup)}</strong></li>`);
    if (tb.test_sandbox_junk > 0) inflRows.push(`<li><span>Dev / staging / test listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.test_sandbox_junk)}</strong></li>`);
    if (tb.first_party > 0) inflRows.push(`<li><span>First-party / affiliate self-listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.first_party)}</strong></li>`);
    if (tb.services_supply_hardware > 0) inflRows.push(`<li><span>Services / supply / hardware (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.services_supply_hardware)}</strong></li>`);
    if ((m.liveness.dead || 0) > 0) inflRows.push(`<li><span>Dead / unreachable external URLs</span><strong class="mono">${fmt(m.liveness.dead)}</strong></li>`);

    const uptime =
      a.lantern_total_endpoints > 0
        ? ((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1) + "%"
        : "—";
    const writeRes = a.fhir_write_resources || [];
    const writeTags = writeRes.slice(0, 14).map((r) => `<span class="res-tag">${esc(r)}</span>`).join("");
    const moreWrite = writeRes.length > 14 ? `<span class="res-tag">+${writeRes.length - 14} more</span>` : "";

    drawer.innerHTML = `
      <div class="dossier-sticky-head">
        <div class="dossier-head-top">
          <div>
            <h3 class="side-panel-title">${esc(v.display_name)}</h3>
            <div class="dossier-subtitle">${esc(grpLabel)} &middot; ${esc(v.marketplace_name)}</div>
          </div>
          <button type="button" id="drawer-close-btn" class="modal-close" aria-label="Close EHR dossier">
            <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        </div>
        <div class="dossier-head-actions">
          <a href="${esc(v.developer_portal_url || v.portal_url)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Developer Portal &nearr;</a>
          <a href="${esc(v.portal_url)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Marketplace &nearr;</a>
          <button type="button" class="inline-flag-btn" id="drawer-correct-btn">Correct the record</button>
        </div>
        <p class="dossier-summary-copy">${esc(generateVendorSummary(v))}</p>
      </div>

      <div class="dossier-snapshot-grid" aria-label="4-tile numeric snapshot">
        <div class="dossier-snapshot-tile">
          <div class="dossier-snapshot-label">FHIR R/W</div>
          <div class="dossier-snapshot-val">${a.fhir_total_resources || fhirW ? `${fmt(fhirR)} / ${fmt(fhirW)}` : "—"}</div>
          <div class="dossier-snapshot-sub">${esc(fhirMode)}</div>
        </div>
        <div class="dossier-snapshot-tile">
          <div class="dossier-snapshot-label">Workflows</div>
          <div class="dossier-snapshot-val">${wfTot}/12</div>
          <div class="dossier-snapshot-sub">${wfPub} pub &middot; ${wfPart} part</div>
        </div>
        <div class="dossier-snapshot-tile">
          <div class="dossier-snapshot-label">Signup &amp; Fees</div>
          <div class="dossier-snapshot-val">${esc(regMeta.short)}</div>
          <div class="dossier-snapshot-sub">${esc(feeSnap)}</div>
        </div>
        <div class="dossier-snapshot-tile">
          <div class="dossier-snapshot-label">MCP / BYOM</div>
          <div class="dossier-snapshot-val">${esc(mcpSnap)}</div>
          <div class="dossier-snapshot-sub">${esc(bm.short)}</div>
        </div>
      </div>

      <div class="dossier-block">
        <div class="dossier-block-head">
          <h4>Capability Strip</h4>
          <button type="button" class="dossier-inline-link" id="dossier-inspect-routes-inline">${propRoutes > 0 ? `${fmt(propRoutes)} ${esc(unitLbl)}` : "Routes"} &rarr;</button>
        </div>
        <div class="dossier-cap-strip">
          <div class="dossier-cap-cell" title="Clinical Docs: ${esc(caps.clin.route)}">
            <span class="dossier-cap-label">Clinical Docs</span>
            ${renderCapPill(caps.clin, false)}
          </div>
          <div class="dossier-cap-cell" title="Scheduling: ${esc(caps.sched.route)}">
            <span class="dossier-cap-label">Scheduling</span>
            ${renderCapPill(caps.sched, false)}
          </div>
          <div class="dossier-cap-cell" title="Billing / RCM: ${esc(caps.bill.route)}">
            <span class="dossier-cap-label">Billing / RCM</span>
            ${renderCapPill(caps.bill, false)}
          </div>
          <div class="dossier-cap-cell" title="SMART Launch: ${esc(caps.smart.route)}">
            <span class="dossier-cap-label">SMART Launch</span>
            ${renderCapPill(caps.smart, false)}
          </div>
          <div class="dossier-cap-cell" title="Bulk FHIR: ${esc(caps.bulk.route)}">
            <span class="dossier-cap-label">Bulk FHIR</span>
            ${renderCapPill(caps.bulk, false)}
          </div>
          <div class="dossier-cap-cell" title="Public Webhooks: ${esc(caps.hook.route)}">
            <span class="dossier-cap-label">Public Webhooks</span>
            ${renderCapPill(caps.hook, false)}
          </div>
        </div>
      </div>

      <div class="dossier-block">
        <div class="dossier-block-head">
          <h4>Featured Apps on ${esc(shortVendorLabel(v.display_name))}</h4>
          <span class="mono hint-text">${isGated ? "Gated" : isPartial && (m.verified_api_live_apps || 0) === 0 ? `${fmt(m.tiers.U || 0)} U` : `${fmt(m.verified_api_live_apps || 0)} verified`}</span>
        </div>
        ${
          isGated
            ? `<div class="dossier-blindspot-box"><strong>Marketplace Blind Spot:</strong> ${esc(v.coverage.gate_notes)}</div>`
            : featuredApps.length > 0
            ? `<div class="dossier-apps-list">
                ${featuredApps
                  .map(
                    (entry) => `
                  <button type="button" class="dossier-app-row" data-dossier-app-id="${esc(entry.id)}">
                    <div class="dossier-app-info">
                      <div class="dossier-app-name">${esc(entry.name)}</div>
                      <div class="dossier-app-domain">${esc(cmap[entry.cat] || entry.cat)}</div>
                    </div>
                    <div class="dossier-app-right">
                      ${entry.ec >= 2 ? `<span class="mono dossier-app-reach">${entry.ec} EHRs</span>` : ""}
                      <span class="tier-pill ${esc(entry.tier)}">${esc(entry.tier)}</span>
                    </div>
                  </button>`
                  )
                  .join("")}
              </div>`
            : `<div class="dossier-blindspot-box">No public software listings observable for ${esc(v.display_name)}.</div>`
        }
      </div>

      <div class="dossier-cta-wrap">
        ${
          !isGated && vApps.totalExplorerCount > 0
            ? `<button type="button" class="primary-cta-btn" id="drawer-explore-btn">Browse all ${fmt(vApps.totalExplorerCount)} ${esc(shortVendorLabel(v.display_name))} apps &rarr;</button>`
            : propRoutes > 0
            ? `<button type="button" class="primary-cta-btn" id="drawer-routes-cta-btn">Inspect ${fmt(propRoutes)} ${esc(shortVendorLabel(v.display_name))} ${esc(unitLbl)} &rarr;</button>`
            : `<a href="${esc(v.developer_registration_url || v.developer_portal_url)}" target="_blank" rel="noopener" class="primary-cta-btn">Open ${esc(shortVendorLabel(v.display_name))} Developer Portal &nearr;</a>`
        }
      </div>

      <!-- COLLAPSED ACCORDIONS FOR HEAVY REFERENCE PROSE -->
      <details class="drawer-accordion">
        <summary>MCP &amp; AI Posture</summary>
        <div class="drawer-accordion-body">
          ${renderMcpAiBlock(v, false)}
        </div>
      </details>

      <details class="drawer-accordion">
        <summary>Fee Schedule &amp; &sect;170.404 Details</summary>
        <div class="drawer-accordion-body">
          ${renderRegistrationPricingBlock(v)}
          <p><strong>Proprietary &amp; partner APIs:</strong> ${esc(v.proprietary_api_summary)}</p>
          <p><a href="${esc(v.section_170_404_url)}" target="_blank" rel="noopener">&sect; 170.404 official disclosure &nearr;</a></p>
        </div>
      </details>

      <details class="drawer-accordion">
        <summary>Public Claims vs. Evidence</summary>
        <div class="drawer-accordion-body">
          ${renderPublicClaimsBlock(v) || `<p class="hint-text">No public claims recorded for ${esc(v.display_name)}.</p>`}
          ${
            !isGated
              ? `<div class="side-section" style="margin-top:8px;">
                  <div class="side-section-head">
                    <h4>Inflation &amp; Overcounting Audit</h4>
                    <span class="inflation-summary-pill mono">${inflPct > 0 ? `&minus;${inflPct.toFixed(1)}% vs. raw` : "0.0% inflation"}</span>
                  </div>
                  <p class="inflation-summary-row"><span><strong>Headline &rarr; Unique Live:</strong> <span class="mono">${fmt(m.raw_count)} &rarr; ${fmt(m.adjusted_live_apps)}</span></span></p>
                  ${inflRows.length > 0 ? `<ul class="inflation-list">${inflRows.join("")}</ul>` : `<p class="hint-text">No T0 noise, duplicate tiles, or dead URLs detected.</p>`}
                  ${lc ? `<div class="carryover-alert"><strong>Legacy Spinoff Carryover:</strong> ${esc(lc.note)}</div>` : ""}
                </div>`
              : ""
          }
          <p style="margin-top:8px;"><strong>Blind-spot &amp; gate disclosures:</strong> ${esc(v.coverage.gate_notes)}</p>
        </div>
      </details>

      <details class="drawer-accordion">
        <summary>CHPL IDs &amp; Technical Provenance</summary>
        <div class="drawer-accordion-body">
          ${v.product_scope_note ? `<p><strong>Product scope &amp; CHPL:</strong> ${esc(v.product_scope_note)}</p>` : ""}
          <p><strong>CHPL &sect;g(10) active:</strong> ${isExempt ? "Exempt" : fmt(a.chpl_active_g10_count)} &middot; <strong>Lantern/SBUL:</strong> ${fmt(a.lantern_total_endpoints)} (${uptime})</p>
          ${
            a.fhir_facade_note
              ? `<p><strong>Facade note:</strong> ${esc(a.fhir_facade_note)}</p>`
              : ""
          }
          ${
            writeTags
              ? `<div style="margin:6px 0;"><strong>Verified FHIR R4 writes (${fmt(writeRes.length)}):</strong><div class="api-res-list" style="margin-top:4px;">${writeTags}${moreWrite}</div></div>`
              : ""
          }
          <p><strong>Capture method:</strong> <code>${esc(v.coverage.capture_method)}</code> (${fmt(v.coverage.unique_retrieved_count)} retrieved / ${fmt(v.coverage.portal_reported_total)} reported)</p>
          <p><strong>Audited UTC:</strong> <span class="mono">${esc(v.coverage.audited_at)}</span></p>
          <p><strong>Live FHIR probed:</strong> <span class="mono">${esc(a.probed_fhir_base_url || "—")}</span></p>
          <p><strong>URL liveness:</strong> Live ${fmt(m.liveness.live)} &middot; Dead ${fmt(m.liveness.dead)} &middot; No public URL ${fmt(m.liveness.no_url)}</p>
          <p>
            <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="portal_links" data-corr-type="Missing or Broken Link">Spot a broken or missing link? Suggest update &rarr;</button>
          </p>
        </div>
      </details>
    `;

    const closeBtn = document.getElementById("drawer-close-btn");
    if (closeBtn) closeBtn.onclick = closeVendorDrawer;

    drawer.querySelectorAll("[data-dossier-app-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const app = state.data.canonical_apps.find((x) => x.id === btn.dataset.dossierAppId);
        if (app) openAppModal(app);
      });
    });

    const exploreBtn = document.getElementById("drawer-explore-btn");
    if (exploreBtn) exploreBtn.onclick = () => openVendorInAppExplorer(v.vendor_id);

    const routesInlineBtn = document.getElementById("dossier-inspect-routes-inline");
    if (routesInlineBtn) routesInlineBtn.onclick = () => openVendorInRouteBrowser(v.vendor_id, "", propRoutes > 0 ? "proprietary" : "fhir");

    const routesCtaBtn = document.getElementById("drawer-routes-cta-btn");
    if (routesCtaBtn) routesCtaBtn.onclick = () => openVendorInRouteBrowser(v.vendor_id, "", "proprietary");

    const corrBtn = document.getElementById("drawer-correct-btn");
    if (corrBtn) {
      corrBtn.onclick = () =>
        openCorrectionModal({
          vendorId: v.vendor_id,
          element: "general_vendor",
        });
    }
    drawer.querySelectorAll("[data-corr-el]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openCorrectionModal({
          vendorId: btn.dataset.corrVendor || v.vendor_id,
          element: btn.dataset.corrEl || "general_vendor",
          issueType: btn.dataset.corrType || "Incorrect / Outdated Information",
        });
      });
    });
  }

  // ---------------- VIEW 2: UNIFIED CATEGORY HEATMAP + INLINE DRILL-DOWN ----------------

  function getHeatmapCellObservations(vendorId, catId, metric) {
    if (metric === "raw") {
      return state.allObservations
        .filter((item) => item.obs.v === vendorId && item.obs.c === catId)
        .map((item) => ({ ...item, dupTiles: 0 }));
    }
    // Mirror exact SQL dedup_sw logic: 1 unique canonical app per EHR using highest tier (tie-broken by app_name ASC)
    const byCanon = new Map();
    for (const item of state.allObservations) {
      const o = item.obs;
      if (o.v !== vendorId || o.svc) continue;
      let grp = byCanon.get(item.app.id);
      if (!grp) {
        grp = { app: item.app, items: [], isLive: false };
        byCanon.set(item.app.id, grp);
      }
      grp.items.push(item);
      if (!DEAD_STATUSES.has(o.liv)) grp.isLive = true;
    }

    const out = [];
    for (const grp of byCanon.values()) {
      if (!grp.isLive) continue;
      grp.items.sort((a, b) => {
        const ra = TIER_RANK[a.obs.t] || 0;
        const rb = TIER_RANK[b.obs.t] || 0;
        if (rb !== ra) return rb - ra;
        const an = a.obs.n || "";
        const bn = b.obs.n || "";
        return an < bn ? -1 : an > bn ? 1 : 0;
      });
      const best = grp.items[0];
      if (best.obs.c !== catId) continue;
      if (metric === "verified_api" && !VERIFIED_TIERS.has(best.obs.t)) continue;
      out.push({ app: grp.app, obs: best.obs, dupTiles: grp.items.length - 1 });
    }
    return out;
  }

  function renderHeatmap() {
    const allVendors = state.data.vendors;
    const metric = state.heatmapMetric;
    const metricField =
      metric === "raw"
        ? "raw_count"
        : metric === "adjusted_live"
        ? "adjusted_live_apps"
        : "verified_api_live_apps";
    const vendors = [...getVisibleVendors()].sort((a, b) => {
      const aGated = a.coverage.coverage_status === "gated_unavailable";
      const bGated = b.coverage.coverage_status === "gated_unavailable";
      if (aGated !== bGated) return aGated ? 1 : -1;
      const diff = (b.metrics[metricField] || 0) - (a.metrics[metricField] || 0);
      if (diff !== 0) return diff;
      return a.display_name.localeCompare(b.display_name);
    });
    const isComparing = state.compare.active && state.compare.selected.length > 0;
    const hm = state.data.heatmap;
    const sel = state.heatmapSelection;

    let maxVal = 1;
    for (const cat of state.data.taxonomy) {
      if (cat.id === "services_consulting_other" && metric !== "raw") continue;
      for (const v of allVendors) {
        const val = ((hm[cat.id] || {})[v.vendor_id] || {})[metric] || 0;
        if (val > maxVal) maxVal = val;
      }
    }

    const headerCells = vendors
      .map((v, idx) => renderVendorColHeader(v, idx + 1, "hm-vcol"))
      .join("");

    const dark = isDarkTheme();
    const rowsHtml = state.data.taxonomy
      .map((cat) => {
        const rowSum = vendors.reduce((acc, v) => acc + (((hm[cat.id] || {})[v.vendor_id] || {})[metric] || 0), 0);
        if (isComparing && state.compare.hideEmptyRows && rowSum === 0) return "";
        const rowCells = vendors
          .map((v) => {
            if (v.coverage.coverage_status === "gated_unavailable") {
              return `<td class="hm-cell hm-gated" title="${esc(v.display_name)}: ${esc(v.coverage.gate_notes)}">Gated</td>`;
            }
            const val = ((hm[cat.id] || {})[v.vendor_id] || {})[metric] || 0;
            const intensity = val === 0 ? 0 : Math.min(1, Math.log1p(val) / Math.log1p(maxVal));
            const bg =
              val === 0
                ? dark
                  ? "#1A1C21"
                  : "#F5F2EB"
                : dark
                ? `rgba(43, 182, 188, ${(0.15 + intensity * 0.72).toFixed(2)})`
                : `rgba(13, 92, 99, ${(0.08 + intensity * 0.78).toFixed(2)})`;
            const fg = dark
              ? val === 0
                ? "#65635E"
                : intensity > 0.6
                ? "#0D1113"
                : "#F2EFE9"
              : intensity > 0.52
              ? "#FFFFFF"
              : "#1A1916";
            const isSel = sel && sel.vendorId === v.vendor_id && sel.catId === cat.id;
            return `<td class="hm-cell${isSel ? " hm-selected" : ""}" data-vendor="${esc(v.vendor_id)}" data-cat="${esc(cat.id)}" style="background:${bg};color:${fg}" title="${esc(v.display_name)} · ${esc(cat.label)}: ${val} (${metricLabel(metric)}) — Click to inspect listings">${val}</td>`;
          })
          .join("");
        return `
          <tr>
            <td title="${esc(cat.description)}">
              <div class="hm-cat-name"><span>${esc(cat.label)}</span><span class="hm-info-dot" aria-hidden="true"><svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></span></div>
            </td>
            ${rowCells}
            <td class="num"><strong>${fmt(rowSum)}</strong></td>
          </tr>`;
      })
      .join("");

    const tbl = document.getElementById("heatmap-table");
    tbl.classList.toggle("is-comparing", isComparing);
    tbl.innerHTML = `
      <thead>
        <tr>
          <th data-col-idx="0">Standardized Functional Domain</th>
          ${headerCells}
          <th class="num" data-col-idx="${vendors.length + 1}">${isComparing ? "Selected Total" : "Cohort Total"}</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    `;

    bindHeaderPinButtons(tbl);
    attachCrosshairHover(tbl);

    tbl.querySelectorAll(".hm-cell[data-vendor]").forEach((cell) => {
      cell.addEventListener("click", () => {
        state.heatmapSelection = {
          vendorId: cell.dataset.vendor,
          catId: cell.dataset.cat,
          search: "",
          page: 1,
          pageSize: 25,
        };
        renderHeatmap();
        const panel = document.getElementById("heatmap-drilldown");
        if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

    renderHeatmapDrilldown();
    syncAllGridScrollbars();
  }

  function renderHeatmapDrilldown() {
    const panel = document.getElementById("heatmap-drilldown");
    if (!panel) return;
    const sel = state.heatmapSelection;
    if (!sel) {
      panel.hidden = true;
      return;
    }

    const vmap = vendorNameMap();
    const cmap = categoryNameMap();
    const catObj = state.data.taxonomy.find((c) => c.id === sel.catId);
    const metric = state.heatmapMetric;
    const allMatching = getHeatmapCellObservations(sel.vendorId, sel.catId, metric);
    const q = (sel.search || "").trim().toLowerCase();
    const filtered = q
      ? allMatching.filter((item) => {
          const hay = `${item.obs.n} ${item.app.name} ${item.app.dom || ""} ${item.obs.ev || ""}`.toLowerCase();
          return hay.includes(q);
        })
      : allMatching;

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / sel.pageSize));
    if (sel.page > totalPages) sel.page = totalPages;
    const start = (sel.page - 1) * sel.pageSize;
    const slice = filtered.slice(start, start + sel.pageSize);

    panel.hidden = false;
    panel.innerHTML = `
      <div class="drilldown-header">
        <div>
          <div class="drilldown-title-row">
            <h3>${esc(vmap[sel.vendorId] || sel.vendorId)} &middot; ${esc(cmap[sel.catId] || sel.catId)}</h3>
            <span class="badge badge-complete mono">${fmt(allMatching.length)} exact ${metric === "raw" ? "listings" : "unique apps"}</span>
            <span class="badge badge-neutral">${esc(metricLabel(metric))}</span>
          </div>
          <div class="hint-text" style="margin-top:4px;">
            ${catObj ? `${esc(catObj.description)} &mdash; ` : ""}Select any row to open its full audit provenance modal
          </div>
        </div>
        <div class="controls-inline">
          <input type="search" id="hm-dd-search" class="text-input" style="min-width:200px;height:32px;" placeholder="Filter ${fmt(allMatching.length)} entries" value="${esc(sel.search)}" />
          <button type="button" id="hm-dd-close" class="ghost-btn btn-sm">Close</button>
        </div>
      </div>

      ${
        total === 0
          ? `<div class="hint-text" style="padding:18px 0;text-align:center;">No entries match this coordinate under <strong>${esc(metricLabel(metric))}</strong>${q ? ` and search "${esc(q)}"` : ""}. Try switching to <em>Unique Live SW</em> or <em>Raw Listings</em> above.</div>`
          : `
      <div class="table-wrap">
        <table class="data-table drilldown-table">
          <thead>
            <tr>
              <th>Marketplace Listing</th>
              <th>Primary Domain</th>
              <th>Depth</th>
              <th>Depth Evidence</th>
              <th>Link Status</th>
              <th>Links</th>
            </tr>
          </thead>
          <tbody id="hm-dd-tbody">
            ${slice
              .map(
                (item) => `
              <tr data-cid="${esc(item.app.id)}">
                <td>
                  <strong>${esc(item.obs.n)}</strong>
                  ${item.dupTiles > 0 ? `<span class="dup-pill" title="This vendor/app has ${item.dupTiles + 1} tiles on this EHR (collapsed to 1 unique app)">+${item.dupTiles} dup ${item.dupTiles === 1 ? "tile" : "tiles"}</span>` : ""}
                  ${item.app.ec >= 2 ? `<span class="ehr-chip" style="margin-left:6px;">${item.app.ec} EHRs</span>` : ""}
                </td>
                <td class="mono">${renderDomainHtml(item.app)}</td>
                <td><span class="tier-pill ${esc(item.obs.t)}">${esc(item.obs.t)}</span></td>
                <td style="max-width:340px;font-size:12px;color:var(--ink-secondary);">${esc(item.obs.ev)}</td>
                <td>${livenessBadge(item.obs.liv)}</td>
                <td style="white-space:nowrap;font-size:12px;">
                  ${item.obs.lu ? `<a href="${esc(item.obs.lu)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Listing &nearr;</a>` : ""}
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
      <div class="pagination-bar">
        <div class="mono">Showing ${start + 1}&ndash;${Math.min(total, start + sel.pageSize)} of ${fmt(total)} matching listings</div>
        <div class="controls-inline">
          <button type="button" class="ghost-btn" id="hm-dd-prev" ${sel.page <= 1 ? "disabled" : ""}>&larr; Prev</button>
          <span class="mono">Page ${sel.page} / ${totalPages}</span>
          <button type="button" class="ghost-btn" id="hm-dd-next" ${sel.page >= totalPages ? "disabled" : ""}>Next &rarr;</button>
        </div>
      </div>`
      }
    `;

    const searchInput = document.getElementById("hm-dd-search");
    if (searchInput) {
      searchInput.addEventListener("input", (e) => {
        state.heatmapSelection.search = e.target.value;
        state.heatmapSelection.page = 1;
        renderHeatmapDrilldown();
        const fresh = document.getElementById("hm-dd-search");
        if (fresh) {
          fresh.focus();
          fresh.setSelectionRange(fresh.value.length, fresh.value.length);
        }
      });
    }

    const closeBtn = document.getElementById("hm-dd-close");
    if (closeBtn) {
      closeBtn.onclick = () => {
        state.heatmapSelection = null;
        renderHeatmap();
      };
    }

    const prevBtn = document.getElementById("hm-dd-prev");
    if (prevBtn) {
      prevBtn.onclick = () => {
        if (state.heatmapSelection.page > 1) {
          state.heatmapSelection.page -= 1;
          renderHeatmapDrilldown();
        }
      };
    }

    const nextBtn = document.getElementById("hm-dd-next");
    if (nextBtn) {
      nextBtn.onclick = () => {
        if (state.heatmapSelection.page < totalPages) {
          state.heatmapSelection.page += 1;
          renderHeatmapDrilldown();
        }
      };
    }

    panel.querySelectorAll("#hm-dd-tbody tr").forEach((tr) => {
      tr.addEventListener("click", () => {
        const app = state.data.canonical_apps.find((a) => a.id === tr.dataset.cid);
        if (app) openAppModal(app);
      });
    });
  }

  // ---------------- VIEW 3: OVERLAP & CANONICAL EXPLORER ----------------
  function renderOverlapMatrix() {
    const allVendors = state.data.vendors;
    const mat = state.data.overlap_matrix;
    const vendors = [...getVisibleVendors()].sort((a, b) => {
      const aGated = a.coverage.coverage_status === "gated_unavailable";
      const bGated = b.coverage.coverage_status === "gated_unavailable";
      if (aGated !== bGated) return aGated ? 1 : -1;
      const aDiag = ((mat[a.vendor_id] || {})[a.vendor_id]) || 0;
      const bDiag = ((mat[b.vendor_id] || {})[b.vendor_id]) || 0;
      if (bDiag !== aDiag) return bDiag - aDiag;
      const diff = (b.metrics.verified_api_live_apps || 0) - (a.metrics.verified_api_live_apps || 0);
      if (diff !== 0) return diff;
      return a.display_name.localeCompare(b.display_name);
    });
    const isComparing = state.compare.active && state.compare.selected.length > 0;
    const dark = isDarkTheme();
    const osel = state.overlapSelection;

    let maxOff = 1;
    for (const a of allVendors) {
      for (const b of allVendors) {
        if (a.vendor_id !== b.vendor_id) {
          const val = ((mat[a.vendor_id] || {})[b.vendor_id]) || 0;
          if (val > maxOff) maxOff = val;
        }
      }
    }

    const head = `<tr><th data-col-idx="0">EHR</th>${vendors.map((v, idx) => renderVendorColHeader(v, idx + 1)).join("")}</tr>`;
    const body = vendors
      .map((a) => {
        const aGated = a.coverage.coverage_status === "gated_unavailable";
        const cells = vendors
          .map((b) => {
            const bGated = b.coverage.coverage_status === "gated_unavailable";
            if (aGated || bGated) {
              return `<td class="hint-text" title="Unobservable due to marketplace gate">—</td>`;
            }
            const val = ((mat[a.vendor_id] || {})[b.vendor_id]) || 0;
            const isSel =
              osel &&
              ((osel.va === a.vendor_id && osel.vb === b.vendor_id) ||
                (osel.va === b.vendor_id && osel.vb === a.vendor_id));
            if (a.vendor_id === b.vendor_id) {
              return `<td class="overlap-diag mono${isSel ? " overlap-selected" : ""}" data-va="${esc(a.vendor_id)}" data-vb="${esc(b.vendor_id)}" title="${esc(a.display_name)}: ${val} unique canonical software entities — Click to filter below">${fmt(val)}</td>`;
            }
            const alpha = val === 0 ? 0 : (0.08 + (val / maxOff) * 0.68).toFixed(2);
            const bg =
              val === 0
                ? "transparent"
                : dark
                ? `rgba(43, 182, 188, ${alpha})`
                : `rgba(13, 92, 99, ${alpha})`;
            const fg = dark
              ? val === 0
                ? "#65635E"
                : val / maxOff > 0.6
                ? "#0D1113"
                : "#F2EFE9"
              : val / maxOff > 0.56
              ? "#FFFFFF"
              : "#1A1916";
            return `<td class="overlap-pair${isSel ? " overlap-selected" : ""}" data-va="${esc(a.vendor_id)}" data-vb="${esc(b.vendor_id)}" style="background:${bg};color:${fg}" title="${esc(a.display_name)} ∩ ${esc(b.display_name)}: ${val} shared apps — Click to filter directory">${val}</td>`;
          })
          .join("");
        return `<tr><td>${esc(a.display_name)}</td>${cells}</tr>`;
      })
      .join("");

    const tbl = document.getElementById("overlap-table");
    tbl.classList.toggle("is-comparing", isComparing);
    tbl.innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;

    bindHeaderPinButtons(tbl);
    attachCrosshairHover(tbl);
    syncAllGridScrollbars();

    tbl.querySelectorAll("td[data-va][data-vb]").forEach((td) => {
      td.addEventListener("click", () => {
        const va = td.dataset.va;
        const vb = td.dataset.vb;
        state.overlapSelection = { va, vb };
        state.explorer.search = "";
        state.explorer.category = "";
        state.explorer.tier = "";
        state.explorer.scope = "all";
        state.explorer.hideNoise = true;
        state.explorer.ehrs = va === vb ? [va] : [va, vb];
        state.explorer.ehrMatchMode = "all";
        state.explorer.ehrDrawerOpen = true;
        state.explorer.fromOverlap = true;
        state.explorer.page = 1;
        syncExplorerInputs();
        renderOverlapMatrix();
        renderExplorer();
        switchView("app-explorer");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  function populateExplorerSelects() {
    const csel = document.getElementById("filter-category");
    if (!csel) return;
    csel.innerHTML = '<option value="">All 14 categories</option>';
    for (const c of state.data.taxonomy) {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.label;
      csel.appendChild(opt);
    }
  }

  function syncExplorerInputs() {
    const f = state.explorer;
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };
    setVal("filter-search", f.search);
    setVal("filter-category", f.category);
    setVal("filter-scope", f.scope);
    setVal("filter-tier", f.tier);
    setVal("filter-sort", f.sort);
    const hn = document.getElementById("filter-hide-noise");
    if (hn) hn.checked = f.hideNoise;
    const mAll = document.getElementById("ehr-match-all");
    const mAny = document.getElementById("ehr-match-any");
    if (mAll) mAll.classList.toggle("active", f.ehrMatchMode === "all");
    if (mAny) mAny.classList.toggle("active", f.ehrMatchMode === "any");
  }

  function toggleExplorerEhr(vendorId) {
    const idx = state.explorer.ehrs.indexOf(vendorId);
    if (idx >= 0) {
      state.explorer.ehrs.splice(idx, 1);
    } else {
      state.explorer.ehrs.push(vendorId);
      state.explorer.ehrDrawerOpen = true;
    }
    state.explorer.fromOverlap = false;
    state.overlapSelection = null;
    state.explorer.page = 1;
    renderOverlapMatrix();
    renderExplorer();
  }

  function renderExplorerEhrTags() {
    const pillsWrap = document.getElementById("explorer-ehr-tag-pills");
    const tagsBar = document.getElementById("explorer-ehr-tags-bar");
    const toggleBtn = document.getElementById("ehr-filter-toggle-btn");
    const badge = document.getElementById("ehr-filter-badge");
    if (!pillsWrap) return;
    const f = state.explorer;
    const selectedSet = new Set(f.ehrs);

    const isOpen = Boolean(f.ehrDrawerOpen);
    if (tagsBar) tagsBar.hidden = !isOpen;
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", String(isOpen));
      toggleBtn.classList.toggle("is-active", isOpen || f.ehrs.length > 0);
    }
    if (badge) {
      badge.hidden = f.ehrs.length === 0;
      badge.textContent = String(f.ehrs.length);
    }

    // Count canonical apps per EHR under current non-EHR filters (respecting hideNoise)
    const ehrCounts = new Map();
    for (const v of state.data.vendors) ehrCounts.set(v.vendor_id, 0);
    for (const app of state.data.canonical_apps) {
      if (f.hideNoise && app.svc) continue;
      for (const vid of app.ehrs) {
        ehrCounts.set(vid, (ehrCounts.get(vid) || 0) + 1);
      }
    }

    const totalBase = state.data.canonical_apps.reduce((acc, a) => acc + (f.hideNoise && a.svc ? 0 : 1), 0);
    const allActive = f.ehrs.length === 0;
    let html = `<button type="button" class="ehr-tag-btn ${allActive ? "active" : ""}" data-ehr-tag="__all__">All EHRs <span class="ehr-tag-cnt">${fmt(totalBase)}</span></button>`;

    for (const v of state.data.vendors) {
      const cnt = ehrCounts.get(v.vendor_id) || 0;
      const isAct = selectedSet.has(v.vendor_id);
      html += `<button type="button" class="ehr-tag-btn ${isAct ? "active" : ""} ${cnt === 0 ? "is-zero" : ""}" data-ehr-tag="${esc(v.vendor_id)}" title="${esc(v.display_name)} (${fmt(cnt)} canonical apps)">${esc(shortVendorLabel(v.display_name))} <span class="ehr-tag-cnt">${fmt(cnt)}</span></button>`;
    }
    pillsWrap.innerHTML = html;

    pillsWrap.querySelectorAll(".ehr-tag-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const vid = btn.dataset.ehrTag;
        if (vid === "__all__") {
          state.explorer.ehrs = [];
          state.explorer.fromOverlap = false;
          state.overlapSelection = null;
          state.explorer.page = 1;
          renderOverlapMatrix();
          renderExplorer();
        } else {
          toggleExplorerEhr(vid);
        }
      });
    });

    const modeWrap = document.getElementById("ehr-tag-mode-wrap");
    const hint = document.getElementById("ehr-tag-hint");
    if (modeWrap) modeWrap.hidden = f.ehrs.length === 0;
    const mAll = document.getElementById("ehr-match-all");
    const mAny = document.getElementById("ehr-match-any");
    const segGroup = mAll ? mAll.closest(".segmented") : null;
    if (segGroup) segGroup.style.display = f.ehrs.length >= 2 ? "" : "none";
    const matchLbl = modeWrap ? modeWrap.querySelector(".hint-text") : null;
    if (matchLbl) matchLbl.style.display = f.ehrs.length >= 2 ? "" : "none";
    if (mAll) mAll.classList.toggle("active", f.ehrMatchMode === "all");
    if (mAny) mAny.classList.toggle("active", f.ehrMatchMode === "any");

    if (hint) {
      if (f.ehrs.length === 0) {
        hint.textContent = "Select one or more EHRs to filter";
      } else if (f.ehrs.length === 1) {
        const vmap = vendorNameMap();
        hint.textContent = `Showing apps on ${vmap[f.ehrs[0]] || f.ehrs[0]} — select another EHR to intersect`;
      } else {
        hint.textContent = f.ehrMatchMode === "all"
          ? `Showing apps listed on all ${f.ehrs.length} selected EHRs`
          : `Showing apps listed on any of the ${f.ehrs.length} selected EHRs`;
      }
    }
  }

  function getFilteredExplorerApps() {
    const f = state.explorer;
    const q = f.search.trim().toLowerCase();
    const vmap = vendorNameMap();

    const filtered = state.data.canonical_apps.filter((app) => {
      if (f.hideNoise && app.svc) return false;
      if (f.ehrs.length > 0) {
        if (f.ehrMatchMode === "any") {
          if (!f.ehrs.some((e) => app.ehrs.includes(e))) return false;
        } else {
          if (!f.ehrs.every((e) => app.ehrs.includes(e))) return false;
        }
      }
      if (f.category && app.cat !== f.category) return false;
      if (f.scope === "multi" && app.ec < 2) return false;
      if (f.scope === "five_plus" && app.ec < 5) return false;
      if (f.scope === "exclusive" && app.ec !== 1) return false;
      if (f.tier && app.tier !== f.tier) return false;
      if (q) {
        const ehrNames = app.ehrs.map((e) => vmap[e] || e).join(" ");
        const hay = `${app.name} ${app.dom || ""} ${app.obs.map((o) => o.n).join(" ")} ${ehrNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const cmap = categoryNameMap();
    const dir = f.sortDir || (f.sort === "name_asc" || f.sort === "category" ? "asc" : "desc");
    const mult = dir === "asc" ? 1 : -1;

    document.querySelectorAll("#explorer-table thead th.th-sortable[data-exp-sort]").forEach((th) => {
      const active = th.dataset.expSort === f.sort;
      th.setAttribute("aria-sort", active ? (dir === "asc" ? "ascending" : "descending") : "none");
    });

    const appStatusRank = (app) =>
      app.live ? 3 : app.obs.every((o) => o.liv === "no_url") ? 2 : 1;

    filtered.sort((a, b) => {
      let cmp = 0;
      if (f.sort === "name_asc") {
        cmp = a.name.localeCompare(b.name);
      } else if (f.sort === "category") {
        cmp = (cmap[a.cat] || a.cat).localeCompare(cmap[b.cat] || b.cat);
      } else if (f.sort === "tier_desc") {
        cmp = (TIER_RANK[a.tier] || 0) - (TIER_RANK[b.tier] || 0) || a.ec - b.ec;
      } else if (f.sort === "marketplaces") {
        const ma = a.ehrs.map((e) => vmap[e] || e).sort().join(", ");
        const mb = b.ehrs.map((e) => vmap[e] || e).sort().join(", ");
        cmp = ma.localeCompare(mb);
      } else if (f.sort === "status") {
        cmp = appStatusRank(a) - appStatusRank(b);
      } else {
        cmp = a.ec - b.ec || (TIER_RANK[a.tier] || 0) - (TIER_RANK[b.tier] || 0);
      }
      return cmp ? mult * cmp : a.name.localeCompare(b.name);
    });
    return filtered;
  }

  function exportExplorerCsv() {
    const filtered = getFilteredExplorerApps();
    const vmap = vendorNameMap();
    const cmap = categoryNameMap();
    const csvEsc = (val) => {
      const s = String(val ?? "");
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ["App / Vendor", "Primary Domain", "Category", "EHR Count", "Tagged EHR Marketplaces", "Max Depth Tier", "Link Status"];
    const lines = [header.join(",")];
    for (const app of filtered) {
      const status = app.live
        ? "Live URL"
        : app.obs.every((o) => o.liv === "no_url")
        ? "No Public URL"
        : "Unverified/Dead";
      const ehrsStr = app.ehrs.map((e) => vmap[e] || e).join("; ");
      lines.push(
        [
          csvEsc(app.name),
          csvEsc(app.dom || ""),
          csvEsc(cmap[app.cat] || app.cat),
          app.ec,
          csvEsc(ehrsStr),
          csvEsc(app.tier),
          csvEsc(status),
        ].join(",")
      );
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ehr_app_explorer_${filtered.length}_apps.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function renderExplorer() {
    const f = state.explorer;
    const vmap = vendorNameMap();
    const cmap = categoryNameMap();

    renderExplorerEhrTags();
    const filtered = getFilteredExplorerApps();
    const total = filtered.length;

    // Seamless handoff banner when coming from Ecosystem Overlap Matrix
    const banner = document.getElementById("overlap-active-filter");
    if (banner) {
      if (f.fromOverlap && state.overlapSelection) {
        const { va, vb } = state.overlapSelection;
        const isPair = va !== vb;
        banner.hidden = false;
        banner.innerHTML = `
          <div>
            <strong>${isPair ? "Overlap intersection:" : "Overlap diagonal:"}</strong>
            ${isPair ? `${esc(vmap[va] || va)} &cap; ${esc(vmap[vb] || vb)}` : esc(vmap[va] || va)}
            &mdash; <span class="mono"><strong>${fmt(total)}</strong></span> ${isPair ? "apps listed on both EHRs" : "unique software apps"}
          </div>
          <div class="controls-inline">
            <button type="button" class="ghost-btn btn-sm" id="back-to-overlap-btn">&larr; Back to Overlap</button>
            <button type="button" class="ghost-btn btn-sm" id="clear-pair-btn">Clear filter</button>
          </div>
        `;
        document.getElementById("back-to-overlap-btn").onclick = () => {
          switchView("overlap");
          window.scrollTo({ top: 0, behavior: "smooth" });
        };
        document.getElementById("clear-pair-btn").onclick = () => {
          state.overlapSelection = null;
          state.explorer.ehrs = [];
          state.explorer.ehrDrawerOpen = false;
          state.explorer.fromOverlap = false;
          state.explorer.page = 1;
          syncExplorerInputs();
          renderOverlapMatrix();
          renderExplorer();
        };
      } else {
        banner.hidden = true;
      }
    }

    const totalPages = Math.max(1, Math.ceil(total / f.pageSize));
    if (f.page > totalPages) f.page = totalPages;
    const start = (f.page - 1) * f.pageSize;
    const slice = filtered.slice(start, start + f.pageSize);
    const activeEhrSet = new Set(f.ehrs);

    // Quiet single-line inline summary stats
    const sumStrip = document.getElementById("explorer-summary-strip");
    if (sumStrip) {
      let multiCnt = 0;
      let t3Cnt = 0;
      const coveredEhrs = new Set();
      for (const app of filtered) {
        if (app.ec >= 2) multiCnt += 1;
        if (app.tier === "T3") t3Cnt += 1;
        for (const e of app.ehrs) coveredEhrs.add(e);
      }
      sumStrip.innerHTML = `
        <span id="explorer-count-label" class="mono"><strong class="accent-num">${fmt(total)}</strong> apps</span>
        <span class="meta-sep" aria-hidden="true">&middot;</span>
        <span class="mono"><strong>${fmt(multiCnt)}</strong> multi-EHR</span>
        <span class="meta-sep" aria-hidden="true">&middot;</span>
        <span class="mono"><strong>${fmt(t3Cnt)}</strong> T3 embedded</span>
        <span class="meta-sep" aria-hidden="true">&middot;</span>
        <span class="mono"><strong>${coveredEhrs.size}</strong> / ${state.data.vendors.length} EHRs</span>
      `;
    }

    const tbody = document.getElementById("explorer-tbody");
    if (slice.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--ink-muted);">No apps match the current filter combination. Try clearing an EHR tag or switching Match mode to <strong>Any (OR)</strong>.</td></tr>`;
    } else {
      tbody.innerHTML = slice
        .map((app) => {
          // Best tier per EHR for chip tooltip
          const ehrBestTier = {};
          for (const o of app.obs) {
            const cur = ehrBestTier[o.v];
            if (!cur || (TIER_RANK[o.t] || 0) > (TIER_RANK[cur] || 0)) {
              ehrBestTier[o.v] = o.t;
            }
          }
          const chips = app.ehrs
            .map((e) => {
              const isAct = activeEhrSet.has(e);
              const t = ehrBestTier[e] || app.tier;
              return `<button type="button" class="ehr-chip is-clickable ${isAct ? "is-active" : ""}" data-chip-ehr="${esc(e)}" title="${esc(vmap[e] || e)} &middot; ${esc(t)} (click to filter)">${esc(shortVendorLabel(vmap[e] || e))}</button>`;
            })
            .join("");
          const domHtml = renderDomainHtml(app);
          const livHtml = app.live
            ? '<span class="badge badge-complete">Live</span>'
            : app.obs.every((o) => o.liv === "no_url")
            ? '<span class="badge badge-neutral">No URL</span>'
            : '<span class="badge badge-partial">Unverified</span>';
          return `
          <tr data-cid="${esc(app.id)}">
            <td>
              <div class="explorer-app-name">${esc(app.name)}</div>
              <div class="explorer-app-dom">${domHtml}</div>
            </td>
            <td>${esc(cmap[app.cat] || app.cat)}</td>
            <td class="num"><strong>${app.ec}</strong></td>
            <td>${chips}</td>
            <td><span class="tier-pill ${esc(app.tier)}">${esc(app.tier)}</span></td>
            <td>${livHtml}</td>
          </tr>`;
        })
        .join("");
    }

    tbody.querySelectorAll("tr[data-cid]").forEach((tr) => {
      tr.addEventListener("click", (ev) => {
        if (ev.target.closest("a") || ev.target.closest("button[data-chip-ehr]")) return;
        const app = state.data.canonical_apps.find((a) => a.id === tr.dataset.cid);
        if (app) openAppModal(app);
      });
    });

    tbody.querySelectorAll("button[data-chip-ehr]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        toggleExplorerEhr(btn.dataset.chipEhr);
      });
    });

    const pag = document.getElementById("explorer-pagination");
    pag.innerHTML = `
      <div>Showing ${total === 0 ? 0 : start + 1}&ndash;${Math.min(total, start + f.pageSize)} of ${fmt(total)}</div>
      <div class="controls-inline">
        <button class="ghost-btn btn-sm" id="pg-prev" ${f.page <= 1 ? "disabled" : ""}>&larr; Prev</button>
        <span class="mono">Page ${f.page} / ${totalPages}</span>
        <button class="ghost-btn btn-sm" id="pg-next" ${f.page >= totalPages ? "disabled" : ""}>Next &rarr;</button>
      </div>
    `;
    document.getElementById("pg-prev").onclick = () => {
      if (state.explorer.page > 1) {
        state.explorer.page -= 1;
        renderExplorer();
        const tbl = document.getElementById("explorer-table");
        if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    document.getElementById("pg-next").onclick = () => {
      if (state.explorer.page < totalPages) {
        state.explorer.page += 1;
        renderExplorer();
        const tbl = document.getElementById("explorer-table");
        if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
  }

  function openAppModal(app) {
    const vmap = vendorNameMap();
    const cmap = categoryNameMap();
    document.getElementById("modal-title").textContent = app.name;
    const domPart = app.dom
      ? ` &middot; <a href="https://${esc(app.dom)}" target="_blank" rel="noopener">${esc(app.dom)} &nearr;</a>` +
        (app.ds === "supplemented"
          ? ` <span class="supp-tag" title="${esc(app.dsn || "")}">Supplemented via public search</span>`
          : "")
      : "";
    document.getElementById("modal-sub").innerHTML =
      `${esc(cmap[app.cat] || app.cat)} &middot; ${app.ec} EHR marketplace(s) &middot; Max Depth <span class="tier-pill ${esc(app.tier)}">${esc(app.tier)}</span>${domPart}`;

    const suppNotice =
      app.ds === "supplemented"
        ? `<div class="obs-item obs-item-warn">
             <strong>Domain provenance note:</strong> ${esc(app.dsn)}
           </div>`
        : "";
    const body = document.getElementById("modal-body");
    body.innerHTML =
      suppNotice +
      app.obs
      .map(
        (o) => `
      <div class="obs-item">
        <div class="obs-top">
          <div><strong>${esc(vmap[o.v] || o.v)}</strong> &mdash; ${esc(o.n)}</div>
          <div class="controls-inline">
            <span class="tier-pill ${esc(o.t)}">${esc(o.t)}</span>
            ${livenessBadge(o.liv)}
          </div>
        </div>
        <div class="obs-evidence"><strong>Depth evidence:</strong> ${esc(o.ev)}</div>
        <div class="obs-meta">
          ${o.lu ? `<a href="${esc(o.lu)}" target="_blank" rel="noopener">Marketplace listing &nearr;</a>` : ""}
          ${o.fu ? `<a href="${esc(o.fu)}" target="_blank" rel="noopener">External URL &nearr;</a>` : ""}
        </div>
        <details class="tech-details">
          <summary>Audit Trail &amp; SHA-256</summary>
          <div class="tech-details-body">
            <span>Resolution: <code>${esc(o.rm)}</code> (${o.rc})</span> &middot;
            <span>SHA-256: <code>${esc(o.sha)}&hellip;</code></span> &middot;
            <span>Fetched: <span class="mono">${esc(o.ts)}</span></span> &middot;
            <a href="${esc(o.su)}" target="_blank" rel="noopener">Raw source &nearr;</a>
          </div>
        </details>
      </div>`
      )
      .join("") +
      `<div class="modal-correct-bar">
         <span class="dossier-correct-copy">Spot a missing EHR, wrong depth tier, or broken link for <strong>${esc(app.name)}</strong>?</span>
         <button type="button" id="app-modal-correct-btn" class="ghost-btn btn-sm">Correct this listing &rarr;</button>
       </div>`;

    const appCorrBtn = document.getElementById("app-modal-correct-btn");
    if (appCorrBtn) {
      appCorrBtn.onclick = () => {
        document.getElementById("app-modal-backdrop").hidden = true;
        const obsLines = app.obs
          .slice(0, 8)
          .map((o) => `  - ${vmap[o.v] || o.v}: "${o.n}" [${o.t}, ${o.liv}]${o.lu ? ` (${o.lu})` : ""}`)
          .join("\n");
        const snap =
          `App: ${app.name}\n` +
          `Domain: ${app.dom || "None"} (${app.ds || "marketplace"})\n` +
          `Category: ${cmap[app.cat] || app.cat}\n` +
          `EHRs (${app.ec}): ${app.ehrs.map((id) => vmap[id] || id).join(", ")}\n` +
          `Max Depth Tier: ${app.tier}\n` +
          `Observations:\n${obsLines}${app.obs.length > 8 ? `\n  ... (+${app.obs.length - 8} more)` : ""}`;
        openCorrectionModal({
          vendorId: app.ehrs.length === 1 ? app.ehrs[0] : "__general__",
          element: "app_listing",
          elementDetail: `${app.name}${app.dom ? ` (${app.dom})` : ""}`,
          issueType: "Missing or Misclassified App Listing",
          customSnapshot: snap,
        });
      };
    }

    document.getElementById("app-modal-backdrop").hidden = false;
  }

  // ---------------- VIEW 4: API, FEES & MCP (EQUAL-FOOTING SPLIT LAYOUT) ----------------
  function renderApiMatrix() {
    const tbody = document.getElementById("api-matrix-tbody");
    const postAcuteExempt = new Set(["matrixcare", "wellsky", "homecare_homebase", "simplepractice"]);
    const vendors = [...getVisibleVendors()];
    if (state.apiMatrixSort) {
      vendors.sort((a, b) => compareVendorsByKey(a, b, state.apiMatrixSort, state.apiMatrixSortDir));
    }
    document.querySelectorAll("#api-matrix-table thead th.th-sortable[data-api-sort]").forEach((th) => {
      const active = th.dataset.apiSort === state.apiMatrixSort;
      th.setAttribute("aria-sort", active ? (state.apiMatrixSortDir === "asc" ? "ascending" : "descending") : "none");
    });
    if (!state.selectedApiVendorId || !vendors.some((v) => v.vendor_id === state.selectedApiVendorId)) {
      state.selectedApiVendorId = vendors.length > 0 ? vendors[0].vendor_id : null;
    }

    tbody.innerHTML = vendors
      .map((v) => {
        const a = v.api_capabilities;
        const t = v.commercial_terms;
        const pr = v.pricing || {};
        const ma = v.mcp_and_ai || {};
        const isExempt = postAcuteExempt.has(v.vendor_id) && !a.chpl_active_g10_count;
        const isPinned = state.compare.selected.includes(v.vendor_id);
        const isSel = state.selectedApiVendorId === v.vendor_id;
        const uptime =
          a.lantern_total_endpoints > 0
            ? ((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1) + "%"
            : "—";

        let fhirCell = `<span class="hint-text">${isExempt ? "Exempt" : "None"}</span>`;
        if (a.fhir_total_resources || a.fhir_write_resource_count) {
          const rCnt = a.fhir_read_resource_count || 0;
          const wCnt = a.fhir_write_resource_count || 0;
          const tierSub =
            wCnt > 0 && a.fhir_write_access_tier === "public_self_serve"
              ? '<span class="ef-pill ef-pill-teal">Public W</span>'
              : wCnt > 0
              ? '<span class="ef-pill ef-pill-amber">Partner W</span>'
              : a.is_fhir_engine_facade
              ? `<span class="ef-sub" title="${esc(a.fhir_facade_note || "")}">Read-only &middot; W disabled &#9432;</span>`
              : '<span class="ef-sub">Read-only</span>';
          fhirCell = `<div class="ef-cell-stack">
            <strong>${fmt(rCnt)} / ${fmt(wCnt)}</strong>
            ${tierSub}
          </div>`;
        }

        const regMeta = REG_MECH_META[v.registration_mechanism] || REG_MECH_META.partner_application_gate;
        const prMeta = PRICE_TRANSP_META[pr.pricing_transparency] || PRICE_TRANSP_META.opaque_nda_quote;
        const bm = BYOM_META[ma.byom_posture] || BYOM_META.partner_gated_3p_ai;

        return `
        <tr data-vendor="${esc(v.vendor_id)}" class="${isSel ? "selected-row" : ""}">
          <td>
            <div class="api-row-head">
              <input type="checkbox" class="api-row-pin" data-pin-vid="${esc(v.vendor_id)}" title="Pin ${esc(v.display_name)} to Compare Side by Side"${isPinned ? " checked" : ""} />
              <div>
                <div class="vendor-cell-name">${esc(v.display_name)}</div>
                <div class="vendor-cell-sub">${esc(v.primary_segment)}</div>
              </div>
            </div>
          </td>
          <td class="num">
            ${
              isExempt
                ? '<span class="badge badge-neutral">Exempt</span>'
                : `<strong>${fmt(a.chpl_active_g10_count)}</strong>`
            }
          </td>
          <td class="num">
            <strong>${fmt(a.lantern_total_endpoints)}</strong>
            <div class="vendor-cell-sub">${uptime}</div>
          </td>
          <td class="num">${fhirCell}</td>
          <td>
            <div class="ef-cell-stack">
              <span class="ef-pill ef-pill-${regMeta.tone}" title="${esc(v.registration_notes || "")}">${esc(regMeta.short)}</span>
              <span class="ef-sub">${esc(prMeta.short)}</span>
            </div>
          </td>
          <td>
            <div class="ef-cell-stack">
              ${mcpShortBadge(ma)}
              <span class="ef-sub" title="${esc(ma.byom_summary || "")}">${esc(bm.short)}</span>
            </div>
          </td>
          <td>${frictionBadge(t.commercial_friction_level)}</td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll(".api-row-pin[data-pin-vid]").forEach((cb) => {
      cb.addEventListener("click", (e) => e.stopPropagation());
      cb.addEventListener("change", () => toggleCompareVendor(cb.dataset.pinVid));
    });
    tbody.querySelectorAll("tr[data-vendor]").forEach((tr) => {
      tr.addEventListener("click", (e) => {
        if (e.target.closest("input, a, button")) return;
        state.selectedApiVendorId = tr.dataset.vendor;
        tbody.querySelectorAll("tr").forEach((r) => r.classList.toggle("selected-row", r === tr));
        renderApiDetailDrawer();
        if (window.innerWidth <= 1120) {
          const drw = document.getElementById("api-detail-drawer");
          if (drw) drw.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    renderApiDetailDrawer();
    syncAllGridScrollbars();

    const canaries = (state.data.audits.canary && state.data.audits.canary.results) || [];
    const multiCanaries = canaries.filter((c) => c.matched_ehrs.length >= 2);
    const mergedCleanly = multiCanaries.filter((c) => c.single_canonical_resolved).length;
    const canaryListHtml = canaries
      .slice(0, 12)
      .map(
        (c) => `
      <li>
        <span><strong>${esc(c.canary)}</strong> (${c.matched_ehrs.length} EHRs: <span class="mono">${esc(c.matched_ehrs.join(", "))}</span>)</span>
        <span>${c.single_canonical_resolved ? '<span class="badge badge-complete">1 Entity</span>' : c.matched_ehrs.length ? '<span class="badge badge-partial">Split</span>' : '<span class="badge badge-neutral">Not Listed</span>'}</span>
      </li>`
      )
      .join("");

    document.getElementById("audit-verification-block").innerHTML = `
      <div class="audit-card audit-card--full">
        <h3>How &ldquo;Commercial Friction&rdquo; &amp; Pricing Transparency Are Defined</h3>
        <p class="section-desc">
          Each vendor&rsquo;s <strong>Friction</strong> rating synthesizes four primary-source criteria extracted from its mandatory ASTP/ONC &sect; 170.404 API fee/business-practice disclosures, actual developer registration flow, and partner fee schedules: (1) <strong>sandbox &amp; signup self-service</strong>, (2) <strong>developer membership &amp; setup fees</strong>, (3) <strong>marketplace validation &amp; listing gates</strong>, and (4) <strong>per-call, per-provider, or per-facility production fees</strong> for write-capable APIs.
        </p>
        <div class="friction-grid">
          <div class="friction-tier-box">
            <div><span class="badge friction-low">Low Friction</span></div>
            <p>Open self-serve developer registration with immediate API credentials, $0 developer entry for read and write endpoints (or transparent OSS/self-hosted tier), and minimal commercial gating to test or launch integrations.</p>
            <ul>
              <li>Self-serve sandbox &amp; credentials (Medplum, Canvas Medical, DrChrono)</li>
              <li>$0 entry for OAuth / FHIR read &amp; write or open REST/MCP</li>
              <li>No mandatory multi-thousand-dollar partner gate to build</li>
            </ul>
          </div>
          <div class="friction-tier-box">
            <div><span class="badge friction-moderate">Moderate Friction</span></div>
            <p>Public $0 registration for ONC-certified FHIR R4 and transparent documentation, <em>but</em> production proprietary/write APIs or official Marketplace placement require a paid developer tier or commercial partner contract.</p>
            <ul>
              <li>Open $0 certified FHIR R4 / SMART access (Epic, athenahealth, NextGen, eClinicalWorks, CharmHealth)</li>
              <li>Published or contract-scoped paid tiers for private write APIs (e.g., Epic Showroom $4.5k&ndash;$47k/yr; Elation Core Dev $150/provider/mo)</li>
              <li>Or email/click-through review gating sandbox credentials</li>
            </ul>
          </div>
          <div class="friction-tier-box">
            <div><span class="badge friction-high">High Friction</span></div>
            <p>One or more major structural barriers that block self-serve development or raise unit economics for third-party apps:</p>
            <ul>
              <li><strong>Partner-gated / no public sandbox</strong> (ModMed, AdvancedMD, Tebra, Netsmart, MEDITECH, MatrixCare, WellSky, Homecare Homebase, SimplePractice)</li>
              <li><strong>Steep upfront / annual fees</strong> (e.g., Oracle OPN + Millennium $18.5k Yr-1 + $10k setup; Veradigm Connect Gold&ndash;Platinum Plus $499&ndash;$2,499/mo; Ontada $13k&ndash;$325k/yr)</li>
              <li><strong>Per-facility / per-call production fees</strong> (e.g., PointClickCare $65/app/facility/mo; Tebra $3k/yr + $0.005&ndash;$0.01/call) or closed post-acute APIs exempt from ONC &sect; 170.315(g)(10)</li>
            </ul>
          </div>
        </div>
      </div>
      <div class="audit-card">
        <h3>Phase 3 Canary Entity-Resolution Audit</h3>
        <p class="section-desc" style="margin-bottom:10px;">
          Automated recall &amp; single-entity resolution test across ${canaries.length} pre-defined multi-EHR apps:
          <strong>${multiCanaries.length}</strong> spanned &ge;2 EHRs, and <strong>${mergedCleanly}/${multiCanaries.length}</strong> resolved cleanly to a single canonical entity.
        </p>
        <ul class="audit-list">${canaryListHtml}</ul>
      </div>
      <div class="audit-card">
        <h3>Integration Depth Rubric &amp; Audit Invariants</h3>
        <ul class="audit-list">
          <li><span><span class="tier-pill T3">T3</span> Embedded Workflow</span><span>SMART EHR Launch, CDS Hooks, Native EHR UI (e.g., Epic Toolbox / Hyperspace)</span></li>
          <li><span><span class="tier-pill T2">T2</span> Bidirectional / Write API</span><span>Write/update APIs, Epic prodClientId, athena/Veradigm/Altera/DrChrono/PCC APIs</span></li>
          <li><span><span class="tier-pill T1">T1</span> Read-Only FHIR / Exchange</span><span>Veradigm/Greenway/Altera read-only FHIR tracks, Epic read-only apps, USCDI/C-CDA exchange</span></li>
          <li><span><span class="tier-pill U">U</span> Undisclosed API Scope</span><span>Public directory omits technical API mechanism (e.g., ModMed/MatrixCare/MEDITECH)</span></li>
          <li><span><span class="tier-pill T0">T0</span> Non-API / Network Node / Service / Test</span><span>PCC Network Partners, Epic Payers/Aura/Supply, Netsmart HIEs/Registries, dev/sandbox junk, first-party apps</span></li>
          <li><span><strong>FHIR Facade Reconciliation</strong></span><span>Strips false CRUD from generic FHIR server facades (Kodjin, SmileCDR, Aidbox, FHIRPoint) while preserving verified writes (Medplum 146/146)</span></li>
          <li><span><strong>Canonical Deduplication</strong></span><span>Scorecard &amp; Heatmap collapse ${fmt(state.data.summary.total_duplicate_tiles || 0)} multi-SKU / dual-listing duplicate tiles into unique apps per EHR</span></li>
          <li><span><strong>Provenance &amp; Link Audit</strong></span><span>100% rows carry SHA-256 hash &amp; UTC timestamp; ${fmt(state.data.summary.portal_urls_checked || 0)} primary vendor URLs audited (${fmt(state.data.summary.portal_urls_dead || 0)} dead)</span></li>
        </ul>
      </div>
    `;
  }

  function renderApiDetailDrawer() {
    const drawer = document.getElementById("api-detail-drawer");
    if (!drawer || !state.data) return;
    const v = state.data.vendors.find((x) => x.vendor_id === state.selectedApiVendorId) || state.data.vendors[0];
    if (!v) return;
    const a = v.api_capabilities;
    const t = v.commercial_terms;
    const postAcuteExempt = new Set(["matrixcare", "wellsky", "homecare_homebase", "simplepractice"]);
    const isExempt = postAcuteExempt.has(v.vendor_id) && !a.chpl_active_g10_count;
    const uptime =
      a.lantern_total_endpoints > 0
        ? ((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1) + "%"
        : "—";

    const writeRes = a.fhir_write_resources || [];
    const writeTags = writeRes
      .slice(0, 18)
      .map((r) => `<span class="res-tag">${esc(r)}</span>`)
      .join("");
    const moreWrite =
      writeRes.length > 18 ? `<span class="res-tag">+${writeRes.length - 18} more</span>` : "";

    drawer.innerHTML = `
      <div class="side-panel-kicker">
        <span>API, Pricing &amp; MCP dossier</span>
        ${frictionBadge(t.commercial_friction_level)}
      </div>
      <h3 class="side-panel-title">${esc(v.display_name)}</h3>
      <div class="vendor-cell-sub">${esc(v.primary_segment)} &middot; ${esc(v.marketplace_name)}</div>
      ${v.product_scope_note ? `<div class="dossier-scope-note">${esc(v.product_scope_note)}</div>` : ""}

      <div class="side-panel-actions">
        ${v.developer_registration_url ? `<a href="${esc(v.developer_registration_url)}" target="_blank" rel="noopener" class="ghost-btn">Register / Sign Up &nearr;</a>` : ""}
        <a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener" class="ghost-btn">Developer portal &nearr;</a>
        <a href="${esc(v.section_170_404_url)}" target="_blank" rel="noopener" class="ghost-btn">&sect; 170.404 fees &nearr;</a>
      </div>

      <div class="side-metrics-grid side-metrics-grid-2">
        <div class="side-metric-tile">
          <div class="side-metric-label">CHPL &sect;g(10)</div>
          <div class="side-metric-val">${isExempt ? "Exempt" : fmt(a.chpl_active_g10_count)}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">Lantern / SBUL</div>
          <div class="side-metric-val">${fmt(a.lantern_total_endpoints)} <span class="side-metric-sub">(${uptime})</span></div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">Verified FHIR R / W</div>
          <div class="side-metric-val">${a.fhir_total_resources ? `${fmt(a.fhir_read_resource_count)} / ${fmt(a.fhir_write_resource_count)}` : "—"}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">SMART write scopes</div>
          <div class="side-metric-val">${fmt(a.smart_write_scopes_count)} / ${fmt(a.smart_scopes_count)}</div>
        </div>
      </div>

      ${renderRegistrationPricingBlock(v)}

      ${renderMcpAiBlock(v, false)}

      <div class="side-section">
        <div class="side-section-head">
          <h4>Proprietary &amp; partner API surface</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="proprietary_api" data-corr-type="API / FHIR / Commercial Fee Update" title="Report updated proprietary API docs or routes">Suggest edit</button>
        </div>
        <p>${esc(v.proprietary_api_summary)}</p>
      </div>

      <div class="side-section">
        <div class="side-section-head">
          <h4>Verified FHIR R4 write resources (${fmt(writeRes.length)})</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="fhir_smart" data-corr-type="API / FHIR / Commercial Fee Update" title="Report updated FHIR R4 read/write or SMART launch capabilities">Suggest edit</button>
        </div>
        ${
          a.fhir_facade_note
            ? `<p class="hint-text" style="margin:0 0 6px;"><strong>Verification Note:</strong> ${esc(a.fhir_facade_note)}</p>`
            : ""
        }
        ${
          writeTags
            ? `<div class="api-res-list">${writeTags}${moreWrite}</div>`
            : `<p class="hint-text">${isExempt ? "Exempt post-acute EHR (proprietary REST / HL7v2)" : a.fhir_total_resources ? "Verified read-only public FHIR R4 surface (no confirmed third-party FHIR writes)" : "No publicly reachable FHIR /metadata endpoint"}</p>`
        }
      </div>

      ${renderPublicClaimsBlock(v)}

      <details class="tech-details">
        <summary>SMART capabilities &amp; technical endpoints</summary>
        <div class="tech-details-body">
          <p><strong>EHR launch:</strong> ${a.smart_supports_ehr_launch ? "Yes" : "No"} &middot; <strong>Standalone:</strong> ${a.smart_supports_standalone_launch ? "Yes" : "No"} &middot; <strong>SMART v2:</strong> ${a.smart_supports_v2 ? "Yes" : "No"}</p>
          <p><strong>Lantern median latency:</strong> ${a.lantern_median_response_sec ? `${a.lantern_median_response_sec}s` : "—"}</p>
          <p><strong>CHPL certified products:</strong> ${esc((a.chpl_products || []).join(", ") || "None / Exempt")}</p>
          <p><strong>Probed FHIR base URL:</strong> <span class="mono" style="word-break:break-all;">${esc(a.probed_fhir_base_url || "—")}</span></p>
        </div>
      </details>

      <div class="dossier-correct-bar">
        <span class="dossier-correct-copy">Outdated fees, MCP posture, or FHIR endpoint for <strong>${esc(v.display_name)}</strong>?</span>
        <button type="button" class="ghost-btn btn-sm" id="api-drawer-correct-btn">Correct the record &rarr;</button>
      </div>
    `;

    const apiCorrBtn = document.getElementById("api-drawer-correct-btn");
    if (apiCorrBtn) {
      apiCorrBtn.onclick = () =>
        openCorrectionModal({
          vendorId: v.vendor_id,
          element: "commercial_terms",
          issueType: "API / FHIR / Commercial Fee Update",
        });
    }
    drawer.querySelectorAll("[data-corr-el]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openCorrectionModal({
          vendorId: btn.dataset.corrVendor || v.vendor_id,
          element: btn.dataset.corrEl || "commercial_terms",
          issueType: btn.dataset.corrType || "API / FHIR / Commercial Fee Update",
        });
      });
    });
  }

  // ---------------- THEME, ABOUT, METHODOLOGY & CORRECT THE RECORD MODALS ----------------
  const ICON_SUN = '<svg class="ui-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
  const ICON_MOON = '<svg class="ui-icon" viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';

  function syncThemeUi() {
    const dark = isDarkTheme();
    const icon = document.getElementById("theme-toggle-icon");
    const label = document.getElementById("theme-toggle-label");
    if (icon) icon.innerHTML = dark ? ICON_SUN : ICON_MOON;
    if (label) label.textContent = dark ? "Sunlit Limestone" : "Dark Basalt";
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", dark ? "#111315" : "#F9F8F5");
  }

  function setTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("ehr-depth-theme", theme);
    } catch (e) {}
    syncThemeUi();
    if (state.data) {
      renderHeatmap();
      renderOverlapMatrix();
    }
  }

  function openAboutModal(expandPrompt = false) {
    const backdrop = document.getElementById("about-modal-backdrop");
    if (!backdrop) return;
    backdrop.hidden = false;
    const drawer = document.getElementById("prompt-drawer");
    if (drawer && expandPrompt) drawer.open = true;
  }

  function closeAboutModal() {
    const backdrop = document.getElementById("about-modal-backdrop");
    if (backdrop) backdrop.hidden = true;
  }

  function openMethodologyModal() {
    const backdrop = document.getElementById("methodology-modal-backdrop");
    if (backdrop) backdrop.hidden = false;
  }

  function closeMethodologyModal() {
    const backdrop = document.getElementById("methodology-modal-backdrop");
    if (backdrop) backdrop.hidden = true;
  }

  const CORRECTION_REPO = "muhammadc/ehr-marketplace-depth";
  const CORRECTION_ELEMENT_LABELS = {
    general_vendor: "General Vendor Record / Overview",
    portal_links: "Marketplace / Developer / §170.404 / FHIR Links",
    coverage_gates: "Coverage Status, Blind-Spot & Gate Notes",
    counts_inflation: "App Count, Deduplication & T0 Inflation Audit",
    commercial_terms: "§170.404 Commercial Terms & Friction Level",
    fhir_smart: "Live FHIR R4 Read/Write & SMART Capabilities",
    proprietary_api: "Proprietary & Partner API Surface / Routes",
    app_listing: "Specific App Listing / Depth Tier / Domain",
    workflow_cell: "API Workflow Matrix Cell (35×12)",
    new_ehr: "Suggest Adding a New EHR",
    other: "Other / Methodology / UI Feedback",
  };
  let activeCustomCorrectionSnapshot = null;

  function populateCorrectionVendorSelect() {
    const sel = document.getElementById("corr-vendor");
    if (!sel || !state.data) return;
    const sorted = [...state.data.vendors].sort((a, b) => a.display_name.localeCompare(b.display_name));
    sel.innerHTML =
      `<option value="__general__">General / Cohort-wide (All 35 EHRs)</option>` +
      sorted.map((v) => `<option value="${esc(v.vendor_id)}">${esc(v.display_name)} (${esc(v.primary_segment)})</option>`).join("");
  }

  function buildCurrentRecordSnapshot(vendorId, elementKey) {
    if (activeCustomCorrectionSnapshot && (elementKey === "app_listing" || elementKey === "workflow_cell")) {
      return activeCustomCorrectionSnapshot;
    }
    if (!state.data) return "Dataset loading...";
    const v = state.data.vendors.find((x) => x.vendor_id === vendorId);
    if (!v || vendorId === "__general__") {
      const s = state.data.summary || {};
      return (
        `Cohort: ${s.vendor_count || 35} US EHRs · ${fmt(s.total_raw_observations)} raw observations\n` +
        `Unique live SW apps: ${fmt(s.total_adjusted_live_apps)} · Verified API (T1–T3): ${fmt(s.total_verified_api_live_apps)}\n` +
        `Canonical entities: ${fmt(s.total_canonical_entities)} · Primary-source routes: ${fmt(s.total_proprietary_spec_routes)}\n` +
        `Snapshot UTC: ${state.data.generated_at || "—"}`
      );
    }
    const m = v.metrics;
    const a = v.api_capabilities;
    const t = v.commercial_terms;
    const cov = v.coverage;
    if (elementKey === "portal_links") {
      return (
        `Marketplace URL: ${v.portal_url || "—"}\n` +
        `Developer Portal: ${v.developer_portal_url || "—"}\n` +
        `§170.404 Disclosure: ${v.section_170_404_url || "—"}\n` +
        `Probed FHIR Base URL: ${a.probed_fhir_base_url || "—"}`
      );
    }
    if (elementKey === "coverage_gates") {
      return (
        `Coverage Status: ${cov.coverage_status} (${cov.capture_method})\n` +
        `Retrieved / Reported: ${cov.unique_retrieved_count} / ${cov.portal_reported_total}\n` +
        `Gate Notes: ${cov.gate_notes || "—"}\n` +
        `Benchmark: ${t.published_benchmark_note || "—"} (${t.published_benchmark_source || "—"})`
      );
    }
    if (elementKey === "counts_inflation") {
      return (
        `Raw Tiles: ${fmt(m.raw_count)} → Unique Live SW: ${fmt(m.adjusted_live_apps)} → Verified API (T1–T3): ${fmt(m.verified_api_live_apps)}\n` +
        `Tiers: T3=${m.tiers.T3}, T2=${m.tiers.T2}, T1=${m.tiers.T1}, U=${m.tiers.U}, T0=${m.tiers.T0}\n` +
        `Duplicates: ${fmt(m.duplicate_tiles)} · Inflation: ${m.inflation_pct}% · Multi/Excl: ${m.multi_ehr_apps}/${m.exclusive_apps}`
      );
    }
    if (elementKey === "commercial_terms") {
      return (
        `Commercial Friction: ${t.commercial_friction_level}\n` +
        `Sandbox: ${t.sandbox_access}\n` +
        `Dev Fee: ${t.developer_membership_fee}\n` +
        `Listing Fee: ${t.marketplace_listing_fee}\n` +
        `Provider Fee: ${t.provider_api_fee_note}`
      );
    }
    if (elementKey === "fhir_smart") {
      return (
        `CHPL §g(10): ${a.chpl_active_g10_count} · Lantern Endpoints: ${a.lantern_total_endpoints}\n` +
        `Live FHIR R4 Read / Write: ${a.fhir_read_resource_count} / ${a.fhir_write_resource_count} (total ${a.fhir_total_resources})\n` +
        `SMART Launch: EHR=${a.smart_supports_ehr_launch ? "Yes" : "No"}, Standalone=${a.smart_supports_standalone_launch ? "Yes" : "No"}, v2=${a.smart_supports_v2 ? "Yes" : "No"}\n` +
        `Probed Base URL: ${a.probed_fhir_base_url || "—"}`
      );
    }
    if (elementKey === "proprietary_api") {
      return (
        `Proprietary API Docs: ${v.proprietary_api_docs_url || v.developer_portal_url || "—"}\n` +
        `Summary: ${v.proprietary_api_summary || "—"}`
      );
    }
    return (
      `Vendor: ${v.display_name} (${v.primary_segment})\n` +
      `Marketplace: ${v.marketplace_name} (${cov.coverage_status}) — ${v.portal_url || "—"}\n` +
      `Counts: Raw ${fmt(m.raw_count)} · Unique Live ${fmt(m.adjusted_live_apps)} · Verified API ${fmt(m.verified_api_live_apps)}\n` +
      `Friction: ${t.commercial_friction_level} · FHIR R/W: ${a.fhir_read_resource_count}/${a.fhir_write_resource_count}`
    );
  }

  function refreshCorrectionSnapshot() {
    const vid = document.getElementById("corr-vendor")?.value || "__general__";
    const elKey = document.getElementById("corr-element")?.value || "general_vendor";
    const pre = document.getElementById("corr-current-snapshot");
    if (pre) pre.textContent = buildCurrentRecordSnapshot(vid, elKey);
  }

  function openCorrectionModal(opts = {}) {
    const backdrop = document.getElementById("correction-modal-backdrop");
    if (!backdrop) return;
    populateCorrectionVendorSelect();
    activeCustomCorrectionSnapshot = opts.customSnapshot || null;

    const vidSel = document.getElementById("corr-vendor");
    const typeSel = document.getElementById("corr-type");
    const elSel = document.getElementById("corr-element");
    const detailIn = document.getElementById("corr-element-detail");
    const propTa = document.getElementById("corr-proposed");
    const sourceIn = document.getElementById("corr-source-url");
    const statusBox = document.getElementById("corr-status-msg");

    if (vidSel) {
      const targetVid = opts.vendorId && state.data?.vendors?.some((x) => x.vendor_id === opts.vendorId) ? opts.vendorId : "__general__";
      vidSel.value = targetVid;
    }
    if (elSel) {
      elSel.value = opts.element && CORRECTION_ELEMENT_LABELS[opts.element] ? opts.element : (opts.vendorId ? "general_vendor" : "other");
    }
    if (typeSel) {
      typeSel.value = opts.issueType || (opts.element === "portal_links" ? "Missing or Broken Link" : "Incorrect / Outdated Information");
    }
    if (detailIn) detailIn.value = opts.elementDetail || "";
    if (propTa) {
      propTa.value = "";
      propTa.classList.remove("is-invalid");
    }
    if (sourceIn) sourceIn.value = "";
    if (statusBox) {
      statusBox.hidden = true;
      statusBox.classList.remove("is-warn");
      statusBox.textContent = "";
    }

    refreshCorrectionSnapshot();
    backdrop.hidden = false;
    if (propTa) setTimeout(() => propTa.focus(), 40);
  }

  function closeCorrectionModal() {
    const backdrop = document.getElementById("correction-modal-backdrop");
    if (backdrop) backdrop.hidden = true;
  }

  function collectCorrectionPayload() {
    const vid = document.getElementById("corr-vendor")?.value || "__general__";
    const v = state.data?.vendors?.find((x) => x.vendor_id === vid);
    const ehrName = v ? v.display_name : "General / Cohort-wide";
    const elKey = document.getElementById("corr-element")?.value || "general_vendor";
    const detail = (document.getElementById("corr-element-detail")?.value || "").trim();
    const elBase = CORRECTION_ELEMENT_LABELS[elKey] || elKey;
    const elementFull = detail ? `${elBase} — ${detail}` : elBase;
    const issueType = document.getElementById("corr-type")?.value || "Incorrect / Outdated Information";
    const currentValue = (document.getElementById("corr-current-snapshot")?.textContent || "").trim();
    const proposedUpdate = (document.getElementById("corr-proposed")?.value || "").trim();
    const sourceUrl = (document.getElementById("corr-source-url")?.value || "").trim();
    const reporter = (document.getElementById("corr-reporter")?.value || "").trim();
    const snapshotUtc = state.data?.generated_at || "unknown";
    const pageContext = `View: #${state.activeView} · Snapshot UTC: ${snapshotUtc} · URL: ${window.location.href}`;
    const title = `[Correction] ${ehrName}: ${detail || elBase}`;
    return { ehrName, issueType, elementFull, currentValue, proposedUpdate, sourceUrl, reporter, pageContext, title };
  }

  function buildGitHubCorrectionIssueUrl(p) {
    const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);
    const params = new URLSearchParams({
      template: "correct-the-record.yml",
      labels: "correct-the-record,triage",
      title: clip(p.title, 120),
      ehr: p.ehrName,
      issue_type: p.issueType,
      element: clip(p.elementFull, 200),
      current_value: clip(p.currentValue, 1200),
      proposed_update: clip(p.proposedUpdate, 2400),
      source_url: clip(p.sourceUrl, 400),
      reporter: clip(p.reporter, 160),
      page_context: clip(p.pageContext, 300),
    });
    return `https://github.com/${CORRECTION_REPO}/issues/new?${params.toString()}`;
  }

  function buildMarkdownCorrectionReport(p) {
    return [
      `### ${p.title}`,
      `- **Target EHR / Scope:** ${p.ehrName}`,
      `- **Correction Type:** ${p.issueType}`,
      `- **Specific Element:** ${p.elementFull}`,
      `- **Primary-Source Link:** ${p.sourceUrl || "_Not provided_"}`,
      `- **Reporter / Role:** ${p.reporter || "_Anonymous_"}`,
      `- **Context:** ${p.pageContext}`,
      "",
      "**Current Value on Record:**",
      "```text",
      p.currentValue || "(none)",
      "```",
      "",
      "**Proposed Correction / Update:**",
      p.proposedUpdate || "_Describe update here_",
    ].join("\n");
  }

  // ---------------- GLOBAL SEARCH OMNIBOX (35 EHRs, APPS, FHIR & PROPRIETARY ROUTES) ----------------
  function closeGlobalSearchDropdown() {
    const dd = document.getElementById("global-search-results");
    const input = document.getElementById("global-search");
    if (dd) dd.hidden = true;
    if (input) input.setAttribute("aria-expanded", "false");
  }

  function renderGlobalSearchResults(rawQuery) {
    const dd = document.getElementById("global-search-results");
    const input = document.getElementById("global-search");
    if (!dd || !state.data) return;

    const q = (rawQuery || "").trim().toLowerCase();
    if (!q) {
      closeGlobalSearchDropdown();
      return;
    }

    // 1. Matching EHR vendors
    const matchingVendors = state.data.vendors.filter((v) => {
      const grp = VENDOR_SEGMENT_GROUP[v.vendor_id] || "ambulatory";
      const grpLbl = SEGMENT_LABELS[grp] || grp;
      const hay = `${v.display_name} ${v.marketplace_name} ${v.primary_segment} ${v.vendor_id} ${grpLbl}`.toLowerCase();
      return hay.includes(q);
    });

    // 2. Matching Apps (prioritize verified & multi-EHR)
    const matchingApps = state.data.canonical_apps
      .filter((a) => !a.svc)
      .filter((a) => {
        const hay = `${a.name} ${a.dom || ""}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => (b.ec || 0) - (a.ec || 0) || (TIER_RANK[b.tier] || 0) - (TIER_RANK[a.tier] || 0))
      .slice(0, 5);

    // 3. Matching Routes (Proprietary specs + Live FHIR resources)
    const exp = state.data.api_explorer || {};
    const pspecs = exp.proprietary_specs || {};
    const fhirRoutes = exp.fhir_routes || {};
    const vmap = vendorNameMap();
    const matchingRoutes = [];

    for (const v of state.data.vendors) {
      const ps = pspecs[v.vendor_id];
      if (ps && ps.routes) {
        for (const rt of ps.routes) {
          const hay = `${rt.route} ${rt.name || ""} ${rt.protocol || ""}`.toLowerCase();
          if (hay.includes(q)) {
            matchingRoutes.push({
              mode: "proprietary",
              vid: v.vendor_id,
              vname: v.display_name,
              label: rt.route,
              sub: `${shortVendorLabel(v.display_name)} · ${rt.protocol || "Proprietary"}`,
              query: q,
            });
            if (matchingRoutes.length >= 5) break;
          }
        }
      }
      if (matchingRoutes.length >= 5) break;
    }

    if (matchingRoutes.length < 5) {
      const seenFhir = new Set();
      for (const [vid, fr] of Object.entries(fhirRoutes)) {
        if (!fr || !fr.resources) continue;
        for (const r of fr.resources) {
          if (r.type.toLowerCase().includes(q) && !seenFhir.has(`${vid}:${r.type}`)) {
            seenFhir.add(`${vid}:${r.type}`);
            matchingRoutes.push({
              mode: "fhir",
              vid,
              vname: vmap[vid] || vid,
              label: `/${r.type}`,
              sub: `${shortVendorLabel(vmap[vid] || vid)} · Live FHIR R4${r.write ? " (Write)" : " (Read)"}`,
              query: r.type,
            });
            if (matchingRoutes.length >= 5) break;
          }
        }
        if (matchingRoutes.length >= 5) break;
      }
    }

    const parts = [];
    if (matchingVendors.length > 0) {
      parts.push(`<div class="gs-group-title"><span>EHR Ecosystems</span><span class="mono">${matchingVendors.length}</span></div>`);
      for (const v of matchingVendors.slice(0, 5)) {
        const grp = SEGMENT_LABELS[VENDOR_SEGMENT_GROUP[v.vendor_id] || "ambulatory"] || "";
        const ver = v.coverage.coverage_status === "gated_unavailable" ? "Gated" : `${fmt(v.metrics.verified_api_live_apps)} apps`;
        parts.push(`
          <button type="button" class="gs-item" data-gs-kind="vendor" data-gs-id="${esc(v.vendor_id)}">
            <div class="gs-item-main">
              <div class="gs-item-title">${esc(v.display_name)}</div>
              <div class="gs-item-sub">${esc(grp)} &middot; ${esc(v.marketplace_name)}</div>
            </div>
            <span class="mono gs-item-meta">${esc(ver)}</span>
          </button>`);
      }
    }

    if (matchingApps.length > 0) {
      const cmap = categoryNameMap();
      parts.push(`<div class="gs-group-title"><span>Apps</span><span class="mono">Top ${matchingApps.length}</span></div>`);
      for (const app of matchingApps) {
        parts.push(`
          <button type="button" class="gs-item" data-gs-kind="app" data-gs-id="${esc(app.id)}">
            <div class="gs-item-main">
              <div class="gs-item-title">${esc(app.name)}</div>
              <div class="gs-item-sub">${esc(cmap[app.cat] || app.cat)}${app.dom ? ` · ${esc(app.dom)}` : ""}</div>
            </div>
            <span class="mono gs-item-meta">${app.ec} EHR${app.ec === 1 ? "" : "s"} · ${esc(app.tier)}</span>
          </button>`);
      }
    }

    if (matchingRoutes.length > 0) {
      parts.push(`<div class="gs-group-title"><span>API &amp; FHIR Routes</span><span class="mono">Top ${matchingRoutes.length}</span></div>`);
      for (const rt of matchingRoutes) {
        parts.push(`
          <button type="button" class="gs-item" data-gs-kind="route" data-gs-mode="${esc(rt.mode)}" data-gs-vid="${esc(rt.vid)}" data-gs-query="${esc(rt.query)}">
            <div class="gs-item-main">
              <div class="gs-item-title mono">${esc(rt.label)}</div>
              <div class="gs-item-sub">${esc(rt.sub)}</div>
            </div>
            <span class="mono gs-item-meta">Route &rarr;</span>
          </button>`);
      }
    }

    if (parts.length === 0) {
      dd.innerHTML = `<div class="gs-empty">No EHR, app, or API route matches <strong>${esc(rawQuery)}</strong>.</div>`;
    } else {
      dd.innerHTML = parts.join("");
    }

    dd.hidden = false;
    if (input) input.setAttribute("aria-expanded", "true");

    dd.querySelectorAll(".gs-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.gsKind;
        closeGlobalSearchDropdown();
        if (kind === "vendor") {
          state.selectedVendorId = btn.dataset.gsId;
          state.scorecardSearch = "";
          if (input) input.value = "";
          switchView("scorecard");
          renderScorecard();
          const row = document.querySelector(`#scorecard-tbody tr[data-vendor="${CSS.escape(btn.dataset.gsId)}"]`);
          if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
        } else if (kind === "app") {
          const app = state.data.canonical_apps.find((a) => a.id === btn.dataset.gsId);
          if (app) openAppModal(app);
        } else if (kind === "route") {
          openVendorInRouteBrowser(btn.dataset.gsVid, btn.dataset.gsQuery, btn.dataset.gsMode);
        }
      });
    });
  }

  // ---------------- NAVIGATION & EVENTS ----------------
  function switchView(viewId) {
    const aliasMap = {
      directory: "scorecard",
      ecosystem: "heatmap",
      "api-routes": "api-matrix",
    };
    const resolved = aliasMap[viewId] || viewId;
    const valid = ["scorecard", "heatmap", "overlap", "api-matrix", "api-explorer", "app-explorer"];
    const target = valid.includes(resolved) ? resolved : "scorecard";

    state.activeView = target;
    if (state.drawerOpen) closeVendorDrawer();
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const active = btn.dataset.view === target;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".view-panel").forEach((sec) => {
      sec.hidden = sec.id !== `view-${target}`;
    });
    if (window.location.hash !== `#${target}`) {
      history.replaceState(null, "", `#${target}`);
    }
    syncAllGridScrollbars();
  }

  function switchApiSubtab(subtabId) {
    state.apiExplorer.subtab = subtabId;
    document.querySelectorAll("[data-api-subtab]").forEach((btn) => {
      const active = btn.dataset.apiSubtab === subtabId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".api-subpanel").forEach((panel) => {
      panel.hidden = panel.id !== `subpanel-${subtabId}`;
    });
    syncAllGridScrollbars();
  }

  function wireEvents() {
    syncThemeUi();
    const themeBtn = document.getElementById("theme-toggle-btn");
    if (themeBtn) {
      themeBtn.addEventListener("click", () => {
        setTheme(isDarkTheme() ? "light" : "dark");
      });
    }

    const brandHome = document.getElementById("brand-home-link");
    if (brandHome) {
      brandHome.addEventListener("click", (e) => {
        e.preventDefault();
        switchView("scorecard");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    // Header nav utility modal triggers
    document.querySelectorAll("[data-open-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = btn.dataset.openModal;
        if (m === "methodology") openMethodologyModal();
        else if (m === "about") openAboutModal(false);
        else if (m === "correct") openCorrectionModal({});
      });
    });

    const apiJumpBtn = document.getElementById("api-matrix-jump-explorer");
    if (apiJumpBtn) {
      apiJumpBtn.addEventListener("click", () => {
        switchView("api-explorer");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    // Global Search input + Cmd/Ctrl+K shortcut
    const globalSearch = document.getElementById("global-search");
    const globalSearchShell = document.getElementById("global-search-shell");
    if (globalSearch) {
      const handleGlobalSearchChange = () => {
        const val = globalSearch.value;
        const q = val.trim().toLowerCase();
        renderGlobalSearchResults(val);

        if (state.data) {
          if (!q) {
            state.scorecardSearch = "";
            renderScorecard();
          } else {
            const hasVendorHit = state.data.vendors.some((v) => {
              const grp = VENDOR_SEGMENT_GROUP[v.vendor_id] || "ambulatory";
              const grpLbl = SEGMENT_LABELS[grp] || grp;
              const hay = `${v.display_name} ${v.marketplace_name} ${v.primary_segment} ${v.vendor_id} ${grpLbl}`.toLowerCase();
              return hay.includes(q);
            });
            if (hasVendorHit) {
              state.scorecardSearch = val;
              renderScorecard();
            } else if (state.scorecardSearch) {
              state.scorecardSearch = "";
              renderScorecard();
            }
          }
        }
      };

      globalSearch.addEventListener("input", handleGlobalSearchChange);
      globalSearch.addEventListener("search", handleGlobalSearchChange);

      globalSearch.addEventListener("focus", () => {
        if (globalSearch.value.trim()) {
          renderGlobalSearchResults(globalSearch.value);
        }
      });

      globalSearch.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          const firstItem = document.querySelector("#global-search-results .gs-item");
          if (firstItem) {
            e.preventDefault();
            firstItem.click();
          }
        } else if (e.key === "Escape") {
          closeGlobalSearchDropdown();
          globalSearch.blur();
        }
      });
    }

    document.addEventListener("click", (e) => {
      if (globalSearchShell && !globalSearchShell.contains(e.target)) {
        closeGlobalSearchDropdown();
      }
    });

    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (globalSearch) {
          e.preventDefault();
          globalSearch.focus();
          globalSearch.select();
        }
      } else if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const tag = (document.activeElement && document.activeElement.tagName) || "";
        const editable = document.activeElement && document.activeElement.isContentEditable;
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && !editable && globalSearch) {
          e.preventDefault();
          globalSearch.focus();
          globalSearch.select();
        }
      }
    });

    const aboutTrigger = document.getElementById("about-trigger-btn");
    const footerAbout = document.getElementById("footer-about-btn");
    const aboutClose = document.getElementById("about-close-btn");
    const aboutBackdrop = document.getElementById("about-modal-backdrop");
    if (aboutTrigger) aboutTrigger.addEventListener("click", () => openAboutModal(false));
    if (footerAbout) footerAbout.addEventListener("click", () => openAboutModal(false));
    if (aboutClose) aboutClose.addEventListener("click", closeAboutModal);
    if (aboutBackdrop) {
      aboutBackdrop.addEventListener("click", (e) => {
        if (e.target === aboutBackdrop) closeAboutModal();
      });
    }

    const methTrigger = document.getElementById("methodology-trigger-btn");
    const methClose = document.getElementById("methodology-close-btn");
    const methBackdrop = document.getElementById("methodology-modal-backdrop");
    if (methTrigger) methTrigger.addEventListener("click", openMethodologyModal);
    if (methClose) methClose.addEventListener("click", closeMethodologyModal);
    if (methBackdrop) {
      methBackdrop.addEventListener("click", (e) => {
        if (e.target === methBackdrop) closeMethodologyModal();
      });
    }

    const corrFooterTrigger = document.getElementById("correct-record-footer-btn");
    const corrClose = document.getElementById("correction-close-btn");
    const corrBackdrop = document.getElementById("correction-modal-backdrop");
    const corrVendorSel = document.getElementById("corr-vendor");
    const corrElementSel = document.getElementById("corr-element");
    const corrForm = document.getElementById("correction-form");
    const corrCopyBtn = document.getElementById("corr-copy-md-btn");
    const corrProposedTa = document.getElementById("corr-proposed");

    if (corrFooterTrigger) {
      corrFooterTrigger.addEventListener("click", () => openCorrectionModal({}));
    }
    if (corrClose) corrClose.addEventListener("click", closeCorrectionModal);
    if (corrBackdrop) {
      corrBackdrop.addEventListener("click", (e) => {
        if (e.target === corrBackdrop) closeCorrectionModal();
      });
    }
    if (corrVendorSel) {
      corrVendorSel.addEventListener("change", () => {
        activeCustomCorrectionSnapshot = null;
        refreshCorrectionSnapshot();
      });
    }
    if (corrElementSel) {
      corrElementSel.addEventListener("change", () => {
        if (corrElementSel.value !== "app_listing" && corrElementSel.value !== "workflow_cell") {
          activeCustomCorrectionSnapshot = null;
        }
        refreshCorrectionSnapshot();
      });
    }
    if (corrProposedTa) {
      corrProposedTa.addEventListener("input", () => corrProposedTa.classList.remove("is-invalid"));
    }
    if (corrForm) {
      corrForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const payload = collectCorrectionPayload();
        const statusBox = document.getElementById("corr-status-msg");
        if (!payload.proposedUpdate) {
          if (corrProposedTa) {
            corrProposedTa.classList.add("is-invalid");
            corrProposedTa.focus();
          }
          if (statusBox) {
            statusBox.hidden = false;
            statusBox.classList.add("is-warn");
            statusBox.textContent = "Please describe what should be updated or corrected before opening the GitHub triage issue.";
          }
          return;
        }
        const issueUrl = buildGitHubCorrectionIssueUrl(payload);
        corrForm.dataset.lastIssueUrl = issueUrl;
        window.open(issueUrl, "_blank", "noopener,noreferrer");
        if (statusBox) {
          statusBox.hidden = false;
          statusBox.classList.remove("is-warn");
          statusBox.innerHTML = `Opened pre-filled GitHub Issue for triage &mdash; click <strong>Create</strong> on GitHub to publish. <a href="${esc(issueUrl)}" target="_blank" rel="noopener noreferrer">Open link again &nearr;</a>`;
        }
      });
    }
    if (corrCopyBtn) {
      corrCopyBtn.addEventListener("click", async () => {
        const md = buildMarkdownCorrectionReport(collectCorrectionPayload());
        try {
          await navigator.clipboard.writeText(md);
          corrCopyBtn.textContent = "Copied Markdown";
          setTimeout(() => (corrCopyBtn.textContent = "Copy Markdown report"), 1800);
        } catch (err) {
          corrCopyBtn.textContent = "Copy failed";
          setTimeout(() => (corrCopyBtn.textContent = "Copy Markdown report"), 1800);
        }
      });
    }

    const copyBtn = document.getElementById("copy-prompt-btn");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const block = document.getElementById("prompt-code-block");
        if (!block) return;
        try {
          await navigator.clipboard.writeText(block.textContent || "");
          copyBtn.textContent = "Copied";
          setTimeout(() => (copyBtn.textContent = "Copy"), 1600);
        } catch (e) {
          copyBtn.textContent = "Copy failed";
          setTimeout(() => (copyBtn.textContent = "Copy"), 1600);
        }
      });
    }

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // Collapsible Rubric / Legend / Transparency Toggle Buttons
    document.querySelectorAll("[data-toggle-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = document.getElementById(btn.dataset.toggleTarget);
        if (!target) return;
        const willOpen = target.hidden;
        target.hidden = !willOpen;
        btn.setAttribute("aria-expanded", String(willOpen));
      });
    });

    // API Explorer Sub-Tab Switcher
    document.querySelectorAll("[data-api-subtab]").forEach((btn) => {
      btn.addEventListener("click", () => switchApiSubtab(btn.dataset.apiSubtab));
    });

    // Unified filter + count pills
    document.querySelectorAll("#scorecard-lenses .seg-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lid = btn.dataset.lens || "all";
        state.scorecardLens = state.scorecardLens === lid && lid !== "all" ? "all" : lid;
        renderScorecard();
      });
    });

    // Care Setting select dropdown
    const segSel = document.getElementById("scorecard-segment-select");
    if (segSel) {
      segSel.addEventListener("change", (e) => {
        state.scorecardSegment = e.target.value || "all";
        renderScorecard();
      });
    }

    // Slide-over drawer backdrop & Compare modal close
    const drawerBackdrop = document.getElementById("drawer-backdrop");
    if (drawerBackdrop) {
      drawerBackdrop.addEventListener("click", closeVendorDrawer);
    }
    const compareCloseBtn = document.getElementById("compare-close-btn");
    if (compareCloseBtn) {
      compareCloseBtn.addEventListener("click", closeCompareModal);
    }
    const compareModalBackdrop = document.getElementById("compare-modal-backdrop");
    if (compareModalBackdrop) {
      compareModalBackdrop.addEventListener("click", (e) => {
        if (e.target === compareModalBackdrop) closeCompareModal();
      });
    }

    const sortSel = document.getElementById("scorecard-sort");
    if (sortSel) {
      sortSel.addEventListener("change", (e) => {
        state.scorecardSort = e.target.value;
        state.scorecardSortDir = SCORECARD_DEFAULT_DIR[state.scorecardSort] || "desc";
        renderScorecard();
      });
    }

    // Clickable sortable headers on EHR Directory (#scorecard-table)
    document.querySelectorAll("#scorecard-table thead th.th-sortable[data-sort-key]").forEach((th) => {
      th.addEventListener("click", (e) => {
        if (e.target.closest(".th-check-box")) return;
        const key = th.dataset.sortKey;
        if (!key) return;
        if (state.scorecardSort === key) {
          state.scorecardSortDir = state.scorecardSortDir === "asc" ? "desc" : "asc";
        } else {
          state.scorecardSort = key;
          state.scorecardSortDir = SCORECARD_DEFAULT_DIR[key] || "desc";
        }
        renderScorecard();
      });
    });

    // Clickable sortable headers on API, Fees & MCP (#api-matrix-table)
    const API_SORT_DEFAULT_DIR = { name: "asc", friction: "asc" };
    document.querySelectorAll("#api-matrix-table thead th.th-sortable[data-api-sort]").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.apiSort;
        if (!key) return;
        if (state.apiMatrixSort === key) {
          state.apiMatrixSortDir = state.apiMatrixSortDir === "asc" ? "desc" : "asc";
        } else {
          state.apiMatrixSort = key;
          state.apiMatrixSortDir = API_SORT_DEFAULT_DIR[key] || "desc";
        }
        renderApiMatrix();
      });
    });

    // Clickable sortable headers on App Explorer (#explorer-table)
    const EXP_SORT_DEFAULT_DIR = { name_asc: "asc", category: "asc", marketplaces: "asc" };
    document.querySelectorAll("#explorer-table thead th.th-sortable[data-exp-sort]").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.expSort;
        if (!key) return;
        if (state.explorer.sort === key) {
          state.explorer.sortDir = state.explorer.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.explorer.sort = key;
          state.explorer.sortDir = EXP_SORT_DEFAULT_DIR[key] || "desc";
        }
        const fSort = document.getElementById("filter-sort");
        if (fSort && Array.from(fSort.options).some((opt) => opt.value === key)) {
          fSort.value = key;
        }
        state.explorer.page = 1;
        renderExplorer();
      });
    });

    const colsToggle = document.getElementById("scorecard-cols-toggle");
    if (colsToggle) {
      colsToggle.addEventListener("click", () => {
        state.scorecardExpandedCols = !state.scorecardExpandedCols;
        renderScorecard();
        syncAllGridScrollbars();
      });
    }

    document.querySelectorAll("[data-hm-metric]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.heatmapMetric = btn.dataset.hmMetric;
        document.querySelectorAll("[data-hm-metric]").forEach((b) => b.classList.toggle("active", b === btn));
        if (state.heatmapSelection) state.heatmapSelection.page = 1;
        renderHeatmap();
      });
    });

    const onFilterChange = () => {
      state.explorer.search = (document.getElementById("filter-search")?.value || "");
      state.explorer.category = (document.getElementById("filter-category")?.value || "");
      state.explorer.scope = (document.getElementById("filter-scope")?.value || "all");
      state.explorer.tier = (document.getElementById("filter-tier")?.value || "");
      const nextSort = document.getElementById("filter-sort")?.value || "ehrs_desc";
      if (nextSort !== state.explorer.sort) {
        state.explorer.sort = nextSort;
        state.explorer.sortDir = EXP_SORT_DEFAULT_DIR[nextSort] || "desc";
      }
      state.explorer.hideNoise = Boolean(document.getElementById("filter-hide-noise")?.checked);
      state.explorer.page = 1;
      renderExplorer();
    };

    ["filter-search", "filter-category", "filter-scope", "filter-tier", "filter-sort", "filter-hide-noise"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener(id === "filter-search" ? "input" : "change", onFilterChange);
    });

    const ehrFilterToggle = document.getElementById("ehr-filter-toggle-btn");
    if (ehrFilterToggle) {
      ehrFilterToggle.addEventListener("click", () => {
        state.explorer.ehrDrawerOpen = !state.explorer.ehrDrawerOpen;
        renderExplorerEhrTags();
      });
    }

    document.querySelectorAll("[data-ehr-match]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.explorer.ehrMatchMode = btn.dataset.ehrMatch;
        state.explorer.fromOverlap = false;
        state.explorer.page = 1;
        syncExplorerInputs();
        renderExplorer();
      });
    });

    const clearTagsBtn = document.getElementById("clear-ehr-tags-btn");
    if (clearTagsBtn) {
      clearTagsBtn.addEventListener("click", () => {
        state.explorer.ehrs = [];
        state.explorer.fromOverlap = false;
        state.overlapSelection = null;
        state.explorer.page = 1;
        renderOverlapMatrix();
        renderExplorer();
      });
    }

    const exportCsvBtn = document.getElementById("explorer-export-csv");
    if (exportCsvBtn) {
      exportCsvBtn.addEventListener("click", exportExplorerCsv);
    }

    const openExplorerFromOverlap = document.getElementById("overlap-open-explorer-btn");
    if (openExplorerFromOverlap) {
      openExplorerFromOverlap.addEventListener("click", () => {
        switchView("app-explorer");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    const resetBtn = document.getElementById("filter-reset");
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        state.overlapSelection = null;
        state.explorer = {
          search: "",
          ehrs: [],
          ehrMatchMode: "all",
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
        };
        syncExplorerInputs();
        renderOverlapMatrix();
        renderExplorer();
      });
    }

    const backdrop = document.getElementById("app-modal-backdrop");
    document.getElementById("modal-close").onclick = () => (backdrop.hidden = true);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        backdrop.hidden = true;
        closeVendorDrawer();
        closeCompareModal();
        closeAboutModal();
        closeMethodologyModal();
        closeCorrectionModal();
        closeGlobalSearchDropdown();
      }
    });

    // View 5: API & Route Explorer controls
    const diffA = document.getElementById("diff-vendor-a");
    const diffB = document.getElementById("diff-vendor-b");
    const diffGaps = document.getElementById("diff-only-gaps");
    if (diffA) {
      diffA.addEventListener("change", () => {
        state.apiExplorer.vendorA = diffA.value;
        renderGapDiff();
      });
    }
    if (diffB) {
      diffB.addEventListener("change", () => {
        state.apiExplorer.vendorB = diffB.value;
        renderGapDiff();
      });
    }
    if (diffGaps) {
      diffGaps.addEventListener("change", () => {
        state.apiExplorer.onlyGaps = diffGaps.checked;
        renderGapDiff();
      });
    }
    document.querySelectorAll(".preset-btn[data-pair]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [a, b] = btn.dataset.pair.split(",");
        state.apiExplorer.vendorA = a;
        state.apiExplorer.vendorB = b;
        if (diffA) diffA.value = a;
        if (diffB) diffB.value = b;
        renderGapDiff();
      });
    });

    const routeVendor = document.getElementById("route-vendor-select");
    const routeSearch = document.getElementById("route-search");
    const routeWriteOnly = document.getElementById("route-write-only");
    document.querySelectorAll("[data-route-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.apiExplorer.routeMode = btn.dataset.routeMode;
        document.querySelectorAll("[data-route-mode]").forEach((b) => b.classList.toggle("active", b === btn));
        populateRouteVendorSelect();
        renderRouteBrowser();
      });
    });
    if (routeVendor) {
      routeVendor.addEventListener("change", () => {
        state.apiExplorer.routeVendor = routeVendor.value;
        renderRouteBrowser();
      });
    }
    if (routeSearch) {
      routeSearch.addEventListener("input", () => {
        state.apiExplorer.routeSearch = routeSearch.value;
        renderRouteBrowser();
      });
    }
    if (routeWriteOnly) {
      routeWriteOnly.addEventListener("change", () => {
        state.apiExplorer.routeWriteOnly = routeWriteOnly.checked;
        renderRouteBrowser();
      });
    }
  }

  // ---------------- VIEW 5: API & ROUTE EXPLORER ----------------
  const WF_META = {
    fhir_rw: { label: "FHIR R/W", short: "FHIR R/W", rank: 4 },
    prop_write: { label: "Prop. Write", short: "Prop W", rank: 3 },
    prop_only: { label: "Prop. Only", short: "Prop", rank: 2 },
    fhir_read: { label: "FHIR Read", short: "Read", rank: 1 },
    none_gated: { label: "Gap / Gated", short: "Gap", rank: 0 },
  };

  const PROV_META = {
    live_probed: "Live Probed",
    official_public_spec: "Official Public Spec",
    nda_triangulated: "Partner-Gated / Inferred",
  };

  function wfPill(status, compact = false) {
    const m = WF_META[status] || WF_META.none_gated;
    return `<span class="wf-pill wf-${esc(status)}">${esc(compact ? m.short : m.label)}</span>`;
  }

  function provPill(prov) {
    const lbl = PROV_META[prov] || "Partner-Gated / Inferred";
    return `<span class="prov-pill prov-${esc(prov || "nda_triangulated")}">${esc(lbl)}</span>`;
  }

  function populateRouteVendorSelect() {
    const sel = document.getElementById("route-vendor-select");
    if (!sel) return;
    const exp = state.data.api_explorer || {};
    const pspecs = exp.proprietary_specs || {};
    const isProp = state.apiExplorer.routeMode === "proprietary";
    sel.innerHTML = "";

    if (isProp) {
      const optAll = document.createElement("option");
      optAll.value = "__all__";
      optAll.textContent = `All Open-Spec EHRs (${fmt(state.data.summary.total_proprietary_spec_routes)} unit-typed routes/specs/tools)`;
      sel.appendChild(optAll);
    }

    for (const v of state.data.vendors) {
      const opt = document.createElement("option");
      opt.value = v.vendor_id;
      if (isProp) {
        const ps = pspecs[v.vendor_id] || {};
        const rc = ps.route_count || 0;
        const ulbl = ps.route_unit_label || "routes";
        const tag = rc > 0 ? `${rc} ${ulbl}` : ps.spec_transparency === "closed_post_acute" ? "Closed" : "Partner-Gated";
        opt.textContent = `${v.display_name} (${tag})`;
      } else {
        const fr = (exp.fhir_routes && exp.fhir_routes[v.vendor_id]) || {};
        opt.textContent = `${v.display_name} (${fr.resource_count || 0} FHIR resources · ${fr.write_count || 0} W)`;
      }
      sel.appendChild(opt);
    }

    if (!isProp && state.apiExplorer.routeVendor === "__all__") {
      state.apiExplorer.routeVendor = "epic";
    }
    sel.value = state.apiExplorer.routeVendor;
    if (!sel.value) {
      state.apiExplorer.routeVendor = sel.options[0] ? sel.options[0].value : "epic";
      sel.value = state.apiExplorer.routeVendor;
    }
  }

  function populateApiExplorerSelects() {
    for (const id of ["diff-vendor-a", "diff-vendor-b"]) {
      const sel = document.getElementById(id);
      if (!sel) continue;
      sel.innerHTML = "";
      for (const v of state.data.vendors) {
        const opt = document.createElement("option");
        opt.value = v.vendor_id;
        opt.textContent = v.display_name;
        sel.appendChild(opt);
      }
    }
    const diffA = document.getElementById("diff-vendor-a");
    const diffB = document.getElementById("diff-vendor-b");
    if (diffA) diffA.value = state.apiExplorer.vendorA;
    if (diffB) diffB.value = state.apiExplorer.vendorB;
    populateRouteVendorSelect();
  }

  function renderTransparencyStrip() {
    const el = document.getElementById("spec-transparency-strip");
    const exp = state.data.api_explorer;
    if (!el || !exp || !exp.proprietary_specs) return;

    const groups = {
      open_public_spec: [],
      partial_public_spec: [],
      nda_partner_gated: [],
      closed_post_acute: [],
    };
    for (const v of state.data.vendors) {
      const ps = exp.proprietary_specs[v.vendor_id] || {};
      const key = ps.spec_transparency || "nda_partner_gated";
      if (!groups[key]) groups[key] = [];
      const ulbl = ps.route_unit_label ? ` ${ps.route_unit_label}` : "";
      groups[key].push(
        ps.route_count > 0 ? `${shortVendorLabel(v.display_name)} (${ps.route_count}${ulbl})` : shortVendorLabel(v.display_name)
      );
    }

    const cards = [
      { title: "Open Public Proprietary Spec", count: `${groups.open_public_spec.length} EHRs`, list: groups.open_public_spec.join(", ") },
      { title: "Partial Public Spec (WSDL/USCDI)", count: `${groups.partial_public_spec.length} EHRs`, list: groups.partial_public_spec.join(", ") },
      { title: "Partner-Gated / Registration Required", count: `${groups.nda_partner_gated.length} EHRs`, list: groups.nda_partner_gated.join(", ") },
      { title: "Closed / Non-CEHRT (No Public API)", count: `${groups.closed_post_acute.length} EHRs`, list: groups.closed_post_acute.join(", ") },
    ];

    el.innerHTML = cards
      .map(
        (c) => `
      <div class="transp-card">
        <div class="transp-title">${esc(c.title)}</div>
        <div class="transp-count">${esc(c.count)}</div>
        <div class="transp-vendors">${esc(c.list || "—")}</div>
      </div>`
      )
      .join("");

    const ticker = document.getElementById("spec-transparency-ticker");
    if (ticker) {
      ticker.innerHTML = `
        <span class="transp-tick-item"><span class="transp-tick-dot open"></span>Open Public: <strong class="mono">${groups.open_public_spec.length}</strong></span>
        <span class="transp-tick-item"><span class="transp-tick-dot partial"></span>Partial: <strong class="mono">${groups.partial_public_spec.length}</strong></span>
        <span class="transp-tick-item"><span class="transp-tick-dot gated"></span>Partner-Gated: <strong class="mono">${groups.nda_partner_gated.length}</strong></span>
        <span class="transp-tick-item"><span class="transp-tick-dot closed"></span>Closed: <strong class="mono">${groups.closed_post_acute.length}</strong></span>
        <span class="hint-text" style="margin-left:auto;"><strong class="mono">${fmt(state.data.summary.total_proprietary_spec_routes)}</strong> unit-typed primary-source routes/specs/tools harvested</span>
      `;
    }
  }

  function effectiveAccessTier(cell) {
    if (!cell) return "none";
    if (cell.write_access_tier && cell.write_access_tier !== "no_write") return cell.write_access_tier;
    return cell.access_tier || "none";
  }

  function renderGapDiff() {
    const exp = state.data.api_explorer;
    if (!exp) return;
    const vmap = vendorNameMap();
    const va = state.apiExplorer.vendorA;
    const vb = state.apiExplorer.vendorB;
    const nameA = vmap[va] || va;
    const nameB = vmap[vb] || vb;

    document.getElementById("diff-head-a").textContent = nameA;
    document.getElementById("diff-head-b").textContent = nameB;

    let aWriteAdv = 0;
    let bWriteAdv = 0;
    let bothWrite = 0;
    let bothGap = 0;

    const renderCellDetail = (cell) => {
      const tags = (cell.matched_prop_routes || [])
        .slice(0, 3)
        .map((r) => `<span class="res-tag">${esc(r.split(" (")[0])}</span>`)
        .join("");
      const more = cell.matched_prop_count > 3 ? `<span class="res-tag">+${cell.matched_prop_count - 3} specs</span>` : "";
      const emp =
        cell.mkt_app_evidence_count > 0
          ? `<div class="emp-evidence">Marketplace evidence: <strong>${fmt(cell.mkt_app_evidence_count)}</strong> live apps in ${esc(cell.mkt_app_evidence_category)}</div>`
          : "";
      const accTag = accessTierTag(effectiveAccessTier(cell));
      return `
        <div class="controls-inline" style="gap:6px;">
          ${wfPill(cell.status)}
          ${accTag}
          ${provPill(cell.spec_provenance)}
        </div>
        <div class="route-note">${esc(cell.route)}</div>
        ${tags ? `<div class="api-res-list" style="max-width:none;">${tags}${more}</div>` : ""}
        ${emp}
      `;
    };

    const rowsHtml = exp.workflows
      .map((wf) => {
        const ca = (exp.matrix[wf.id] || {})[va] || { status: "none_gated", route: "—" };
        const cb = (exp.matrix[wf.id] || {})[vb] || { status: "none_gated", route: "—" };
        const ra = (WF_META[ca.status] || WF_META.none_gated).rank;
        const rb = (WF_META[cb.status] || WF_META.none_gated).rank;
        const aWrites = ra >= 2;
        const bWrites = rb >= 2;

        if (aWrites && bWrites) bothWrite++;
        else if (aWrites && !bWrites) aWriteAdv++;
        else if (!aWrites && bWrites) bWriteAdv++;
        else bothGap++;

        const isDiff = ca.status !== cb.status || effectiveAccessTier(ca) !== effectiveAccessTier(cb);
        if (state.apiExplorer.onlyGaps && !isDiff) return "";

        let signalHtml = '<span class="badge badge-neutral">Parity</span>';
        if (ra > rb) {
          signalHtml = `<span class="badge badge-complete">${esc(shortVendorLabel(nameA))} Deeper</span>`;
        } else if (rb > ra) {
          signalHtml = `<span class="badge badge-partial">${esc(shortVendorLabel(nameB))} Deeper</span>`;
        } else if (ra === 0 && rb === 0) {
          signalHtml = '<span class="badge badge-gated">Gap in Both</span>';
        } else if (effectiveAccessTier(ca) !== effectiveAccessTier(cb)) {
          const pubA = effectiveAccessTier(ca) === "public_self_serve";
          const pubB = effectiveAccessTier(cb) === "public_self_serve";
          if (pubA && !pubB) signalHtml = `<span class="badge badge-complete">${esc(shortVendorLabel(nameA))} Self-Serve</span>`;
          else if (pubB && !pubA) signalHtml = `<span class="badge badge-partial">${esc(shortVendorLabel(nameB))} Self-Serve</span>`;
        }

        return `
        <tr class="${isDiff ? "gap-row-diff" : ""}">
          <td>
            <div class="hm-cat-name">${esc(wf.label)}</div>
            <div class="vendor-cell-sub">${esc(wf.domain)}</div>
          </td>
          <td>${renderCellDetail(ca)}</td>
          <td>${renderCellDetail(cb)}</td>
          <td>${signalHtml}</td>
        </tr>`;
      })
      .join("");

    document.getElementById("gap-summary-strip").innerHTML = `
      <div class="gap-stat-box">
        <div class="gap-stat-label">Write / Action Advantage (${esc(shortVendorLabel(nameA))})</div>
        <div class="gap-stat-val">${aWriteAdv} workflows</div>
      </div>
      <div class="gap-stat-box">
        <div class="gap-stat-label">Write / Action Advantage (${esc(shortVendorLabel(nameB))})</div>
        <div class="gap-stat-val">${bWriteAdv} workflows</div>
      </div>
      <div class="gap-stat-box">
        <div class="gap-stat-label">Both Support Write / Action</div>
        <div class="gap-stat-val">${bothWrite} / ${exp.workflows.length}</div>
      </div>
      <div class="gap-stat-box">
        <div class="gap-stat-label">Read-Only or Gap in Both</div>
        <div class="gap-stat-val">${bothGap} / ${exp.workflows.length}</div>
      </div>
    `;

    document.getElementById("gap-diff-tbody").innerHTML =
      rowsHtml || '<tr><td colspan="4" class="hint-text" style="text-align:center;padding:18px;">No workflow status or access-tier differences between these two EHRs.</td></tr>';

    const fa = exp.fhir_routes[va] || { resources: [] };
    const fb = exp.fhir_routes[vb] || { resources: [] };
    const setA = new Set(fa.resources.map((r) => r.type));
    const setB = new Set(fb.resources.map((r) => r.type));
    const onlyA = [...setA].filter((x) => !setB.has(x)).sort();
    const onlyB = [...setB].filter((x) => !setA.has(x)).sort();
    const wrOnlyA = fa.generic_r4_facade ? [] : fa.resources.filter((r) => r.write).map((r) => r.type);
    const wrOnlyB = fb.generic_r4_facade ? [] : fb.resources.filter((r) => r.write).map((r) => r.type);

    const renderFhirWriteSummary = (fr, wrList) => {
      if (wrList.length) {
        const tierLbl = fr.write_access_tier === "public_self_serve" ? "Public Self-Serve" : "Partner-Gated";
        return `<div class="route-note"><strong>Verified FHIR Write (${wrList.length} · ${tierLbl}):</strong> ${esc(wrList.slice(0, 24).join(", "))}${wrList.length > 24 ? ` (+${wrList.length - 24} more)` : ""}</div>`;
      }
      if (fr.generic_r4_facade) {
        const rawW = fr.raw_metadata_write_count || 0;
        return `<div class="route-note"><em><strong>Metadata-Only Writes (0 live writes):</strong> ${esc(fr.facade_note || `Generic FHIR server engine advertises ${rawW} raw /metadata writes, but production third-party FHIR writes are policy-disabled (read-only).`)}</em></div>`;
      }
      if (fr.write_count > 0) {
        return `<div class="route-note"><strong>Documented Partner FHIR Write (${fr.write_count}):</strong> ${esc(fr.facade_note || "Partner-contract FHIR R4 writes documented outside public consumer /metadata.")}</div>`;
      }
      return `<div class="route-note"><strong>Verified FHIR Write:</strong> None (read-only /metadata)</div>`;
    };

    document.getElementById("fhir-diff-block").innerHTML = `
      <div class="subhead-row" style="margin-bottom:4px;">
        <strong>Live FHIR R4 <code>/metadata</code> Resource Diff</strong>
        <span class="mono hint-text">${esc(shortVendorLabel(nameA))}: ${setA.size} resources (${fa.write_count || 0} W) vs. ${esc(shortVendorLabel(nameB))}: ${setB.size} resources (${fb.write_count || 0} W)</span>
      </div>
      <div class="fhir-diff-grid">
        <div class="fhir-diff-col">
          <h4>In ${esc(nameA)} Only (${onlyA.length} FHIR resources)</h4>
          <div class="api-res-list" style="max-width:none;">
            ${
              onlyA.length
                ? onlyA.slice(0, 32).map((r) => `<span class="res-tag">${esc(r)}</span>`).join("") +
                  (onlyA.length > 32 ? `<span class="res-tag">+${onlyA.length - 32} more</span>` : "")
                : '<span class="hint-text">None (all resources also in Vendor B)</span>'
            }
          </div>
          ${renderFhirWriteSummary(fa, wrOnlyA)}
        </div>
        <div class="fhir-diff-col">
          <h4>In ${esc(nameB)} Only (${onlyB.length} FHIR resources)</h4>
          <div class="api-res-list" style="max-width:none;">
            ${
              onlyB.length
                ? onlyB.slice(0, 32).map((r) => `<span class="res-tag">${esc(r)}</span>`).join("") +
                  (onlyB.length > 32 ? `<span class="res-tag">+${onlyB.length - 32} more</span>` : "")
                : '<span class="hint-text">None (all resources also in Vendor A)</span>'
            }
          </div>
          ${renderFhirWriteSummary(fb, wrOnlyB)}
        </div>
      </div>
    `;
  }

  function renderWorkflowMatrix() {
    const exp = state.data.api_explorer;
    if (!exp) return;
    const vendors = getVisibleVendors();
    const isComparing = state.compare.active && state.compare.selected.length > 0;
    const sel = state.apiExplorer.selectedWfCell;

    const head = `<tr><th data-col-idx="0">Operational Workflow / Data Category</th>${vendors
      .map((v, idx) => renderVendorColHeader(v, idx + 1, "hm-vcol"))
      .join("")}</tr>`;

    const body = exp.workflows
      .map((wf) => {
        const cells = vendors
          .map((v) => {
            const c = (exp.matrix[wf.id] || {})[v.vendor_id] || { status: "none_gated", route: "—" };
            const isSel = sel && sel.wfId === wf.id && sel.vendorId === v.vendor_id;
            const acc = effectiveAccessTier(c);
            const accTag = accessTierTag(acc);
            return `<td class="wf-cell${isSel ? " wf-selected" : ""}" data-wf="${esc(wf.id)}" data-vid="${esc(v.vendor_id)}" title="${esc(v.display_name)} · ${esc(wf.label)} [${PROV_META[c.spec_provenance] || ""} · access: ${acc}]: ${esc(c.route)}"><div class="ef-cell-stack" style="align-items:center;gap:2px;">${wfPill(c.status, true)}${accTag}</div></td>`;
          })
          .join("");
        return `
          <tr>
            <td>
              <div class="hm-cat-name">${esc(wf.label)}</div>
              <div class="vendor-cell-sub">${esc(wf.domain)}</div>
            </td>
            ${cells}
          </tr>`;
      })
      .join("");

    const tbl = document.getElementById("wf-matrix-table");
    tbl.classList.toggle("is-comparing", isComparing);
    tbl.innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;

    bindHeaderPinButtons(tbl);
    attachCrosshairHover(tbl);

    tbl.querySelectorAll(".wf-cell").forEach((td) => {
      td.addEventListener("click", () => {
        state.apiExplorer.selectedWfCell = { wfId: td.dataset.wf, vendorId: td.dataset.vid };
        renderWorkflowMatrix();
        renderWfInspector();
      });
    });

    renderWfInspector();
    syncAllGridScrollbars();
  }

  function renderWfInspector() {
    const box = document.getElementById("wf-cell-inspector");
    const sel = state.apiExplorer.selectedWfCell;
    if (!box || !sel) {
      if (box) box.hidden = true;
      return;
    }
    const exp = state.data.api_explorer;
    const vmap = vendorNameMap();
    const wf = exp.workflows.find((w) => w.id === sel.wfId);
    const c = (exp.matrix[sel.wfId] || {})[sel.vendorId];
    if (!wf || !c) return;

    const matchedTags = (c.matched_prop_routes || [])
      .map((r) => `<span class="res-tag">${esc(r)}</span>`)
      .join("");
    const accTag = accessTierTag(effectiveAccessTier(c));

    box.hidden = false;
    box.innerHTML = `
      <div class="subhead-row" style="margin-bottom:6px;">
        <div class="controls-inline">
          <strong>${esc(vmap[sel.vendorId] || sel.vendorId)} &middot; ${esc(wf.label)}</strong>
          ${wfPill(c.status)}
          ${accTag}
          ${provPill(c.spec_provenance)}
        </div>
        <div class="controls-inline">
          <a href="${esc(c.doc_url)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Official API docs &nearr;</a>
          <button type="button" id="wf-insp-correct" class="ghost-btn btn-sm">Correct this cell</button>
          <button type="button" id="wf-insp-close" class="ghost-btn btn-sm">Close</button>
        </div>
      </div>
      <p style="margin:0 0 6px;font-size:13px;"><strong>Route &amp; Mechanism:</strong> ${esc(c.route)}</p>
      <div class="hint-text" style="margin-bottom:6px;">
        <strong>2-Axis Classification:</strong>
        Protocol: <span class="mono">${esc(c.protocol_direction || c.status)}</span> &middot;
        FHIR: <span class="mono">${esc(c.fhir_support || "—")}</span> &middot;
        Read Access: <span class="mono">${esc(c.access_tier || "—")}</span> &middot;
        Write Access: <span class="mono">${esc(c.write_access_tier || "no_write")}</span>
      </div>
      ${
        matchedTags
          ? `<div style="margin:6px 0 8px;">
               <div class="hint-text" style="margin-bottom:4px;"><strong>Harvested Primary-Source Proprietary / Provider Routes (${c.matched_prop_count}):</strong></div>
               <div class="api-res-list" style="max-width:none;">${matchedTags}</div>
             </div>`
          : ""
      }
      <div class="hint-text" style="line-height:1.6;">
        <span><strong>Verified Live FHIR Read:</strong> <span class="mono">${c.fhir_read.length ? esc(c.fhir_read.join(", ")) : "None in /metadata"}</span></span>
        &nbsp;&middot;&nbsp;
        <span><strong>Verified Live FHIR Write:</strong> <span class="mono">${c.fhir_write.length ? esc(c.fhir_write.join(", ")) : c.generic_r4_facade ? "Read-only · W disabled (0 live writes)" : "None in /metadata"}</span></span>
        ${c.fhir_ops.length ? `&nbsp;&middot;&nbsp;<span><strong>Operations:</strong> <span class="mono">${esc(c.fhir_ops.join(", "))}</span></span>` : ""}
        &nbsp;&middot;&nbsp;
        <span><strong>Empirical Marketplace Evidence:</strong> <span class="mono">${fmt(c.mkt_app_evidence_count)}</span> live apps in ${esc(c.mkt_app_evidence_category || "this domain")}</span>
      </div>
    `;
    document.getElementById("wf-insp-correct").onclick = () => {
      const vName = vmap[sel.vendorId] || sel.vendorId;
      const snap =
        `Workflow Cell: ${vName} × ${wf.label}\n` +
        `Status: ${c.status} (${c.spec_provenance}) | Access: ${c.access_tier || "—"} | Write Access: ${c.write_access_tier || "no_write"}\n` +
        `Route / Mechanism: ${c.route}\n` +
        `Doc URL: ${c.doc_url || "—"}\n` +
        `Live FHIR Read: ${c.fhir_read.length ? c.fhir_read.join(", ") : "None"} · Write: ${c.fhir_write.length ? c.fhir_write.join(", ") : "None"}`;
      openCorrectionModal({
        vendorId: sel.vendorId,
        element: "workflow_cell",
        elementDetail: `${vName} × ${wf.label}`,
        issueType: "API / FHIR / Commercial Fee Update",
        customSnapshot: snap,
      });
    };
    document.getElementById("wf-insp-close").onclick = () => {
      state.apiExplorer.selectedWfCell = null;
      renderWorkflowMatrix();
    };
  }

  function renderRouteBrowser() {
    const exp = state.data.api_explorer;
    if (!exp) return;
    const vmap = vendorNameMap();
    const mode = state.apiExplorer.routeMode;
    const vid = state.apiExplorer.routeVendor;
    const q = (state.apiExplorer.routeSearch || "").trim().toLowerCase();
    const writeOnly = state.apiExplorer.routeWriteOnly;
    const metaEl = document.getElementById("route-browser-meta");
    const thead = document.getElementById("route-browser-thead");
    const tbody = document.getElementById("route-browser-tbody");

    const isWriteMethod = (m) => /post|put|patch|delete|write/i.test(m) && !/read\/query/i.test(m);

    if (mode === "proprietary") {
      const pspecs = exp.proprietary_specs || {};
      thead.innerHTML = `
        <tr>
          ${vid === "__all__" ? "<th>EHR Vendor</th>" : ""}
          <th>Route / Action / Tool</th>
          <th>Protocol &amp; Provenance</th>
          <th>Methods</th>
          <th>Mapped Workflows</th>
          <th>Primary Spec</th>
        </tr>`;

      let items = [];
      if (vid === "__all__") {
        for (const v of state.data.vendors) {
          const ps = pspecs[v.vendor_id];
          if (!ps || !ps.routes.length) continue;
          for (const rt of ps.routes) {
            items.push({ vid: v.vendor_id, vname: v.display_name, ...rt });
          }
        }
      } else {
        const ps = pspecs[vid];
        if (!ps || !ps.routes.length) {
          metaEl.innerHTML = `
            <div>
              <strong>${esc(vmap[vid] || vid)}</strong> &middot; ${provPill("nda_triangulated")}
              &mdash; ${esc((ps && ps.transparency_note) || "Proprietary API docs require partner registration.")}
            </div>
            <div><a href="${esc((ps && ps.primary_spec_url) || "#")}" target="_blank" rel="noopener">Developer Portal &nearr;</a></div>
          `;
          tbody.innerHTML = `<tr><td colspan="5" class="hint-text" style="text-align:center;padding:22px;">No publicly unauthenticated proprietary API specification is published by <strong>${esc(vmap[vid] || vid)}</strong>. Switch to <em>Live FHIR R4 (/metadata)</em> above or check inferred marketplace app counts in the Workflow Matrix.</td></tr>`;
          return;
        }
        items = ps.routes.map((rt) => ({ vid, vname: vmap[vid] || vid, ...rt }));
      }

      const filtered = items.filter((r) => {
        if (writeOnly && !(r.methods || []).some(isWriteMethod)) return false;
        if (q) {
          const hay = `${r.vname} ${r.route} ${r.name} ${r.protocol} ${r.category} ${(r.workflows || []).join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (vid === "__all__") {
        const openSpecCount = Object.values(pspecs).filter((p) => p && p.route_count > 0).length;
        metaEl.innerHTML = `
          <div>
            <strong>Global Search Across ${openSpecCount} Public-Spec EHRs</strong> &middot;
            Showing <span class="mono">${fmt(Math.min(filtered.length, 200))}</span> of <span class="mono">${fmt(filtered.length)}</span> matching items
            (out of <span class="mono">${fmt(items.length)}</span> unit-typed routes/specs/tools)
          </div>
          <div class="hint-text">Try searching <code>appointment</code>, <code>claim</code>, <code>note</code>, <code>SaveNote</code>, <code>mcp</code>, or <code>webhook</code></div>
        `;
      } else {
        const ps = pspecs[vid];
        const ulbl = ps.route_unit_label || "routes";
        metaEl.innerHTML = `
          <div>
            <strong>${esc(vmap[vid] || vid)}</strong> &middot;
            <span class="mono">${fmt(ps.route_count)} ${esc(ulbl)}</span> &middot;
            Showing <span class="mono">${fmt(Math.min(filtered.length, 200))}</span> of <span class="mono">${fmt(filtered.length)}</span>
          </div>
          <div class="mono">
            SHA-256: <code>${esc(ps.sha256 || "—")}</code> &middot;
            <a href="${esc(ps.primary_spec_url)}" target="_blank" rel="noopener">Official Spec &nearr;</a>
          </div>
          <div class="hint-text" style="width:100%;">${esc(ps.transparency_note)}</div>
        `;
      }

      const slice = filtered.slice(0, 200);
      tbody.innerHTML =
        slice
          .map(
            (r) => `
          <tr>
            ${vid === "__all__" ? `<td><strong>${esc(shortVendorLabel(r.vname))}</strong></td>` : ""}
            <td class="mono" style="max-width:300px;word-break:break-word;"><strong>${esc(r.route)}</strong>${r.name && r.name !== r.route ? `<div class="vendor-cell-sub">${esc(r.name)}</div>` : ""}</td>
            <td>
              <div style="font-size:12px;">${esc(r.protocol)}</div>
              <div style="margin-top:3px;">${provPill(r.provenance)}</div>
            </td>
            <td>${(r.methods || []).map((m) => `<span class="verb-pill ${isWriteMethod(m) ? "verb-write" : "verb-read"}">${esc(m)}</span>`).join("")}</td>
            <td>${(r.workflows || []).filter((w) => w !== "other").slice(0, 3).map((w) => `<span class="res-tag">${esc(w.replace(/_/g, " "))}</span>`).join("") || '<span class="hint-text">general</span>'}</td>
            <td style="white-space:nowrap;font-size:12px;"><a href="${esc(r.doc_url)}" target="_blank" rel="noopener">Docs &nearr;</a></td>
          </tr>`
          )
          .join("") || `<tr><td colspan="${vid === "__all__" ? 6 : 5}" class="hint-text" style="text-align:center;padding:18px;">No proprietary routes match your filter.</td></tr>`;
      return;
    }

    // Live FHIR R4 (/metadata) mode
    thead.innerHTML = `
      <tr>
        <th>FHIR R4 Resource &amp; Route</th>
        <th>HTTP Verbs / Interactions</th>
        <th>FHIR Operations</th>
        <th>Supported Search Parameters</th>
      </tr>`;

    const fr = exp.fhir_routes[vid];
    if (!fr || !fr.resources.length) {
      metaEl.innerHTML = `
        <div><strong>${esc(vmap[vid] || vid)}</strong> &mdash; No publicly reachable FHIR R4 <code>/metadata</code> CapabilityStatement available (exempt post-acute EHR or unreachable service base URL).</div>
      `;
      tbody.innerHTML = '<tr><td colspan="4" class="hint-text" style="text-align:center;padding:20px;">No live public FHIR R4 routes published by this vendor.</td></tr>';
      return;
    }

    const filtered = fr.resources.filter((r) => {
      if (writeOnly && !r.write) return false;
      if (q && !r.type.toLowerCase().includes(q) && !r.ops.join(" ").toLowerCase().includes(q)) return false;
      return true;
    });

    const tierBadge =
      fr.write_count > 0 && fr.write_access_tier === "public_self_serve"
        ? '<span class="ef-pill ef-pill-teal">Public Self-Serve Writes</span>'
        : fr.write_count > 0
        ? '<span class="ef-pill ef-pill-amber">Partner-Gated Writes</span>'
        : '<span class="ef-pill ef-pill-muted">Verified Read-Only</span>';

    metaEl.innerHTML = `
      <div>
        <strong>${esc(vmap[vid] || vid)}</strong> &middot; ${provPill("live_probed")} &middot; ${tierBadge} &middot;
        <span class="mono">${fr.resource_count} FHIR R4 resources (${fr.write_count} verified write-capable)</span> &middot;
        Showing <span class="mono">${filtered.length}</span> routes
      </div>
      <div class="mono">
        SHA-256: <code>${esc(fr.sha256 || "—")}</code> &middot;
        ${fr.source_url ? `<a href="${esc(fr.source_url)}" target="_blank" rel="noopener">Live /metadata &nearr;</a>` : ""}
      </div>
      ${
        fr.generic_r4_facade
          ? `<div class="route-facade-warn"><strong>Metadata-Only Writes (0 live writes):</strong> Raw <code>/metadata</code> advertises ${fr.raw_metadata_write_count || 0} base R4 writes, but verified third-party writes = <strong>0</strong>. ${esc(fr.facade_note || "Generic FHIR engine writes are policy-disabled in production.")}</div>`
          : fr.facade_note
          ? `<div class="hint-text" style="width:100%;"><strong>Verification Note:</strong> ${esc(fr.facade_note)}</div>`
          : ""
      }
    `;

    const verbLabel = (m) => {
      if (m === "read" || m === "vread") return '<span class="verb-pill verb-read">GET /{id}</span>';
      if (m === "search-type") return '<span class="verb-pill verb-read">GET /search</span>';
      if (m === "create") return '<span class="verb-pill verb-write">POST</span>';
      if (m === "update") return '<span class="verb-pill verb-write">PUT</span>';
      if (m === "patch") return '<span class="verb-pill verb-write">PATCH</span>';
      if (m === "delete") return '<span class="verb-pill verb-write">DELETE</span>';
      return `<span class="verb-pill verb-read">${esc(m)}</span>`;
    };

    tbody.innerHTML =
      filtered
        .map(
          (r) => `
        <tr>
          <td class="mono"><strong>/${esc(r.type)}</strong></td>
          <td>${r.methods.map(verbLabel).join("")}</td>
          <td>${r.ops.length ? r.ops.map((o) => `<span class="verb-pill verb-op">${esc(o)}</span>`).join("") : '<span class="hint-text">—</span>'}</td>
          <td class="mono" style="font-size:11px;color:var(--ink-secondary);max-width:340px;">${r.params.length ? esc(r.params.join(", ")) : "—"}</td>
        </tr>`
        )
        .join("") || '<tr><td colspan="4" class="hint-text" style="text-align:center;padding:18px;">No FHIR routes match your filter.</td></tr>';
  }

  function renderFieldFindings() {
    const grid = document.getElementById("field-findings-grid");
    const band = document.getElementById("field-findings-band");
    const toggleBtn = document.getElementById("findings-toggle-btn");
    if (!grid || !state.data) return;

    const d = state.data;
    const summ = d.summary;
    const nVendors = d.vendors.length;
    const vById = {};
    for (const v of d.vendors) vById[v.vendor_id] = v;

    // 1. Verified FHIR R4 Public vs Partner Writes + Facade Reconciliation
    const pubFhir = summ.fhir_public_write_vendors || 0;
    const partFhir = summ.fhir_partner_write_vendors || 0;
    const facadeCnt = d.vendors.filter((v) => v.api_capabilities.is_fhir_engine_facade).length;

    // 2. Official Runtime MCP & Open BYOM AI Posture
    const rtMcp = summ.official_runtime_mcp_vendors || 0;
    const docsMcp = d.vendors.filter((v) => (v.mcp_and_ai || {}).mcp_classification === "docs_mcp_only").length;
    const outMcp = d.vendors.filter((v) => (v.mcp_and_ai || {}).mcp_classification === "outbound_mcp_client").length;
    const openByom = summ.open_byom_rw_vendors || 0;

    // 3. Pricing Transparency & Commercial Friction Wall
    const transpPrice = summ.transparent_pricing_vendors || 0;
    const highFric = d.vendors.filter((v) => v.commercial_terms.commercial_friction_level === "High").length;
    const lowFricVendors = d.vendors
      .filter((v) => v.commercial_terms.commercial_friction_level === "Low")
      .map((v) => shortVendorLabel(v.display_name));

    // 4. Event-Driven / Public Webhook Gap (vs. SMART Launch & Bulk FHIR)
    const ae = d.api_explorer;
    const wfCount = (wfId, status) =>
      Object.values((ae.matrix && ae.matrix[wfId]) || {}).filter((c) => c.status === status).length;
    const smartFhir = wfCount("embedded_ui_cds", "fhir_rw");
    const bulkFhir = wfCount("bulk_export", "fhir_rw");
    const webhookGated = wfCount("webhooks_events", "none_gated");

    // 5. Multi-EHR ceiling & exclusivity (software apps only)
    const swApps = d.canonical_apps.filter((a) => !a.svc);
    const maxEhrs = swApps.reduce((mx, a) => Math.max(mx, a.ec || 0), 0);
    const ceilingNames = swApps
      .filter((a) => a.ec === maxEhrs)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => a.name.replace(/,?\s*Inc\.?$/i, ""))
      .slice(0, 3);
    const exclSw = swApps.filter((a) => a.ec === 1).length;
    const exclPct = ((100 * exclSw) / Math.max(1, swApps.length)).toFixed(1);

    // 6. Open-Spec Paradox (unit-typed specs: Healthie GraphQL, Medplum FHIR+MCP, CharmHealth 20 MCP tools, DrChrono OpenAPI)
    const healthieRoutes = (ae.proprietary_specs.healthie || {}).route_count || 0;
    const charmTools = (ae.proprietary_specs.charmhealth || {}).route_count || 0;
    const medplumWrites = vById.medplum ? vById.medplum.api_capabilities.fhir_write_resource_count : 0;
    const openOrPartial = Object.values(ae.proprietary_specs).filter((p) => p.route_count > 0).length;

    const cards = [
      {
        id: "fhir_writes",
        tone: "",
        stat: `${pubFhir} pub · ${partFhir} part`,
        title: "Public vs. partner FHIR R4 writes",
        desc: `Only Medplum (146) & Canvas (21) allow public self-serve FHIR writes; ${partFhir} are partner-gated & ${facadeCnt} advertise metadata-only writes disabled in production`,
        cta: "Sort by FHIR writes →",
      },
      {
        id: "mcp_byom",
        tone: "",
        stat: `${rtMcp} MCP · ${openByom} BYOM`,
        title: "Official MCP & bring-your-own-model",
        desc: `${rtMcp} runtime EHR MCP (Medplum, CharmHealth, athena, Epic 2027), ${outMcp} outbound client (Oracle), ${docsMcp} docs-only; ${openByom} Open BYOM R/W`,
        cta: "Sort by MCP & AI →",
      },
      {
        id: "friction_wall",
        tone: "tone-crimson",
        stat: `${transpPrice} / ${nVendors} $ fees`,
        title: "Pricing transparency & friction wall",
        desc: `${transpPrice} publish concrete $ schedules while ${highFric} enforce High friction; only ${lowFricVendors.length} (${lowFricVendors.join(", ")}) are Low`,
        cta: "Inspect fees & MCP →",
      },
      {
        id: "webhook_gap",
        tone: "tone-amber",
        stat: `${webhookGated} / ${nVendors}`,
        title: "Public webhook / event gap",
        desc: `${webhookGated} EHRs lack public webhooks, vs. ${smartFhir}/${nVendors} SMART Launch & ${bulkFhir}/${nVendors} Bulk FHIR`,
        cta: "Workflow matrix →",
      },
      {
        id: "ceiling",
        tone: "",
        stat: `${maxEhrs} / ${nVendors}`,
        title: "Multi-EHR ecosystem ceiling",
        desc: `${ceilingNames.join(" & ")} peak at ${maxEhrs} EHRs; ${exclPct}% of unique software apps remain single-EHR exclusive`,
        cta: "Explore multi-EHR →",
      },
      {
        id: "open_spec",
        tone: "",
        stat: `${fmt(summ.total_proprietary_spec_routes)} specs`,
        title: "Unit-typed open-spec paradox",
        desc: `${openOrPartial}/${nVendors} publish specs: Healthie (${healthieRoutes} GraphQL ops), Medplum (${medplumWrites} FHIR W), CharmHealth (${charmTools} MCP tools)`,
        cta: "Search routes →",
      },
    ];

    const teaser = document.getElementById("findings-summary-teaser");
    if (teaser) {
      teaser.textContent = `${pubFhir} public + ${partFhir} partner FHIR write EHRs · ${rtMcp} official runtime MCP · ${transpPrice}/${nVendors} published fee schedules · ${fmt(summ.total_proprietary_spec_routes)} unit-typed specs`;
    }

    grid.innerHTML = cards
      .map(
        (c) => `
      <button type="button" class="finding-card ${c.tone}" data-finding-id="${esc(c.id)}">
        <div class="finding-top">
          <span class="finding-stat">${esc(c.stat)}</span>
          <span class="finding-cta">${esc(c.cta)}</span>
        </div>
        <div class="finding-title">${esc(c.title)}</div>
        <div class="finding-desc">${esc(c.desc)}</div>
      </button>`
      )
      .join("");

    grid.querySelectorAll(".finding-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fid = btn.dataset.findingId;
        if (fid === "fhir_writes" || fid === "mcp_byom") {
          state.scorecardSort = fid === "fhir_writes" ? "fhir_write" : "mcp_byom";
          state.scorecardSortDir = "desc";
          const sortSel = document.getElementById("scorecard-sort");
          if (sortSel) sortSel.value = state.scorecardSort;
          state.scorecardSearch = "";
          state.scorecardSegment = "all";
          state.scorecardLens = "all";
          const gIn = document.getElementById("global-search");
          if (gIn) gIn.value = "";
          const segSel = document.getElementById("scorecard-segment-select");
          if (segSel) segSel.value = "all";
          openVendorDrawer("medplum");
          const tbl = document.getElementById("scorecard-table");
          if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } else if (fid === "ceiling") {
          state.overlapSelection = null;
          state.explorer.search = "";
          state.explorer.ehrs = [];
          state.explorer.ehrDrawerOpen = false;
          state.explorer.scope = "multi";
          state.explorer.category = "";
          state.explorer.tier = "";
          state.explorer.fromOverlap = false;
          state.explorer.page = 1;
          syncExplorerInputs();
          renderOverlapMatrix();
          renderExplorer();
          switchView("app-explorer");
          window.scrollTo({ top: 0, behavior: "smooth" });
        } else if (fid === "friction_wall") {
          state.selectedApiVendorId = "medplum";
          renderApiMatrix();
          switchView("api-matrix");
          window.scrollTo({ top: 0, behavior: "smooth" });
        } else if (fid === "webhook_gap") {
          state.apiExplorer.selectedWfCell = { wfId: "webhooks_events", vendorId: "healthie" };
          renderWorkflowMatrix();
          switchApiSubtab("wf_matrix");
          switchView("api-explorer");
          const tbl = document.getElementById("wf-matrix-table");
          if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "center" });
        } else if (fid === "open_spec") {
          openVendorInRouteBrowser("charmhealth", "", "proprietary");
        }
      });
    });

    if (toggleBtn && band && !toggleBtn.dataset.bound) {
      toggleBtn.dataset.bound = "1";
      toggleBtn.addEventListener("click", () => {
        const collapsed = band.classList.toggle("is-collapsed");
        toggleBtn.setAttribute("aria-expanded", String(!collapsed));
        toggleBtn.textContent = collapsed ? "Show findings" : "Hide findings";
      });
    }
  }

  async function init() {
    wireEvents();
    try {
      const data = window.__EMBEDDED_DATASET__ || (await (await fetch("data/dataset.json")).json());
      state.data = data;
      state.allObservations = [];
      for (const app of data.canonical_apps) {
        for (const obs of app.obs) {
          state.allObservations.push({ app, obs });
        }
      }
      buildVendorTopAppsIndex();
      document.getElementById("loading-banner").hidden = true;
      initAllGridEnhancements();
      renderHeader();
      renderFieldFindings();
      populateExplorerSelects();
      populateApiExplorerSelects();
      populateCorrectionVendorSelect();
      renderAllCompareToolbars();
      renderScorecard();
      renderHeatmap();
      renderOverlapMatrix();
      renderExplorer();
      renderApiMatrix();
      renderTransparencyStrip();
      renderGapDiff();
      renderWorkflowMatrix();
      renderRouteBrowser();
      switchApiSubtab(state.apiExplorer.subtab);

      const initialHash = (window.location.hash || "#scorecard").replace("#", "");
      if (initialHash === "api-explorer") {
        switchApiSubtab("wf_matrix");
        switchView("api-explorer");
      } else {
        switchView(initialHash || "scorecard");
      }

      const params = new URLSearchParams(window.location.search);
      if (params.get("about") === "1") {
        openAboutModal(params.get("prompt") === "1");
      } else if (params.get("methodology") === "1") {
        openMethodologyModal();
      } else if (params.get("correct")) {
        const cv = params.get("correct");
        openCorrectionModal(cv === "1" ? {} : { vendorId: cv, element: "general_vendor" });
      }
    } catch (err) {
      document.getElementById("loading-banner").textContent = `Failed to load verified dataset: ${err.message}`;
    }
  }

  init();
})();
