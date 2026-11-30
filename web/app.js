/* EHR API Marketplace Depth — Interactive 4-View Comparison Client */
(() => {
  "use strict";

  const state = {
    data: null,
    activeView: "scorecard",
    scorecardSort: "verified_api",
    selectedVendorId: null,
    heatmapMetric: "verified_api",
    explorer: {
      search: "",
      vendor: "",
      category: "",
      scope: "all",
      tier: "",
      hideNoise: true,
      page: 1,
      pageSize: 50,
    },
  };

  const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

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

  function coverageBadge(status) {
    if (status === "complete_public") return '<span class="badge badge-complete">Complete Public</span>';
    if (status === "partial_gated") return '<span class="badge badge-partial">Partial / Gated</span>';
    return '<span class="badge badge-gated">Gated Unavailable</span>';
  }

  const isDarkTheme = () => document.documentElement.getAttribute("data-theme") === "dark";

  function frictionBadge(level) {
    if (level === "Low") {
      return '<span class="badge badge-complete" title="Low friction: self-serve sandbox, $0 entry for read/write APIs, and minimal marketplace listing barriers.">Low</span>';
    }
    if (level === "Moderate") {
      return '<span class="badge badge-partial" title="Moderate friction: $0 certified FHIR entry, but proprietary/write APIs or marketplace listing require paid tiers or commercial revenue-share.">Moderate</span>';
    }
    return '<span class="badge badge-gated" title="High friction: partner-gated/no public sandbox, steep annual/setup fees ($5k–$15k+), per-facility/per-call fees, or closed post-acute APIs.">High</span>';
  }

  function livenessBadge(status) {
    if (status === "live" || status === "redirect_live" || status === "live_waf_403") {
      return '<span class="badge badge-complete">Live</span>';
    }
    if (status === "no_url") return '<span class="badge badge-neutral">No Public URL</span>';
    if (status === "timeout") return '<span class="badge badge-partial">Timeout</span>';
    return `<span class="badge badge-gated">${esc(status)}</span>`;
  }

  // ---------------- HEADER & KPI STRIP ----------------
  function renderHeader() {
    const s = state.data.summary;
    document.getElementById("meta-generated").textContent = state.data.generated_at;
    document.getElementById("footer-stats").textContent =
      `${fmt(s.total_raw_observations)} observations · ${fmt(s.total_canonical_entities)} canonical entities · ${s.vendor_count} EHRs`;

    const kpis = [
      { label: "Raw Observations", value: fmt(s.total_raw_observations), sub: `Across all ${s.vendor_count} EHR portals` },
      { label: "Adj. Live SW Apps", value: fmt(s.total_adjusted_live_apps), sub: "Excl. T0 services & dead URLs" },
      { label: "Verified API (T1–T3)", value: fmt(s.total_verified_api_live_apps), sub: "Backed by API evidence" },
      { label: "T0 Directory Noise", value: fmt(s.total_non_api_noise), sub: "Services, consulting, hardware" },
      { label: "Canonical Entities", value: fmt(s.total_canonical_entities), sub: "Cross-EHR resolved apps" },
      { label: "Multi-EHR Apps", value: fmt(s.multi_ehr_canonical_entities), sub: "Software spanning ≥ 2 EHRs" },
    ];
    document.getElementById("kpi-strip").innerHTML = kpis
      .map(
        (k) => `
        <div class="kpi-card">
          <div class="kpi-label">${esc(k.label)}</div>
          <div class="kpi-value">${esc(k.value)}</div>
          <div class="kpi-sub">${esc(k.sub)}</div>
        </div>`
      )
      .join("");
  }

  const shortVendorLabel = (name) =>
    name
      .replace(" (Cerner)", "")
      .replace(" (CPSI)", "")
      .replace(" (Kareo)", "")
      .replace(" Digital Health", "")
      .replace(" Healthcare", "")
      .replace(" Health", "")
      .replace("CompuGroup Medical US", "CGM US");

  // ---------------- VIEW 1: SCORECARD ----------------
  function renderScorecard() {
    const vendors = [...state.data.vendors];
    const sortKey = state.scorecardSort;
    vendors.sort((a, b) => {
      const aGated = a.coverage.coverage_status === "gated_unavailable";
      const bGated = b.coverage.coverage_status === "gated_unavailable";
      if (sortKey !== "fhir_write" && aGated !== bGated) return aGated ? 1 : -1;
      if (sortKey === "verified_api") return (b.metrics.verified_api_live_apps || 0) - (a.metrics.verified_api_live_apps || 0);
      if (sortKey === "adjusted_live") return (b.metrics.adjusted_live_apps || 0) - (a.metrics.adjusted_live_apps || 0);
      if (sortKey === "raw_count") return (b.metrics.raw_count || 0) - (a.metrics.raw_count || 0);
      if (sortKey === "t3_count") return (b.metrics.tiers.T3 || 0) - (a.metrics.tiers.T3 || 0);
      if (sortKey === "fhir_write") return (b.api_capabilities.fhir_write_resource_count || 0) - (a.api_capabilities.fhir_write_resource_count || 0);
      return 0;
    });

    const tbody = document.getElementById("scorecard-tbody");
    tbody.innerHTML = vendors
      .map((v) => {
        const m = v.metrics;
        const isGated = v.coverage.coverage_status === "gated_unavailable";
        const raw = Math.max(1, m.raw_count || 1);
        const pct = (n) => ((100 * (n || 0)) / raw).toFixed(1);
        const isSel = state.selectedVendorId === v.vendor_id;
        return `
        <tr data-vendor="${esc(v.vendor_id)}" class="${isSel ? "selected-row" : ""}">
          <td>
            <div class="vendor-cell-name">${esc(v.display_name)}</div>
            <div class="vendor-cell-sub">${esc(v.marketplace_name)}</div>
          </td>
          <td class="num">${isGated ? "—" : fmt(m.raw_count)}</td>
          <td class="num"><strong>${isGated ? "—" : fmt(m.adjusted_live_apps)}</strong></td>
          <td class="num"><strong>${isGated ? "—" : fmt(m.verified_api_live_apps)}</strong></td>
          <td class="num">${isGated ? "—" : fmt(m.non_api_noise)}</td>
          <td class="num">${isGated ? "—" : fmt(m.liveness.dead)}</td>
          <td class="num">${isGated ? "—" : `${fmt(m.multi_ehr_apps)} / ${fmt(m.exclusive_apps)}`}</td>
          <td>
            ${
              isGated
                ? `<div class="hint-text" title="${esc(v.coverage.gate_notes)}">Unobservable (anti-bot / login gate)</div>`
                : `<div class="stacked-bar" title="T3:${m.tiers.T3} | T2:${m.tiers.T2} | T1:${m.tiers.T1} | U:${m.tiers.U} | T0:${m.tiers.T0}">
                    <div class="seg-T3" style="width:${pct(m.tiers.T3)}%"></div>
                    <div class="seg-T2" style="width:${pct(m.tiers.T2)}%"></div>
                    <div class="seg-T1" style="width:${pct(m.tiers.T1)}%"></div>
                    <div class="seg-U"  style="width:${pct(m.tiers.U)}%"></div>
                    <div class="seg-T0" style="width:${pct(m.tiers.T0)}%"></div>
                  </div>
                  <div class="bar-caption">
                    <span>T3:${m.tiers.T3} T2:${m.tiers.T2} T1:${m.tiers.T1}</span>
                    <span>U:${m.tiers.U} T0:${m.tiers.T0}</span>
                  </div>`
            }
          </td>
          <td>${coverageBadge(v.coverage.coverage_status)}</td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("tr").forEach((tr) => {
      tr.addEventListener("click", () => {
        const vid = tr.dataset.vendor;
        state.selectedVendorId = state.selectedVendorId === vid ? null : vid;
        renderScorecard();
        renderVendorDrawer();
      });
    });

    renderVendorDrawer();
  }

  function renderVendorDrawer() {
    const drawer = document.getElementById("vendor-detail-drawer");
    if (!state.selectedVendorId) {
      drawer.hidden = true;
      return;
    }
    const v = state.data.vendors.find((x) => x.vendor_id === state.selectedVendorId);
    if (!v) return;
    drawer.hidden = false;
    drawer.innerHTML = `
      <div class="drawer-header">
        <div>
          <h3>${esc(v.display_name)} &mdash; ${esc(v.marketplace_name)}</h3>
          <div class="vendor-cell-sub">${esc(v.legal_name)} &middot; ${esc(v.primary_segment)}</div>
        </div>
        <div class="controls-inline">
          <a href="${esc(v.portal_url)}" target="_blank" rel="noopener" class="ghost-btn" style="display:inline-flex;align-items:center;">Open Marketplace &nearr;</a>
          <button class="ghost-btn" id="drawer-explore-btn">Explore ${fmt(v.metrics.raw_count)} Apps &rarr;</button>
          <button class="ghost-btn" id="drawer-close-btn">Close</button>
        </div>
      </div>
      <div class="drawer-grid">
        <div class="drawer-col">
          <h4>Crawl Manifest &amp; Completeness</h4>
          <p><strong>Capture Method:</strong> <code>${esc(v.coverage.capture_method)}</code></p>
          <p><strong>Reconciliation:</strong> <span class="mono">${fmt(v.coverage.unique_retrieved_count)} retrieved / ${fmt(v.coverage.portal_reported_total)} reported</span></p>
          <p><strong>Pagination:</strong> ${esc(v.coverage.pagination_limits)}</p>
          <p><strong>Audited UTC:</strong> <span class="mono">${esc(v.coverage.audited_at)}</span></p>
        </div>
        <div class="drawer-col">
          <h4>Blind-Spot &amp; Gate Disclosures</h4>
          <p>${coverageBadge(v.coverage.coverage_status)}</p>
          <p>${esc(v.coverage.gate_notes)}</p>
          <p><strong>External Benchmark:</strong> ${esc(v.commercial_terms.published_benchmark_note)} (<em>${esc(v.commercial_terms.published_benchmark_source)}</em>)</p>
        </div>
        <div class="drawer-col">
          <h4>Primary Technical Sources</h4>
          <p><strong>Developer Portal:</strong> <a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener">${esc(v.developer_portal_url)}</a></p>
          <p><strong>&sect; 170.404 Disclosure:</strong> <a href="${esc(v.section_170_404_url)}" target="_blank" rel="noopener">Official API Terms &amp; Fees</a></p>
          <p><strong>Live FHIR Probed:</strong> <span class="mono">${esc(v.api_capabilities.probed_fhir_base_url || "—")}</span></p>
          <p><strong>URL Liveness:</strong> Live ${fmt(v.metrics.liveness.live)} &middot; Dead ${fmt(v.metrics.liveness.dead)} &middot; No Public URL ${fmt(v.metrics.liveness.no_url)}</p>
        </div>
      </div>
    `;
    document.getElementById("drawer-close-btn").onclick = () => {
      state.selectedVendorId = null;
      renderScorecard();
    };
    document.getElementById("drawer-explore-btn").onclick = () => {
      state.explorer.vendor = v.vendor_id;
      state.explorer.category = "";
      state.explorer.page = 1;
      switchView("overlap");
      syncExplorerInputs();
      renderExplorer();
    };
  }

  // ---------------- VIEW 2: UNIFIED CATEGORY HEATMAP ----------------
  function renderHeatmap() {
    const vendors = state.data.vendors;
    const metric = state.heatmapMetric;
    const hm = state.data.heatmap;

    let maxVal = 1;
    for (const cat of state.data.taxonomy) {
      if (cat.id === "services_consulting_other" && metric !== "raw") continue;
      for (const v of vendors) {
        const val = ((hm[cat.id] || {})[v.vendor_id] || {})[metric] || 0;
        if (val > maxVal) maxVal = val;
      }
    }

    const headerCells = vendors
      .map((v) => `<th class="hm-vcol" title="${esc(v.display_name)}">${esc(shortVendorLabel(v.display_name))}</th>`)
      .join("");

    const dark = isDarkTheme();
    const rowsHtml = state.data.taxonomy
      .map((cat) => {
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
                  ? "#12171d"
                  : "#faf9f6"
                : dark
                ? `rgba(43, 181, 181, ${(0.14 + intensity * 0.72).toFixed(2)})`
                : `rgba(15, 107, 107, ${(0.1 + intensity * 0.78).toFixed(2)})`;
            const fg = dark
              ? val === 0
                ? "#5c6876"
                : intensity > 0.62
                ? "#0b1116"
                : "#eceae4"
              : intensity > 0.55
              ? "#ffffff"
              : "#14191f";
            return `<td class="hm-cell" data-vendor="${esc(v.vendor_id)}" data-cat="${esc(cat.id)}" style="background:${bg};color:${fg}" title="${esc(v.display_name)} · ${esc(cat.label)}: ${val}">${val}</td>`;
          })
          .join("");
        const rowSum = vendors.reduce((acc, v) => acc + (((hm[cat.id] || {})[v.vendor_id] || {})[metric] || 0), 0);
        return `
          <tr>
            <td>
              <div class="hm-cat-name">${esc(cat.label)}</div>
              <div class="hm-cat-desc">${esc(cat.description)}</div>
            </td>
            ${rowCells}
            <td class="num"><strong>${fmt(rowSum)}</strong></td>
          </tr>`;
      })
      .join("");

    const tbl = document.getElementById("heatmap-table");
    tbl.innerHTML = `
      <thead>
        <tr>
          <th>Standardized Functional Domain</th>
          ${headerCells}
          <th class="num">Cohort Total</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    `;

    tbl.querySelectorAll(".hm-cell[data-vendor]").forEach((cell) => {
      cell.addEventListener("click", () => {
        state.explorer.vendor = cell.dataset.vendor;
        state.explorer.category = cell.dataset.cat;
        state.explorer.hideNoise = cell.dataset.cat !== "services_consulting_other";
        state.explorer.page = 1;
        switchView("overlap");
        syncExplorerInputs();
        renderExplorer();
      });
    });
  }

  // ---------------- VIEW 3: OVERLAP & CANONICAL EXPLORER ----------------
  function renderOverlapMatrix() {
    const vendors = state.data.vendors;
    const mat = state.data.overlap_matrix;
    const dark = isDarkTheme();
    let maxOff = 1;
    for (const a of vendors) {
      for (const b of vendors) {
        if (a.vendor_id !== b.vendor_id) {
          const val = ((mat[a.vendor_id] || {})[b.vendor_id]) || 0;
          if (val > maxOff) maxOff = val;
        }
      }
    }

    const head = `<tr><th>EHR</th>${vendors.map((v) => `<th title="${esc(v.display_name)}">${esc(shortVendorLabel(v.display_name))}</th>`).join("")}</tr>`;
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
            if (a.vendor_id === b.vendor_id) {
              return `<td class="overlap-diag mono">${fmt(val)}</td>`;
            }
            const alpha = val === 0 ? 0 : (0.1 + (val / maxOff) * 0.65).toFixed(2);
            const bg =
              val === 0
                ? "transparent"
                : dark
                ? `rgba(43, 181, 181, ${alpha})`
                : `rgba(15, 107, 107, ${alpha})`;
            const fg = dark
              ? val === 0
                ? "#5c6876"
                : val / maxOff > 0.62
                ? "#0b1116"
                : "#eceae4"
              : val / maxOff > 0.6
              ? "#fff"
              : "#14191f";
            return `<td class="overlap-pair" data-va="${esc(a.vendor_id)}" style="background:${bg};color:${fg}" title="${esc(a.display_name)} ∩ ${esc(b.display_name)}: ${val} shared apps">${val}</td>`;
          })
          .join("");
        return `<tr><td>${esc(a.display_name)}</td>${cells}</tr>`;
      })
      .join("");

    const tbl = document.getElementById("overlap-table");
    tbl.innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;
    tbl.querySelectorAll(".overlap-pair").forEach((td) => {
      td.addEventListener("click", () => {
        state.explorer.vendor = td.dataset.va;
        state.explorer.scope = "multi";
        state.explorer.page = 1;
        syncExplorerInputs();
        renderExplorer();
      });
    });
  }

  function populateExplorerSelects() {
    const vsel = document.getElementById("filter-vendor");
    for (const v of state.data.vendors) {
      const opt = document.createElement("option");
      opt.value = v.vendor_id;
      opt.textContent = v.display_name;
      vsel.appendChild(opt);
    }
    const csel = document.getElementById("filter-category");
    for (const c of state.data.taxonomy) {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.label;
      csel.appendChild(opt);
    }
  }

  function syncExplorerInputs() {
    document.getElementById("filter-search").value = state.explorer.search;
    document.getElementById("filter-vendor").value = state.explorer.vendor;
    document.getElementById("filter-category").value = state.explorer.category;
    document.getElementById("filter-scope").value = state.explorer.scope;
    document.getElementById("filter-tier").value = state.explorer.tier;
    document.getElementById("filter-hide-noise").checked = state.explorer.hideNoise;
  }

  function renderExplorer() {
    const f = state.explorer;
    const q = f.search.trim().toLowerCase();
    const vmap = vendorNameMap();
    const cmap = categoryNameMap();

    const filtered = state.data.canonical_apps.filter((app) => {
      if (f.hideNoise && app.svc) return false;
      if (f.vendor && !app.ehrs.includes(f.vendor)) return false;
      if (f.category && app.cat !== f.category) return false;
      if (f.scope === "multi" && app.ec < 2) return false;
      if (f.scope === "exclusive" && app.ec !== 1) return false;
      if (f.tier && app.tier !== f.tier) return false;
      if (q) {
        const hay = `${app.name} ${app.dom || ""} ${app.obs.map((o) => o.n).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / f.pageSize));
    if (f.page > totalPages) f.page = totalPages;
    const start = (f.page - 1) * f.pageSize;
    const slice = filtered.slice(start, start + f.pageSize);

    document.getElementById("explorer-count-label").textContent =
      `Showing ${fmt(slice.length)} of ${fmt(total)} canonical entities (page ${f.page}/${totalPages})`;

    const tbody = document.getElementById("explorer-tbody");
    tbody.innerHTML = slice
      .map((app) => {
        const chips = app.ehrs.map((e) => `<span class="ehr-chip">${esc(shortVendorLabel(vmap[e] || e))}</span>`).join("");
        const domHtml = app.dom
          ? `<a href="https://${esc(app.dom)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(app.dom)}</a>`
          : '<span class="hint-text">—</span>';
        const livHtml = app.live
          ? '<span class="badge badge-complete">Live URL</span>'
          : app.obs.every((o) => o.liv === "no_url")
          ? '<span class="badge badge-neutral">No Public URL</span>'
          : '<span class="badge badge-partial">Unverified/Dead</span>';
        return `
        <tr data-cid="${esc(app.id)}">
          <td><strong>${esc(app.name)}</strong></td>
          <td class="mono">${domHtml}</td>
          <td>${esc(cmap[app.cat] || app.cat)}</td>
          <td class="num"><strong>${app.ec}</strong></td>
          <td>${chips}</td>
          <td><span class="tier-pill ${esc(app.tier)}">${esc(app.tier)}</span></td>
          <td>${livHtml}</td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("tr").forEach((tr) => {
      tr.addEventListener("click", () => {
        const app = state.data.canonical_apps.find((a) => a.id === tr.dataset.cid);
        if (app) openAppModal(app);
      });
    });

    const pag = document.getElementById("explorer-pagination");
    pag.innerHTML = `
      <div>Showing ${total === 0 ? 0 : start + 1}&ndash;${Math.min(total, start + f.pageSize)} of ${fmt(total)}</div>
      <div class="controls-inline">
        <button class="ghost-btn" id="pg-prev" ${f.page <= 1 ? "disabled" : ""}>&larr; Prev</button>
        <span class="mono">Page ${f.page} / ${totalPages}</span>
        <button class="ghost-btn" id="pg-next" ${f.page >= totalPages ? "disabled" : ""}>Next &rarr;</button>
      </div>
    `;
    document.getElementById("pg-prev").onclick = () => {
      if (state.explorer.page > 1) {
        state.explorer.page -= 1;
        renderExplorer();
      }
    };
    document.getElementById("pg-next").onclick = () => {
      if (state.explorer.page < totalPages) {
        state.explorer.page += 1;
        renderExplorer();
      }
    };
  }

  function openAppModal(app) {
    const vmap = vendorNameMap();
    const cmap = categoryNameMap();
    document.getElementById("modal-title").textContent = app.name;
    document.getElementById("modal-sub").innerHTML =
      `${esc(cmap[app.cat] || app.cat)} &middot; ${app.ec} EHR marketplace(s) &middot; Max Depth <span class="tier-pill ${esc(app.tier)}">${esc(app.tier)}</span>` +
      (app.dom ? ` &middot; <a href="https://${esc(app.dom)}" target="_blank" rel="noopener">${esc(app.dom)} &nearr;</a>` : "");

    const body = document.getElementById("modal-body");
    body.innerHTML = app.obs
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
        <div class="obs-evidence"><strong>Depth Evidence:</strong> ${esc(o.ev)}</div>
        <div class="obs-meta">
          <span>Resolution: <code>${esc(o.rm)}</code> (${o.rc})</span>
          <span>SHA-256: <code>${esc(o.sha)}&hellip;</code></span>
          <span>Fetched: <span class="mono">${esc(o.ts)}</span></span>
          ${o.lu ? `<a href="${esc(o.lu)}" target="_blank" rel="noopener">Marketplace Listing &nearr;</a>` : ""}
          ${o.fu ? `<a href="${esc(o.fu)}" target="_blank" rel="noopener">External URL &nearr;</a>` : ""}
          <a href="${esc(o.su)}" target="_blank" rel="noopener">Raw Source &nearr;</a>
        </div>
      </div>`
      )
      .join("");

    document.getElementById("app-modal-backdrop").hidden = false;
  }

  // ---------------- VIEW 4: API SURFACE & COMMERCIAL FRICTION ----------------
  function renderApiMatrix() {
    const tbody = document.getElementById("api-matrix-tbody");
    const postAcuteExempt = new Set(["matrixcare", "wellsky"]);
    tbody.innerHTML = state.data.vendors
      .map((v) => {
        const a = v.api_capabilities;
        const t = v.commercial_terms;
        const isExempt = postAcuteExempt.has(v.vendor_id) && !a.chpl_active_g10_count;
        const uptime =
          a.lantern_total_endpoints > 0
            ? ((100 * a.lantern_http_200_endpoints) / a.lantern_total_endpoints).toFixed(1) + "%"
            : "—";
        const writeTags = (a.fhir_write_resources || [])
          .slice(0, 10)
          .map((r) => `<span class="res-tag">${esc(r)}</span>`)
          .join("");
        const moreWrite =
          (a.fhir_write_resources || []).length > 10
            ? `<span class="res-tag">+${a.fhir_write_resources.length - 10}</span>`
            : "";

        return `
        <tr>
          <td>
            <div class="vendor-cell-name">${esc(v.display_name)}</div>
            <div class="vendor-cell-sub"><a href="${esc(v.developer_portal_url)}" target="_blank" rel="noopener">Developer Portal &nearr;</a></div>
          </td>
          <td class="num">
            ${
              isExempt
                ? '<span class="badge badge-neutral">Exempt (0)</span><div class="vendor-cell-sub">Post-acute non-CEHRT</div>'
                : `<strong>${fmt(a.chpl_active_g10_count)}</strong><div class="vendor-cell-sub">${esc((a.chpl_products || []).slice(0, 2).join(", "))}</div>`
            }
          </td>
          <td class="num">
            <strong>${fmt(a.lantern_total_endpoints)}</strong>
            <div class="vendor-cell-sub">${uptime} HTTP 200${a.lantern_median_response_sec ? ` &middot; ${a.lantern_median_response_sec}s` : ""}</div>
          </td>
          <td class="num">
            <strong>${a.fhir_total_resources ? fmt(a.fhir_total_resources) : "—"}</strong>
            <div class="vendor-cell-sub">${
              a.fhir_total_resources
                ? `Read: ${fmt(a.fhir_read_resource_count)} &middot; Write: <strong>${fmt(a.fhir_write_resource_count)}</strong>`
                : isExempt
                ? "Proprietary REST/HL7v2"
                : "Not publicly reachable"
            }</div>
            ${writeTags ? `<div class="api-res-list">${writeTags}${moreWrite}</div>` : ""}
          </td>
          <td>
            <div class="fee-detail">
              <div>EHR Launch: <strong>${a.smart_supports_ehr_launch ? "Yes" : "No"}</strong></div>
              <div>Standalone: <strong>${a.smart_supports_standalone_launch ? "Yes" : "No"}</strong></div>
              <div>SMART v2: <strong>${a.smart_supports_v2 ? "Yes" : "No"}</strong></div>
              <div>Write Scopes: <span class="mono">${fmt(a.smart_write_scopes_count)}</span> / ${fmt(a.smart_scopes_count)}</div>
            </div>
          </td>
          <td>
            <div class="fee-detail">${esc(v.proprietary_api_summary)}</div>
          </td>
          <td>
            <div class="fee-detail">
              <div><strong>Sandbox:</strong> ${esc(t.sandbox_access)}</div>
              <div><strong>Dev Fee:</strong> ${esc(t.developer_membership_fee)}</div>
              <div><strong>Listing:</strong> ${esc(t.marketplace_listing_fee)}</div>
              <div><strong>Provider:</strong> ${esc(t.provider_api_fee_note)}</div>
              <div style="margin-top:4px;"><a href="${esc(v.section_170_404_url)}" target="_blank" rel="noopener">&sect; 170.404 Primary Source &nearr;</a></div>
            </div>
          </td>
          <td>${frictionBadge(t.commercial_friction_level)}</td>
        </tr>`;
      })
      .join("");

    // Render Phase 3 Canary & Verification Summary Cards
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
            <div><span class="badge badge-complete">Low Friction</span></div>
            <p>Open or straightforward developer registration with self-serve API credentials, $0 developer entry for read and write endpoints, and minimal commercial gating to test or launch integrations.</p>
            <ul>
              <li>Self-serve sandbox / credentials</li>
              <li>$0 entry for OAuth / FHIR read &amp; write</li>
              <li>No mandatory multi-thousand-dollar partner tier</li>
            </ul>
          </div>
          <div class="friction-tier-box">
            <div><span class="badge badge-partial">Moderate Friction</span></div>
            <p>Public $0 registration for ONC-certified FHIR R4 and transparent documentation, <em>but</em> production proprietary/write APIs or official Marketplace placement require a paid developer tier or commercial partner contract.</p>
            <ul>
              <li>Open $0 certified FHIR R4 / SMART access</li>
              <li>Paid dev tier or rev-share for private write APIs (e.g., Epic Vendor Services $1,900/yr; athena/NextGen Marketplace contracts)</li>
              <li>Or missing dedicated public FHIR sandbox (Greenway)</li>
            </ul>
          </div>
          <div class="friction-tier-box">
            <div><span class="badge badge-gated">High Friction</span></div>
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
          <li><span><span class="tier-pill T3">T3</span> Embedded Workflow</span><span>SMART EHR Launch, CDS Hooks, Epic Toolbox Blueprint</span></li>
          <li><span><span class="tier-pill T2">T2</span> Bidirectional / Write API</span><span>Write/update APIs, Epic prodClientId, athena/Veradigm/Altera/DrChrono/PCC APIs</span></li>
          <li><span><span class="tier-pill T1">T1</span> Read-Only FHIR / Exchange</span><span>Veradigm/Greenway read-only FHIR tracks, PCC Network Partners, USCDI/HIE</span></li>
          <li><span><span class="tier-pill U">U</span> Undisclosed API Scope</span><span>Public directory omits technical API mechanism (e.g., ModMed/MatrixCare/MEDITECH)</span></li>
          <li><span><span class="tier-pill T0">T0</span> Non-API / Service Noise</span><span>Consulting, Epic Supply Shop, PCC Business Partners, hardware, legacy-only</span></li>
          <li><span><strong>Completeness Reconciliation</strong></span><span>100% match on all non-gated portals (<code>retrieved == reported</code>)</span></li>
          <li><span><strong>Provenance &amp; Immutability</strong></span><span>100% rows carry primary source URL, SHA-256 hash &amp; UTC timestamp</span></li>
        </ul>
      </div>
    `;
  }

  // ---------------- THEME & ABOUT MODAL ----------------
  function syncThemeUi() {
    const dark = isDarkTheme();
    const icon = document.getElementById("theme-toggle-icon");
    const label = document.getElementById("theme-toggle-label");
    if (icon) icon.textContent = dark ? "\u2600" : "\u263E";
    if (label) label.textContent = dark ? "Light" : "Dark";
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

  // ---------------- NAVIGATION & EVENTS ----------------
  function switchView(viewId) {
    state.activeView = viewId;
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const active = btn.dataset.view === viewId;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".view-panel").forEach((sec) => {
      sec.hidden = sec.id !== `view-${viewId}`;
    });
    if (window.location.hash !== `#${viewId}`) {
      history.replaceState(null, "", `#${viewId}`);
    }
  }

  function wireEvents() {
    syncThemeUi();
    const themeBtn = document.getElementById("theme-toggle-btn");
    if (themeBtn) {
      themeBtn.addEventListener("click", () => {
        setTheme(isDarkTheme() ? "light" : "dark");
      });
    }

    const aboutTrigger = document.getElementById("about-trigger-btn");
    const headerAbout = document.getElementById("header-about-btn");
    const aboutClose = document.getElementById("about-close-btn");
    const aboutBackdrop = document.getElementById("about-modal-backdrop");
    if (aboutTrigger) aboutTrigger.addEventListener("click", () => openAboutModal(false));
    if (headerAbout) headerAbout.addEventListener("click", () => openAboutModal(false));
    if (aboutClose) aboutClose.addEventListener("click", closeAboutModal);
    if (aboutBackdrop) {
      aboutBackdrop.addEventListener("click", (e) => {
        if (e.target === aboutBackdrop) closeAboutModal();
      });
    }

    const copyBtn = document.getElementById("copy-prompt-btn");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const block = document.getElementById("prompt-code-block");
        if (!block) return;
        try {
          await navigator.clipboard.writeText(block.textContent || "");
          copyBtn.textContent = "Copied!";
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

    document.getElementById("scorecard-sort").addEventListener("change", (e) => {
      state.scorecardSort = e.target.value;
      renderScorecard();
    });

    document.querySelectorAll("[data-hm-metric]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.heatmapMetric = btn.dataset.hmMetric;
        document.querySelectorAll("[data-hm-metric]").forEach((b) => b.classList.toggle("active", b === btn));
        renderHeatmap();
      });
    });

    const onFilterChange = () => {
      state.explorer.search = document.getElementById("filter-search").value;
      state.explorer.vendor = document.getElementById("filter-vendor").value;
      state.explorer.category = document.getElementById("filter-category").value;
      state.explorer.scope = document.getElementById("filter-scope").value;
      state.explorer.tier = document.getElementById("filter-tier").value;
      state.explorer.hideNoise = document.getElementById("filter-hide-noise").checked;
      state.explorer.page = 1;
      renderExplorer();
    };

    ["filter-search", "filter-vendor", "filter-category", "filter-scope", "filter-tier", "filter-hide-noise"].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener(id === "filter-search" ? "input" : "change", onFilterChange);
    });

    document.getElementById("filter-reset").addEventListener("click", () => {
      state.explorer = { search: "", vendor: "", category: "", scope: "all", tier: "", hideNoise: true, page: 1, pageSize: 50 };
      syncExplorerInputs();
      renderExplorer();
    });

    const backdrop = document.getElementById("app-modal-backdrop");
    document.getElementById("modal-close").onclick = () => (backdrop.hidden = true);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        backdrop.hidden = true;
        closeAboutModal();
      }
    });
  }

  async function init() {
    wireEvents();
    try {
      const data = window.__EMBEDDED_DATASET__ || (await (await fetch("data/dataset.json")).json());
      state.data = data;
      document.getElementById("loading-banner").hidden = true;
      renderHeader();
      populateExplorerSelects();
      renderScorecard();
      renderHeatmap();
      renderOverlapMatrix();
      renderExplorer();
      renderApiMatrix();

      const initialHash = (window.location.hash || "#scorecard").replace("#", "");
      const valid = ["scorecard", "heatmap", "overlap", "api-matrix"];
      switchView(valid.includes(initialHash) ? initialHash : "scorecard");

      const params = new URLSearchParams(window.location.search);
      if (params.get("about") === "1") {
        openAboutModal(params.get("prompt") === "1");
      }
    } catch (err) {
      document.getElementById("loading-banner").textContent = `Failed to load verified dataset: ${err.message}`;
    }
  }

  init();
})();
