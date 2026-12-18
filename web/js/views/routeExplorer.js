/* View 5: API & Route Explorer (Workflow Matrix, Gap Diff, and Primary-Source Route Browser). */

import { actions, esc, fmt, state, vendorNameMap, vendorShortNameMap } from "../state.js";
import { PROV_META, WF_META, accessTierTag, provPill, wfPill } from "../model.js";
import {
  attachCrosshairHover,
  bindHeaderPinButtons,
  getVisibleVendors,
  renderVendorColHeader,
  syncAllGridScrollbars,
} from "../ui/grid.js";

function effectiveAccessTier(cell) {
  if (!cell) return "none";
  if (cell.write_access_tier && cell.write_access_tier !== "no_write") return cell.write_access_tier;
  return cell.access_tier || "none";
}

export function populateRouteVendorSelect() {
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

export function populateApiExplorerSelects() {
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

export function renderTransparencyStrip() {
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
    const shortName = v.short_name || v.display_name;
    groups[key].push(ps.route_count > 0 ? `${shortName} (${ps.route_count}${ulbl})` : shortName);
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

export function renderGapDiff() {
  const exp = state.data.api_explorer;
  if (!exp) return;
  const vmap = vendorNameMap();
  const smap = vendorShortNameMap();
  const va = state.apiExplorer.vendorA;
  const vb = state.apiExplorer.vendorB;
  const nameA = vmap[va] || va;
  const nameB = vmap[vb] || vb;
  const shortA = smap[va] || nameA;
  const shortB = smap[vb] || nameB;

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
        signalHtml = `<span class="badge badge-complete">${esc(shortA)} Deeper</span>`;
      } else if (rb > ra) {
        signalHtml = `<span class="badge badge-partial">${esc(shortB)} Deeper</span>`;
      } else if (ra === 0 && rb === 0) {
        signalHtml = '<span class="badge badge-gated">Gap in Both</span>';
      } else if (effectiveAccessTier(ca) !== effectiveAccessTier(cb)) {
        const pubA = effectiveAccessTier(ca) === "public_self_serve";
        const pubB = effectiveAccessTier(cb) === "public_self_serve";
        if (pubA && !pubB) signalHtml = `<span class="badge badge-complete">${esc(shortA)} Self-Serve</span>`;
        else if (pubB && !pubA) signalHtml = `<span class="badge badge-partial">${esc(shortB)} Self-Serve</span>`;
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
      <div class="gap-stat-label">Write / Action Advantage (${esc(shortA)})</div>
      <div class="gap-stat-val">${aWriteAdv} workflows</div>
    </div>
    <div class="gap-stat-box">
      <div class="gap-stat-label">Write / Action Advantage (${esc(shortB)})</div>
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
      <span class="mono hint-text">${esc(shortA)}: ${setA.size} resources (${fa.write_count || 0} W) vs. ${esc(shortB)}: ${setB.size} resources (${fb.write_count || 0} W)</span>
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

export function renderWorkflowMatrix() {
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
          const wfLbl = (WF_META[c.status] || WF_META.none_gated).label;
          const accLbl =
            acc === "public_self_serve"
              ? "Public"
              : acc === "partner_program"
              ? "Partner"
              : acc === "customer_bilateral"
              ? "Bilateral"
              : "None";
          const cellTip = `${v.short_name || v.display_name} · ${wf.label}: ${wfLbl} (${accLbl}) — click to inspect`;
          return `<td class="wf-cell${isSel ? " wf-selected" : ""}" data-wf="${esc(wf.id)}" data-vid="${esc(v.vendor_id)}" title="${esc(cellTip)}"><div class="ef-cell-stack" style="align-items:center;gap:2px;">${wfPill(c.status, true)}${accTag}</div></td>`;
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

export function renderWfInspector() {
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

  const matchedTags = (c.matched_prop_routes || []).map((r) => `<span class="res-tag">${esc(r)}</span>`).join("");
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
    actions.openCorrectionModal({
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

export function renderRouteBrowser() {
  const exp = state.data.api_explorer;
  if (!exp) return;
  const vmap = vendorNameMap();
  const smap = vendorShortNameMap();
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
          ${vid === "__all__" ? `<td><strong>${esc(smap[r.vid] || r.vname)}</strong></td>` : ""}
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
