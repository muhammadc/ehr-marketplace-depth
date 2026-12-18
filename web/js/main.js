/* Application bootstrap, navigation, cross-view orchestration, and declarative event wiring. */

import { actions, esc, fmt, getDataCollectedAt, isDarkTheme, state } from "./state.js";
import { SCORECARD_DEFAULT_DIR, buildVendorModels, getVendorModel } from "./model.js";
import {
  bindSortableHeaders,
  initAllGridEnhancements,
  renderAllCompareToolbars,
  syncAllGridScrollbars,
} from "./ui/grid.js";
import {
  closeCompareModal,
  closeWorkflowPopover,
  initKeyFindingsStrip,
  positionWorkflowPopover,
  renderFieldFindings,
  renderScorecard,
  renderWorkflowRubricPanel,
  toggleScorecardCompare,
} from "./views/directory.js";
import { renderEhrDossierPage } from "./views/ehrPage.js";
import { renderHeatmap, renderOverlapMatrix } from "./views/matrices.js";
import { renderApiMatrix } from "./views/apiMatrix.js";
import {
  populateApiExplorerSelects,
  populateRouteVendorSelect,
  renderGapDiff,
  renderRouteBrowser,
  renderTransparencyStrip,
  renderWorkflowMatrix,
} from "./views/routeExplorer.js";
import {
  EXP_SORT_DEFAULT_DIR,
  exportExplorerCsv,
  openAppModal,
  populateExplorerSelects,
  renderExplorer,
  renderExplorerEhrTags,
  syncExplorerInputs,
} from "./views/appExplorer.js";
import {
  buildGitHubCorrectionIssueUrl,
  buildMarkdownCorrectionReport,
  clearCustomCorrectionSnapshot,
  closeAboutModal,
  closeCorrectionModal,
  closeGlobalSearchDropdown,
  closeMethodologyModal,
  collectCorrectionPayload,
  openAboutModal,
  openCorrectionModal,
  openMethodologyModal,
  populateCorrectionVendorSelect,
  refreshCorrectionSnapshot,
  renderGlobalSearchResults,
  setTheme,
  syncThemeUi,
} from "./modals.js";

const API_SORT_DEFAULT_DIR = { name: "asc", friction: "asc" };
const DEFAULT_PAGE_TITLE = "EHR API Marketplace Spelunking — 35-Vendor Primary-Source EHR API Survey";

function getSiteBaseUrl() {
  const baseEl = document.querySelector("base[href]");
  if (baseEl) {
    return new URL(baseEl.getAttribute("href"), window.location.href).href;
  }
  const u = new URL(window.location.href);
  u.search = "";
  u.hash = "";
  u.pathname = u.pathname.replace(/\/index\.html$/, "/").replace(/\/ehr\/[^/]+\/?$/, "/");
  if (!u.pathname.endsWith("/")) u.pathname += "/";
  return u.href;
}

const SITE_BASE_URL = getSiteBaseUrl();

function getEhrShareUrl(vendorId) {
  return `${SITE_BASE_URL}ehr/${encodeURIComponent(vendorId)}/`;
}

function resolveVendorIdFromLocation({ useInitialGlobal = false } = {}) {
  const params = new URLSearchParams(window.location.search);
  const qEhr = params.get("ehr");
  if (qEhr) return qEhr;
  const pathMatch = window.location.pathname.match(/\/ehr\/([^/]+?)(?:\/(?:index\.html)?)?$/);
  if (pathMatch) return decodeURIComponent(pathMatch[1]);
  const hashMatch = (window.location.hash || "").match(/^#ehr\/([^/?#]+)/);
  if (hashMatch) return decodeURIComponent(hashMatch[1]);
  if (useInitialGlobal && window.__INITIAL_EHR_VENDOR__) return String(window.__INITIAL_EHR_VENDOR__);
  return null;
}

function renderHeader() {
  const s = state.data.summary;
  const nVendors = s.vendor_count || state.data.vendors.length;

  const gSearch = document.getElementById("global-search");
  if (gSearch) {
    gSearch.placeholder = "Search EHRs, apps, routes";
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
    footerRight.textContent = `${fmt(s.portal_urls_checked)} primary-source URLs · ${fmt(s.portal_urls_dead)} dead`;
  }

  const metaGen = document.getElementById("meta-generated");
  if (metaGen) metaGen.textContent = getDataCollectedAt() || "—";
  const footerStats = document.getElementById("footer-stats");
  if (footerStats) {
    footerStats.textContent =
      `${fmt(s.total_raw_observations)} observations · ${fmt(s.total_canonical_entities)} canonical entities (${fmt(s.primary_domains_supplemented)} domains supplemented via public search) · ${nVendors} EHRs`;
  }
}

function switchView(viewId, { pushHistory = false, restoreScroll = false, preserveSearch = false } = {}) {
  const aliasMap = {
    directory: "scorecard",
    ecosystem: "heatmap",
    "api-routes": "api-matrix",
  };
  const resolved = aliasMap[viewId] || viewId;
  const valid = ["scorecard", "heatmap", "overlap", "api-matrix", "api-explorer", "app-explorer"];
  const target = valid.includes(resolved) ? resolved : "scorecard";

  state.activeView = target;
  closeWorkflowPopover();
  document.title = DEFAULT_PAGE_TITLE;

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const active = btn.dataset.view === target;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".view-panel").forEach((sec) => {
    sec.hidden = sec.id !== `view-${target}`;
  });

  let search = "";
  if (preserveSearch && window.location.search) {
    const sp = new URLSearchParams(window.location.search);
    sp.delete("ehr");
    const qs = sp.toString();
    if (qs) search = `?${qs}`;
  }
  const targetUrl = `${SITE_BASE_URL}${search}#${target}`;
  if (window.location.href !== targetUrl) {
    try {
      if (pushHistory) {
        history.pushState({ view: target }, "", targetUrl);
      } else {
        history.replaceState({ view: target }, "", targetUrl);
      }
    } catch (e) {}
  }
  syncAllGridScrollbars();
  if (restoreScroll && target === "scorecard") {
    requestAnimationFrame(() => window.scrollTo({ top: state.directoryScrollY || 0, behavior: "instant" }));
  }
}

function openEhrPage(vendorId, { pushHistory = true } = {}) {
  if (!vendorId || !state.data) return;
  const vendor = state.data.vendors.find((v) => v.vendor_id === vendorId);
  if (!vendor) {
    switchView("scorecard");
    return;
  }

  if (state.activeView === "scorecard") {
    state.directoryScrollY = window.scrollY || 0;
  }

  state.activeView = "ehr-dossier";
  state.selectedVendorId = vendor.vendor_id;
  closeWorkflowPopover();

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const active = btn.dataset.view === "scorecard";
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".view-panel").forEach((sec) => {
    sec.hidden = sec.id !== "view-ehr-dossier";
  });

  renderEhrDossierPage(vendor.vendor_id);
  document.title = `${vendor.display_name} — EHR API & Marketplace Dossier`;

  const ehrUrl = getEhrShareUrl(vendor.vendor_id);
  if (window.location.href !== ehrUrl) {
    try {
      if (pushHistory) {
        history.pushState({ view: "ehr-dossier", vendorId: vendor.vendor_id }, "", ehrUrl);
      } else {
        history.replaceState({ view: "ehr-dossier", vendorId: vendor.vendor_id }, "", ehrUrl);
      }
    } catch (e) {}
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

function backToDirectory() {
  switchView("scorecard", { pushHistory: true, restoreScroll: true });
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

function refreshCompareViews() {
  renderAllCompareToolbars();
  renderHeatmap();
  renderOverlapMatrix();
  renderApiMatrix();
  renderWorkflowMatrix();
  syncAllGridScrollbars();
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
  switchView("app-explorer", { pushHistory: true });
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
  switchView("api-explorer", { pushHistory: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Populate late-bound cross-view action table once at startup
Object.assign(actions, {
  switchView,
  switchApiSubtab,
  refreshCompareViews,
  openAppModal,
  openCorrectionModal,
  openVendorInAppExplorer,
  openVendorInRouteBrowser,
  renderScorecard,
  renderHeatmap,
  renderOverlapMatrix,
  renderApiMatrix,
  renderWorkflowMatrix,
  renderExplorer,
  openEhrPage,
  backToDirectory,
  getEhrShareUrl,
  toggleScorecardCompare,
});

function wireEvents() {
  syncThemeUi();
  initKeyFindingsStrip();

  window.addEventListener("popstate", (e) => {
    if (!state.data) return;
    const st = e.state || {};
    if (st.view === "ehr-dossier" && st.vendorId) {
      openEhrPage(st.vendorId, { pushHistory: false });
      return;
    }
    const urlVid = resolveVendorIdFromLocation();
    if (urlVid && !window.location.hash) {
      openEhrPage(urlVid, { pushHistory: false });
      return;
    }
    const hashView = (window.location.hash || "#scorecard").replace("#", "") || "scorecard";
    switchView(st.view || hashView, { pushHistory: false, restoreScroll: true });
  });

  const themeBtn = document.getElementById("theme-toggle-btn");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => setTheme(isDarkTheme() ? "light" : "dark"));
  }

  ["brand-home-link", "brand-home-icon-link"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        switchView("scorecard", { pushHistory: true });
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }
  });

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
          const hasVendorHit = state.data.vendors.some((v) => getVendorModel(v).searchHaystack.includes(q));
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
      if (globalSearch.value.trim()) renderGlobalSearchResults(globalSearch.value);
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

  // Modals (About, Methodology, Correct-the-Record)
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

  if (corrFooterTrigger) corrFooterTrigger.addEventListener("click", () => openCorrectionModal({}));
  if (corrClose) corrClose.addEventListener("click", closeCorrectionModal);
  if (corrBackdrop) {
    corrBackdrop.addEventListener("click", (e) => {
      if (e.target === corrBackdrop) closeCorrectionModal();
    });
  }
  if (corrVendorSel) {
    corrVendorSel.addEventListener("change", () => {
      clearCustomCorrectionSnapshot();
      refreshCorrectionSnapshot();
    });
  }
  if (corrElementSel) {
    corrElementSel.addEventListener("change", () => {
      if (corrElementSel.value !== "app_listing" && corrElementSel.value !== "workflow_cell") {
        clearCustomCorrectionSnapshot();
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
          statusBox.textContent =
            "Please describe what should be updated or corrected before opening the GitHub triage issue.";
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

  // Primary navigation tabs & disclosure toggles
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view, { pushHistory: true }));
  });

  document.querySelectorAll("[data-toggle-target]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const targetId = btn.dataset.toggleTarget;
      const target = document.getElementById(targetId);
      if (!target) return;
      const willOpen = target.hidden;
      target.hidden = !willOpen;
      document.querySelectorAll(`[data-toggle-target="${CSS.escape(targetId)}"]`).forEach((el) => {
        if (el.hasAttribute("aria-expanded")) {
          el.setAttribute("aria-expanded", String(willOpen));
        }
      });
      if (targetId === "wf-rubric-panel" && willOpen) {
        positionWorkflowPopover();
      }
    });
  });

  document.addEventListener("click", (e) => {
    const wfPop = document.getElementById("wf-rubric-panel");
    const wfBtn = document.getElementById("wf-col-info-btn");
    if (wfPop && !wfPop.hidden && !wfPop.contains(e.target) && (!wfBtn || !wfBtn.contains(e.target))) {
      closeWorkflowPopover();
    }
  });

  window.addEventListener("resize", () => {
    const wfPop = document.getElementById("wf-rubric-panel");
    if (wfPop && !wfPop.hidden) positionWorkflowPopover();
  });

  document.querySelectorAll("[data-api-subtab]").forEach((btn) => {
    btn.addEventListener("click", () => switchApiSubtab(btn.dataset.apiSubtab));
  });

  // View 1: EHR Directory toolbar & modals
  document.querySelectorAll("#scorecard-lenses .seg-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lid = btn.dataset.lens || "all";
      state.scorecardLens = state.scorecardLens === lid && lid !== "all" ? "all" : lid;
      renderScorecard();
    });
  });

  const segSel = document.getElementById("scorecard-segment-select");
  if (segSel) {
    segSel.addEventListener("change", (e) => {
      state.scorecardSegment = e.target.value || "all";
      renderScorecard();
    });
  }

  const compareCloseBtn = document.getElementById("compare-close-btn");
  if (compareCloseBtn) compareCloseBtn.addEventListener("click", closeCompareModal);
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

  // Unified sortable header wiring across all 3 data tables
  bindSortableHeaders("#scorecard-table", "sort-key", (key) => {
    if (state.scorecardSort === key) {
      state.scorecardSortDir = state.scorecardSortDir === "asc" ? "desc" : "asc";
    } else {
      state.scorecardSort = key;
      state.scorecardSortDir = SCORECARD_DEFAULT_DIR[key] || "desc";
    }
    renderScorecard();
  });

  bindSortableHeaders("#api-matrix-table", "api-sort", (key) => {
    if (state.apiMatrixSort === key) {
      state.apiMatrixSortDir = state.apiMatrixSortDir === "asc" ? "desc" : "asc";
    } else {
      state.apiMatrixSort = key;
      state.apiMatrixSortDir = API_SORT_DEFAULT_DIR[key] || "desc";
    }
    renderApiMatrix();
  });

  bindSortableHeaders("#explorer-table", "exp-sort", (key) => {
    if (state.explorer.sort === key) {
      state.explorer.sortDir = state.explorer.sortDir === "asc" ? "desc" : "asc";
    } else {
      state.explorer.sort = key;
      state.explorer.sortDir = EXP_SORT_DEFAULT_DIR[key] || "desc";
    }
    state.explorer.page = 1;
    renderExplorer();
  });

  const colsToggle = document.getElementById("scorecard-cols-toggle");
  if (colsToggle) {
    colsToggle.addEventListener("click", () => {
      state.scorecardExpandedCols = !state.scorecardExpandedCols;
      renderScorecard();
      syncAllGridScrollbars();
    });
  }

  // View 2: Heatmap metric switcher
  document.querySelectorAll("[data-hm-metric]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.heatmapMetric = btn.dataset.hmMetric;
      document.querySelectorAll("[data-hm-metric]").forEach((b) => b.classList.toggle("active", b === btn));
      if (state.heatmapSelection) state.heatmapSelection.page = 1;
      renderHeatmap();
    });
  });

  // View 6: App Explorer controls
  const onFilterChange = () => {
    state.explorer.search = document.getElementById("filter-search")?.value || "";
    state.explorer.category = document.getElementById("filter-category")?.value || "";
    state.explorer.scope = document.getElementById("filter-scope")?.value || "all";
    state.explorer.tier = document.getElementById("filter-tier")?.value || "";
    const nextSort = document.getElementById("filter-sort")?.value || "ehrs_desc";
    if (nextSort !== state.explorer.sort) {
      state.explorer.sort = nextSort;
      state.explorer.sortDir = EXP_SORT_DEFAULT_DIR[nextSort] || "desc";
    }
    state.explorer.hideNoise = Boolean(document.getElementById("filter-hide-noise")?.checked);
    state.explorer.page = 1;
    renderExplorer();
  };

  ["filter-search", "filter-category", "filter-scope", "filter-tier", "filter-sort", "filter-hide-noise"].forEach(
    (id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener(id === "filter-search" ? "input" : "change", onFilterChange);
    }
  );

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
  if (exportCsvBtn) exportCsvBtn.addEventListener("click", exportExplorerCsv);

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
      closeWorkflowPopover();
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
    buildVendorModels(data);
    document.getElementById("loading-banner").hidden = true;
    initAllGridEnhancements();
    renderHeader();
    renderFieldFindings();
    renderWorkflowRubricPanel();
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

    const params = new URLSearchParams(window.location.search);
    const initialVendor = resolveVendorIdFromLocation({ useInitialGlobal: true });
    const initialHash = (window.location.hash || "").replace("#", "");
    if (initialVendor && (!initialHash || initialHash.startsWith("ehr/"))) {
      openEhrPage(initialVendor, { pushHistory: false });
    } else if (initialHash === "api-explorer") {
      switchApiSubtab("wf_matrix");
      switchView("api-explorer", { preserveSearch: true });
    } else {
      switchView(initialHash || "scorecard", { preserveSearch: true });
    }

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
