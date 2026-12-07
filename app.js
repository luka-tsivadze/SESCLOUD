(() => {
"use strict";
const C = VUSION_SERVICE, Api = window.VUSION_API, API = Api.operations, $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const eventPropagationDelayMs = 5000;
const eventNotFoundRetryDelayMs = 5000;
const eventNotFoundMaxRetries = 7;
const S = { chain: null, store: null, storeLoadSeq: 0, log: [], evts: [], safe: true, pollController: null, resultText: "", lastUploadCheck: null, L: {
  v: [], count: 0, page: 1, loading: false, remote: null, remoteQuery: "",
  remoteCount: 0, remotePage: 1, remotePageSize: 100, remotePending: false,
  searchTimer: null, searchSeq: 0
} };
let cur = null;

/* ---------- scope / key ---------- */
const scope = () => S.store ? S.store.id : S.chain.id;
const csvMerged = () => Object.assign({}, C.csvDefaults, S.chain.csv);
const apiFileName = file => $("p_fileName")?.value.trim() || csvMerged().fileName || file?.name || "";
function csvContentType() {
  const d = csvMerged(), type = d.contentType || "text/csv", charset = d.encoding || "UTF-8";
  return /charset\s*=/i.test(type)
    ? type.replace(/charset\s*=\s*[^;]+/i, `charset=${charset}`)
    : `${type}; charset=${charset}`;
}
function apiKeysFor(url, ch = S.chain) {
  const keys = ch.apiKeys || {};
  const decode = (value, encoded) => {
    if (value) return value;
    if (!encoded) return "";
    try { return atob(encoded); } catch { return ""; }
  };
  const pro = decode(keys.pro || ch.proApiKey || ch.apiKey, ch.proApiKeyB64 || ch.apiKeyB64);
  const vusion = decode(keys.vusion || ch.vusionApiKey || ch.cloudApiKey, ch.vusionApiKeyB64);
  const ordered = url.startsWith(C.vlinkUrl) ? [pro, vusion] : [vusion, pro];
  return [...new Set(ordered.filter(Boolean))];
}
function setSafeMode(enabled) {
  S.safe = enabled;
  $("safe").checked = enabled;
}
function stopPolling() {
  if (S.pollController) S.pollController.abort();
}
function fillScope() {
  $("chain").innerHTML = C.chains.map((c, i) => `<option value="${i}">${esc(c.name)} · ${esc(c.id)}</option>`).join("");
  pickChain(0);
}
function renderStoreOptions(selectedId = "") {
  const stores = S.chain.stores || [];
  const selectedIndex = stores.findIndex(store => store.id === selectedId);
  $("store").innerHTML = `<option value="">Whole chain (${esc(S.chain.id)})</option>` +
    stores.map((store, index) => `<option value="${index}">${esc(store.name)} · ${esc(store.id)}</option>`).join("");
  $("store").value = selectedIndex >= 0 ? String(selectedIndex) : "";
  S.store = selectedIndex >= 0 ? stores[selectedIndex] : null;
}
async function loadChainStores() {
  const chain = S.chain, sequence = ++S.storeLoadSeq;
  $("storeLoadStatus").textContent = `Loading stores for ${chain.id}…`;
  $("storeLoadStatus").className = "note";
  $("store").disabled = true;
  $("store").innerHTML = `<option value="">Loading stores…</option>`;
  try {
    const stores = await Api.discoverStores({
      retailChainId: chain.id,
      requestPage: body => Api.request({
        url: `${C.vlinkUrl}/stores/search`,
        method: "POST",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        apiKeys: apiKeysFor(C.vlinkUrl, chain),
        log: S.log,
        onLog: renderLog
      })
    });
    if (sequence !== S.storeLoadSeq) return;
    if (stores.length) chain.stores = stores;
    renderStoreOptions();
    $("storeLoadStatus").textContent = stores.length
      ? `${stores.length} store(s) loaded`
      : chain.stores.length
        ? `No stores returned for ${chain.id}; using ${chain.stores.length} configured store(s).`
        : `No stores found for ${chain.id}`;
    $("storeLoadStatus").className = stores.length ? "note g" : "note wn";
  } catch (error) {
    if (sequence !== S.storeLoadSeq) return;
    renderStoreOptions();
    const hasFallback = chain.stores.length > 0;
    $("storeLoadStatus").textContent = `Store lookup failed; ${hasFallback ? `using ${chain.stores.length} configured store(s)` : "no stores are available"}. ${String(error.message).replace(/\s+/g, " ").slice(0, 180)}`;
    $("storeLoadStatus").className = hasFallback ? "note wn" : "note e";
  } finally {
    if (sequence === S.storeLoadSeq) $("store").disabled = false;
  }
}
function pickChain(i) {
  stopPolling();
  setSafeMode(true);
  S.chain = C.chains[i]; S.store = null;
  renderStoreOptions();
  const keys = S.chain.apiKeys || {};
  const hasProKey = !!(keys.pro || S.chain.proApiKey || S.chain.apiKey || S.chain.proApiKeyB64 || S.chain.apiKeyB64);
  const hasVusionKey = !!(keys.vusion || S.chain.vusionApiKey || S.chain.cloudApiKey || S.chain.vusionApiKeyB64);
  const keyStatus = [hasProKey && "Pro key set", hasVusionKey && "Vusion key set"].filter(Boolean);
  $("keyState").textContent = keyStatus.join(" · ") || "No key";
  $("keyState").className = "pill " + (keyStatus.length ? "ok" : "bad");
  const d = csvMerged();
  $("c_delim").value = d.delimiter; $("c_cols").value = d.columns; $("c_pat").value = d.filenamePattern; $("c_name").value = d.configurationName;
  $("jsonConfigName").value = d.configurationName;
  S.L.v = []; S.L.count = 0; S.L.page = 1; resetLabelSearch();
  $("lst").innerHTML = `<option value="">All</option>`; $("lst").value = "";
  $("lbat").max = 100; $("lbat").value = 100; $("lbv").textContent = "100";
  $("lgrid").innerHTML = ""; $("lstats").innerHTML = ""; $("lstat").textContent = "";
  renderOp();
  loadChainStores();
}

/* ---------- output helpers ---------- */
function out(t, type) {
  S.resultText = String(t);
  const truncated = S.resultText.length > 4000;
  $("result").textContent = truncated
    ? S.resultText.slice(0, 4000) + "\n\n[Output truncated at 4,000 characters. Use Copy full result for the complete response.]"
    : S.resultText;
  $("result").className = type || "";
  $("copyResult").classList.toggle("hide", !truncated);
  $("copyResultState").textContent = "";
}
function metrics(a) { $("metrics").innerHTML = a.map(([k, v]) => `<div><b>${esc(v ?? "–")}</b><span>${esc(k)}</span></div>`).join(""); }
function tab(t) {
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  document.querySelectorAll(".tab").forEach(s => s.classList.toggle("on", s.id === "t-" + t));
}

/* ---------- http ---------- */
function abortError() {
  const e = Error("Polling stopped.");
  e.name = "AbortError";
  return e;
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
function call(url, method, body, extra = {}, signal) {
  return Api.request({
    url, method, body, headers: extra, apiKeys: apiKeysFor(url), signal, log: S.log, onLog: renderLog
  });
}
async function callEvent(url, id, signal) {
  for (let retry = 0; ; retry++) {
    try {
      return await call(url, "GET", undefined, {}, signal);
    } catch (error) {
      if (error.status !== 404 || retry >= eventNotFoundMaxRetries) throw error;
      out(`Event ${id} not found yet.\nRetrying in ${eventNotFoundRetryDelayMs / 1000}s (${retry + 1}/${eventNotFoundMaxRetries}).`, "warn");
      await sleep(eventNotFoundRetryDelayMs, signal);
    }
  }
}
function renderLog() {
  $("apiLoading").classList.toggle("hide", !S.log.some(entry => entry.status === "…"));
  $("logT").innerHTML = "<tr><th>Time</th><th>Method</th><th>URL</th><th>Status</th><th>ms</th><th>Correlation</th><th>Details</th></tr>" +
    S.log.slice(0, 150).map(e => {
      const detail = String(e.err || "");
      return `<tr><td>${e.t}</td><td>${e.method}</td><td>${esc(e.url)}</td>
        <td class="${e.status >= 200 && e.status < 300 ? "g" : "e"}">${esc(e.status)}</td><td>${e.ms ?? ""}</td><td>${esc(e.cid || "")}</td>
        <td>${esc(detail.length > 500 ? detail.slice(0, 500) + "…" : detail)}</td></tr>`;
    }).join("");
}

/* ---------- events ---------- */
function showEvent(e) {
  const r = e.records || {}, bad = r.invalid ?? 0, fin = ["SUCCESS", "FINISHED"].includes(e.status);
  metrics([["Valid", r.valid ?? 0], ["Rejected", bad], ["Ignored", r.ignored ?? 0], ["Duration ms", r.duration]]);
  const g = new Map();
  for (const x of r.invalidRecords || []) {
    const raw = x?.errorMessage || "Unknown error", m = raw.match(/configuration is (\d+).*?line contains (\d+) columns/i);
    const why = m ? `${m[2]} columns instead of ${m[1]}` : /convert value/i.test(raw) ? "Invalid value/type (often price)" : raw;
    g.set(why, (g.get(why) || 0) + 1);
  }
  let t = `Integration: ${e.status || "UNKNOWN"}\nCorrelation ID: ${e.correlationId || "-"}\nStore: ${e.storeId || "-"}  Chain: ${e.retailChainId || "-"}\nType: ${e.eventType || "-"}`;
  if (g.size) t += "\n\nReported problems:\n" + [...g].sort((a, b) => b[1] - a[1]).map(([w, n]) => `• ${n}× ${w}`).join("\n");
  if ((r.invalidRecords || []).length < bad) t += `\n\nOnly ${(r.invalidRecords || []).length} of ${bad} rejected-record details returned.`;
  if (e.errorMessage) t += "\n\nSystem error: " + e.errorMessage;
  const boFileReadError = /Error while reading bo file/i.test(e.errorMessage || "");
  const uploadedCsvMatches = S.lastUploadCheck &&
    (!e.storeId || e.storeId === S.lastUploadCheck.storeId) &&
    (!e.retailChainId || e.retailChainId === S.lastUploadCheck.chainId);
  $("csvDiag").classList.toggle("hide", !boFileReadError || !uploadedCsvMatches);
  if (boFileReadError) {
    t += "\n\nVusion did not provide the exact parsing cause. Check the CSV diagnostics for file-specific findings and the Studio settings this app expects.";
    if (uploadedCsvMatches) t += '\nUse "Diagnose uploaded CSV" below to view the report and any safe format conversion.';
  }
  out(t, ["FAILURE", "FAILED"].includes(e.status) ? "bad" : fin ? (bad ? "warn" : "ok") : "warn");
}
async function poll(id, signal) {
  const n = +$("attempts").value, d = +$("delay").value;
  const u = `${C.cloudUrl}/stores/${encodeURIComponent(scope())}/events/${encodeURIComponent(id)}`;
  let lastError = "";
  for (let i = 1; i <= n; i++) {
    if (signal.aborted) throw abortError();
    out(`Checking event ${id}\nScope: ${scope()}\nAttempt ${i}/${n}`, "warn");
    try {
      const r = await callEvent(u, id, signal);
      if (r.data && ["SUCCESS", "FINISHED", "FAILURE", "FAILED"].includes(r.data.status)) { showEvent(r.data); return; }
    } catch (e) {
      if (signal.aborted || e.name === "AbortError") throw abortError();
      if ((e.status >= 400 && e.status < 500 && e.status !== 429) || e.message.startsWith("API key missing")) throw e;
      if (i === n) throw e;
      lastError = e.message;
      out(`Event check failed on attempt ${i}/${n}:\n${lastError}\nRetrying in ${d} ms.`, "warn");
    }
    await sleep(d, signal);
  }
  out(`Status not final after ${n} checks.\nCorrelation ID: ${id}\nTry again from the Event checker tab.` +
    (lastError ? `\n\nLast check error:\n${lastError}` : ""), "warn");
}
async function startPolling(id, initialDelayMs = 0) {
  const controller = new AbortController();
  S.pollController = controller;
  $("stopPoll").classList.remove("hide");
  try {
    if (initialDelayMs > 0) {
      out(`Request accepted.\nCorrelation ID: ${id}\nWaiting ${initialDelayMs / 1000}s before checking event status.`, "warn");
      await sleep(initialDelayMs, controller.signal);
    }
    await poll(id, controller.signal);
  }
  catch (e) {
    if (e.name !== "AbortError") throw e;
    out(`Polling stopped.\nCorrelation ID: ${id}`, "warn");
  } finally {
    if (S.pollController === controller) S.pollController = null;
    $("stopPoll").classList.add("hide");
  }
}
function remember(id) {
  if (!id || S.evts.includes(id)) return;
  S.evts.unshift(id);
  $("evList").innerHTML = S.evts.map(i => `<button data-id="${esc(i)}">${esc(i)}</button>`).join("");
}

/* ---------- csv ---------- */
function csvCfg() {
  const d = csvMerged();
  return { sep: $("c_delim").value || d.delimiter, cols: +$("c_cols").value || 0, pattern: $("c_pat").value.trim(),
    configurationName: $("c_name").value.trim(),
    ids: (d.idHeaders || []).map(s => String(s).trim().toLowerCase()),
    prices: (d.priceHeaders || []).map(s => String(s).trim().toLowerCase()),
    cur: String(d.currencyHeader || "").trim().toLowerCase(), enc: d.encoding, hasHeader: d.hasHeader,
    idColumn: d.idColumn == null ? null : Number(d.idColumn),
    priceColumns: Array.isArray(d.priceColumns) ? d.priceColumns.map(Number) : [],
    currencyColumn: d.currencyColumn == null ? null : Number(d.currencyColumn) };
}
async function csvRun(file, fname) {
  if (!file) throw Error("Select a CSV file first.");
  const cfg = csvCfg(), sourceBytes = new Uint8Array(await file.arrayBuffer()), d = decodeCSV(sourceBytes.buffer, cfg.enc);
  return Object.assign(checkCSV(d.text, cfg, fname, d.issues), {
    sourceFile: file, sourceBytes, apiFileName: fname, text: d.text, cfg, storeId: scope(), chainId: S.chain.id
  });
}
function itemPayloadErrors(value, requireId = true) {
  if (!Array.isArray(value)) return ["JSON root must be an array of item objects."];
  return value.flatMap((item, index) => {
    if (item === null || typeof item !== "object" || Array.isArray(item))
      return [`Item #${index} must be an object.`];
    return requireId && typeof item.id !== "string" ? [`Item #${index} needs a string "id".`] : [];
  });
}
function jsonItemErrors(value, checks) {
  const errors = itemPayloadErrors(value);
  if (!Array.isArray(value)) return errors;
  value.forEach((item, index) => {
    const object = item !== null && typeof item === "object" && !Array.isArray(item);
    if (checks.name && (!object || typeof item.name !== "string"))
      errors.push(`Item #${index} needs a string "name" field (empty is allowed).`);
    if (checks.price && object && Object.prototype.hasOwnProperty.call(item, "price") && !Number.isFinite(item.price))
      errors.push(`Item #${index} has a non-numeric "price".`);
  });
  return errors;
}
async function jsonRun(file, checks) {
  if (!file) throw Error("Select a JSON file first.");
  const bytes = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch (e) { return { parsed: false, value: null, errors: [`File is not valid UTF-8: ${e.message}`] }; }
  let value;
  try { value = JSON.parse(text); }
  catch (e) { return { parsed: false, value: null, errors: [`Invalid JSON: ${e.message}`] }; }
  return { parsed: true, value, errors: jsonItemErrors(value, checks) };
}
const csvSummary = r => `${r.data} rows · ${r.exp} cols expected · ${r.errors} errors · ${r.warns} warnings`;
const separatorName = value => value === "\t" ? "tab" : JSON.stringify(value);
function csvAdvice(r) {
  const cfg = r.cfg || csvCfg();
  const advice = [];
  let conversion = null;
  if (r.out.some(issue => /UTF-8 BOM detected/i.test(issue.msg))) {
    advice.push("This file has a UTF-8 BOM marker that Vusion may reject. Use the button below to remove the marker without changing the CSV contents.");
  }
  if (r.detectedSep && r.text) {
    const parsed = parseCSV(r.text, r.detectedSep);
    const rows = parsed.rows.filter(row => !row.f.every(value => !value.trim()));
    const counts = [...new Set(rows.map(row => row.f.length))];
    const canConvert = !parsed.issues.length && rows.length > 0 &&
      rows.every(row => !row.multi && row.f.length === r.exp);
    advice.push(`The file uses ${separatorName(r.detectedSep)}, but the checker expects ${separatorName(cfg.sep)}. If the file format is correct, change Studio's separator to ${separatorName(r.detectedSep)}. Otherwise, convert the file to ${separatorName(cfg.sep)}.`);
    if (canConvert) conversion = { rows: parsed.rows, sep: cfg.sep };
    else advice.push(`Automatic conversion is unavailable: the file does not consistently contain the expected ${r.exp} columns or has malformed quoted fields.`);
    if (counts.length > 1) advice.push(`The file has inconsistent row widths (${counts.join(", ")} columns); correct the export before uploading.`);
  }
  const actualRows = r.detectedSep && r.text ? parseCSV(r.text, r.detectedSep).rows : r.rows;
  const dataRows = actualRows.filter(row => !row.f.every(value => !value.trim()));
  const counts = [...new Set(dataRows.map(row => row.f.length))];
  if (!r.detectedSep && counts.length === 1 && counts[0] !== r.exp) {
    advice.push(`The file has ${counts[0]} columns, but the checker expects ${r.exp}. If ${counts[0]} is correct, change Studio's expected column count to ${counts[0]}; otherwise fix the CSV export.`);
  } else if (counts.length > 1 && !r.detectedSep) {
    advice.push(`The file has inconsistent row widths (${counts.join(", ")} columns). Fix the export, or compare the expected column count with Studio.`);
  }
  if (r.out.some(issue => /UTF-16|NUL bytes|Not valid UTF-8|Unsupported encoding/i.test(issue.msg))) {
    advice.push(`The file encoding does not match the configured ${cfg.enc}. Export as ${cfg.enc}, or change Studio's file encoding to match the source file.`);
  }
  if (r.out.some(issue => /does not contain Studio pattern/i.test(issue.msg))) {
    advice.push(`The API filename must contain Studio's pattern "${cfg.pattern}". Change the API filename or update Studio's Pattern setting.`);
  }
  if (!advice.length && !r.errors && !r.warns) {
    advice.push('No CSV format problems were found. If Vusion still reports "Error while reading bo file", compare Studio\'s separator, encoding, header setting, and column count with the configuration shown below.');
  }
  if (!advice.length) advice.push("Review the warnings below. They may not block upload, but can indicate values or file settings Studio handles differently.");
  return { advice, conversion };
}
function downloadConvertedCsv(report, rows, sep) {
  const quote = value => {
    const text = String(value);
    return /["\r\n]/.test(text) || text.includes(sep) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const text = rows.map(row => row.f.map(quote).join(sep)).join("\r\n");
  const blobUrl = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  const base = (report.sourceFile?.name || "upload.csv").replace(/\.csv$/i, "");
  link.href = blobUrl; link.download = `${base}_converted.csv`; link.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 0);
}
function downloadCsvWithoutBom(report) {
  const bytes = report.sourceBytes;
  if (!bytes || bytes[0] !== 0xEF || bytes[1] !== 0xBB || bytes[2] !== 0xBF)
    throw Error("The selected file no longer has a UTF-8 BOM to remove.");
  const blobUrl = URL.createObjectURL(new Blob([bytes.slice(3)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  const base = (report.sourceFile?.name || "upload.csv").replace(/\.csv$/i, "");
  link.href = blobUrl; link.download = `${base}_no_bom.csv`; link.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 0);
}
function csvRender(r) {
  const head = r.rows[0]?.f || [];
  const cfg = r.cfg || csvCfg(), { advice, conversion } = csvAdvice(r);
  const hasUtf8Bom = r.sourceBytes?.[0] === 0xEF && r.sourceBytes?.[1] === 0xBB && r.sourceBytes?.[2] === 0xBF;
  const canSendWithoutBom = hasUtf8Bom && r === S.lastUploadCheck && $("csvFile").files[0] === r.sourceFile;
  $("csvRep").innerHTML = `<div class="metrics"><div><b>${r.data}</b><span>Rows</span></div><div><b class="${r.errors ? "e" : "g"}">${r.errors}</b><span>Errors</span></div><div><b class="${r.warns ? "wn" : "g"}">${r.warns}</b><span>Warnings</span></div><div><b>${head.length}</b><span>Header cols</span></div></div>` +
    `<div class="csv-guidance"><b>Recommended next step</b><ul>${advice.map(item => `<li>${esc(item)}</li>`).join("")}</ul>` +
    `<p class="note">File: ${esc(r.sourceFile?.name || "(unknown)")} · API filename: ${esc(r.apiFileName || "(unknown)")}</p>` +
    `<p class="note">Checker expects: separator ${esc(separatorName(cfg.sep))} · encoding ${esc(cfg.enc)} · header ${cfg.hasHeader !== false ? "yes" : "no"} · ${r.exp} columns · Studio configuration ${esc(cfg.configurationName || "(not set)")} · pattern ${esc(cfg.pattern || "(not set)")}. These settings should match the Back Office configuration in Vusion Studio.</p>` +
    (canSendWithoutBom ? `<button class="ghost" id="csvBomSend">Remove BOM and Send</button><p class="note">Sends a corrected in-memory copy directly; the selected original file is not changed.</p>` : "") +
    (hasUtf8Bom ? `<button class="ghost" id="csvRemoveBom">Download CSV without UTF-8 BOM</button><p class="note">Removes only the three BOM bytes; all other original bytes are preserved. Re-select the downloaded copy before uploading.</p>` : "") +
    (conversion ? `<button class="ghost" id="csvConvert">Download CSV converted to ${esc(separatorName(conversion.sep))}</button><p class="note">Reformats the CSV to the configured separator and removes a BOM if present. The original is unchanged; re-select the downloaded copy, recheck it, and review any remaining findings before uploading.</p>` : "") + `</div>` +
    (r.out.length ? `<div class="scroll"><table><tr><th>Line</th><th>Level</th><th>Problem</th></tr>${r.out.slice(0, 300).map(x => `<tr><td>${x.line || "-"}</td><td class="${x.sev === "error" ? "e" : x.sev === "warn" ? "wn" : "note"}">${x.sev}</td><td>${esc(x.msg)}</td></tr>`).join("")}</table></div>${r.out.length > 300 ? `<p class="note">Showing 300 of ${r.out.length}.</p>` : ""}` : `<p class="g">No problems found.</p>`) +
    `<p class="note">Preview</p><div class="scroll"><table>${r.rows.slice(0, 6).map((x, i) => `<tr>${x.f.map(c => i ? `<td>${esc(c)}</td>` : `<th>${esc(c)}</th>`).join("")}</tr>`).join("")}</table></div>`;
  if (conversion) $("csvConvert").onclick = () => downloadConvertedCsv(r, conversion.rows, conversion.sep);
  if (hasUtf8Bom) $("csvRemoveBom").onclick = () => downloadCsvWithoutBom(r);
  if (canSendWithoutBom) $("csvBomSend").onclick = guard(() => send(false, true));
}
function jsonRender(r) {
  const items = Array.isArray(r.value) ? r.value.length : "—";
  const previewValue = Array.isArray(r.value) ? r.value.slice(0, 5) : r.value;
  const preview = r.parsed ? JSON.stringify(previewValue, null, 2).slice(0, 4000) : "";
  $("csvRep").innerHTML = `<div class="metrics"><div><b>${items}</b><span>Items</span></div><div><b class="${r.errors.length ? "e" : "g"}">${r.errors.length}</b><span>Errors</span></div></div>` +
    (r.errors.length ? `<div class="scroll"><table><tr><th>Problem</th></tr>${r.errors.slice(0, 300).map(e => `<tr><td>${esc(e)}</td></tr>`).join("")}</table></div>${r.errors.length > 300 ? `<p class="note">Showing 300 of ${r.errors.length}.</p>` : ""}` : `<p class="g">Valid JSON item array.</p>`) +
    (preview ? `<p class="note">Preview${Array.isArray(r.value) ? " (first 5 items)" : ""}</p><pre>${esc(preview)}${preview.length >= 4000 ? "\n…" : ""}</pre>` : "");
}

/* ---------- console ---------- */
function url(a, prev) {
  const params = {};
  for (const match of a.p.matchAll(/\{(\w+)\}/g)) {
    const name = match[1];
    if (name !== "storeId") params[name] = $("p_" + name)?.value.trim();
  }
  return Api.buildUrl(a, {
    cloudUrl: C.cloudUrl, vlinkUrl: C.vlinkUrl, storeId: scope(),
    params, query: $("query").value, preview: prev
  });
}
function renderRoute() {
  if (cur) $("route").textContent = `${cur.m} ${url(cur, true)}`;
}
function renderOp(preserveParams = false) {
  const previousParams = {};
  if (preserveParams) {
    $("params").querySelectorAll("input").forEach(input => {
      previousParams[input.id.slice(2)] = input.value;
    });
  }
  cur = API.find(a => a.id === $("op").value) || API[1];
  const chainWarn = !S.store && !cur.chain && cur.p.includes("{storeId}");
  $("scopeNote").textContent = "scope: " + scope();
  $("desc").textContent = cur.d + (chainWarn ? "  ⚠ Chain-wide scope is only documented for POST items; this call may 404." : "");
  $("csvBox").classList.toggle("hide", cur.body !== "csv");
  $("jsonBox").classList.toggle("hide", cur.body !== "json");
  $("jsonConfigOption").classList.toggle("hide", cur.id !== "itemPost");
  $("ex").classList.toggle("hide", cur.id !== "itemPost");
  const vars = [...new Set([...cur.p.matchAll(/\{(\w+)\}/g)].map(m => m[1]))].filter(v => v !== "storeId");
  $("params").innerHTML = vars.map(v => {
    const value = Object.prototype.hasOwnProperty.call(previousParams, v)
      ? previousParams[v]
      : v === "fileName" ? csvMerged().fileName : "";
    return `<div><label>${v === "fileName" ? "API filename" : v === "id" ? (cur.id === "event" ? "Correlation ID" : "Item / label ID") : v}</label><input id="p_${v}" value="${esc(value)}"></div>`;
  }).join("");
  renderRoute();
}
async function fileWithoutUtf8Bom(file) {
  if (!file) throw Error("Select a CSV file first.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] !== 0xEF || bytes[1] !== 0xBB || bytes[2] !== 0xBF)
    throw Error("The selected file does not have a UTF-8 BOM to remove.");
  return new File([bytes.slice(3)], file.name, { type: file.type || "text/csv", lastModified: file.lastModified });
}
async function send(preview, removeBom = false) {
  const a = cur; let body, extra = {};
  if (a.body === "csv") {
    const f = $("csvFile").files[0], fname = apiFileName(f);
    const uploadFile = !preview && removeBom ? await fileWithoutUtf8Bom(f) : f;
    if (!preview) {
      const rep = await csvRun(uploadFile, fname);
      S.lastUploadCheck = rep;
      if (rep.errors) {
        csvRender(rep); tab("csv");
        if (!confirm(`The CSV checker found ${rep.errors} error(s). Vusion may reject affected rows. Send the file anyway?`))
          throw Error("Upload cancelled. Review the CSV checker report before retrying.");
      }
    }
    if ($("p_fileName") && !$("p_fileName").value.trim()) $("p_fileName").value = fname;
    body = uploadFile; extra["Content-Type"] = csvContentType();
    const cn = $("c_name").value.trim(); if (cn) extra.swConfigurationName = cn;
  } else if (a.body === "json") {
    const t = $("json").value.trim(); if (!t) throw Error("Provide the JSON body.");
    let j; try { j = JSON.parse(t); } catch (e) { throw Error("Invalid JSON: " + e.message); }
    if (a.id === "itemPost") {
      if (!Array.isArray(j)) throw Error("Item POST must be a JSON array.");
      const configName = $("jsonConfigName").value.trim();
      const errors = itemPayloadErrors(j, !configName);
      if (errors.length) throw Error(errors[0]);
      if (configName) extra.swConfigurationName = configName;
    }
    body = JSON.stringify(j); extra["Content-Type"] = "application/json";
  }
  const u = url(a, preview);
  if (preview) {
    const previewBody = a.body === "csv"
      ? (body ? `${body.name} (${body.size} B)` : "(no file selected)")
      : body || "—";
    out(`${a.m} ${u}\nHeaders: Ocp-Apim-Subscription-Key: ••••${Object.keys(extra).length ? ", " + JSON.stringify(extra) : ""}\nBody: ${previewBody}`);
    return;
  }
  if (S.safe && !a.ro) throw Error("Safe mode is on - only read-only calls are allowed. Turn it off in the header.");
  if (a.risk && !confirm(`${a.m} ${a.p}\nScope: ${scope()}\n\nThis may change live data or physical labels. Continue?`)) return;
  out(removeBom ? "Removing the UTF-8 BOM in memory and sending the corrected CSV…" : "Sending…", "warn");
  const r = a.id === "event"
    ? await callEvent(u, $("p_id").value.trim())
    : await call(u, a.m, body, extra);
  if (a.watch) {
    if (r.cid) {
      remember(r.cid); $("evId").value = r.cid;
      await startPolling(r.cid, a.body === "json" ? eventPropagationDelayMs : 0);
    }
    else out(`HTTP ${r.status}: accepted but no correlation ID returned. This does NOT confirm success - paste the ID from VManager into the Event checker.`, "warn");
    return;
  }
  if (a.id === "event" && r.data && typeof r.data === "object") return showEvent(r.data);
  if (Array.isArray(r.data?.values)) metrics([["Returned", r.data.values.length], ["Total", r.data.count]]); else $("metrics").innerHTML = "";
  out(`HTTP ${r.status} · ${r.ms} ms\n` + (typeof r.data === "string" ? r.data : JSON.stringify(r.data, null, 2)), "ok");
}
const guard = fn => async (...a) => {
  const buttons = [...document.querySelectorAll("button")].filter(b => !b.closest("#tabs") && b.id !== "stopPoll");
  const controls = ["chain", "store", "op", "safe"].map($);
  const buttonStates = buttons.map(b => b.disabled), controlStates = controls.map(c => c.disabled);
  buttons.forEach(b => b.disabled = true); controls.forEach(c => c.disabled = true);
  try { await fn(...a); } catch (e) { console.error(e); out(e.message, "bad"); }
  finally {
    buttons.forEach((b, i) => b.disabled = buttonStates[i]);
    controls.forEach((c, i) => c.disabled = controlStates[i]);
    renderLabels();
  }
};

/* ---------- labels ---------- */
const idOf = l => String(l?.labelId ?? l?.id ?? "");
const itemOf = l => l?.matching?.items?.[0] ?? null;
const stOf = l => String(l?.connectivity?.status || "UNKNOWN").toUpperCase();
const batOf = l => { const b = l?.hardware?.battery; return b !== "" && b != null && Number.isFinite(Number(b)) ? Number(b) : null; };
function labelMatchesSearch(l, query) {
  const q = query.trim().toLowerCase();
  return !q || [idOf(l), itemOf(l)?.name, itemOf(l)?.itemId, l?.matching?.scenario?.name, l?.hardware?.typeName]
    .some(v => String(v ?? "").toLowerCase().includes(q));
}
async function loadLabels(page) {
  const size = +$("lsize").value, all = $("lall").checked; let p = all ? 1 : page || 1, vals = [], count = 0;
  S.L.loading = true;
  $("lstat").textContent = `${scope()} · loading labels…`;
  renderLabels();
  try {
    do {
      const u = new URL(`${C.vlinkUrl}/stores/${encodeURIComponent(scope())}/labels`);
      u.searchParams.set("page", p); u.searchParams.set("pageSize", size);
      const r = await call(u.href, "GET");
      if (!Array.isArray(r.data?.values)) throw Error("Response has no values array (see Request log).");
      vals.push(...r.data.values); count = Number(r.data.count) || vals.length; p++;
      $("lstat").textContent = `loading ${vals.length}/${count}…`;
      if (!r.data.values.length) break;
    } while (all && vals.length < count && p < 400);
    Object.assign(S.L, { v: vals, count, page: all ? 1 : page || 1 });
    const bats = vals.map(batOf).filter(x => x !== null), mx = bats.length ? Math.ceil(Math.max(...bats)) : 100;
    $("lbat").max = mx; $("lbat").value = mx; $("lbv").textContent = mx;
    const st = [...new Set(vals.map(stOf))].sort();
    $("lst").innerHTML = `<option value="">All</option>` + st.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
    $("lstat").textContent = `${scope()} · page ${S.L.page}`;
    out(`Loaded ${vals.length} labels (${count} reported).`, "ok");
  } finally {
    S.L.loading = false;
    renderLabels();
  }
}
function resetLabelSearch() {
  clearTimeout(S.L.searchTimer);
  S.L.searchTimer = null;
  S.L.searchSeq++;
  S.L.remote = null; S.L.remoteQuery = ""; S.L.remoteCount = 0;
  S.L.remotePage = 1; S.L.remotePending = false;
}
function labelSearchExpression(value) {
  const q = value.trim(), escaped = q.replace(/([+\-=&|><!(){}\[\]^"~*?:\\])/g, "\\$1");
  const labelId = q.toUpperCase().replace(/([+\-=&|><!(){}\[\]^"~*?:\\])/g, "\\$1").replace(/\//g, "\\/");
  const phrase = q.replace(/([\\"]|[*?])/g, "\\$1");
  const safeEscaped = escaped.replace(/\//g, "\\/"), safePhrase = phrase.replace(/\//g, "\\/");
  const safeExact = /\s/.test(q) ? `"${safePhrase}"` : safeEscaped;
  const labelExact = /\s/.test(q)
    ? `"${q.toUpperCase().replace(/([\\"]|[*?])/g, "\\$1").replace(/\//g, "\\/")}"`
    : labelId;
  const namePrefix = /\s/.test(q) ? `"${safePhrase}*"` : `${safeEscaped}*`;
  return [
    `labelId:${labelExact}`,
    `matching.item.itemId:${safeExact}`,
    `matching.item.name:${namePrefix}`,
    `matching.scenario.name:${safeExact}`,
    `hardware.typeName:${safeExact}`
  ].join(" OR ");
}
async function searchLabels(query, page, seq) {
  const size = Math.min(Math.max(+$("lsize").value || 100, 10), 300);
  const u = new URL(`${C.vlinkUrl}/stores/${encodeURIComponent(scope())}/labels`);
  u.searchParams.set("search", labelSearchExpression(query));
  u.searchParams.set("page", page);
  u.searchParams.set("pageSize", size);
  S.L.remotePending = true;
  $("lstat").textContent = `${scope()} · searching API…`;
  renderLabels();
  try {
    const r = await call(u.href, "GET");
    if (seq !== S.L.searchSeq || $("lq").value.trim() !== query) return;
    if (!Array.isArray(r.data?.values)) throw Error("Search response has no values array (see Request log).");
    S.L.remote = r.data.values; S.L.remoteQuery = query;
    S.L.remoteCount = Number(r.data.count) || 0; S.L.remotePage = page;
    S.L.remotePageSize = Number(r.data.pageSize || r.data.query?.pageSize) || size;
    $("lstat").textContent = `${scope()} · ${S.L.remoteCount} API matches · page ${page}`;
  } catch (e) {
    if (seq === S.L.searchSeq && $("lq").value.trim() === query) {
      $("lstat").textContent = `${scope()} · API search failed`;
      out(e.message, "bad");
    }
  } finally {
    if (seq === S.L.searchSeq) {
      S.L.remotePending = false;
      renderLabels();
    }
  }
}
function renderLabels() {
  const q = $("lq").value.trim().toLowerCase(), st = $("lst").value, mb = +$("lbat").value, unl = $("lunl").checked;
  const filter = A => A.filter(l => {
    const i = itemOf(l), b = batOf(l);
    return (!st || stOf(l) === st) && (!unl || !i) && (b === null || b <= mb) && labelMatchesSearch(l, q);
  });
  const hasRemote = !!q && S.L.remoteQuery.toLowerCase() === q && Array.isArray(S.L.remote);
  const remoteMatches = hasRemote ? filter(S.L.remote) : [];
  const localMatches = filter(S.L.v), merged = new Map();
  for (const l of [...localMatches, ...remoteMatches]) merged.set(idOf(l) || JSON.stringify(l), l);
  const vis = [...merged.values()], A = hasRemote ? S.L.remote : S.L.v;
  const n = s => A.filter(l => stOf(l) === s).length;
  const stats = hasRemote
    ? [["API matches", S.L.remoteCount], ["API page", A.length], ["Online", n("ONLINE")], ["Offline", n("OFFLINE")], ["Unlinked", A.filter(l => !itemOf(l)).length], ["Showing", vis.length]]
    : [["Total in scope", S.L.count], ["Loaded", S.L.v.length], ["Online", n("ONLINE")], ["Offline", n("OFFLINE")], ["Unlinked", A.filter(l => !itemOf(l)).length], ["Showing", vis.length]];
  $("lstats").innerHTML = stats
    .map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join("");
  $("lgrid").innerHTML = S.L.loading
    ? Array.from({ length: 6 }, () => `<article class="lc lc-skeleton" aria-hidden="true"><i></i><i></i><i></i></article>`).join("")
    : vis.slice(0, 300).map(l => { const i = itemOf(l), status = esc(stOf(l)); return `<article class="lc"><span class="st ${status}">${status}</span><div class="id">${esc(idOf(l))}</div>
    <div class="p">${esc(i?.name || "Not linked to an item")}</div><div class="d"><span>SKU <b>${esc(i?.itemId ?? "—")}</b></span><span>Price <b>${esc(i?.price ?? "—")}</b></span>
    <span>Battery <b>${esc(l?.hardware?.battery ?? "—")}</b></span><span>Signal <b>${esc(l?.connectivity?.signalQuality ?? "—")}</b></span></div>
    <details><summary class="note">JSON</summary><pre>${esc(JSON.stringify(l, null, 2))}</pre></details></article>`; }).join("") +
    (!S.L.loading && vis.length > 300 ? `<p class="note">Showing first 300 of ${vis.length}. Narrow the filters.</p>` : "");
  $("lpv").disabled = q && !hasRemote || (hasRemote ? S.L.remotePage <= 1 : S.L.page <= 1 || $("lall").checked);
  $("lnx").disabled = q && !hasRemote || (hasRemote
    ? S.L.remotePage * S.L.remotePageSize >= S.L.remoteCount
    : S.L.page * +$("lsize").value >= S.L.count || $("lall").checked);
}

/* ---------- wiring ---------- */
function init() {
  const methods = ["POST", "GET", "DELETE"];
  $("op").innerHTML = methods.map(m =>
    `<optgroup label="${m}">${API.filter(a => a.m === m).map(a => `<option value="${a.id}">${a.g} · ${a.p}</option>`).join("")}</optgroup>`
  ).join("");
  $("op").value = "filePost";
  $("attempts").value = C.defaults.pollAttempts; $("delay").value = C.defaults.pollDelayMs; $("lsize").value = C.defaults.pageSize;
  const rng = (i, o) => { const f = () => $(o).textContent = $(i).value; $(i).oninput = f; f(); };
  rng("attempts", "av"); rng("delay", "dv"); rng("lsize", "lsv");
  $("lbat").oninput = () => { $("lbv").textContent = $("lbat").value; renderLabels(); };
  fillScope();
  $("chain").onchange = () => pickChain(+$("chain").value);
  $("store").onchange = () => {
    stopPolling(); setSafeMode(true);
    S.store = $("store").value === "" ? null : S.chain.stores[+$("store").value];
    renderOp(true);
  };
  $("safe").onchange = () => S.safe = $("safe").checked;
  S.safe = $("safe").checked;
  $("op").onchange = renderOp; $("query").oninput = renderRoute; $("params").oninput = renderRoute;
  document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => tab(b.dataset.t));
  $("send").onclick = guard(() => send(false)); $("prev").onclick = guard(() => send(true));
  $("fmt").onclick = () => { try { $("json").value = JSON.stringify(JSON.parse($("json").value), null, 2); $("jsonState").textContent = "Valid JSON"; } catch (e) { $("jsonState").textContent = e.message; } };
  $("ex").onclick = () => $("json").value = JSON.stringify([{ id: "0049000023053", name: "Cola bottle 33cl", price: 5.55, currency: "₾" }], null, 2);
  $("csvFile").onchange = guard(async () => {
    const f = $("csvFile").files[0];
    if (!f) { $("csvSum").textContent = "No file selected."; return; }
    const r = await csvRun(f, apiFileName(f));
    S.lastUploadCheck = r; $("csvSum").textContent = csvSummary(r);
  });
  const setCheckerFormat = () => {
    const json = $("checkFormat").value === "json";
    $("csvOptions").classList.toggle("hide", json);
    $("jsonOptions").classList.toggle("hide", !json);
    $("csvFile2").accept = json ? ".json,application/json" : ".csv,text/csv";
    $("csvFile2").value = "";
    $("csvGo").textContent = json ? "Check JSON" : "Check CSV";
    $("csvRep").innerHTML = "";
  };
  $("checkFormat").onchange = setCheckerFormat;
  setCheckerFormat();
  $("csvGo").onclick = guard(async () => {
    const f = $("csvFile2").files[0];
    if (!f) {
      $("csvRep").innerHTML = `<p class="note">Select a ${$("checkFormat").value.toUpperCase()} file to check.</p>`;
      return;
    }
    if ($("checkFormat").value === "json") {
      const checks = { name: $("jsonCheckName").checked, price: $("jsonCheckPrice").checked };
      jsonRender(await jsonRun(f, checks)); return;
    }
    const report = await csvRun(f, apiFileName(f));
    csvRender(report);
  });
  $("csvDiag").onclick = () => {
    if (!S.lastUploadCheck) return;
    csvRender(S.lastUploadCheck); tab("csv");
  };
  $("evGo").onclick = guard(async () => { const id = $("evId").value.trim(); if (!id) throw Error("Enter a correlation ID."); remember(id); await startPolling(id); });
  $("evList").onclick = e => { if (e.target.dataset.id) { $("evId").value = e.target.dataset.id; $("evGo").click(); } };
  $("stopPoll").onclick = stopPolling;
  $("copyResult").onclick = async () => {
    try { await navigator.clipboard.writeText(S.resultText); $("copyResultState").textContent = "Copied full result."; }
    catch (e) { $("copyResultState").textContent = `Copy failed: ${e.message}`; }
  };
  $("lgo").onclick = guard(() => loadLabels(1));
  const labelPage = dir => {
    const q = $("lq").value.trim();
    const remote = q && S.L.remoteQuery.toLowerCase() === q.toLowerCase();
    const page = (remote ? S.L.remotePage : S.L.page) + dir;
    return remote ? searchLabels(q, page, S.L.searchSeq) : loadLabels(page);
  };
  $("lpv").onclick = guard(() => labelPage(-1));
  $("lnx").onclick = guard(() => labelPage(1));
  $("lq").oninput = () => {
    resetLabelSearch();
    const q = $("lq").value.trim();
    renderLabels();
    if (!q) { $("lstat").textContent = `${scope()} · page ${S.L.page}`; return; }
    const seq = S.L.searchSeq;
    const loadedMatch = S.L.v.some(l => labelMatchesSearch(l, q));
    $("lstat").textContent = `${scope()} · ${loadedMatch ? "loaded matches shown; " : ""}API search in 2s…`;
    S.L.searchTimer = setTimeout(() => searchLabels(q, 1, seq), 2000);
  };
  ["lst", "lunl"].forEach(i => $(i).oninput = renderLabels);
  $("logCopy").onclick = () => navigator.clipboard.writeText(JSON.stringify(S.log.map(({ body, ...r }) => r), null, 2));
  $("logClr").onclick = () => { S.log = []; renderLog(); };
}
init();
})();