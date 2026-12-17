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
    scorecardSort: "verified_api",
    scorecardSearch: "",
    scorecardSegment: "all",
    selectedVendorId: null,
    dossierTab: "capabilities", // "capabilities" | "api" | "audit"
    selectedApiVendorId: null,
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

  // ---------------- HEADER, KPI STRIP & FOOTER META ----------------
  function renderHeader() {
    const s = state.data.summary;
    const nVendors = s.vendor_count || state.data.vendors.length;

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

    const metaGen = document.getElementById("meta-generated");
    if (metaGen) metaGen.textContent = state.data.generated_at;
    const footerStats = document.getElementById("footer-stats");
    if (footerStats) {
      footerStats.textContent =
        `${fmt(s.total_raw_observations)} observations · ${fmt(s.total_canonical_entities)} canonical entities (${fmt(s.primary_domains_supplemented)} domains supplemented via public search) · ${nVendors} EHRs`;
    }
  }

  function renderKpiStrip() {
    if (!state.data) return;
    const s = state.data.summary;
    const nVendors = s.vendor_count || state.data.vendors.length;
    const whMatrix = (state.data.api_explorer && state.data.api_explorer.matrix && state.data.api_explorer.matrix.webhooks_events) || {};
    const publicWebhooksCount = state.data.vendors.filter((v) => {
      const cell = whMatrix[v.vendor_id];
      return cell && cell.status && cell.status !== "none_gated";
    }).length;

    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setTxt("kpi-vendors", fmt(nVendors));
    setTxt("kpi-verified-apps", fmt(s.total_verified_api_live_apps));
    setTxt("kpi-public-routes", fmt(s.total_proprietary_spec_routes));
    setTxt("kpi-public-webhooks", `${publicWebhooksCount} / ${nVendors}`);
  }

  // ---------------- VIEW 1: 4-COLUMN SCORECARD & VENDOR INSPECTOR DOSSIER ----------------
  function getSortedVendors() {
    const vendors = [...state.data.vendors];
    const sortKey = state.scorecardSort;
    vendors.sort((a, b) => {
      const aGated = a.coverage.coverage_status === "gated_unavailable";
      const bGated = b.coverage.coverage_status === "gated_unavailable";
      if (sortKey !== "fhir_write" && sortKey !== "public_routes" && aGated !== bGated) {
        return aGated ? 1 : -1;
      }
      if (sortKey === "verified_api") {
        return (
          (b.metrics.verified_api_live_apps || 0) - (a.metrics.verified_api_live_apps || 0) ||
          getVendorRouteCount(b.vendor_id) - getVendorRouteCount(a.vendor_id)
        );
      }
      if (sortKey === "public_routes") {
        return (
          getVendorRouteCount(b.vendor_id) - getVendorRouteCount(a.vendor_id) ||
          (b.api_capabilities.fhir_write_resource_count || 0) - (a.api_capabilities.fhir_write_resource_count || 0) ||
          (b.metrics.verified_api_live_apps || 0) - (a.metrics.verified_api_live_apps || 0)
        );
      }
      if (sortKey === "adjusted_live") return (b.metrics.adjusted_live_apps || 0) - (a.metrics.adjusted_live_apps || 0);
      if (sortKey === "t3_count") {
        return (
          (b.metrics.tiers.T3 || 0) - (a.metrics.tiers.T3 || 0) ||
          (b.metrics.verified_api_live_apps || 0) - (a.metrics.verified_api_live_apps || 0)
        );
      }
      if (sortKey === "fhir_write") {
        return (
          (b.api_capabilities.fhir_write_resource_count || 0) - (a.api_capabilities.fhir_write_resource_count || 0) ||
          getVendorRouteCount(b.vendor_id) - getVendorRouteCount(a.vendor_id)
        );
      }
      return 0;
    });
    return vendors;
  }

  function renderScorecard() {
    const allSorted = getSortedVendors();
    const maxVerified = Math.max(
      1,
      ...state.data.vendors.map((v) => v.metrics.verified_api_live_apps || 0)
    );
    const q = (state.scorecardSearch || "").trim().toLowerCase();
    const seg = state.scorecardSegment || "all";

    const ranked = allSorted.map((v, idx) => ({ v, rank: idx + 1 }));
    const filtered = ranked.filter(({ v }) => {
      const grp = VENDOR_SEGMENT_GROUP[v.vendor_id] || "ambulatory";
      if (seg !== "all" && grp !== seg) return false;
      if (q) {
        const grpLbl = SEGMENT_LABELS[grp] || grp;
        const hay = `${v.display_name} ${v.marketplace_name} ${v.primary_segment} ${v.vendor_id} ${grpLbl}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const matchCountEl = document.getElementById("scorecard-match-count");
    if (matchCountEl) {
      if (q || seg !== "all") {
        matchCountEl.textContent = `${filtered.length} of ${allSorted.length} EHRs`;
      } else {
        matchCountEl.textContent = "";
      }
    }

    if (filtered.length > 0 && !filtered.some(({ v }) => v.vendor_id === state.selectedVendorId)) {
      state.selectedVendorId = filtered[0].v.vendor_id;
    } else if (!state.selectedVendorId && allSorted.length > 0) {
      state.selectedVendorId = allSorted[0].vendor_id;
    }

    const tbody = document.getElementById("scorecard-tbody");
    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="4" style="text-align:center;padding:32px;color:var(--ink-muted);">
            No EHR matches <strong>${esc(state.scorecardSearch)}</strong>${seg !== "all" ? ` in ${esc(SEGMENT_LABELS[seg] || seg)}` : ""}.
            <button type="button" class="ghost-btn btn-sm" id="scorecard-clear-search" style="margin-left:8px;">Clear filter</button>
          </td>
        </tr>`;
      const clearBtn = document.getElementById("scorecard-clear-search");
      if (clearBtn) {
        clearBtn.onclick = () => {
          state.scorecardSearch = "";
          state.scorecardSegment = "all";
          const gIn = document.getElementById("global-search");
          if (gIn) gIn.value = "";
          document.querySelectorAll("#scorecard-segments .seg-chip").forEach((b) => {
            b.classList.toggle("active", b.dataset.segment === "all");
          });
          renderScorecard();
        };
      }
      renderVendorDrawer();
      return;
    }

    tbody.innerHTML = filtered
      .map(({ v, rank }) => {
        const m = v.metrics;
        const a = v.api_capabilities;
        const covStatus = v.coverage.coverage_status;
        const isGated = covStatus === "gated_unavailable";
        const isPartial = covStatus === "partial_gated";
        const grp = VENDOR_SEGMENT_GROUP[v.vendor_id] || "ambulatory";
        const grpLabel = SEGMENT_LABELS[grp] || grp;
        const lc = m.inflation && m.inflation.legacy_carryover;
        const isSel = state.selectedVendorId === v.vendor_id;

        const ver = m.verified_api_live_apps || 0;
        const t3 = m.tiers.T3 || 0;
        const t2 = m.tiers.T2 || 0;
        const t1 = m.tiers.T1 || 0;
        const uCount = m.tiers.U || 0;
        const tierSum = Math.max(1, t3 + t2 + t1);
        const propRoutes = getVendorRouteCount(v.vendor_id);
        const fhirWrites = a.fhir_write_resource_count || 0;
        const highlightRoutes =
          state.scorecardSort === "public_routes" ||
          state.scorecardSort === "fhir_write" ||
          (propRoutes >= 100 && ver < 60) ||
          (fhirWrites >= 100 && ver < 60);

        const routeParts = [];
        if (propRoutes > 0) routeParts.push(`${fmt(propRoutes)} routes`);
        if (fhirWrites >= 15 && v.vendor_id === "medplum") routeParts.push(`${fmt(fhirWrites)} CRUD`);
        else if (fhirWrites >= 20 && propRoutes === 0) routeParts.push(`${fmt(fhirWrites)} FHIR W`);
        const routeBadgeHtml = routeParts.length
          ? `<span class="route-badge-mini${highlightRoutes ? " is-highlight" : ""}" title="Harvested public API routes / live FHIR write resources">${esc(routeParts.join(" · "))}</span>`
          : "";

        let depthHtml = "";
        if (isGated) {
          depthHtml = `
            <div class="depth-cell">
              <div class="depth-bar-row">
                <div class="depth-track is-gated-track" title="${esc(v.coverage.gate_notes)}"></div>
                <span class="depth-count is-gated-label">Gated</span>
              </div>
              <div class="depth-caption">
                <span>Catalog login / bot gate</span>
                ${routeBadgeHtml}
              </div>
            </div>`;
        } else if (isPartial && ver === 0) {
          depthHtml = `
            <div class="depth-cell">
              <div class="depth-bar-row">
                <div class="depth-track is-partial-empty" title="${esc(v.coverage.gate_notes)}"></div>
                <span class="depth-count is-gated-label">Partial</span>
              </div>
              <div class="depth-caption">
                <span>${uCount > 0 ? `${fmt(uCount)} undisclosed (U)` : "Partial / gated"}</span>
                ${routeBadgeHtml}
              </div>
            </div>`;
        } else {
          const outerPct = ver > 0 ? Math.max(2.5, (ver / maxVerified) * 100).toFixed(2) : "0";
          const w3 = ((100 * t3) / tierSum).toFixed(2);
          const w2 = ((100 * t2) / tierSum).toFixed(2);
          const w1 = ((100 * t1) / tierSum).toFixed(2);
          const tierCaption = [
            t3 ? `T3 ${t3}` : "",
            t2 ? `T2 ${t2}` : "",
            t1 ? `T1 ${t1}` : "",
          ]
            .filter(Boolean)
            .join(" · ");
          const leftCaption =
            tierCaption || (uCount > 0 ? `${fmt(uCount)} undisclosed (U)` : "0 verified");
          depthHtml = `
            <div class="depth-cell">
              <div class="depth-bar-row">
                <div class="depth-track" title="Verified API Apps (T1–T3): ${fmt(ver)} of max ${fmt(maxVerified)} | T3: ${t3}, T2: ${t2}, T1: ${t1}${isPartial ? " (Partial / Gated marketplace)" : ""}">
                  ${
                    ver > 0
                      ? `<div class="depth-fill" style="width:${outerPct}%">
                          ${t3 ? `<div class="seg-T3" style="width:${w3}%"></div>` : ""}
                          ${t2 ? `<div class="seg-T2" style="width:${w2}%"></div>` : ""}
                          ${t1 ? `<div class="seg-T1" style="width:${w1}%"></div>` : ""}
                        </div>`
                      : ""
                  }
                </div>
                <span class="depth-count">${fmt(ver)}</span>
              </div>
              <div class="depth-caption">
                <span>${esc(leftCaption)}</span>
                ${routeBadgeHtml}
              </div>
            </div>`;
        }

        const caps = getVendorCapabilities(v);
        const capsHtml = `
          <div class="caps-grid">
            ${renderCapPill(caps.clin, true, "Clinical Docs")}
            ${renderCapPill(caps.sched, true, "Scheduling")}
            ${renderCapPill(caps.bill, true, "Billing / RCM")}
            ${renderCapPill(caps.hook, true, "Public Webhooks")}
          </div>`;

        const vApps = state.vendorAppsMap[v.vendor_id] || { apps: [], totalExplorerCount: 0 };
        const topTwo = vApps.apps.slice(0, 2);
        const remaining = Math.max(0, vApps.totalExplorerCount - topTwo.length);
        let topAppsHtml = "";
        if (isGated || topTwo.length === 0) {
          topAppsHtml = `<span class="hint-text">${isGated ? "Gated catalog" : "No public apps"}</span>`;
        } else {
          const chips = topTwo
            .map(
              (entry) =>
                `<button type="button" class="app-mini-chip" data-open-app-id="${esc(entry.id)}" title="${esc(entry.name)} (${entry.tier} · ${entry.ec} EHR${entry.ec === 1 ? "" : "s"}) — Click for audit provenance">${esc(shortAppName(entry.name))}</button>`
            )
            .join("");
          const morePill =
            remaining > 0
              ? `<button type="button" class="app-more-pill" data-explore-vendor="${esc(v.vendor_id)}" title="Browse all ${fmt(vApps.totalExplorerCount)} apps on ${esc(v.display_name)} in App Explorer">+${fmt(remaining)}</button>`
              : "";
          topAppsHtml = `<div class="top-apps-row">${chips}${morePill}</div>`;
        }

        return `
        <tr data-vendor="${esc(v.vendor_id)}" class="${isSel ? "selected-row" : ""}">
          <td>
            <div class="vendor-rank-cell">
              <span class="mono vendor-rank-num">${rank}</span>
              <div class="vendor-cell-body">
                <div class="vendor-cell-name">${esc(v.display_name)}</div>
                <div class="vendor-cell-tags">
                  <span class="setting-tag">${esc(grpLabel)}</span>
                  ${frictionBadge(v.commercial_terms.commercial_friction_level)}
                  ${lc ? `<span class="dup-pill" title="${esc(lc.note)}">${lc.pct}% legacy</span>` : ""}
                </div>
              </div>
            </div>
          </td>
          <td>${depthHtml}</td>
          <td>${capsHtml}</td>
          <td>${topAppsHtml}</td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("tr[data-vendor]").forEach((tr) => {
      tr.addEventListener("click", (e) => {
        if (e.target.closest("button[data-open-app-id]") || e.target.closest("button[data-explore-vendor]")) {
          return;
        }
        state.selectedVendorId = tr.dataset.vendor;
        renderScorecard();
        if (window.innerWidth <= 1180) {
          const drw = document.getElementById("vendor-detail-drawer");
          if (drw) drw.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    tbody.querySelectorAll("button[data-open-app-id]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const app = state.data.canonical_apps.find((x) => x.id === btn.dataset.openAppId);
        if (app) openAppModal(app);
      });
    });

    tbody.querySelectorAll("button[data-explore-vendor]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openVendorInAppExplorer(btn.dataset.exploreVendor);
      });
    });

    renderVendorDrawer();
  }

  function renderVendorDrawer() {
    const drawer = document.getElementById("vendor-detail-drawer");
    if (!drawer) return;
    const v = state.data.vendors.find((x) => x.vendor_id === state.selectedVendorId) || state.data.vendors[0];
    if (!v) return;
    const m = v.metrics;
    const a = v.api_capabilities;
    const t = v.commercial_terms;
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
    const activeTab = state.dossierTab || "capabilities";
    const cmap = categoryNameMap();

    const caps = getVendorCapabilities(v);
    const propRoutes = getVendorRouteCount(v.vendor_id);
    const vApps = state.vendorAppsMap[v.vendor_id] || { apps: [], totalExplorerCount: 0 };
    const featuredApps = vApps.apps.slice(0, 4);

    const t3 = m.tiers.T3 || 0;
    const t2 = m.tiers.T2 || 0;
    const t1 = m.tiers.T1 || 0;
    const ver = m.verified_api_live_apps || 0;
    const tierSum = Math.max(1, t3 + t2 + t1);
    const w3 = ((100 * t3) / tierSum).toFixed(2);
    const w2 = ((100 * t2) / tierSum).toFixed(2);
    const w1 = ((100 * t1) / tierSum).toFixed(2);

    const capabilitiesTabHtml = `
      <div class="dossier-block">
        <div class="dossier-block-head">
          <h4>Read / Write Capability Matrix</h4>
          <span class="hint-text">Primary-source verified</span>
        </div>
        <div class="dossier-cap-grid">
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
          <h4>Verified App Depth</h4>
          <span class="mono hint-text">${isGated ? "Gated / Blind Spot" : isPartial && ver === 0 ? `Partial · ${fmt(m.tiers.U || 0)} U` : `${fmt(ver)} verified`}</span>
        </div>
        <div class="dossier-depth-box">
          ${
            isGated || (isPartial && ver === 0)
              ? `<div class="dossier-strata-bar is-gated-track" title="${esc(v.coverage.gate_notes)}"></div>`
              : `<div class="dossier-strata-bar">
                  ${t3 ? `<div class="seg-T3" style="width:${w3}%"></div>` : ""}
                  ${t2 ? `<div class="seg-T2" style="width:${w2}%"></div>` : ""}
                  ${t1 ? `<div class="seg-T1" style="width:${w1}%"></div>` : ""}
                </div>`
          }
          <div class="dossier-tier-grid">
            <div class="dossier-tier-stat">
              <span class="dossier-tier-lbl"><span class="strata-swatch swatch-t3"></span>T3 Embedded</span>
              <span class="dossier-tier-val">${isGated ? "—" : fmt(t3)}</span>
            </div>
            <div class="dossier-tier-stat">
              <span class="dossier-tier-lbl"><span class="strata-swatch swatch-t2"></span>T2 Write</span>
              <span class="dossier-tier-val">${isGated ? "—" : fmt(t2)}</span>
            </div>
            <div class="dossier-tier-stat">
              <span class="dossier-tier-lbl"><span class="strata-swatch swatch-t1"></span>T1 Read</span>
              <span class="dossier-tier-val">${isGated ? "—" : fmt(t1)}</span>
            </div>
          </div>
          <div class="dossier-routes-strip">
            <span class="mono">${fmt(propRoutes)} public routes &middot; ${fmt(a.fhir_write_resource_count || 0)} FHIR writes</span>
            <button type="button" class="dossier-inline-link" id="dossier-inspect-routes-inline">Routes &rarr;</button>
          </div>
        </div>
      </div>

      <div class="dossier-block">
        <div class="dossier-block-head">
          <h4>Featured Apps on ${esc(shortVendorLabel(v.display_name))}</h4>
          ${!isGated && featuredApps.length ? `<span class="hint-text">Top ${featuredApps.length} by reach &amp; tier</span>` : ""}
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
            ? `<button type="button" class="primary-cta-btn" id="drawer-routes-cta-btn">Inspect ${fmt(propRoutes)} ${esc(shortVendorLabel(v.display_name))} API routes &rarr;</button>`
            : `<a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener" class="primary-cta-btn">Open ${esc(shortVendorLabel(v.display_name))} Developer Portal &nearr;</a>`
        }
      </div>
    `;

    const inflRows = [];
    if (tb.network_nodes > 0) {
      const detail = v.vendor_id === "pointclickcare"
        ? "Network Partners (OpenText 346, ELLKAY 39, MediMatrix 13, local LTC pharmacies & labs)"
        : v.vendor_id === "epic"
        ? "Payer Platform, Aura diagnostic labs & Community Registries"
        : v.vendor_id === "eclinicalworks"
        ? "Single-clinic / local practice self-registered FHIR clients on eCW OpenDev"
        : "State HIEs, Immunization Registries & physical labs/pharmacies";
      const label = v.vendor_id === "eclinicalworks"
        ? 'Single-clinic self-registered clients (<span class="mono">T0</span>)'
        : 'Network / lab / payer / HIE nodes (<span class="mono">T0</span>)';
      inflRows.push(`<li><span>${label}</span><strong class="mono" title="${esc(detail)}">${fmt(tb.network_nodes)}</strong></li>`);
    }
    if (dup > 0) {
      inflRows.push(`<li><span>Multi-SKU / duplicate tiles</span><strong class="mono">+${fmt(dup)}</strong></li>`);
    }
    if (tb.test_sandbox_junk > 0) {
      inflRows.push(`<li><span>Dev / staging / test listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.test_sandbox_junk)}</strong></li>`);
    }
    if (tb.first_party > 0) {
      inflRows.push(`<li><span>First-party / affiliate self-listings (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.first_party)}</strong></li>`);
    }
    if (tb.services_supply_hardware > 0) {
      inflRows.push(`<li><span>Services / supply / hardware (<span class="mono">T0</span>)</span><strong class="mono">${fmt(tb.services_supply_hardware)}</strong></li>`);
    }
    if ((m.liveness.dead || 0) > 0) {
      inflRows.push(`<li><span>Dead / unreachable external URLs</span><strong class="mono">${fmt(m.liveness.dead)}</strong></li>`);
    }

    const uptime =
      a.lantern_total_endpoints > 0
        ? ((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1) + "%"
        : "—";
    const writeRes = a.fhir_write_resources || [];
    const writeTags = writeRes
      .slice(0, 14)
      .map((r) => `<span class="res-tag">${esc(r)}</span>`)
      .join("");
    const moreWrite =
      writeRes.length > 14 ? `<span class="res-tag">+${writeRes.length - 14} more</span>` : "";

    const apiTabHtml = `
      <div class="side-metrics-grid side-metrics-grid-2">
        <div class="side-metric-tile">
          <div class="side-metric-label">CHPL &sect;g(10)</div>
          <div class="side-metric-val">${isExempt ? "Exempt" : fmt(a.chpl_active_g10_count)}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">Lantern live</div>
          <div class="side-metric-val">${fmt(a.lantern_total_endpoints)} <span class="side-metric-sub">(${uptime})</span></div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">FHIR read / write</div>
          <div class="side-metric-val">${a.fhir_total_resources ? `${fmt(a.fhir_read_resource_count)} / ${fmt(a.fhir_write_resource_count)}` : "—"}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">Public routes</div>
          <div class="side-metric-val">${fmt(propRoutes)}</div>
        </div>
      </div>

      <div class="side-section">
        <div class="side-section-head">
          <h4>Commercial terms (&sect; 170.404)</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="commercial_terms" data-corr-type="API / FHIR / Commercial Fee Update">Suggest edit</button>
        </div>
        <p><strong>Sandbox:</strong> ${esc(t.sandbox_access)}</p>
        <p><strong>Dev fee:</strong> ${esc(t.developer_membership_fee)}</p>
        <p><strong>Listing:</strong> ${esc(t.marketplace_listing_fee)}</p>
        <p><strong>Provider:</strong> ${esc(t.provider_api_fee_note)}</p>
      </div>

      <div class="side-section">
        <div class="side-section-head">
          <h4>Proprietary &amp; partner APIs</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="proprietary_api" data-corr-type="API / FHIR / Commercial Fee Update">Suggest edit</button>
        </div>
        <p>${esc(v.proprietary_api_summary)}</p>
      </div>

      <div class="side-section">
        <div class="side-section-head">
          <h4>Live FHIR R4 writes (${fmt(writeRes.length)})</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="fhir_smart" data-corr-type="API / FHIR / Commercial Fee Update">Suggest edit</button>
        </div>
        ${
          writeTags
            ? `<div class="api-res-list">${writeTags}${moreWrite}</div>`
            : `<p class="hint-text">${isExempt ? "Exempt post-acute EHR (proprietary REST / HL7v2)" : a.fhir_total_resources ? "Read-only public FHIR /metadata" : "No publicly reachable FHIR /metadata endpoint"}</p>`
        }
      </div>

      <div class="side-panel-actions" style="margin-bottom:0;">
        <a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener" class="ghost-btn">Developer portal &nearr;</a>
        <a href="${esc(v.section_170_404_url)}" target="_blank" rel="noopener" class="ghost-btn">&sect; 170.404 fees &nearr;</a>
        <button type="button" class="ghost-btn" id="drawer-routes-btn">Inspect routes &rarr;</button>
      </div>
    `;

    const auditTabHtml = `
      <div class="side-metrics-grid">
        <div class="side-metric-tile">
          <div class="side-metric-label">Raw tiles</div>
          <div class="side-metric-val">${isGated ? "—" : fmt(m.raw_count)}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">Unique live</div>
          <div class="side-metric-val">${isGated ? "—" : fmt(m.adjusted_live_apps)}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">Verified apps</div>
          <div class="side-metric-val">${isGated ? "—" : fmt(m.verified_api_live_apps)}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">Dup tiles</div>
          <div class="side-metric-val">${isGated ? "—" : fmt(dup)}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label"><span class="mono">T0</span> noise</div>
          <div class="side-metric-val">${isGated ? "—" : fmt(m.non_api_noise)}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">Multi / excl</div>
          <div class="side-metric-val">${isGated ? "—" : `${fmt(m.multi_ehr_apps)}/${fmt(m.exclusive_apps)}`}</div>
        </div>
      </div>

      ${
        isGated
          ? ""
          : `<div class="side-section">
              <div class="side-section-head">
                <h4>Inflation &amp; Overcounting Audit</h4>
                <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="counts_inflation" data-corr-type="Incorrect / Outdated Information" title="Suggest a correction for this vendor's app counts or inflation audit">Suggest edit</button>
              </div>
              <p class="inflation-summary-row">
                <span><strong>Headline &rarr; Unique Live:</strong> <span class="mono">${fmt(m.raw_count)} &rarr; ${fmt(m.adjusted_live_apps)}</span></span>
                <span class="inflation-summary-pill mono">${inflPct > 0 ? `&minus;${inflPct.toFixed(1)}% vs. raw` : "0.0% inflation"}</span>
              </p>
              ${
                inflRows.length > 0
                  ? `<ul class="inflation-list">${inflRows.join("")}</ul>`
                  : `<p class="hint-text">No T0 noise, duplicate tiles, or dead URLs detected in public listings</p>`
              }
              ${
                lc
                  ? `<div class="carryover-alert"><strong>Legacy Spinoff Carryover:</strong> ${esc(lc.note)}</div>`
                  : ""
              }
            </div>`
      }

      <div class="side-section">
        <div class="side-section-head">
          <h4>Blind-spot &amp; gate disclosures</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="coverage_gates" data-corr-type="Incorrect / Outdated Information" title="Suggest an update to coverage status, gate notes, or benchmark">Suggest edit</button>
        </div>
        <p>${esc(v.coverage.gate_notes)}</p>
        <p><strong>Benchmark:</strong> ${esc(v.commercial_terms.published_benchmark_note)} (${esc(v.commercial_terms.published_benchmark_source)})</p>
      </div>

      <div class="side-panel-actions" style="margin-bottom:8px;">
        <a href="${esc(v.portal_url)}" target="_blank" rel="noopener" class="ghost-btn">Marketplace &nearr;</a>
        <a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener" class="ghost-btn">Developer portal &nearr;</a>
      </div>

      <details class="tech-details">
        <summary>Technical provenance &amp; crawl manifest</summary>
        <div class="tech-details-body">
          <p><strong>Capture method:</strong> <code>${esc(v.coverage.capture_method)}</code></p>
          <p><strong>Reconciled:</strong> <span class="mono">${fmt(v.coverage.unique_retrieved_count)} retrieved / ${fmt(v.coverage.portal_reported_total)} reported</span></p>
          <p><strong>Pagination:</strong> ${esc(v.coverage.pagination_limits)}</p>
          <p><strong>Audited UTC:</strong> <span class="mono">${esc(v.coverage.audited_at)}</span></p>
          <p><strong>Developer portal:</strong> <a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener">${esc(v.developer_portal_url)}</a></p>
          <p><strong>&sect; 170.404 disclosure:</strong> <a href="${esc(v.section_170_404_url)}" target="_blank" rel="noopener">Official API terms &amp; fees &nearr;</a></p>
          <p><strong>Live FHIR probed:</strong> <span class="mono">${esc(v.api_capabilities.probed_fhir_base_url || "—")}</span></p>
          <p><strong>URL liveness:</strong> Live ${fmt(m.liveness.live)} &middot; Dead ${fmt(m.liveness.dead)} &middot; No public URL ${fmt(m.liveness.no_url)}</p>
          <p>
            <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="portal_links" data-corr-type="Missing or Broken Link">Spot a broken or missing link? Suggest update &rarr;</button>
          </p>
        </div>
      </details>
    `;

    const tabContent =
      activeTab === "api" ? apiTabHtml : activeTab === "audit" ? auditTabHtml : capabilitiesTabHtml;

    drawer.innerHTML = `
      <div class="dossier-head">
        <h3 class="side-panel-title">${esc(v.display_name)}</h3>
        <div class="dossier-subtitle">${esc(v.marketplace_name)} &middot; ${esc(v.primary_segment)}</div>
        <div class="dossier-badges-row">
          <span class="setting-tag">${esc(grpLabel)}</span>
          ${frictionBadge(t.commercial_friction_level)}
          ${coverageBadge(covStatus)}
        </div>
      </div>

      <div class="segmented dossier-tabs" role="tablist" aria-label="Vendor dossier sections">
        <button type="button" class="seg-btn ${activeTab === "capabilities" ? "active" : ""}" role="tab" aria-selected="${activeTab === "capabilities"}" data-dossier-tab="capabilities">Capabilities &amp; Apps</button>
        <button type="button" class="seg-btn ${activeTab === "api" ? "active" : ""}" role="tab" aria-selected="${activeTab === "api"}" data-dossier-tab="api">API &amp; Fees</button>
        <button type="button" class="seg-btn ${activeTab === "audit" ? "active" : ""}" role="tab" aria-selected="${activeTab === "audit"}" data-dossier-tab="audit">Audit &amp; Provenance</button>
      </div>

      ${tabContent}

      <div class="dossier-correct-bar">
        <span class="dossier-correct-copy">Outdated data for <strong>${esc(v.display_name)}</strong>?</span>
        <button type="button" class="ghost-btn btn-sm" id="drawer-correct-btn">Suggest edit &rarr;</button>
      </div>
    `;

    drawer.querySelectorAll("[data-dossier-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.dossierTab = btn.dataset.dossierTab;
        renderVendorDrawer();
      });
    });

    drawer.querySelectorAll("[data-dossier-app-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const app = state.data.canonical_apps.find((x) => x.id === btn.dataset.dossierAppId);
        if (app) openAppModal(app);
      });
    });

    const exploreBtn = document.getElementById("drawer-explore-btn");
    if (exploreBtn) {
      exploreBtn.onclick = () => openVendorInAppExplorer(v.vendor_id);
    }

    const routesInlineBtn = document.getElementById("dossier-inspect-routes-inline");
    if (routesInlineBtn) {
      routesInlineBtn.onclick = () => openVendorInRouteBrowser(v.vendor_id, "", propRoutes > 0 ? "proprietary" : "fhir");
    }

    const routesCtaBtn = document.getElementById("drawer-routes-cta-btn");
    if (routesCtaBtn) {
      routesCtaBtn.onclick = () => openVendorInRouteBrowser(v.vendor_id, "", "proprietary");
    }

    const routesBtn = document.getElementById("drawer-routes-btn");
    if (routesBtn) {
      routesBtn.onclick = () => openVendorInRouteBrowser(v.vendor_id, "", propRoutes > 0 ? "proprietary" : "fhir");
    }

    const corrBtn = document.getElementById("drawer-correct-btn");
    if (corrBtn) {
      corrBtn.onclick = () =>
        openCorrectionModal({
          vendorId: v.vendor_id,
          element: activeTab === "api" ? "commercial_terms" : activeTab === "audit" ? "counts_inflation" : "general_vendor",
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
    const vendors = getVisibleVendors();
    const isComparing = state.compare.active && state.compare.selected.length > 0;
    const metric = state.heatmapMetric;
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
    const vendors = getVisibleVendors();
    const isComparing = state.compare.active && state.compare.selected.length > 0;
    const mat = state.data.overlap_matrix;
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

    if (f.sort === "name_asc") {
      filtered.sort((a, b) => a.name.localeCompare(b.name));
    } else if (f.sort === "tier_desc") {
      filtered.sort(
        (a, b) =>
          (TIER_RANK[b.tier] || 0) - (TIER_RANK[a.tier] || 0) ||
          b.ec - a.ec ||
          a.name.localeCompare(b.name)
      );
    } else {
      filtered.sort(
        (a, b) =>
          b.ec - a.ec ||
          (TIER_RANK[b.tier] || 0) - (TIER_RANK[a.tier] || 0) ||
          a.name.localeCompare(b.name)
      );
    }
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

  // ---------------- VIEW 4: API SURFACE & COMMERCIAL FRICTION (COMPACT SPLIT LAYOUT) ----------------
  function renderApiMatrix() {
    const tbody = document.getElementById("api-matrix-tbody");
    const postAcuteExempt = new Set(["matrixcare", "wellsky", "homecare_homebase", "simplepractice"]);
    const vendors = getVisibleVendors();
    if (!state.selectedApiVendorId || !vendors.some((v) => v.vendor_id === state.selectedApiVendorId)) {
      state.selectedApiVendorId = vendors.length > 0 ? vendors[0].vendor_id : null;
    }

    tbody.innerHTML = vendors
      .map((v) => {
        const a = v.api_capabilities;
        const t = v.commercial_terms;
        const isExempt = postAcuteExempt.has(v.vendor_id) && !a.chpl_active_g10_count;
        const isPinned = state.compare.selected.includes(v.vendor_id);
        const isSel = state.selectedApiVendorId === v.vendor_id;
        const uptime =
          a.lantern_total_endpoints > 0
            ? ((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1) + "%"
            : "—";

        let smartSummary = '<span class="badge badge-neutral">None</span>';
        const v2Tag = a.smart_supports_v2 ? " &middot; v2" : "";
        if (a.smart_supports_ehr_launch && a.smart_supports_standalone_launch) {
          smartSummary = `<span class="badge badge-complete">EHR + Standalone${v2Tag}</span>`;
        } else if (a.smart_supports_ehr_launch) {
          smartSummary = `<span class="badge badge-complete">EHR Launch${v2Tag}</span>`;
        } else if (a.smart_supports_standalone_launch) {
          smartSummary = `<span class="badge badge-partial">Standalone${v2Tag}</span>`;
        }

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
          <td class="num">
            ${
              a.fhir_total_resources
                ? `<strong>${fmt(a.fhir_read_resource_count)} / ${fmt(a.fhir_write_resource_count)}</strong><div class="vendor-cell-sub">${fmt(a.fhir_total_resources)} total</div>`
                : `<span class="hint-text">${isExempt ? "Exempt" : "Unreachable"}</span>`
            }
          </td>
          <td>${smartSummary}</td>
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
        <h3>How &ldquo;Commercial Friction&rdquo; Is Defined</h3>
        <p class="section-desc">
          Each vendor&rsquo;s <strong>Friction</strong> rating synthesizes four primary-source criteria extracted from its mandatory ASTP/ONC &sect; 170.404 API fee/business-practice disclosures and public developer portal: (1) <strong>sandbox self-service</strong>, (2) <strong>developer membership &amp; setup fees</strong>, (3) <strong>marketplace validation &amp; listing gates</strong>, and (4) <strong>per-call, per-provider, or per-facility production fees</strong> for write-capable APIs.
        </p>
        <div class="friction-grid">
          <div class="friction-tier-box">
            <div><span class="badge friction-low">Low Friction</span></div>
            <p>Open or straightforward developer registration with self-serve API credentials, $0 developer entry for read and write endpoints, and minimal commercial gating to test or launch integrations.</p>
            <ul>
              <li>Self-serve sandbox / credentials</li>
              <li>$0 entry for OAuth / FHIR read &amp; write</li>
              <li>No mandatory multi-thousand-dollar partner tier</li>
            </ul>
          </div>
          <div class="friction-tier-box">
            <div><span class="badge friction-moderate">Moderate Friction</span></div>
            <p>Public $0 registration for ONC-certified FHIR R4 and transparent documentation, <em>but</em> production proprietary/write APIs or official Marketplace placement require a paid developer tier or commercial partner contract.</p>
            <ul>
              <li>Open $0 certified FHIR R4 / SMART access</li>
              <li>Paid dev tier or rev-share for private write APIs (e.g., Epic Vendor Services $1,900/yr; athena/NextGen Marketplace contracts)</li>
              <li>Or missing dedicated public FHIR sandbox (Greenway)</li>
            </ul>
          </div>
          <div class="friction-tier-box">
            <div><span class="badge friction-high">High Friction</span></div>
            <p>One or more major structural barriers that block self-serve development or raise unit economics for third-party apps:</p>
            <ul>
              <li><strong>Partner-gated / no public sandbox</strong> (ModMed, AdvancedMD, Tebra, Netsmart, MEDITECH, MatrixCare, WellSky)</li>
              <li><strong>Steep upfront / annual fees</strong> (e.g., Oracle OPN/Millennium $8,500/yr + $10k setup; Veradigm $15k setup + $7.5k–$15k/yr)</li>
              <li><strong>Per-facility / per-call production fees</strong> or closed post-acute APIs exempt from ONC &sect; 170.315(g)(10)</li>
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
          <li><span><span class="tier-pill T1">T1</span> Read-Only FHIR / Exchange</span><span>Veradigm/Greenway read-only FHIR tracks, Epic read-only apps, USCDI/C-CDA exchange</span></li>
          <li><span><span class="tier-pill U">U</span> Undisclosed API Scope</span><span>Public directory omits technical API mechanism (e.g., ModMed/MatrixCare/MEDITECH)</span></li>
          <li><span><span class="tier-pill T0">T0</span> Non-API / Network Node / Service / Test</span><span>PCC Network Partners (780 OpenText/ELLKAY/local pharmacies/labs), Epic Payers/Aura/Supply, Netsmart HIEs/Registries, dev/sandbox junk, first-party apps</span></li>
          <li><span><strong>Canonical Deduplication</strong></span><span>Scorecard &amp; Heatmap collapse ${fmt(state.data.summary.total_duplicate_tiles || 0)} multi-SKU / dual-listing duplicate tiles into unique apps per EHR</span></li>
          <li><span><strong>Completeness Reconciliation</strong></span><span>100% match on all non-gated portals (<code>retrieved == reported</code>)</span></li>
          <li><span><strong>Provenance &amp; Immutability</strong></span><span>100% rows carry primary source URL, SHA-256 hash &amp; UTC timestamp</span></li>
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
        <span>API &amp; commercial dossier</span>
        ${frictionBadge(t.commercial_friction_level)}
      </div>
      <h3 class="side-panel-title">${esc(v.display_name)}</h3>
      <div class="vendor-cell-sub">${esc(v.primary_segment)} &middot; ${esc(v.marketplace_name)}</div>

      <div class="side-panel-actions">
        <a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener" class="ghost-btn">Developer portal &nearr;</a>
        <a href="${esc(v.section_170_404_url)}" target="_blank" rel="noopener" class="ghost-btn">&sect; 170.404 fees &nearr;</a>
      </div>

      <div class="side-metrics-grid side-metrics-grid-2">
        <div class="side-metric-tile">
          <div class="side-metric-label">CHPL &sect;g(10)</div>
          <div class="side-metric-val">${isExempt ? "Exempt" : fmt(a.chpl_active_g10_count)}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">Lantern live</div>
          <div class="side-metric-val">${fmt(a.lantern_total_endpoints)} <span class="side-metric-sub">(${uptime})</span></div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">FHIR read / write</div>
          <div class="side-metric-val">${a.fhir_total_resources ? `${fmt(a.fhir_read_resource_count)} / ${fmt(a.fhir_write_resource_count)}` : "—"}</div>
        </div>
        <div class="side-metric-tile">
          <div class="side-metric-label">SMART write scopes</div>
          <div class="side-metric-val">${fmt(a.smart_write_scopes_count)} / ${fmt(a.smart_scopes_count)}</div>
        </div>
      </div>

      <div class="side-section">
        <div class="side-section-head">
          <h4>Commercial terms (&sect; 170.404)</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="commercial_terms" data-corr-type="API / FHIR / Commercial Fee Update" title="Report updated fees, sandbox access, or commercial friction">Suggest edit</button>
        </div>
        <p><strong>Sandbox:</strong> ${esc(t.sandbox_access)}</p>
        <p><strong>Dev fee:</strong> ${esc(t.developer_membership_fee)}</p>
        <p><strong>Listing:</strong> ${esc(t.marketplace_listing_fee)}</p>
        <p><strong>Provider:</strong> ${esc(t.provider_api_fee_note)}</p>
      </div>

      <div class="side-section">
        <div class="side-section-head">
          <h4>Proprietary &amp; partner API surface</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="proprietary_api" data-corr-type="API / FHIR / Commercial Fee Update" title="Report updated proprietary API docs or routes">Suggest edit</button>
        </div>
        <p>${esc(v.proprietary_api_summary)}</p>
      </div>

      <div class="side-section">
        <div class="side-section-head">
          <h4>Live FHIR R4 write resources (${fmt(writeRes.length)})</h4>
          <button type="button" class="inline-flag-btn" data-corr-vendor="${esc(v.vendor_id)}" data-corr-el="fhir_smart" data-corr-type="API / FHIR / Commercial Fee Update" title="Report updated FHIR R4 read/write or SMART launch capabilities">Suggest edit</button>
        </div>
        ${
          writeTags
            ? `<div class="api-res-list">${writeTags}${moreWrite}</div>`
            : `<p class="hint-text">${isExempt ? "Exempt post-acute EHR (proprietary REST / HL7v2)" : a.fhir_total_resources ? "Read-only public FHIR /metadata (no write interactions advertised)" : "No publicly reachable FHIR /metadata endpoint"}</p>`
        }
      </div>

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
        <span class="dossier-correct-copy">Outdated fees or FHIR endpoint for <strong>${esc(v.display_name)}</strong>?</span>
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
    if (metaTheme) metaTheme.setAttribute("content", dark ? "#121316" : "#F5F2EB");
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
      ecosystem: "heatmap",
      "api-routes": "api-matrix",
    };
    const resolved = aliasMap[viewId] || viewId;
    const valid = ["scorecard", "heatmap", "overlap", "api-matrix", "api-explorer", "app-explorer"];
    const target = valid.includes(resolved) ? resolved : "scorecard";

    state.activeView = target;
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

    // Cohort segment filter chips & sort selector
    document.querySelectorAll("#scorecard-segments .seg-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.scorecardSegment = btn.dataset.segment || "all";
        document.querySelectorAll("#scorecard-segments .seg-chip").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        renderScorecard();
      });
    });

    const sortSel = document.getElementById("scorecard-sort");
    if (sortSel) {
      sortSel.addEventListener("change", (e) => {
        state.scorecardSort = e.target.value;
        renderScorecard();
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
      state.explorer.sort = (document.getElementById("filter-sort")?.value || "ehrs_desc");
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
        closeAboutModal();
        closeMethodologyModal();
        closeCorrectionModal();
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
      optAll.textContent = `All Open-Spec EHRs (${fmt(state.data.summary.total_proprietary_spec_routes)} harvested routes)`;
      sel.appendChild(optAll);
    }

    for (const v of state.data.vendors) {
      const opt = document.createElement("option");
      opt.value = v.vendor_id;
      if (isProp) {
        const rc = (pspecs[v.vendor_id] && pspecs[v.vendor_id].route_count) || 0;
        const tag = rc > 0 ? `${rc} routes` : "Partner-Gated";
        opt.textContent = `${v.display_name} (${tag})`;
      } else {
        const fr = (exp.fhir_routes && exp.fhir_routes[v.vendor_id]) || {};
        opt.textContent = `${v.display_name} (${fr.resource_count || 0} FHIR resources)`;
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
      groups[key].push(
        ps.route_count > 0 ? `${shortVendorLabel(v.display_name)} (${ps.route_count})` : shortVendorLabel(v.display_name)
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
        <span class="hint-text" style="margin-left:auto;"><strong class="mono">${fmt(state.data.summary.total_proprietary_spec_routes)}</strong> primary-source proprietary routes harvested</span>
      `;
    }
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
      return `
        <div class="controls-inline" style="gap:6px;">
          ${wfPill(cell.status)}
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

        const isDiff = ca.status !== cb.status;
        if (state.apiExplorer.onlyGaps && !isDiff) return "";

        let signalHtml = '<span class="badge badge-neutral">Parity</span>';
        if (ra > rb) {
          signalHtml = `<span class="badge badge-complete">${esc(shortVendorLabel(nameA))} Deeper</span>`;
        } else if (rb > ra) {
          signalHtml = `<span class="badge badge-partial">${esc(shortVendorLabel(nameB))} Deeper</span>`;
        } else if (ra === 0 && rb === 0) {
          signalHtml = '<span class="badge badge-gated">Gap in Both</span>';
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
      rowsHtml || '<tr><td colspan="4" class="hint-text" style="text-align:center;padding:18px;">No workflow status differences between these two EHRs.</td></tr>';

    const fa = exp.fhir_routes[va] || { resources: [] };
    const fb = exp.fhir_routes[vb] || { resources: [] };
    const setA = new Set(fa.resources.map((r) => r.type));
    const setB = new Set(fb.resources.map((r) => r.type));
    const onlyA = [...setA].filter((x) => !setB.has(x)).sort();
    const onlyB = [...setB].filter((x) => !setA.has(x)).sort();
    const wrOnlyA = fa.generic_r4_facade ? [] : fa.resources.filter((r) => r.write).map((r) => r.type);
    const wrOnlyB = fb.generic_r4_facade ? [] : fb.resources.filter((r) => r.write).map((r) => r.type);

    document.getElementById("fhir-diff-block").innerHTML = `
      <div class="subhead-row" style="margin-bottom:4px;">
        <strong>Live FHIR R4 <code>/metadata</code> Resource Diff</strong>
        <span class="mono hint-text">${esc(shortVendorLabel(nameA))}: ${setA.size} resources vs. ${esc(shortVendorLabel(nameB))}: ${setB.size} resources</span>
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
          ${
            wrOnlyA.length
              ? `<div class="route-note"><strong>Live FHIR Write:</strong> ${esc(wrOnlyA.join(", "))}</div>`
              : fa.generic_r4_facade
              ? `<div class="route-note"><em>Generic R4 facade advertises ${fa.write_count} base resources in /metadata.</em></div>`
              : `<div class="route-note"><strong>Live FHIR Write:</strong> None (read-only /metadata)</div>`
          }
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
          ${
            wrOnlyB.length
              ? `<div class="route-note"><strong>Live FHIR Write:</strong> ${esc(wrOnlyB.join(", "))}</div>`
              : fb.generic_r4_facade
              ? `<div class="route-note"><em>Generic R4 facade advertises ${fb.write_count} base resources in /metadata.</em></div>`
              : `<div class="route-note"><strong>Live FHIR Write:</strong> None (read-only /metadata)</div>`
          }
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
            return `<td class="wf-cell${isSel ? " wf-selected" : ""}" data-wf="${esc(wf.id)}" data-vid="${esc(v.vendor_id)}" title="${esc(v.display_name)} · ${esc(wf.label)} [${PROV_META[c.spec_provenance] || ""}]: ${esc(c.route)}">${wfPill(c.status, true)}</td>`;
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

    box.hidden = false;
    box.innerHTML = `
      <div class="subhead-row" style="margin-bottom:6px;">
        <div class="controls-inline">
          <strong>${esc(vmap[sel.vendorId] || sel.vendorId)} &middot; ${esc(wf.label)}</strong>
          ${wfPill(c.status)}
          ${provPill(c.spec_provenance)}
        </div>
        <div class="controls-inline">
          <a href="${esc(c.doc_url)}" target="_blank" rel="noopener" class="ghost-btn btn-sm">Official API docs &nearr;</a>
          <button type="button" id="wf-insp-correct" class="ghost-btn btn-sm">Correct this cell</button>
          <button type="button" id="wf-insp-close" class="ghost-btn btn-sm">Close</button>
        </div>
      </div>
      <p style="margin:0 0 6px;font-size:13px;"><strong>Route &amp; Mechanism:</strong> ${esc(c.route)}</p>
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
        <span><strong>Verified Live FHIR Write:</strong> <span class="mono">${c.fhir_write.length ? esc(c.fhir_write.join(", ")) : c.generic_r4_facade ? "Generic R4 facade advertised" : "None in /metadata"}</span></span>
        ${c.fhir_ops.length ? `&nbsp;&middot;&nbsp;<span><strong>Operations:</strong> <span class="mono">${esc(c.fhir_ops.join(", "))}</span></span>` : ""}
        &nbsp;&middot;&nbsp;
        <span><strong>Empirical Marketplace Evidence:</strong> <span class="mono">${fmt(c.mkt_app_evidence_count)}</span> live apps in ${esc(c.mkt_app_evidence_category || "this domain")}</span>
      </div>
    `;
    document.getElementById("wf-insp-correct").onclick = () => {
      const vName = vmap[sel.vendorId] || sel.vendorId;
      const snap =
        `Workflow Cell: ${vName} × ${wf.label}\n` +
        `Status: ${c.status} (${c.spec_provenance})\n` +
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
          <th>Route / Action / Spec</th>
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
            Showing <span class="mono">${fmt(Math.min(filtered.length, 200))}</span> of <span class="mono">${fmt(filtered.length)}</span> matching routes
            (out of <span class="mono">${fmt(items.length)}</span> harvested specs)
          </div>
          <div class="hint-text">Try searching <code>appointment</code>, <code>claim</code>, <code>note</code>, <code>SaveNote</code>, or <code>webhook</code></div>
        `;
      } else {
        const ps = pspecs[vid];
        metaEl.innerHTML = `
          <div>
            <strong>${esc(vmap[vid] || vid)}</strong> &middot;
            <span class="mono">${fmt(ps.route_count)} harvested routes</span> &middot;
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

    metaEl.innerHTML = `
      <div>
        <strong>${esc(vmap[vid] || vid)}</strong> &middot; ${provPill("live_probed")} &middot;
        <span class="mono">${fr.resource_count} FHIR R4 resources (${fr.write_count} write-capable)</span> &middot;
        Showing <span class="mono">${filtered.length}</span> routes
      </div>
      <div class="mono">
        SHA-256: <code>${esc(fr.sha256 || "—")}</code> &middot;
        ${fr.source_url ? `<a href="${esc(fr.source_url)}" target="_blank" rel="noopener">Live /metadata &nearr;</a>` : ""}
      </div>
      ${
        fr.generic_r4_facade
          ? `<div class="route-facade-warn"><strong>Practitioner Note:</strong> This vendor&rsquo;s <code>/metadata</code> endpoint is served by a generic FHIR R4 server facade advertising ${fr.write_count} base R4 resources; actual production write availability varies by clinical workflow and partner approval.</div>`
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

    // 1. Multi-EHR ceiling & exclusivity (software apps only)
    const swApps = d.canonical_apps.filter((a) => !a.svc);
    const maxEhrs = swApps.reduce((mx, a) => Math.max(mx, a.ec || 0), 0);
    const ceilingNames = swApps
      .filter((a) => a.ec === maxEhrs)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => a.name.replace(/,?\s*Inc\.?$/i, ""))
      .slice(0, 3);
    const exclSw = swApps.filter((a) => a.ec === 1).length;
    const exclPct = ((100 * exclSw) / Math.max(1, swApps.length)).toFixed(1);

    // 2. Ecosystem concentration (Top 3 & Top 5 EHRs share of verified apps)
    const byVer = [...d.vendors].sort((a, b) => (b.metrics.verified_api_live_apps || 0) - (a.metrics.verified_api_live_apps || 0));
    const totVer = byVer.reduce((acc, v) => acc + (v.metrics.verified_api_live_apps || 0), 0);
    const top3Ver = byVer.slice(0, 3).reduce((acc, v) => acc + (v.metrics.verified_api_live_apps || 0), 0);
    const top5Ver = byVer.slice(0, 5).reduce((acc, v) => acc + (v.metrics.verified_api_live_apps || 0), 0);
    const top3Pct = ((100 * top3Ver) / Math.max(1, totVer)).toFixed(1);
    const top5Pct = ((100 * top5Ver) / Math.max(1, totVer)).toFixed(1);
    const top3Names = byVer.slice(0, 3).map((v) => shortVendorLabel(v.display_name)).join(", ");

    // 3. Commercial Friction Wall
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

    // 5. Ambient AI multi-EHR velocity
    const aiApps = swApps.filter((a) => a.cat === "clinical_ai_documentation");
    const aiMulti = aiApps.filter((a) => a.ec >= 2).length;
    const aiMultiPct = ((100 * aiMulti) / Math.max(1, aiApps.length)).toFixed(1);
    const aiTop = [...aiApps].sort((a, b) => (b.ec || 0) - (a.ec || 0) || a.name.localeCompare(b.name))[0];

    // 6. Open-Spec Paradox (Healthie GraphQL + Medplum & Canvas FHIR/SDK vs gated incumbents)
    const healthieRoutes = (ae.proprietary_specs.healthie || {}).route_count || 0;
    const medplumWrites = vById.medplum ? vById.medplum.api_capabilities.fhir_write_resource_count : 0;
    const canvasWrites = vById.canvas_medical ? vById.canvas_medical.api_capabilities.fhir_write_resource_count : 0;
    const openOrPartial = Object.values(ae.proprietary_specs).filter((p) => p.route_count > 0).length;
    const gatedSpecs = nVendors - openOrPartial;

    const cards = [
      {
        id: "ceiling",
        tone: "",
        stat: `${maxEhrs} / ${nVendors}`,
        title: "Max EHRs any app connects to",
        desc: `${ceilingNames.join(" & ")} tie at ${maxEhrs}; ${exclPct}% of unique apps are single-EHR exclusive`,
        cta: "Explore multi-EHR →",
      },
      {
        id: "concentration",
        tone: "tone-amber",
        stat: `${top3Pct}%`,
        title: "Top-3 marketplace concentration",
        desc: `${top3Names} hold ${fmt(top3Ver)} of ${fmt(totVer)} verified apps; top 5 hold ${top5Pct}%`,
        cta: "Inspect scorecard →",
      },
      {
        id: "friction_wall",
        tone: "tone-crimson",
        stat: `${highFric} / ${nVendors}`,
        title: "High commercial friction wall",
        desc: `${highFric} EHRs require gated sandboxes or steep fees; only ${lowFricVendors.length} (${lowFricVendors.join(", ")}) are Low`,
        cta: "View friction →",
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
        id: "ambient_ai",
        tone: "",
        stat: `${aiMultiPct}%`,
        title: "Ambient AI multi-EHR velocity",
        desc: `Highest multi-EHR rate (${aiMulti}/${aiApps.length} apps); ${aiTop ? `${aiTop.name} leads at ${aiTop.ec} EHRs` : ""}`,
        cta: "View AI scribes →",
      },
      {
        id: "open_spec",
        tone: "",
        stat: `${fmt(summ.total_proprietary_spec_routes)} routes`,
        title: "Open-spec paradox",
        desc: `${openOrPartial}/${nVendors} publish specs: Healthie (${healthieRoutes} GraphQL), Medplum (${medplumWrites} FHIR writes), Canvas (${canvasWrites})`,
        cta: "Search routes →",
      },
    ];

    const teaser = document.getElementById("findings-summary-teaser");
    if (teaser) {
      teaser.textContent = `Top 3 hold ${top3Pct}% of verified apps · ${highFric} require high commercial friction · ${fmt(summ.total_proprietary_spec_routes)} harvested API routes`;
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
        if (fid === "ceiling") {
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
        } else if (fid === "concentration") {
          state.selectedVendorId = "epic";
          state.scorecardSearch = "";
          state.scorecardSegment = "all";
          const gIn = document.getElementById("global-search");
          if (gIn) gIn.value = "";
          document.querySelectorAll("#scorecard-segments .seg-chip").forEach((b) => {
            b.classList.toggle("active", b.dataset.segment === "all");
          });
          renderScorecard();
          const tbl = document.getElementById("scorecard-table");
          if (tbl) tbl.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } else if (fid === "friction_wall") {
          state.selectedApiVendorId = "canvas_medical";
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
        } else if (fid === "ambient_ai") {
          state.overlapSelection = null;
          state.explorer.search = "";
          state.explorer.ehrs = [];
          state.explorer.ehrDrawerOpen = false;
          state.explorer.category = "clinical_ai_documentation";
          state.explorer.scope = "all";
          state.explorer.tier = "";
          state.explorer.fromOverlap = false;
          state.explorer.page = 1;
          syncExplorerInputs();
          renderOverlapMatrix();
          renderExplorer();
          switchView("app-explorer");
          window.scrollTo({ top: 0, behavior: "smooth" });
        } else if (fid === "open_spec") {
          openVendorInRouteBrowser("healthie", "", "proprietary");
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
      renderKpiStrip();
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
