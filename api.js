(() => {
"use strict";

const operations = [
  { g: "Events", id: "event", m: "GET", p: "/stores/{storeId}/events/{id}", d: "Check an async operation by correlation ID.", ro: 1 },
  { g: "Items", id: "itemPost", m: "POST", p: "/stores/{storeId}/items", d: "Create/update products with a JSON array. Chain-wide scope is documented for this call.", body: "json", watch: 1, chain: 1 },
  { g: "Items", id: "itemDelete", m: "DELETE", p: "/stores/{storeId}/items", d: "Delete one or more items by ID using a JSON array of item IDs. Destructive.", body: "json", watch: 1, risk: 1 },
  { g: "Items", id: "itemsList", m: "GET", base: "vlink", p: "/stores/{storeId}/items", d: "List items in the selected store (VLink Pro).", ro: 1 },
  { g: "Items", id: "itemGet", m: "GET", p: "/stores/{storeId}/items/{id}", d: "Look up one product by item ID.", ro: 1 },
  { g: "Items", id: "filePost", m: "POST", p: "/stores/{storeId}/items/files/{fileName}", d: "Send raw Back Office CSV bytes. The Studio configuration must already exist; this does not upload a Studio sample file.", body: "csv", watch: 1 },
  { g: "Labels", id: "labelsList", m: "GET", base: "vlink", p: "/stores/{storeId}/labels", d: "List labels (VLink Pro); results appear in the response panel.", ro: 1 },
  { g: "Labels", id: "labelGet", m: "GET", p: "/stores/{storeId}/labels/{id}", d: "Details of one label.", ro: 1 },
  { g: "Labels", id: "labelPages", m: "GET", base: "vlink", p: "/stores/{storeId}/labels/{labelId}/pages", d: "Pages and display images associated with a label (VLink Pro).", ro: 1 },
  { g: "Labels", id: "labelScen", m: "GET", base: "vlink", p: "/stores/{storeId}/labels/{labelId}/scenarios", d: "List scenarios available for a specific label. Add type=ALL to include all scenario types.", ro: 1 },
  { g: "Labels", id: "scenarioSwitch", m: "POST", base: "vlink", p: "/stores/{storeId}/labels/switch/scenarios/{scenarioId}", d: "Switch the specified labels to a scenario (VLink Pro). durationInSeconds and timeoutAt are mutually exclusive; matching scenarios may reject timeoutAt.", body: "json", risk: 1 },
  { g: "Labels", id: "displayRefresh", m: "POST", base: "vlink", p: "/stores/{storeId}/labels/displays/refresh", d: "Request a display refresh for specified label IDs (VLink Pro).", body: "json", watch: 1, risk: 1 },
  { g: "Labels", id: "labelDelete", m: "DELETE", p: "/stores/{storeId}/labels", d: "Delete labels (documented JSON body). Destructive.", body: "json", watch: 1, risk: 1 },
  { g: "Labels", id: "flashPost", m: "POST", p: "/stores/{storeId}/labels/flashes", d: "Flash labels for identification.", body: "json", watch: 1, risk: 1 },
  { g: "Labels", id: "flashDelete", m: "DELETE", p: "/stores/{storeId}/labels/flashes", d: "Stop/delete flashing requests.", body: "json", watch: 1, risk: 1 },
  { g: "Labels", id: "pagesPost", m: "POST", p: "/stores/{storeId}/labels/pages", d: "Submit label page updates.", body: "json", watch: 1, risk: 1 },
  { g: "Matching", id: "matchPost", m: "POST", p: "/stores/{storeId}/labels/matchings", d: "Associate products with labels.", body: "json", watch: 1, risk: 1 },
  { g: "Matching", id: "matchDelete", m: "DELETE", p: "/stores/{storeId}/labels/matchings", d: "Remove product-label associations.", body: "json", watch: 1, risk: 1 },
  { g: "Reference", id: "scenarios", m: "GET", base: "vlink", p: "/stores/{storeId}/labels/scenarios", d: "List available label scenarios for this store (VLink Pro).", ro: 1 },
  { g: "Reference", id: "types", m: "GET", p: "/stores/{storeId}/labels/types", d: "Label types supported by the store.", ro: 1 },
  { g: "Stores", id: "storesSearch", m: "POST", base: "vlink", p: "/stores/search", d: "Search VLink Pro stores by text. Use {\"page\":1,\"pageSize\":50,\"search\":\"<retailChainId>\"} to find stores for a retail chain.", body: "json", ro: 1 }
];

const hints = { 400: "bad request / payload", 401: "key missing, wrong or expired", 403: "no permission", 404: "wrong store/chain/id or path", 429: "rate limited" };
const timeoutMs = 60000;

function buildUrl(operation, { cloudUrl, vlinkUrl, storeId, params = {}, query = "", preview = false }) {
  const path = operation.p.replace(/\{(\w+)\}/g, (_, name) => {
    const value = name === "storeId" ? storeId : params[name];
    if (!value) {
      if (preview) return `{${name}}`;
      throw Error("Missing: " + name);
    }
    return encodeURIComponent(value);
  });
  const search = String(query).trim().replace(/^\?/, "");
  const base = operation.base === "vlink" ? vlinkUrl : cloudUrl;
  return base + path + (search ? "?" + search : "");
}

function abortError() {
  const error = Error("Polling stopped.");
  error.name = "AbortError";
  return error;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => { cleanup(); reject(abortError()); };
    timer = setTimeout(() => { cleanup(); resolve(); }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function retryDelay(response, attempt) {
  const header = response.headers.get("Retry-After")?.trim();
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  return Math.min(1000 * (2 ** attempt), 8000);
}

const timeoutMessage = (method, url) =>
  `HTTP request timed out after ${timeoutMs / 1000}s: ${method} ${url}` +
  (method.toUpperCase() === "GET" ? "" : " The server may still have processed this request.");

async function request({ url, method, body, headers = {}, apiKey, apiKeys = [], signal, log = [], onLog }) {
  const keys = [...new Set([...apiKeys, apiKey].filter(Boolean))];
  if (!keys.length) throw Error("API key missing - set a service API key in service.js");
  let keyIndex = 0;
  const maxRetries = method.toUpperCase() === "GET" ? 3 : 0;
  const deadline = Date.now() + timeoutMs;
  const renderLog = () => { if (onLog) onLog(); };

  let attempt = 0;
  for (;;) {
    if (signal?.aborted) throw abortError();
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw Error(timeoutMessage(method, url));

    const entry = { t: new Date().toLocaleTimeString(), method, url, status: "…", ms: null, cid: null };
    log.unshift(entry);
    renderLog();
    const start = performance.now(), controller = new AbortController();
    let timedOut = false, response, raw;
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, remaining);
    try {
      response = await fetch(url, {
        method,
        body,
        headers: { "Ocp-Apim-Subscription-Key": keys[keyIndex], ...headers },
        signal: controller.signal
      });
      raw = await response.text();
    } catch (error) {
      entry.status = signal?.aborted ? "CANCELLED" : timedOut ? "TIMEOUT" : "NET";
      entry.ms = Math.round(performance.now() - start);
      entry.err = error.message;
      renderLog();
      if (signal?.aborted) throw abortError();
      if (timedOut) throw Error(timeoutMessage(method, url));
      throw Error("No HTTP response (CORS, network or wrong host): " + error.message);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }

    let data = raw;
    try { data = raw ? JSON.parse(raw) : null; } catch {}
    entry.status = response.status;
    entry.ms = Math.round(performance.now() - start);
    entry.cid = (data && typeof data === "object" && (data.correlationId || data.externalId)) ||
      response.headers.get("x-correlation-id") || null;
    entry.body = data;

    if (response.status === 401 && keyIndex < keys.length - 1) {
      entry.err = "HTTP 401 - retrying with the alternate API key";
      renderLog();
      keyIndex++;
      continue;
    }

    if (response.status === 429 && attempt < maxRetries && method.toUpperCase() === "GET") {
      const delay = Math.min(retryDelay(response, attempt), Math.max(0, deadline - Date.now()));
      entry.err = `Retrying GET in ${Math.ceil(delay / 1000)}s (${attempt + 1}/${maxRetries})`;
      renderLog();
      await sleep(delay, signal);
      attempt++;
      continue;
    }

    if (!response.ok) {
      entry.err = `HTTP ${response.status} - ${hints[response.status] || "rejected"}\n${typeof data === "string" ? data : JSON.stringify(data, null, 2)}`;
      renderLog();
      const error = Error(entry.err);
      error.status = response.status;
      throw error;
    }
    renderLog();
    return { status: response.status, data, cid: entry.cid, ms: entry.ms };
  }
}

async function discoverStores({ retailChainId, requestPage }) {
  const search = String(retailChainId || "").trim();
  if (!search) throw Error("Retail chain ID is required to discover stores.");
  if (typeof requestPage !== "function") throw Error("Store discovery requires a request handler.");

  const pageSize = 50, maxPages = 1000, records = [];
  let count = null, page = 1, actualPageSize = pageSize;
  while (count === null || records.length < count) {
    if (page > maxPages) throw Error(`Store search exceeded ${maxPages} pages; refusing to use an incomplete list.`);
    const response = await requestPage({ page, pageSize, search });
    const data = response?.data;
    if (!Array.isArray(data?.values)) throw Error("Store search response has no values array.");
    const responseCount = Number(data.count);
    if (!Number.isSafeInteger(responseCount) || responseCount < 0)
      throw Error("Store search response has an invalid count.");
    if (count === null) count = responseCount;
    actualPageSize = Number(data.query?.pageSize) || pageSize;
    records.push(...data.values);
    if (!data.values.length && records.length < count)
      throw Error("Store search returned an empty page before all results were loaded.");
    if (!count || page * actualPageSize >= count) break;
    page++;
  }

  const chainKey = search.toLocaleLowerCase();
  const stores = [...new Map(records
    .filter(store => String(store?.retailChainId || "").trim().toLocaleLowerCase() === chainKey)
    .filter(store => String(store?.storeId || "").trim())
    .map(store => {
      const id = String(store.storeId).trim();
      return [id, {
        id,
        name: String(store.storeName || id),
        retailChainId: String(store.retailChainId || ""),
        retailChainName: String(store.retailChainName || ""),
        location: store.location
      }];
    })).values()];
  if (count && !stores.length)
    throw Error(`Store search returned ${count} result(s), but none had retailChainId "${search}".`);
  return stores;
}

window.VUSION_API = { operations, buildUrl, request, discoverStores };
})();
