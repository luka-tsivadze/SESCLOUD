(() => {
"use strict";
const C = VUSION_SERVICE, Api = window.VUSION_API, API = Api.operations, $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const params = new URL(window.location.href).searchParams;
const M = {
  chain: null, store: null, storeLoadSequence: 0, safe: true, view: "labels", labels: [], labelCount: 0, labelPage: 1,
  labelPageSize: 100, labelHasMore: false, labelQuery: "", labelSequence: 0, modelFilter: "", matchIndex: 0, matchItemSequence: 0,
  label: null, labelStoreId: "", scenarioForm: null, scenarios: [], scenariosLoading: false, scenariosError: "", scenarioSequence: 0,
  labelPages: [], labelPagesLoading: false, labelPagesError: "", labelPagesSequence: 0,
  labelPageCache: new Map(), labelPageQueue: [], labelPageQueued: new Set(), labelPageActive: 0, labelPageObserver: null,
  item: null, itemStoreId: "", itemKeys: [],
  itemQuery: "", items: [], itemCount: 0, itemPage: 1, itemPageSize: 100, itemHasMore: false,
  itemSequence: 0, itemsLoading: false, assignedLabels: [], assignedLabelsError: "",
  history: [], historyError: "", requests: [], action: null, actionSequence: 0
};
const labelId = label => String(label?.labelId ?? label?.id ?? "");
const linkedItem = label => label?.matching?.items?.[0] ?? null;
const matchingItems = label => Array.isArray(label?.matching?.items) ? label.matching.items : [];
const matchItemId = item => String(item?.itemId ?? item?.id ?? "");
const linkedItemId = label => String(linkedItem(label)?.itemId ?? linkedItem(label)?.id ?? "");
const labelStatus = label => String(label?.connectivity?.status || "UNKNOWN").toUpperCase();
const price = item => item?.price ?? item?.salePrice ?? item?.sale_price ?? item?.currentPrice ?? "—";
const storesInScope = () => M.store ? [M.store] : M.chain.stores;
const historyScope = () => M.store ? M.store.id : M.chain.id;

function decodeKey(value, encoded) {
  if (value) return value;
  if (!encoded) return "";
  try { return atob(encoded); } catch { return ""; }
}
function keysFor(url) {
  const keys = M.chain.apiKeys || {};
  const pro = decodeKey(keys.pro || M.chain.proApiKey || M.chain.apiKey, M.chain.proApiKeyB64 || M.chain.apiKeyB64);
  const vusion = decodeKey(keys.vusion || M.chain.vusionApiKey || M.chain.cloudApiKey, M.chain.vusionApiKeyB64);
  const ordered = url.startsWith(C.vlinkUrl) ? [pro, vusion] : [vusion, pro];
  return [...new Set(ordered.filter(Boolean))];
}
function notice(message, type = "", loading = false) {
  $("notice").textContent = message;
  $("notice").className = `manager-notice ${type}${loading ? " is-loading" : ""}`;
}
function renderRequests() {
  $("apiLoading").classList.toggle("hide", !M.requests.some(entry => entry.status === "Sending"));
  renderHistory();
}
async function call(url, method = "GET", body, headers = {}) {
  const entry = { method, url, status: "Sending", at: new Date().toLocaleTimeString() };
  M.requests.unshift(entry);
  M.requests.length = Math.min(M.requests.length, 100);
  renderRequests();
  try {
    const response = await Api.request({ url, method, body, headers, apiKeys: keysFor(url), log: [], onLog: () => {} });
    entry.status = response.status;
    entry.correlationId = response.cid;
    renderRequests();
    return response;
  } catch (error) {
    entry.status = error.status || "Error";
    entry.error = error.message;
    renderRequests();
    throw error;
  }
}
function labelPageCacheKey(storeId, id) {
  return `${storeId}\u0000${id}`;
}
function imageUrlOf(page) {
  const rawImage = typeof page?.image === "string"
    ? page.image
    : page?.image?.url ?? page?.image?.href ?? page?.imageUrl;
  if (!rawImage) return "";
  const image = String(rawImage).trim();
  const dataUri = image.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (dataUri) return `data:${dataUri[1].toLowerCase()};base64,${dataUri[2].replace(/\s/g, "")}`;
  const base64 = image.replace(/\s/g, "");
  const mime = base64.startsWith("iVBORw0KGgo") ? "image/png"
    : base64.startsWith("/9j/") ? "image/jpeg"
      : base64.startsWith("R0lGOD") ? "image/gif"
        : base64.startsWith("UklGR") ? "image/webp" : "";
  if (mime && /^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return `data:${mime};base64,${base64}`;
  try {
    const url = new URL(String(image), `${C.vlinkUrl}/`);
    return url.protocol === "https:" ? url.href : "";
  } catch { return ""; }
}
async function fetchLabelPageData(storeId, id) {
  const key = labelPageCacheKey(storeId, id);
  if (M.labelPageCache.has(key)) return M.labelPageCache.get(key);
  const request = (async () => {
    const url = `${C.vlinkUrl}/stores/${encodeURIComponent(storeId)}/labels/${encodeURIComponent(id)}/pages`;
    const response = await call(url);
    if (!Array.isArray(response.data?.pages)) throw Error("Label pages response has no pages array.");
    return response.data.pages;
  })();
  M.labelPageCache.set(key, request);
  try { return await request; }
  catch (error) {
    if (M.labelPageCache.get(key) === request) M.labelPageCache.delete(key);
    throw error;
  }
}
function pageIndexForLabel(label, pages) {
  const markedIndex = pages.findIndex(page => page?.isCurrent === true || page?.current === true);
  if (markedIndex >= 0) return markedIndex;
  const rawCurrent = label?.currentPage ?? label?.page;
  const current = rawCurrent && typeof rawCurrent === "object"
    ? rawCurrent.pageNumber ?? rawCurrent.number ?? rawCurrent.id
    : rawCurrent;
  if (current == null || !pages.length) return 0;
  const currentText = String(current);
  const matchingIndex = pages.findIndex(page =>
    [page?.pageNumber, page?.number, page?.pageId, page?.id, page?.name]
      .some(value => value != null && String(value) === currentText));
  if (matchingIndex >= 0) return matchingIndex;
  const numeric = Number(current);
  return Number.isInteger(numeric) && numeric > 0 && numeric <= pages.length ? numeric - 1 : 0;
}
function paintLabelPagePreviews(storeId, id, pages) {
  const label = M.labels.find(value => storeIdOf(value) === storeId && labelId(value) === id);
  const pageIndex = pageIndexForLabel(label, pages), page = pages[pageIndex];
  const imageUrl = page && imageUrlOf(page);
  document.querySelectorAll(".manager-label-preview").forEach(preview => {
    if (preview.dataset.storeId !== storeId || preview.dataset.labelId !== id) return;
    preview.innerHTML = imageUrl
      ? `<img src="${esc(imageUrl)}" alt="Current display for label ${esc(id)}" loading="lazy"><span>Current display</span>`
      : `<span class="manager-preview-empty">No display image</span>`;
    const image = preview.querySelector("img");
    if (image) image.onerror = () => {
      preview.innerHTML = `<span class="manager-preview-empty">Image unavailable</span>`;
    };
  });
}
function pumpLabelPageQueue() {
  while (M.labelPageActive < 3 && M.labelPageQueue.length) {
    const { storeId, id, key } = M.labelPageQueue.shift();
    M.labelPageActive++;
    fetchLabelPageData(storeId, id)
      .then(pages => paintLabelPagePreviews(storeId, id, pages))
      .catch(() => paintLabelPagePreviews(storeId, id, []))
      .finally(() => {
        M.labelPageQueued.delete(key);
        M.labelPageActive--;
        pumpLabelPageQueue();
      });
  }
}
function loadLabelPagePreview(storeId, id) {
  const key = labelPageCacheKey(storeId, id), cached = M.labelPageCache.get(key);
  if (cached) {
    cached.then(pages => paintLabelPagePreviews(storeId, id, pages))
      .catch(() => paintLabelPagePreviews(storeId, id, []));
    return;
  }
  if (M.labelPageQueued.has(key)) return;
  M.labelPageQueued.add(key);
  M.labelPageQueue.push({ storeId, id, key });
  pumpLabelPageQueue();
}
function observeLabelPagePreviews() {
  const previews = [...document.querySelectorAll(".manager-label-preview")];
  if (!("IntersectionObserver" in window)) {
    previews.slice(0, 12).forEach(preview => loadLabelPagePreview(preview.dataset.storeId, preview.dataset.labelId));
    return;
  }
  if (!M.labelPageObserver) {
    M.labelPageObserver = new IntersectionObserver(entries => {
      entries.filter(entry => entry.isIntersecting).forEach(entry => {
        M.labelPageObserver.unobserve(entry.target);
        loadLabelPagePreview(entry.target.dataset.storeId, entry.target.dataset.labelId);
      });
    }, { rootMargin: "160px" });
  }
  previews.forEach(preview => M.labelPageObserver.observe(preview));
}
function urlFor(operationId, storeId, apiParams = {}) {
  const operation = API.find(item => item.id === operationId);
  if (!operation) throw Error(`Unknown API operation: ${operationId}`);
  return Api.buildUrl(operation, { cloudUrl: C.cloudUrl, vlinkUrl: C.vlinkUrl, storeId, params: apiParams });
}
function storeIdOf(record, fallback = "") {
  return String(record?.storeId || record?.__managerStoreId || fallback || M.store?.id || "");
}
function attachStore(record, store) {
  if (record && typeof record === "object" && !record.storeId && !record.__managerStoreId)
    Object.defineProperty(record, "__managerStoreId", { value: store.id, configurable: true });
  return record;
}
function managerUrl(view, id = "", storeId = "") {
  const url = new URL("manager.html", window.location.href);
  url.searchParams.set("view", view);
  url.searchParams.set("chainId", M.chain.id);
  if (storeId) url.searchParams.set("storeId", storeId);
  if (id) url.searchParams.set(view === "label" ? "labelId" : "itemId", id);
  return url.href;
}
function guard(fn) {
  return async (...args) => {
    const buttons = [...document.querySelectorAll("button")], prior = buttons.map(button => button.disabled);
    buttons.forEach(button => button.disabled = true);
    try { await fn(...args); }
    catch (error) { notice(error.message, "bad"); }
    finally { buttons.forEach((button, index) => button.disabled = prior[index]); }
  };
}
function parallelMap(values, limit, worker) {
  const results = new Array(values.length);
  let next = 0;
  const run = async () => {
    while (next < values.length) {
      const index = next++;
      results[index] = await worker(values[index], index);
    }
  };
  return Promise.all(Array.from({ length: Math.min(limit, values.length) }, run)).then(() => results);
}
function queryExpression(value) {
  const query = value.trim(), escaped = query.replace(/([+\-=&|><!(){}\[\]^"~*?:\\])/g, "\\$1");
  const labelId = query.toUpperCase().replace(/([+\-=&|><!(){}\[\]^"~*?:\\])/g, "\\$1").replace(/\//g, "\\/");
  const phrase = query.replace(/([\\"]|[*?])/g, "\\$1");
  const safe = escaped.replace(/\//g, "\\/"), safePhrase = phrase.replace(/\//g, "\\/");
  const exact = /\s/.test(query) ? `"${safePhrase}"` : safe;
  const labelExact = /\s/.test(query)
    ? `"${query.toUpperCase().replace(/([\\"]|[*?])/g, "\\$1").replace(/\//g, "\\/")}"`
    : labelId;
  const prefix = /\s/.test(query) ? `"${safePhrase}*"` : `${safe}*`;
  return [`labelId:${labelExact}`, `matching.item.itemId:${exact}`, `matching.item.name:${prefix}`, `matching.scenario.name:${exact}`, `hardware.typeName:${exact}`].join(" OR ");
}
function itemLabelExpression(id) {
  const exact = String(id).replace(/([+\-=&|><!(){}\[\]^"~*?:\\])/g, "\\$1").replace(/\//g, "\\/");
  return `matching.item.itemId:${exact} OR matching.item.id:${exact}`;
}
function responseValues(data, kind) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.values)) return data.values;
  if (Array.isArray(data?.items)) return data.items;
  throw Error(`${kind} response has no values array.`);
}
function responseCount(data, fallback = null) {
  const raw = data?.count ?? data?.totalCount ?? data?.total;
  return raw != null && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
}
async function fetchStorePage(store, kind, page, pageSize, search = "") {
  const url = new URL(`${C.vlinkUrl}/stores/${encodeURIComponent(store.id)}/${kind}`);
  url.searchParams.set("page", page);
  url.searchParams.set("pageSize", pageSize);
  if (search) url.searchParams.set("search", search);
  const response = await call(url.href);
  const values = responseValues(response.data, kind).map(value => attachStore(value, store));
  return { values, count: responseCount(response.data) };
}
async function fetchStoreCollection(store, kind, options = {}) {
  const pageSize = options.pageSize || 1000, all = !!options.all;
  const search = options.search || "", page = options.page || 1;
  const values = [];
  let total = null, currentPage = all ? 1 : page, hasMore = false;
  for (;;) {
    const result = await fetchStorePage(store, kind, currentPage, pageSize, search);
    values.push(...result.values);
    if (result.count != null) total = result.count;
    hasMore = total != null ? currentPage * pageSize < total : result.values.length === pageSize;
    if (!all || !hasMore) break;
    currentPage++;
    options.onProgress?.(store, currentPage, total);
  }
  return { values, count: total ?? values.length, hasMore };
}
async function fetchAcrossStoresPage(stores, kind, options) {
  const page = Math.max(1, Number(options.page) || 1);
  const pageSize = Math.max(1, Number(options.pageSize) || 100);
  const offset = (page - 1) * pageSize, search = options.search || "";
  const counts = await parallelMap(stores, 3, async store => {
    options.onStoreStart?.(store);
    return fetchStorePage(store, kind, 1, 1, search);
  });
  if (counts.some(result => result.count == null)) {
    if (stores.length !== 1)
      throw Error("Vusion did not return total counts, so the combined store scope cannot be paginated safely. Select one store or use All pages explicitly.");
    const result = await fetchStorePage(stores[0], kind, page, pageSize, search);
    if (result.values.length > pageSize)
      throw Error(`Vusion returned more than the requested ${pageSize} ${kind} records.`);
    const count = result.count ?? (page - 1) * pageSize + result.values.length;
    return { values: result.values, count, hasMore: result.count == null ? result.values.length === pageSize : page * pageSize < count };
  }

  const storeCounts = counts.map(result => result.count);
  const count = storeCounts.reduce((sum, total) => sum + total, 0);
  const ranges = [];
  let start = 0;
  stores.forEach((store, index) => {
    const end = start + storeCounts[index], rangeStart = Math.max(start, offset);
    const rangeEnd = Math.min(end, offset + pageSize);
    if (rangeStart < rangeEnd) ranges.push({ store, start: rangeStart - start, end: rangeEnd - start, total: storeCounts[index] });
    start = end;
  });
  const reports = await parallelMap(ranges, 3, async range => {
    const values = [], firstPage = Math.floor(range.start / pageSize) + 1;
    const lastPage = Math.floor((range.end - 1) / pageSize) + 1;
    for (let currentPage = firstPage; currentPage <= lastPage; currentPage++) {
      const result = await fetchStorePage(range.store, kind, currentPage, pageSize, search);
      const pageStart = (currentPage - 1) * pageSize;
      values.push(...result.values.slice(Math.max(0, range.start - pageStart), Math.min(pageSize, range.end - pageStart)));
      if (currentPage < lastPage) options.onProgress?.(range.store, currentPage + 1, range.total);
    }
    return values;
  });
  const values = reports.flat();
  return { values, count, hasMore: offset + values.length < count };
}
async function fetchAcrossStores(stores, kind, options = {}) {
  if (!options.all) return fetchAcrossStoresPage(stores, kind, options);
  const reports = await parallelMap(stores, 3, async store => {
    options.onStoreStart?.(store);
    return fetchStoreCollection(store, kind, options);
  });
  return {
    values: reports.flatMap(report => report.values),
    count: reports.reduce((sum, report) => sum + report.count, 0),
    hasMore: reports.some(report => report.hasMore)
  };
}
function readHistory() {
  try {
    const raw = localStorage.getItem(`vusion-manager-history:${historyScope()}`);
    const records = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(records)) throw Error("Stored history has an unexpected format.");
    M.history = records;
    M.historyError = "";
  } catch (error) {
    M.history = [];
    M.historyError = `Could not read local history: ${error.message}`;
  }
  renderHistory();
}
function recordHistory(entry) {
  try {
    const key = `vusion-manager-history:${historyScope()}`;
    const raw = localStorage.getItem(key), records = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(records)) throw Error("Stored history has an unexpected format.");
    records.unshift({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: new Date().toISOString(), scope: historyScope(), ...entry });
    records.length = Math.min(records.length, 200);
    localStorage.setItem(key, JSON.stringify(records));
    M.history = records;
    M.historyError = "";
    renderHistory();
    return true;
  } catch (error) {
    M.historyError = `Could not save local history: ${error.message}`;
    renderHistory();
    return false;
  }
}
function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}
function renderHistory() {
  const local = M.history.slice(0, 40).map(entry => `<div class="manager-log-entry"><b>${esc(entry.action || "Change")}</b> · ${esc(entry.storeId || entry.scope || "")} · ${esc(entry.labelId || entry.itemId || "")} · ${esc(formatDate(entry.at))}${entry.status ? ` · ${esc(entry.status)}` : ""}${entry.correlationId ? ` · ${esc(entry.correlationId)}` : ""}</div>`).join("");
  $("history").innerHTML = M.historyError ? `<p class="e">${esc(M.historyError)}</p>` : local || `<p class="note">No local changes recorded.</p>`;
  const requests = M.requests.slice(0, 40).map(entry => `<div class="manager-log-entry"><b>${esc(entry.method)} ${esc(entry.status)}</b> · ${esc(entry.url)} · ${esc(entry.at)}${entry.correlationId ? ` · CID ${esc(entry.correlationId)}` : ""}${entry.error ? `<p class="e">${esc(entry.error)}</p>` : ""}</div>`).join("");
  $("history").innerHTML += `<h3>Recent API requests</h3>${requests || `<p class="note">No API requests yet.</p>`}`;
}
function battery(label) {
  const raw = label?.hardware?.battery;
  const numeric = raw !== "" && raw != null && Number.isFinite(Number(raw)) ? Number(raw) : null;
  if (numeric !== null) return { text: `${numeric}%`, level: numeric <= 25 ? "low" : numeric <= 60 ? "mid" : "good" };
  const text = String(raw || "UNKNOWN").toUpperCase();
  if (/GOOD|HIGH|FULL/.test(text)) return { text, level: "good" };
  if (/AVERAGE|MEDIUM/.test(text)) return { text, level: "mid" };
  if (/LOW|BAD|CRITICAL/.test(text)) return { text, level: "low" };
  return { text, level: "unknown" };
}
function renderChart(id, entries, total) {
  $(id).innerHTML = entries.length ? entries.map(([name, count]) => {
    const width = total ? Math.max(count ? 2 : 0, Math.round(count / total * 100)) : 0;
    return `<div class="chart-row"><span>${esc(name)}</span><div class="chart-track"><i style="width:${width}%"></i></div><b>${count}</b></div>`;
  }).join("") : `<span class="note">No data loaded yet.</span>`;
}
function labelModel(label) {
  return String(label.hardware?.typeName || label.hardware?.typeId || "Unknown");
}
function renderModelChart(entries, total) {
  $("hardwareChart").innerHTML = `<button type="button" class="model-chart-clear${M.modelFilter ? "" : " is-selected"}" data-model-filter="" aria-pressed="${!M.modelFilter}">All models · ${total}</button>` +
    (entries.length ? entries.map(([name, count]) => {
      const width = total ? Math.max(count ? 2 : 0, Math.round(count / total * 100)) : 0;
      const selected = M.modelFilter === name;
      return `<button type="button" class="chart-row model-chart-row${selected ? " is-selected" : ""}" data-model-filter="${esc(name)}" aria-pressed="${selected}">
        <span>${esc(name)}</span><div class="chart-track"><i style="width:${width}%"></i></div><b>${count}</b></button>`;
    }).join("") : `<span class="note">No data loaded yet.</span>`);
}
function renderCharts() {
  const labels = M.labels, total = labels.length;
  const online = labels.filter(label => labelStatus(label) === "ONLINE").length;
  const offline = labels.filter(label => labelStatus(label) === "OFFLINE").length;
  const unmatched = labels.filter(label => !linkedItem(label)).length;
  const attention = labels.filter(label => labelStatus(label) !== "ONLINE" || battery(label).level === "low" || /POOR|LOW/.test(String(label.connectivity?.signalQuality || "").toUpperCase())).length;
  const batteryCounts = { Healthy: 0, Fair: 0, Low: 0, Unknown: 0 }, hardware = new Map();
  labels.forEach(label => {
    const level = battery(label).level;
    if (level === "good") batteryCounts.Healthy++;
    else if (level === "mid") batteryCounts.Fair++;
    else if (level === "low") batteryCounts.Low++;
    else batteryCounts.Unknown++;
    const type = labelModel(label);
    hardware.set(type, (hardware.get(type) || 0) + 1);
  });
  $("metrics").innerHTML = [["Labels in scope", M.labelCount], ["Loaded", total], ["Online", online], ["Unmatched", unmatched], ["Needs attention", attention]]
    .map(([name, value]) => `<div><b>${value}</b><span>${name}</span></div>`).join("");
  renderChart("connectivityChart", [["Online", online], ["Offline", offline], ["Other", Math.max(0, total - online - offline)]], total);
  renderChart("batteryChart", Object.entries(batteryCounts), total);
  renderModelChart([...hardware.entries()].sort((a, b) => b[1] - a[1]), total);
}
function visibleLabels() {
  const status = $("statusFilter").value, matching = $("matchFilter").value;
  const changed = $("changedFilter").value, batteryLevel = $("batteryFilter").value;
  const changedWindow = { day: 86400000, week: 604800000, month: 2592000000, quarter: 7776000000 }[changed];
  return M.labels.filter(label => {
    const matched = !!linkedItem(label);
    const changedAt = label.modificationDate ? new Date(label.modificationDate).getTime() : NaN;
    const hasChangedAt = Number.isFinite(changedAt);
    return (!status || labelStatus(label) === status) &&
      (!matching || (matching === "matched" ? matched : !matched)) &&
      (!M.modelFilter || labelModel(label) === M.modelFilter) &&
      (!batteryLevel || battery(label).level === batteryLevel) &&
      (!changed || (changed === "unknown" ? !hasChangedAt : hasChangedAt && changedAt >= Date.now() - changedWindow));
  });
}
function renderLabelList() {
  const labels = visibleLabels();
  M.labelPageObserver?.disconnect();
  $("resultCount").textContent = `${labels.length} shown · ${M.labels.length} loaded · ${M.labelCount} total across ${storesInScope().length} store(s)`;
  $("pageLabel").textContent = $("pageSize").value === "all" ? "All pages" : `Page ${M.labelPage}`;
  $("prev").disabled = M.labelPage <= 1 || M.loading || $("pageSize").value === "all";
  $("next").disabled = !M.labelHasMore || M.loading || $("pageSize").value === "all";
  $("labelList").innerHTML = labels.length ? labels.map(label => {
    const id = labelId(label), item = linkedItem(label), power = battery(label), storeId = storeIdOf(label);
    return `<button type="button" class="manager-label" data-label-id="${esc(id)}" data-store-id="${esc(storeId)}">
      <div class="manager-label-preview" data-label-id="${esc(id)}" data-store-id="${esc(storeId)}"><span class="manager-preview-loading">Loading current image…</span></div>
      <div class="manager-label-info"><div class="manager-label-title"><span>${esc(id)}</span><span class="status-chip ${labelStatus(label) === "ONLINE" ? "online" : labelStatus(label) === "OFFLINE" ? "offline" : ""}">${esc(labelStatus(label))}</span></div>
        <p class="manager-label-item">${esc(item?.name || "Unmatched label")}</p>
        <div class="manager-label-badges"><span>SKU <b>${esc(item?.itemId || item?.id || "—")}</b></span><span>Battery <b>${esc(power.text)}</b></span><span>Store <b>${esc(storeId)}</b></span></div></div>
    </button>`;
  }).join("") : `<div class="manager-empty">${M.labels.length ? "No labels match the current filters." : "No labels found in this API result. Try refresh or change the search."}</div>`;
  if (M.loading) {
    $("labelList").innerHTML = Array.from({ length: 6 }, () => `<div class="manager-label manager-label-skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i></div>`).join("");
  } else {
    observeLabelPagePreviews();
  }
}
function updateStatusFilter() {
  const select = $("statusFilter"), current = select.value;
  const statuses = [...new Set(M.labels.map(labelStatus))].sort();
  select.innerHTML = `<option value="">All statuses</option>` + statuses.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join("");
  select.value = statuses.includes(current) ? current : "";
}
async function loadLabels(page = 1, all = $("pageSize").value === "all") {
  const sequence = ++M.labelSequence, stores = storesInScope(), query = $("search").value.trim();
  const pageSize = all ? 1000 : Number($("pageSize").value) || 100;
  M.loading = true;
  notice(query ? `Searching the Vusion API across ${stores.length} store(s)…` : `Loading labels from ${stores.length} store(s)…`, "", true);
  renderLabelList();
  try {
    if (!stores.length) throw Error("No stores are configured for this retail chain.");
    const result = await fetchAcrossStores(stores, "labels", {
      page, pageSize, all, search: query ? queryExpression(query) : "",
      onStoreStart: store => notice(`Loading labels from ${store.name}…`, "", true),
      onProgress: (store, nextPage, total) => notice(`Loading labels from ${store.name} · page ${nextPage}${total == null ? "" : ` of ${Math.ceil(total / pageSize)}`}…`, "", true)
    });
    if (sequence !== M.labelSequence) return;
    M.labels = result.values;
    M.labelCount = result.count;
    M.labelPage = page;
    M.labelPageSize = pageSize;
    M.labelHasMore = result.hasMore;
    M.labelQuery = query;
    updateStatusFilter();
    readHistory();
    notice(`Loaded ${M.labels.length} of ${M.labelCount} labels across ${stores.length} store(s).`, "ok");
  } catch (error) {
    if (sequence === M.labelSequence) notice(error.message, "bad");
  } finally {
    if (sequence === M.labelSequence) {
      M.loading = false;
      renderCharts();
      renderLabelList();
    }
  }
}
function renderItemList() {
  $("itemPageSize").disabled = !!$("itemSearch").value.trim();
  $("itemResultCount").textContent = `${M.items.length} loaded · ${M.itemCount} total across ${storesInScope().length} store(s)${M.itemQuery ? " · searched all pages" : ""}`;
  $("itemPageLabel").textContent = $("itemPageSize").value === "all" || M.itemQuery ? "All matching pages" : `Page ${M.itemPage}`;
  $("itemPrev").disabled = M.itemPage <= 1 || M.itemsLoading || $("itemPageSize").value === "all" || !!M.itemQuery;
  $("itemNext").disabled = !M.itemHasMore || M.itemsLoading || $("itemPageSize").value === "all" || !!M.itemQuery;
  $("itemList").innerHTML = M.items.length ? M.items.map(item => {
    const id = String(item.id ?? item.itemId ?? "");
    const storeId = storeIdOf(item);
    return `<button type="button" class="manager-item-card" data-item-id="${esc(id)}" data-store-id="${esc(storeId)}">
      <h3>${esc(item.name || item.description || "Unnamed item")}</h3>
      <p>ID ${esc(id)} · ${esc(storeId)}</p>
      <p>Barcode ${esc(item.barcode ?? item.barCode ?? item.ean ?? "—")}</p>
      <span class="manager-item-price">${esc(price(item))}</span>
    </button>`;
  }).join("") : `<div class="manager-empty">${M.itemQuery ? "No items matched across the fetched API pages." : "No items found. Refresh to load the selected store scope."}</div>`;
  if (M.itemsLoading) {
    $("itemList").innerHTML = Array.from({ length: 6 }, () => `<div class="manager-item-card manager-item-skeleton" aria-hidden="true"><i></i><i></i><i></i></div>`).join("");
  }
}
function itemMatchesSearch(item, query) {
  return JSON.stringify(item).toLowerCase().includes(query.toLowerCase());
}
async function loadItems(page = 1) {
  const sequence = ++M.itemSequence, stores = storesInScope(), query = $("itemSearch").value.trim();
  const all = $("itemPageSize").value === "all" || !!query;
  const pageSize = all ? 1000 : Number($("itemPageSize").value) || 100;
  M.itemsLoading = true;
  notice(query ? `Searching all item pages across ${stores.length} store(s)…` : `Loading items from ${stores.length} store(s)…`, "", true);
  renderItemList();
  try {
    if (!stores.length) throw Error("No stores are configured for this retail chain.");
    const result = await fetchAcrossStores(stores, "items", {
      page, pageSize, all,
      onStoreStart: store => notice(query ? `Searching items in ${store.name}…` : `Loading items from ${store.name}…`, "", true),
      onProgress: (store, nextPage, total) => notice(`Loading items from ${store.name} · page ${nextPage}${total == null ? "" : ` of ${Math.ceil(total / pageSize)}`}…`, "", true)
    });
    if (sequence !== M.itemSequence) return;
    M.items = query ? result.values.filter(item => itemMatchesSearch(item, query)) : result.values;
    M.itemCount = query ? M.items.length : result.count;
    M.itemPage = page;
    M.itemPageSize = pageSize;
    M.itemHasMore = !query && result.hasMore;
    M.itemQuery = query;
    notice(`Loaded ${M.items.length} item(s)${query ? " matching across all fetched pages" : ` of ${M.itemCount}`} across ${stores.length} store(s).`, "ok");
  } catch (error) {
    if (sequence === M.itemSequence) notice(error.message, "bad");
  } finally {
    if (sequence === M.itemSequence) {
      M.itemsLoading = false;
      renderItemList();
    }
  }
}
function renderFieldMarkup(item) {
  M.itemKeys = Object.keys(item).filter(key => key !== "id" && key !== "itemId");
  return M.itemKeys.map((key, index) => {
    const value = item[key], label = `<label for="item-field-${index}">${esc(key)}</label>`;
    if (typeof value === "boolean") {
      return `<div class="manager-item-field">${label}<select id="item-field-${index}" data-field-index="${index}" data-kind="boolean"><option value="true" ${value ? "selected" : ""}>true</option><option value="false" ${!value ? "selected" : ""}>false</option></select></div>`;
    }
    if (typeof value === "number") {
      return `<div class="manager-item-field">${label}<input id="item-field-${index}" data-field-index="${index}" data-kind="number" type="number" step="any" value="${esc(value)}"></div>`;
    }
    if (value && typeof value === "object") {
      return `<div class="manager-item-field">${label}<textarea id="item-field-${index}" data-field-index="${index}" data-kind="json" spellcheck="false">${esc(JSON.stringify(value, null, 2))}</textarea></div>`;
    }
    return `<div class="manager-item-field">${label}<input id="item-field-${index}" data-field-index="${index}" data-kind="${value === null ? "null" : "string"}" type="text" value="${esc(value ?? "")}" placeholder="${value === null ? "null" : ""}"></div>`;
  }).join("");
}
function readItemFields() {
  if (!M.item) throw Error("Item data has not loaded.");
  const edited = { ...M.item };
  document.querySelectorAll("#itemFields [data-field-index]").forEach(input => {
    const key = M.itemKeys[Number(input.dataset.fieldIndex)], kind = input.dataset.kind, value = input.value;
    if (kind === "number") {
      if (value === "") edited[key] = null;
      else if (Number.isFinite(Number(value))) edited[key] = Number(value);
      else throw Error(`Field "${key}" must be a number.`);
    } else if (kind === "boolean") edited[key] = value === "true";
    else if (kind === "json") {
      try { edited[key] = JSON.parse(value); } catch (error) { throw Error(`Field "${key}" contains invalid JSON: ${error.message}`); }
    } else edited[key] = kind === "null" && value === "" ? null : value;
  });
  return edited;
}
function itemEditorMarkup(item) {
  return `<section class="manager-subsection"><h3>Item data</h3><p class="note">Fields are loaded automatically. Edit the values and save only the changed fields.</p>
    <div id="itemFields" class="manager-item-fields">${renderFieldMarkup(item)}</div>
    <div class="row"><button id="saveItem" type="button">Save item changes</button><a id="openItemPage" class="button-link" href="${esc(managerUrl("item", String(item.id ?? item.itemId ?? ""), M.itemStoreId))}">Open item page</a></div>
  </section>`;
}
function scenarioIdOf(label) {
  const scenario = label?.matching?.scenario;
  return String(scenario?.scenarioId ?? scenario?.id ?? label?.matching?.scenarioId ??
    (typeof scenario === "string" ? scenario : scenario?.name ?? ""));
}
function explicitScenarioIdOf(label) {
  const scenario = label?.matching?.scenario;
  return String(scenario?.scenarioId ?? scenario?.id ?? label?.matching?.scenarioId ??
    (typeof scenario === "string" ? scenario : ""));
}
function defaultScenarioForm() {
  return { scenarioId: "" };
}
function scenarioRecords(data) {
  if (Array.isArray(data)) return data;
  for (const key of ["values", "scenarios", "items"]) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  throw Error("Scenario list response has no scenarios array.");
}
function normalizeScenarios(records) {
  const scenarios = new Map();
  records.forEach((record, index) => {
    const id = String(typeof record === "string" ? record : record?.scenarioId ?? record?.id ?? "").trim();
    if (!id) throw Error(`Scenario ${index + 1} has no scenarioId or id.`);
    const name = String(typeof record === "string" ? record : record?.scenarioName ?? record?.name ?? id);
    const type = String(typeof record === "string" ? "" : record?.type ?? "");
    const itemCount = typeof record === "string" ? "" : String(record?.itemCount ?? "");
    if (!scenarios.has(id)) scenarios.set(id, { id, name, type, itemCount });
  });
  return [...scenarios.values()];
}
async function loadScenarioOptions() {
  if (!M.label) throw Error("Label details are not loaded.");
  const sequence = ++M.scenarioSequence, storeId = M.labelStoreId, id = labelId(M.label);
  M.scenarios = [];
  M.scenariosLoading = true;
  M.scenariosError = "";
  renderLabelDetail();
  try {
    const url = new URL(`${C.vlinkUrl}/stores/${encodeURIComponent(storeId)}/labels/${encodeURIComponent(id)}/scenarios`);
    url.searchParams.set("type", "ALL");
    const response = await call(url.href);
    if (sequence !== M.scenarioSequence) return;
    M.scenarios = normalizeScenarios(scenarioRecords(response.data));
    if (!M.scenarios.length) M.scenariosError = `No available scenarios were returned for label ${id}.`;
  } catch (error) {
    if (sequence === M.scenarioSequence) M.scenariosError = error.message;
  } finally {
    if (sequence === M.scenarioSequence) {
      M.scenariosLoading = false;
      renderLabelDetail();
    }
  }
}
function scenarioSwitchPayload(id, scenarioId, now = Date.now()) {
  const target = String(scenarioId || "").trim();
  if (!target) throw Error("Enter the target scenario ID.");
  if (!Number.isFinite(now)) throw Error("Could not determine the current time.");
  return {
    labelIds: [id],
    durationInSeconds: 1,
    displayAt: new Date(now).toISOString()
  };
}
function renderLabelImageGallery(label) {
  if (M.labelPagesLoading) return `<div class="manager-image-loading">Loading label display images…</div>`;
  if (M.labelPagesError) return `<p class="e">${esc(M.labelPagesError)}</p>`;
  if (!M.labelPages.length) return `<p class="note">No pages were returned for this label.</p>`;
  const currentIndex = pageIndexForLabel(label, M.labelPages);
  const images = M.labelPages.map((page, index) => {
    const url = imageUrlOf(page);
    if (!url) return "";
    const pageName = String(page?.name ?? page?.pageName ?? page?.pageNumber ?? page?.number ?? `Page ${index + 1}`);
    const currentClass = index === currentIndex ? " current" : "";
    return `<figure class="manager-label-image${currentClass}"><img src="${esc(url)}" alt="${esc(labelId(label))} · ${esc(pageName)}" loading="lazy"><figcaption>${esc(pageName)}${index === currentIndex ? " · Current" : ""}</figcaption></figure>`;
  }).join("");
  return images || `<p class="note">Pages were returned, but no valid HTTPS image links were found.</p>`;
}
function renderLabelDetail() {
  const label = M.label;
  if (!label) return;
  const id = labelId(label), items = matchingItems(label);
  M.matchIndex = items.length ? Math.min(Math.max(0, M.matchIndex), items.length - 1) : 0;
  const selectedMatch = items[M.matchIndex], itemId = matchItemId(selectedMatch);
  const scenarioId = scenarioIdOf(label), scenario = label.matching?.scenario;
  const scenarioName = String(scenario?.name ?? scenarioId ?? "No scenario");
  if (!M.scenarioForm) M.scenarioForm = defaultScenarioForm();
  if (M.scenarioForm.scenarioId && !M.scenarios.some(option => option.id === M.scenarioForm.scenarioId))
    M.scenarioForm.scenarioId = "";
  const currentScenarioId = explicitScenarioIdOf(label);
  const scenarioOptions = M.scenarios.map(option => `<option value="${esc(option.id)}" ${M.scenarioForm.scenarioId === option.id ? "selected" : ""}>${esc(option.name)} · ${esc(option.id)}${option.type ? ` · ${esc(option.type)}` : ""}${option.itemCount ? ` · ${esc(option.itemCount)} item(s)` : ""}${option.id === currentScenarioId ? " · current" : ""}</option>`).join("");
  const scenarioPlaceholder = M.scenariosLoading ? "Loading scenarios…" : M.scenariosError ? "Could not load scenarios" : "Select a scenario";
  const connectivity = label.connectivity || {}, hardware = label.hardware || {}, transmission = label.transmission || {};
  const rssi = connectivity.rssi == null || connectivity.rssi === "" ? NaN : Number(connectivity.rssi);
  const signalPercent = Number.isFinite(rssi) ? Math.max(0, Math.min(100, (rssi + 100) * 1.25)) : 0;
  const itemOptions = items.length
    ? items.map((item, index) => `<option value="${index}" ${index === M.matchIndex ? "selected" : ""}>Item ${index + 1} · ${esc(matchItemId(item) || "No item ID")}</option>`).join("")
    : `<option value="0">No matched item slots</option>`;
  const itemDescription = M.item
    ? `<div class="manager-match-product"><b>${esc(M.item.name || "Unnamed item")}</b><span>${esc(matchItemId(M.item) || itemId)} · ${esc(price(M.item))}</span></div>`
    : `<p class="note">${esc(M.itemError || (itemId ? "Loading selected item details…" : "No item is currently matched."))}</p>`;
  $("labelDetail").innerHTML = `<div class="manager-detail-card">
    <div class="manager-detail-heading"><div><p class="eyebrow">LABEL DETAILS</p><h2>${esc(id)}</h2><p>${esc(hardware.typeName || hardware.typeId || "Unknown hardware")} · ${esc(M.labelStoreId)}</p></div><div class="manager-detail-actions"><button id="refreshLabelDisplay" type="button">↻ Refresh display</button><button id="reloadLabelData" class="ghost" type="button">Reload label data</button></div></div>
    <div class="manager-facts">
      <div class="manager-fact"><small>Connectivity</small><b><span class="status-chip ${labelStatus(label) === "ONLINE" ? "online" : labelStatus(label) === "OFFLINE" ? "offline" : ""}">${esc(labelStatus(label))}</span></b></div>
      <div class="manager-fact"><small>Signal · RSSI ${Number.isFinite(rssi) ? `${esc(rssi)} dBm` : "—"}</small><b class="manager-signal">${esc(connectivity.signalQuality || "Unknown")}<span class="signal-track"><i style="width:${signalPercent}%"></i></span></b></div>
      <div class="manager-fact"><small>Battery</small><b>${esc(battery(label).text)} · ${esc(battery(label).level.toUpperCase())}</b></div>
      <div class="manager-fact"><small>Temperature</small><b>${label.temperature == null ? "—" : `${esc(label.temperature)} °C`}</b></div>
    </div>
    <section class="manager-subsection"><h3>Device & transmission</h3><div class="manager-inline">
      <div><small>Firmware</small><b>${esc(hardware.extendedFirmware || hardware.firmware || "—")}</b></div>
      <div><small>Display</small><b>${esc(hardware.displayType || "—")} · ${esc(hardware.screenTechnology || "—")}</b></div>
      <div><small>Current page</small><b>${esc(label.currentPage ?? label.page ?? "—")}</b></div>
      <div><small>Synchronization</small><b>${esc(label.status || "—")}</b></div>
      <div><small>Last successful transmission</small><b>${esc(formatDate(transmission.lastSuccessfulTransmissionDate))}</b></div>
      <div><small>Last failed transmission</small><b>${esc(formatDate(transmission.lastFailedTransmissionDate))}</b></div>
      <div><small>Last online</small><b>${esc(formatDate(connectivity.lastOnlineDate))}</b></div>
      <div><small>Modified</small><b>${esc(formatDate(label.modificationDate))}</b></div>
    </div></section>
    <section class="manager-subsection manager-scenario-panel"><div><h3>Change scenario</h3><p class="note">This switches only label ${esc(id)}. Choose an available scenario. The display time is generated automatically with the minimum 1-second duration. A timeout is omitted because matching scenarios reject it. Safe mode must be off.</p></div>
      <div class="manager-scenario-fields">
        <label>Target scenario<select id="scenarioTargetId" ${M.scenariosLoading || !!M.scenariosError ? "disabled" : ""}><option value="">${esc(scenarioPlaceholder)}</option>${scenarioOptions}</select></label>
        <div class="row manager-scenario-actions"><span class="note">${esc(M.scenariosLoading ? "Loading available scenarios…" : M.scenariosError || `${M.scenarios.length} available scenario(s). Current: ${scenarioName}.`)}</span>
          <button id="reloadScenarioOptions" class="ghost" type="button" ${M.scenariosLoading ? "disabled" : ""}>Reload scenarios</button>
          <button id="changeLabelScenario" type="button" ${!M.scenarioForm.scenarioId || M.scenariosLoading || !!M.scenariosError ? "disabled" : ""}>Change scenario</button></div>
      </div>
    </section>
    <section class="manager-subsection manager-display-section"><div class="manager-display-heading"><div><h3>Label display</h3><p class="note">Images are loaded from this label’s pages API.</p></div><button id="reloadLabelImages" class="ghost" type="button" ${M.labelPagesLoading ? "disabled" : ""}>Reload images</button></div>
      <div class="manager-label-image-gallery">${renderLabelImageGallery(label)}</div>
    </section>
    <section class="manager-subsection manager-label-action-panel"><div><h3>Flash this label</h3><p class="note">This sends a flash request to this label only. Safe mode must be off.</p></div>
      <div class="manager-label-flash-fields"><label>Color<input id="labelFlashColor" value="WHITE"></label><label>Duration<input id="labelFlashDuration" type="number" min="1" step="1" value="10"></label><label>Pattern<input id="labelFlashPattern" value="EACH_2_SECONDS"></label><button id="flashLabel" type="button">Flash label</button><button id="stopFlashLabel" class="ghost" type="button">Stop flash</button></div>
    </section>
    <section class="manager-subsection manager-matching-panel"><div class="manager-matching-heading"><div><h3>Label matching</h3><p class="note">Changing this association affects only label ${esc(id)}. Item data is edited from the Item page.</p></div><span class="status-chip">${esc(scenarioName)} · ${items.length} item${items.length === 1 ? "" : "s"}</span></div>
      <label>Matched item slot<select id="matchSlot">${itemOptions}</select></label>
      <label>Item code for this label<input id="matchItemId" value="${esc(itemId)}" placeholder="Enter item ID"></label>
      <div id="matchedItemInfo" class="manager-match-product-wrap">${itemDescription}</div>
      <div class="row"><button id="saveLabelMatching" type="button">Save label matching</button>${itemId ? `<a id="openMatchedItem" class="button-link" href="${esc(managerUrl("item", itemId, M.labelStoreId))}">Open item details</a>` : ""}</div>
    </section>
    <details class="manager-subsection"><summary>Full label JSON</summary><pre class="manager-json">${esc(JSON.stringify(label, null, 2))}</pre></details>
  </div>`;
  document.querySelectorAll(".manager-label-image img").forEach(image => {
    image.onerror = () => {
      const figure = image.closest("figure");
      if (figure) figure.innerHTML = `<div class="manager-preview-empty">Display image unavailable</div>`;
    };
  });
  $("refreshLabelDisplay").onclick = guard(refreshLabelDisplay);
  $("reloadLabelData").onclick = guard(loadLabelDetail);
  $("reloadLabelImages").onclick = guard(() => loadLabelPageGallery(true));
  $("flashLabel").onclick = guard(flashLabel);
  $("stopFlashLabel").onclick = guard(stopFlashLabel);
  $("changeLabelScenario").onclick = guard(switchLabelScenario);
  $("reloadScenarioOptions").onclick = guard(loadScenarioOptions);
  $("saveLabelMatching").onclick = guard(saveLabelMatching);
  $("scenarioTargetId").onchange = () => {
    M.scenarioForm.scenarioId = $("scenarioTargetId").value;
    $("changeLabelScenario").disabled = !M.scenarioForm.scenarioId;
  };
  $("matchSlot").onchange = () => {
    M.matchIndex = Number($("matchSlot").value) || 0;
    M.item = null;
    M.itemError = "";
    renderLabelDetail();
    loadSelectedLabelItem(M.matchIndex);
  };
}
async function loadLabelDetail() {
  const id = params.get("labelId");
  if (!id) throw Error("No label ID is present in the page URL.");
  M.matchItemSequence++;
  M.labelPagesSequence++;
  M.scenarioSequence++;
  M.label = null; M.item = null; M.itemError = "";
  M.scenarioForm = null;
  M.scenarios = []; M.scenariosLoading = false; M.scenariosError = "";
  M.labelPages = []; M.labelPagesLoading = true; M.labelPagesError = "";
  const routeStore = params.get("storeId") || M.store?.id || M.chain.id;
  M.labelStoreId = routeStore;
  $("detailScope").textContent = routeStore;
  $("labelDetail").innerHTML = `<div class="manager-empty">Loading label details…</div>`;
  const response = await call(urlFor("labelGet", routeStore, { id }));
  if (!response.data || typeof response.data !== "object" || Array.isArray(response.data)) throw Error("Label details were not returned as a JSON object.");
  M.label = attachStore(response.data, { id: response.data.storeId || routeStore });
  M.labelStoreId = storeIdOf(M.label, routeStore);
  renderLabelDetail();
  await Promise.all([loadSelectedLabelItem(M.matchIndex), loadLabelPageGallery(), loadScenarioOptions()]);
  const warnings = [
    M.itemError && `selected item details could not be loaded: ${M.itemError}`,
    M.labelPagesError && `display images could not be loaded: ${M.labelPagesError}`,
    M.scenariosError && `available scenarios could not be loaded: ${M.scenariosError}`
  ].filter(Boolean);
  if (warnings.length) notice(`Loaded label ${id}, but ${warnings.join("; ")}.`, "bad");
  else notice(`Loaded label ${id}.`, "ok");
}
async function loadLabelPageGallery(force = false) {
  if (!M.label) throw Error("Label details are not loaded.");
  const sequence = ++M.labelPagesSequence, storeId = M.labelStoreId, id = labelId(M.label);
  M.labelPagesLoading = true;
  M.labelPagesError = "";
  if (force) M.labelPageCache.delete(labelPageCacheKey(storeId, id));
  renderLabelDetail();
  try {
    M.labelPages = await fetchLabelPageData(storeId, id);
  } catch (error) {
    if (sequence === M.labelPagesSequence) M.labelPagesError = error.message;
  } finally {
    if (sequence === M.labelPagesSequence) {
      M.labelPagesLoading = false;
      renderLabelDetail();
    }
  }
}
async function loadSelectedLabelItem(index) {
  const sequence = ++M.matchItemSequence, selected = matchingItems(M.label)[index], id = matchItemId(selected);
  M.item = null;
  M.itemError = "";
  M.itemStoreId = M.labelStoreId;
  if (!id) { renderLabelDetail(); return; }
  renderLabelDetail();
  try {
    const response = await call(urlFor("itemGet", M.labelStoreId, { id }));
    if (sequence !== M.matchItemSequence) return;
    if (!response.data || typeof response.data !== "object" || Array.isArray(response.data)) throw Error("Item details were not returned as a JSON object.");
    M.item = response.data;
  } catch (error) {
    if (sequence !== M.matchItemSequence) return;
    M.itemError = error.message;
  }
  renderLabelDetail();
}
async function switchLabelScenario() {
  if (M.safe) throw Error("Safe mode is on. Turn it off before changing a label scenario.");
  if (!M.label) throw Error("Label details are not loaded.");
  const id = labelId(M.label), scenarioId = $("scenarioTargetId").value.trim();
  if (!M.scenarios.some(option => option.id === scenarioId)) throw Error("Choose a scenario from the available scenario list.");
  if (!confirm(`Switch label ${id} to scenario ${scenarioId}?\n\nThis targets only this label. A fresh display time and 1-second duration will be generated; timeoutAt is omitted because matching scenarios reject it.`)) return;
  const payload = scenarioSwitchPayload(id, scenarioId);
  const url = urlFor("scenarioSwitch", M.labelStoreId, { scenarioId });
  const response = await call(url, "POST", JSON.stringify(payload), { "Content-Type": "application/json" });
  recordHistory({
    action: "Label scenario switch",
    labelId: id,
    storeId: M.labelStoreId,
    previousScenarioId: scenarioIdOf(M.label),
    scenarioId,
    body: payload,
    correlationId: response.cid
  });
  notice(`Scenario switch accepted for label ${id}; reload label data to check the current scenario.${response.cid ? ` Correlation ID: ${response.cid}.` : ""}`, "ok");
}
async function saveLabelMatching() {
  if (M.safe) throw Error("Safe mode is on. Turn it off before changing a label matching.");
  if (!M.label) throw Error("Label details are not loaded.");
  const items = matchingItems(M.label);
  const selectedId = $("matchItemId").value.trim();
  if (!selectedId) throw Error("Enter an item ID for the selected slot.");
  const scenarioId = scenarioIdOf(M.label);
  if (!scenarioId) throw Error("The label response has no scenario ID; matching was not changed.");
  const itemIds = items.map(matchItemId);
  if (!itemIds.length) itemIds.push(selectedId);
  else itemIds[M.matchIndex] = selectedId;
  if (itemIds.some(itemId => !itemId)) throw Error("Every matched item slot must have an item ID.");
  if (items.length && itemIds.every((itemId, index) => itemId === matchItemId(items[index]))) {
    notice("The selected item code has not changed.");
    return;
  }
  const id = labelId(M.label), payload = [{
    labelId: id,
    registrationCode: M.label.registrationCode ?? M.label.matching?.registrationCode ?? null,
    scenarioId,
    items: itemIds.map(itemId => ({ itemId }))
  }];
  const url = new URL(`${C.vlinkUrl}/stores/${encodeURIComponent(M.labelStoreId)}/labels/matchings`);
  url.searchParams.set("persistItems", "False");
  if (!confirm(`Change the matching for label ${id} to item ${selectedId}?\n\nOnly this label's association will change. Existing item data and other label matches will not be updated.`)) return;
  const response = await call(url.href, "POST", JSON.stringify(payload), { "Content-Type": "application/json" });
  recordHistory({ action: "Label matching update", labelId: id, storeId: M.labelStoreId, scenarioId, itemIds, correlationId: response.cid });
  notice(`Matching update accepted for label ${id}.${response.cid ? ` Correlation ID: ${response.cid}.` : ""}`, "ok");
  await loadLabelDetail();
}
async function refreshLabelDisplay() {
  if (M.safe) throw Error("Safe mode is on. Turn it off before requesting a display refresh.");
  if (!M.label) throw Error("Label details are not loaded.");
  const id = labelId(M.label), payload = { labelIds: [id] };
  if (!confirm(`Request a display refresh for label ${id}?\n\nThis targets only this label and does not change item data or its matching.`)) return;
  const url = `${C.vlinkUrl}/stores/${encodeURIComponent(M.labelStoreId)}/labels/displays/refresh`;
  const response = await call(url, "POST", JSON.stringify(payload), { "Content-Type": "application/json" });
  recordHistory({ action: "Refresh label display", labelId: id, storeId: M.labelStoreId, body: payload, correlationId: response.cid });
  notice(`Display refresh request accepted for label ${id}; this does not confirm that the label has finished updating.${response.cid ? ` Correlation ID: ${response.cid}.` : ""}`, "ok");
}
async function flashLabel() {
  if (M.safe) throw Error("Safe mode is on. Turn it off before flashing a label.");
  if (!M.label) throw Error("Label details are not loaded.");
  const color = $("labelFlashColor").value.trim();
  const duration = Number($("labelFlashDuration").value);
  const pattern = $("labelFlashPattern").value.trim();
  if (!color || !pattern || !Number.isInteger(duration) || duration <= 0)
    throw Error("Enter a flash color, a positive whole-number duration, and a pattern.");
  const id = labelId(M.label), payload = [{ labelId: id, color, duration, pattern }];
  if (!confirm(`Flash label ${id}?\n\n${JSON.stringify(payload, null, 2)}`)) return;
  const url = `${C.cloudUrl}/stores/${encodeURIComponent(M.labelStoreId)}/labels/flashes`;
  const response = await call(url, "POST", JSON.stringify(payload), { "Content-Type": "application/json" });
  recordHistory({ action: "Flash label", labelId: id, storeId: M.labelStoreId, body: payload, correlationId: response.cid });
  notice(`Flash request accepted for label ${id}.${response.cid ? ` Correlation ID: ${response.cid}.` : ""}`, "ok");
}
async function stopFlashLabel() {
  if (M.safe) throw Error("Safe mode is on. Turn it off before stopping a label flash.");
  if (!M.label) throw Error("Label details are not loaded.");
  const id = labelId(M.label), payload = [id];
  if (!confirm(`Stop flashing label ${id}?\n\n${JSON.stringify(payload)}`)) return;
  const url = `${C.cloudUrl}/stores/${encodeURIComponent(M.labelStoreId)}/labels/flashes`;
  const response = await call(url, "DELETE", JSON.stringify(payload), { "Content-Type": "application/json" });
  recordHistory({ action: "Stop label flash", labelId: id, storeId: M.labelStoreId, body: payload, correlationId: response.cid });
  notice(`Stop-flash request accepted for label ${id}.${response.cid ? ` Correlation ID: ${response.cid}.` : ""}`, "ok");
}
function renderAssignedLabels() {
  if (M.assignedLabelsError) return `<p class="e">${esc(M.assignedLabelsError)}</p>`;
  if (!M.assignedLabels.length) return `<p class="note">No assigned labels were found in the selected store scope.</p>`;
  return `<div class="manager-assigned-labels">${M.assignedLabels.map(label => `<div class="manager-assigned-label"><b>${esc(labelId(label))}</b><small>${esc(storeIdOf(label))} · ${esc(labelStatus(label))}</small><a href="${esc(managerUrl("label", labelId(label), storeIdOf(label)))}">Open label details</a></div>`).join("")}</div>`;
}
function renderItemDetail() {
  if (!M.item) return;
  const id = String(M.item.id ?? M.item.itemId ?? "");
  const deleteMarkup = `<section class="manager-danger-zone"><h3>Delete item</h3><p class="note">This deletes only the item currently open. Vusion accepts an array of item IDs; this request contains exactly one ID.</p>
    <div class="manager-delete-preview"><small>DELETE request body</small><code>${esc(JSON.stringify([id]))}</code></div>
    <button id="deleteItem" class="danger" type="button">Delete this item only</button></section>`;
  $("itemDetail").innerHTML = `<div class="manager-detail-card"><div class="manager-detail-heading"><div><h2>${esc(M.item.name || "Item")} · ${esc(id)}</h2><p>${esc(M.itemStoreId)}</p></div><div class="manager-detail-actions"><button id="refreshItem" class="ghost" type="button">Refresh item</button></div></div>
    ${itemEditorMarkup(M.item)}
    <section class="manager-subsection"><h3>Assigned labels</h3><p class="note">Loaded from the labels API across ${storesInScope().length} store(s) in the selected scope.</p>${renderAssignedLabels()}</section>
    <details class="manager-subsection"><summary>Full item JSON</summary><pre class="manager-json">${esc(JSON.stringify(M.item, null, 2))}</pre></details>
    ${deleteMarkup}</div>`;
  $("refreshItem").onclick = guard(loadItemDetail);
  $("saveItem").onclick = guard(saveItem);
  $("deleteItem").onclick = guard(deleteItem);
}
async function loadItemDetail() {
  const id = params.get("itemId");
  if (!id) throw Error("No item ID is present in the page URL.");
  const routeStore = params.get("storeId") || M.store?.id || M.chain.id;
  M.item = null; M.assignedLabels = []; M.assignedLabelsError = "";
  M.itemStoreId = routeStore;
  $("itemDetailScope").textContent = routeStore;
  $("itemDetail").innerHTML = `<div class="manager-empty">Loading item details…</div>`;
  const response = await call(urlFor("itemGet", routeStore, { id }));
  if (!response.data || typeof response.data !== "object" || Array.isArray(response.data)) throw Error("Item details were not returned as a JSON object.");
  M.item = attachStore(response.data, { id: routeStore });
  M.itemStoreId = storeIdOf(M.item, routeStore);
  renderItemDetail();
  const stores = storesInScope();
  try {
    const assignments = await fetchAcrossStores(stores, "labels", { all: true, pageSize: 1000, search: itemLabelExpression(id) });
    M.assignedLabels = assignments.values.filter(label => linkedItemId(label) === id);
  } catch (error) { M.assignedLabelsError = `Could not load assigned labels: ${error.message}`; }
  renderItemDetail();
  if (M.assignedLabelsError) notice(`Loaded item ${id}, but assigned labels could not be loaded: ${M.assignedLabelsError}`, "bad");
  else notice(`Loaded item ${id} and ${M.assignedLabels.length} assigned label(s).`, "ok");
}
async function saveItem() {
  if (M.safe) throw Error("Safe mode is on. Turn it off before updating an item.");
  const edited = readItemFields();
  const idKey = Object.prototype.hasOwnProperty.call(M.item, "id") ? "id" : "itemId";
  const id = String(M.item[idKey] ?? "");
  const delta = { [idKey]: M.item[idKey] }, changes = [];
  for (const key of Object.keys(M.item)) {
    if (key === "id" || key === "itemId") continue;
    if (JSON.stringify(M.item[key]) !== JSON.stringify(edited[key])) {
      delta[key] = edited[key];
      changes.push({ field: key, before: M.item[key], after: edited[key] });
    }
  }
  if (!changes.length) { notice("No item fields changed."); return; }
  const storeId = M.itemStoreId || storeIdOf(M.item);
  if (!confirm(`Update ${changes.length} field(s) on item ${id} in ${storeId}?\n\nChanged fields: ${changes.map(change => change.field).join(", ")}`)) return;
  const response = await call(`${C.cloudUrl}/stores/${encodeURIComponent(storeId)}/items`, "POST", JSON.stringify([delta]), { "Content-Type": "application/json" });
  M.item = { ...M.item, ...edited };
  recordHistory({ action: "Item update", itemId: id, storeId, changedFields: changes.map(change => change.field), before: changes.map(({ field, before }) => ({ [field]: before })), after: changes.map(({ field, after }) => ({ [field]: after })), correlationId: response.cid });
  if (M.view === "label" && M.label?.matching?.items?.[0]) Object.assign(M.label.matching.items[0], edited);
  if (M.view === "item") renderItemDetail(); else renderLabelDetail();
  notice(`Item update accepted for ${id}.${response.cid ? ` Correlation ID: ${response.cid}.` : ""}`, "ok");
}
async function deleteItem() {
  if (M.safe) throw Error("Safe mode is on. Turn it off before deleting an item.");
  const id = String(M.item.id ?? M.item.itemId ?? "").trim(), storeId = M.itemStoreId;
  if (!id) throw Error("This item has no ID; it cannot be deleted.");
  const body = [id];
  if (!confirm(`DELETE only item ${id} from ${storeId}?\n\nThe API request body will contain one ID:\n${JSON.stringify(body, null, 2)}`)) return;
  const response = await call(`${C.cloudUrl}/stores/${encodeURIComponent(storeId)}/items`, "DELETE", JSON.stringify(body), { "Content-Type": "application/json" });
  recordHistory({ action: "Item delete", itemId: id, storeId, status: "Accepted", correlationId: response.cid, body });
  notice(`Delete request accepted for item ${id}.${response.cid ? ` Correlation ID: ${response.cid}.` : ""}`, "ok");
  window.location.href = managerUrl("items", "", storeId);
}
function renderPage() {
  const pages = { labels: "labelsView", items: "itemsView", label: "labelDetailView", item: "itemDetailView" };
  const storeId = params.get("storeId") || M.store?.id || "";
  Object.entries(pages).forEach(([view, id]) => $(id).classList.toggle("hide", M.view !== view));
  $("labelsNav").classList.toggle("active", M.view === "labels" || M.view === "label");
  $("itemsNav").classList.toggle("active", M.view === "items" || M.view === "item");
  $("labelsNav").href = managerUrl("labels", "", storeId);
  $("itemsNav").href = managerUrl("items", "", storeId);
  $("backToLabels").href = managerUrl("labels", "", storeId);
  $("backToItems").href = managerUrl("items", "", storeId);
}
function setScope() {
  $("chain").innerHTML = C.chains.map((chain, index) => `<option value="${index}">${esc(chain.name)} · ${esc(chain.id)}</option>`).join("");
  const chainId = params.get("chainId") || C.chains[0]?.id;
  const chainIndex = Math.max(0, C.chains.findIndex(chain => chain.id === chainId));
  M.chain = C.chains[chainIndex];
  $("chain").value = String(chainIndex);
  $("store").innerHTML = `<option value="">All stores in ${esc(M.chain.id)}</option>` + M.chain.stores.map((store, index) => `<option value="${index}">${esc(store.name)} · ${esc(store.id)}</option>`).join("");
  const storeId = params.get("storeId");
  const storeIndex = M.chain.stores.findIndex(store => store.id === storeId);
  M.store = storeIndex >= 0 ? M.chain.stores[storeIndex] : null;
  $("store").value = M.store ? String(storeIndex) : "";
  const keySet = M.chain.apiKeys || {};
  const hasPro = !!(keySet.pro || M.chain.proApiKey || M.chain.apiKey || M.chain.proApiKeyB64 || M.chain.apiKeyB64);
  const hasVusion = !!(keySet.vusion || M.chain.vusionApiKey || M.chain.cloudApiKey || M.chain.vusionApiKeyB64);
  const keyLabels = [hasPro && "Pro key set", hasVusion && "Vusion key set"].filter(Boolean);
  $("keyState").textContent = keyLabels.join(" · ") || "No key";
  $("keyState").className = "pill " + (keyLabels.length ? "ok" : "bad");
}
function renderStoreOptions(selectedId = "") {
  const stores = M.chain.stores || [];
  const storeIndex = stores.findIndex(store => store.id === selectedId);
  $("store").innerHTML = `<option value="">All stores in ${esc(M.chain.id)}</option>` +
    stores.map((store, index) => `<option value="${index}">${esc(store.name)} · ${esc(store.id)}</option>`).join("");
  $("store").value = storeIndex >= 0 ? String(storeIndex) : "";
  M.store = storeIndex >= 0 ? stores[storeIndex] : null;
}
async function loadChainStores() {
  const chain = M.chain, sequence = ++M.storeLoadSequence;
  const selectedId = params.get("storeId") || M.store?.id || "";
  $("storeLoadStatus").textContent = `Loading stores for ${chain.id}…`;
  $("storeLoadStatus").className = "note";
  $("store").disabled = true;
  $("store").innerHTML = `<option value="">Loading stores…</option>`;
  try {
    const stores = await Api.discoverStores({
      retailChainId: chain.id,
      requestPage: body => call(`${C.vlinkUrl}/stores/search`, "POST", JSON.stringify(body), { "Content-Type": "application/json" })
    });
    if (sequence !== M.storeLoadSequence) return;
    if (stores.length && selectedId && !stores.some(store => store.id === selectedId))
      throw Error(`Selected store ${selectedId} was not returned by store search.`);
    if (stores.length) chain.stores = stores;
    renderStoreOptions(selectedId);
    $("storeLoadStatus").textContent = stores.length
      ? `${stores.length} store(s) loaded`
      : chain.stores.length
        ? `No stores returned for ${chain.id}; using ${chain.stores.length} configured store(s).`
        : `No stores found for ${chain.id}`;
    $("storeLoadStatus").className = stores.length ? "note g" : "note wn";
  } catch (error) {
    if (sequence !== M.storeLoadSequence) return;
    renderStoreOptions(selectedId);
    const hasFallback = chain.stores.length > 0;
    $("storeLoadStatus").textContent = `Store lookup failed; ${hasFallback ? `using ${chain.stores.length} configured store(s)` : "no stores are available"}. ${String(error.message).replace(/\s+/g, " ").slice(0, 180)}`;
    $("storeLoadStatus").className = hasFallback ? "note wn" : "note e";
  } finally {
    if (sequence === M.storeLoadSequence) $("store").disabled = false;
  }
}
function storesForAction() {
  return $("actionScope").value === "selected" && M.store ? [M.store] : M.chain.stores;
}
function actionTitle(kind) {
  return ({ refresh: "Refresh all labels", unmatch: "Unmatch labels", flash: "Flash labels", stopFlash: "Stop flashing" })[kind];
}
function actionDefinition(kind) {
  return ({
    refresh: { method: "GET", endpoint: "labels", description: "Fetch every label page from the selected target stores." },
    unmatch: { method: "DELETE", endpoint: "labels/matchings", description: "Submit the documented unmatch body once per selected store. Requests are independent; partial success is possible." },
    flash: { method: "POST", endpoint: "labels/flashes", description: "Submit the documented flash body once per selected store. Requests are independent; partial success is possible." },
    stopFlash: { method: "DELETE", endpoint: "labels/flashes", description: "Submit the documented stop-flash body once per selected store. Requests are independent; partial success is possible." }
  })[kind];
}
function actionPayloadValid() {
  if (M.action?.kind === "refresh") return true;
  const text = $("actionPayload").value.trim();
  if (!text) return false;
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object";
  } catch { return false; }
}
function updateActionReady() {
  if (!M.action) return;
  const ready = !M.action.loading && !M.action.error && M.action.stores?.length > 0 &&
    (M.action.kind === "refresh" || (!M.safe && actionPayloadValid()));
  $("runAction").disabled = !ready;
  $("runAction").textContent = M.action.kind === "refresh" ? "Confirm refresh" : `Confirm ${actionTitle(M.action.kind).toLowerCase()}`;
  if (M.action.kind !== "refresh" && M.safe) $("actionPayloadNote").textContent = "Safe mode is on. Turn it off in the header to enable write actions.";
  else $("actionPayloadNote").textContent = M.action.kind === "refresh"
    ? "This is a read-only refresh. Confirm the target stores before loading all pages."
    : "The JSON is syntax-checked only. The same documented body will be sent once to each selected store.";
}
async function refreshActionPlan() {
  if (!M.action) return;
  const sequence = ++M.actionSequence, stores = storesForAction();
  M.action.loading = true;
  M.action.error = "";
  M.action.stores = stores;
  M.action.counts = [];
  if (!stores.length) {
    M.action.error = "No stores are configured for this retail chain.";
    M.action.loading = false;
    $("actionPlan").textContent = M.action.error;
    updateActionReady();
    return;
  }
  $("actionPlan").textContent = `Checking label counts for ${stores.length} store(s)…`;
  updateActionReady();
  try {
    const counts = await parallelMap(stores, 3, async store => {
      const result = await fetchStorePage(store, "labels", 1, 1);
      return { store, count: result.count ?? result.values.length, exact: result.count != null };
    });
    if (sequence !== M.actionSequence) return;
    M.action.counts = counts;
    const total = counts.reduce((sum, entry) => sum + entry.count, 0);
    const unknownCounts = counts.filter(entry => !entry.exact).map(entry => entry.store.id);
    $("actionPlan").textContent = `Target: ${stores.length} store(s), ${unknownCounts.length ? `at least ${total} labels (count unavailable for ${unknownCounts.join(", ")})` : `${total} labels reported`}.\n` +
      counts.map(entry => `${entry.store.name} · ${entry.store.id}: ${entry.exact ? entry.count : `at least ${entry.count}`} labels`).join("\n");
  } catch (error) {
    if (sequence === M.actionSequence) {
      M.action.error = error.message;
      $("actionPlan").textContent = `Could not verify target counts: ${error.message}\nNo action can be confirmed until this is resolved.`;
    }
  } finally {
    if (sequence === M.actionSequence) {
      M.action.loading = false;
      updateActionReady();
    }
  }
}
function openGlobalAction(kind) {
  if (!M.chain.stores.length) {
    notice(`No stores are available for ${M.chain.id}; the action was not opened.`, "bad");
    return;
  }
  if (kind !== "refresh" && M.safe) notice("Safe mode is on. Turn it off before opening a global write action.", "bad");
  M.action = { kind, stores: [], counts: [], loading: false, error: "" };
  $("actionTitle").textContent = actionTitle(kind);
  $("actionDescription").textContent = actionDefinition(kind).description;
  $("actionScope").innerHTML = (M.store ? `<option value="selected">Selected store · ${esc(M.store.id)}</option>` : "") +
    `<option value="all">All ${M.chain.stores.length} stores in ${esc(M.chain.id)}</option>`;
  $("actionScope").value = M.store ? "selected" : "all";
  $("actionPayloadWrap").classList.toggle("hide", kind === "refresh");
  $("actionPayloadNote").classList.toggle("hide", kind === "refresh");
  $("actionPayload").value = "";
  $("actionPlan").textContent = "Checking target…";
  $("runAction").disabled = true;
  $("globalDialog").showModal();
  refreshActionPlan();
}
async function executeGlobalAction() {
  const action = M.action;
  if (!action || action.loading || action.error) throw Error("The target could not be verified. Close and retry this action.");
  const definition = actionDefinition(action.kind), stores = action.stores;
  let payload = null;
  if (action.kind !== "refresh") {
    if (M.safe) throw Error("Safe mode is on. Turn it off before submitting a global write.");
    try { payload = JSON.parse($("actionPayload").value); } catch (error) { throw Error(`Invalid action JSON: ${error.message}`); }
    if (!payload || typeof payload !== "object") throw Error("The documented action body must be an object or array.");
  }
  const targetSummary = stores.map(store => `${store.name} (${store.id})`).join("\n");
  const totalLabels = action.counts.reduce((sum, entry) => sum + entry.count, 0);
  const unknownCounts = action.counts.filter(entry => !entry.exact).map(entry => entry.store.id);
  const countSummary = unknownCounts.length
    ? `At least ${totalLabels} labels; counts unavailable for ${unknownCounts.join(", ")}`
    : `${totalLabels} labels`;
  const formattedBody = payload === null ? "" : JSON.stringify(payload, null, 2);
  const bodySummary = payload === null ? "" : `\nThe same body will be sent once per store:\n${formattedBody.slice(0, 1200)}${formattedBody.length > 1200 ? "\n[truncated here; the full body remains visible in the action dialog]" : ""}`;
  if (!confirm(`${actionTitle(action.kind)}\n\nStores:\n${targetSummary}\n\n${countSummary}${bodySummary}\n\nContinue?`)) return;
  $("globalDialog").close();
  M.action = null;
  if (action.kind === "refresh") {
    const result = await fetchAcrossStores(stores, "labels", {
      all: true, pageSize: 1000,
      onStoreStart: store => notice(`Refreshing all labels · ${store.name}…`),
      onProgress: (store, nextPage, total) => notice(`Refreshing ${store.name} · page ${nextPage}${total == null ? "" : ` of ${Math.ceil(total / 1000)}`}…`)
    });
    M.store = $("actionScope").value === "selected" ? M.store : null;
    $("store").value = M.store ? String(M.chain.stores.findIndex(store => store.id === M.store.id)) : "";
    M.labels = result.values;
    M.labelCount = result.count;
    M.labelPage = 1;
    M.labelHasMore = false;
    M.labelQuery = "";
    $("search").value = "";
    $("pageSize").value = "all";
    updateStatusFilter();
    readHistory();
    renderCharts(); renderLabelList();
    notice(`Refreshed ${M.labels.length} labels across ${stores.length} store(s).`, "ok");
    return;
  }
  const results = [];
  for (let index = 0; index < stores.length; index++) {
    const store = stores[index];
    notice(`${actionTitle(action.kind)} · store ${index + 1} of ${stores.length}: ${store.name}…`);
    const url = `${C.cloudUrl}/stores/${encodeURIComponent(store.id)}/${definition.endpoint}`;
    try {
      const response = await call(url, definition.method, JSON.stringify(payload), { "Content-Type": "application/json" });
      results.push({ store, ok: true, cid: response.cid, status: response.status });
      recordHistory({ action: actionTitle(action.kind), storeId: store.id, status: "Accepted", correlationId: response.cid, body: payload });
    } catch (error) {
      results.push({ store, ok: false, error: error.message, status: error.status || "Error" });
      recordHistory({ action: actionTitle(action.kind), storeId: store.id, status: `Failed: ${error.status || "Error"}`, error: error.message, body: payload });
    }
  }
  const succeeded = results.filter(result => result.ok).length, failed = results.length - succeeded;
  const details = results.map(result => result.ok
    ? `${result.store.id}: accepted${result.cid ? ` · CID ${result.cid}` : ""}`
    : `${result.store.id}: failed · ${result.error}`).join("\n");
  notice(`${actionTitle(action.kind)} finished: ${succeeded}/${results.length} store request(s) accepted.\n${details}`, failed ? "bad" : "ok");
}
async function init() {
  setScope();
  M.safe = $("safe").checked;
  $("safe").onchange = () => { M.safe = $("safe").checked; updateActionReady(); };
  $("chain").onchange = () => {
    const chain = C.chains[Number($("chain").value)];
    const url = new URL(managerUrl("labels"));
    url.searchParams.set("chainId", chain.id);
    url.searchParams.delete("storeId");
    window.location.href = url.href;
  };
  $("store").onchange = () => {
    const value = $("store").value;
    const store = value === "" ? null : M.chain.stores[Number(value)];
    const detailRoute = M.view === "label" ? "labels" : M.view === "item" ? "items" : M.view;
    window.location.href = managerUrl(detailRoute, "", store?.id || "");
  };
  M.view = ["labels", "items", "label", "item"].includes(params.get("view")) ? params.get("view") : "labels";
  renderPage();
  $("refreshView").onclick = guard(() => {
    if (M.view === "labels") return loadLabels(M.labelPage);
    if (M.view === "items") return loadItems(M.itemPage);
    if (M.view === "label") return loadLabelDetail();
    return loadItemDetail();
  });
  $("search").oninput = () => {
    clearTimeout(M.labelTimer);
    M.labelTimer = setTimeout(() => loadLabels(1), 350);
  };
  $("statusFilter").onchange = renderLabelList;
  $("matchFilter").onchange = renderLabelList;
  $("changedFilter").onchange = renderLabelList;
  $("batteryFilter").onchange = renderLabelList;
  $("hardwareChart").onclick = event => {
    const button = event.target.closest("[data-model-filter]");
    if (!button) return;
    const model = button.dataset.modelFilter;
    M.modelFilter = model === M.modelFilter ? "" : model;
    renderCharts();
    renderLabelList();
  };
  $("pageSize").onchange = () => loadLabels(1);
  $("prev").onclick = guard(() => loadLabels(Math.max(1, M.labelPage - 1), false));
  $("next").onclick = guard(() => loadLabels(M.labelPage + 1, false));
  $("labelList").onclick = event => {
    const button = event.target.closest("[data-label-id]");
    if (button) window.location.href = managerUrl("label", button.dataset.labelId, button.dataset.storeId);
  };
  $("itemSearch").oninput = () => {
    $("itemPageSize").disabled = !!$("itemSearch").value.trim();
    clearTimeout(M.itemTimer);
    M.itemTimer = setTimeout(() => loadItems(1), 350);
  };
  $("itemPageSize").onchange = () => loadItems(1);
  $("itemRefresh").onclick = guard(() => loadItems(1));
  $("itemPrev").onclick = guard(() => loadItems(Math.max(1, M.itemPage - 1)));
  $("itemNext").onclick = guard(() => loadItems(M.itemPage + 1));
  $("itemList").onclick = event => {
    const button = event.target.closest("[data-item-id]");
    if (button) window.location.href = managerUrl("item", button.dataset.itemId, button.dataset.storeId);
  };
  $("globalRefresh").onclick = () => openGlobalAction("refresh");
  $("globalUnmatch").onclick = () => openGlobalAction("unmatch");
  $("globalFlash").onclick = () => openGlobalAction("flash");
  $("globalStopFlash").onclick = () => openGlobalAction("stopFlash");
  $("actionScope").onchange = refreshActionPlan;
  $("actionPayload").oninput = updateActionReady;
  $("runAction").onclick = guard(executeGlobalAction);
  $("cancelAction").onclick = () => { $("globalDialog").close(); M.action = null; };
  $("closeAction").onclick = () => { $("globalDialog").close(); M.action = null; };
  $("globalDialog").onclose = () => { M.actionSequence++; M.action = null; };
  readHistory();
  await loadChainStores();
  if (M.view === "labels") loadLabels(1);
  else if (M.view === "items") loadItems(1);
  else if (M.view === "label") loadLabelDetail().catch(error => {
    $("labelDetail").innerHTML = `<p class="e">${esc(error.message)}</p>`;
    notice(error.message, "bad");
  });
  else loadItemDetail().catch(error => {
    $("itemDetail").innerHTML = `<p class="e">${esc(error.message)}</p>`;
    notice(error.message, "bad");
  });
}
init().catch(error => notice(error.message, "bad"));
})();
