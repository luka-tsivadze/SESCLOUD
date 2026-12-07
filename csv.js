function parseCSV(s, sep) {
  s = s.replace(/^\uFEFF/, "");
  const rows = [], issues = [];
  let f = [], v = "", q = false, after = false, line = 1, start = 1, multi = false;
  const end = () => { f.push(v); rows.push({ line: start, f, multi }); f = []; v = ""; multi = false; after = false; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { v += '"'; i++; } else { q = false; after = true; } }
      else if (c === "\n") { line++; multi = true; v += " "; }
      else if (c !== "\r") v += c;
      continue;
    }
    if (c === sep) { f.push(v); v = ""; after = false; continue; }
    if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; end(); line++; start = line; continue; }
    if (c === '"' && v === "" && !after) { q = true; continue; }
    if (after && (c === " " || c === "\t")) continue;
    if (after) issues.push({ line, msg: "Text after closing quote" });
    else if (c === '"') issues.push({ line, msg: "Stray quote in unquoted field" });
    v += c;
  }
  if (q) issues.push({ line: start, msg: "Unclosed quote" });
  if (v !== "" || f.length) end();
  return { rows, issues };
}

function decodeCSV(buf, enc) {
  const b = new Uint8Array(buf), iss = [], label = (enc || "UTF-8").toLowerCase().replace("_", "-");
  const add = (line, sev, msg) => iss.push({ line, sev, msg });
  const lineAt = (t, i) => t.slice(0, i).split("\n").length;
  const utf16Bom = (b[0] === 0xFF && b[1] === 0xFE) || (b[0] === 0xFE && b[1] === 0xFF);
  if (utf16Bom) {
    if (!label.startsWith("utf-16"))
      add(0, "error", `File is UTF-16 (BOM ${b[0].toString(16).toUpperCase()} ${b[1].toString(16).toUpperCase()}), Studio config expects ${enc}`);
    const endian = b[0] === 0xFE ? "utf-16be" : "utf-16le";
    return { text: new TextDecoder(endian).decode(b), issues: iss };
  }
  if (b.subarray(0, 400).includes(0))
    add(0, "error", "File contains NUL bytes - probably UTF-16 without BOM, not " + enc);
  let text;
  if (label === "utf-8" || label === "utf8") {
    if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF)
      add(1, "error", "UTF-8 BOM detected (EF BB BF). Vusion Studio may fail to read this file; remove the BOM and retry.");
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(b); }
    catch {
      text = new TextDecoder("utf-8").decode(b);
      const ln = lineAt(text, Math.max(text.indexOf("\uFFFD"), 0));
      add(ln, "error", `Not valid UTF-8 (first bad byte near line ${ln}). Studio config is ${enc}; the file is probably ANSI / windows-125x - re-save it as UTF-8.`);
    }
    const m = text.search(/[ÃÂ][\u0080-\u00BF]|Ð[\u0080-\u00BF]|á[\u0080-\u009F\u0192]|\uFFFD/);
    if (m >= 0 && !iss.some(x => x.sev === "error" && x.msg.startsWith("Not valid")))
      add(lineAt(text, m), "warn", "Garbled characters (looks like UTF-8 text that was decoded as ANSI and saved again) - check the export encoding.");
  } else {
    try { text = new TextDecoder(label).decode(b); } catch { text = new TextDecoder("utf-8").decode(b); add(0, "error", `Unsupported encoding "${enc}" in service.js`); }
  }
  return { text, issues: iss };
}

function checkCSV(text, cfg, fname, pre = []) {
  const { rows, issues } = parseCSV(text, cfg.sep);
  const out = [...pre, ...issues.map(i => ({
    line: i.line,
    sev: i.msg === "Stray quote in unquoted field" ? "warn" : "error",
    msg: i.msg
  }))];
  const add = (line, sev, msg) => out.push({ line, sev, msg });
  if (!rows.length) { add(0, "error", "File is empty"); return { out, rows, errors: out.filter(x => x.sev === "error").length, warns: 0, exp: 0, data: 0, detectedSep: null }; }
  const hdr = cfg.hasHeader !== false;
  const head = hdr ? rows[0].f.map(s => s.trim().toLowerCase()) : [];
  const exp = cfg.cols || (hdr ? head.length : rows[0].f.length);
  const first = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0];
  const best = [";", ",", "\t", "|"].map(d => [d, first.split(d).length - 1]).sort((a, b) => b[1] - a[1])[0];
  const detectedSep = best[1] && best[0] !== cfg.sep && first.split(cfg.sep).length - 1 < best[1] ? best[0] : null;
  if (detectedSep)
    add(1, "warn", `File appears to use ${detectedSep === "\t" ? "tab" : JSON.stringify(detectedSep)} as its separator, but the configured separator is ${cfg.sep === "\t" ? "tab" : JSON.stringify(cfg.sep)}.`);
  if (hdr && head.length !== exp) add(1, "error", `Header has ${head.length} columns, expected ${exp}`);
  const columnIndex = index => Number.isInteger(index) && index >= 0 && index < exp ? index : -1;
  const idI = hdr ? head.findIndex(h => cfg.ids.includes(h)) : columnIndex(cfg.idColumn);
  const prI = hdr
    ? head.flatMap((h, i) => cfg.prices.includes(h) ? [i] : [])
    : [...new Set((cfg.priceColumns || []).map(columnIndex).filter(i => i >= 0))];
  const cuI = hdr ? head.indexOf(cfg.cur) : columnIndex(cfg.currencyColumn);
  if (hdr && idI < 0) add(1, "warn", "No id / FINA Code header - duplicate check skipped");
  if (hdr && cuI < 0) add(1, "warn", "No currency column");
  if (!hdr) {
    if (cfg.idColumn == null) add(1, "warn", "No id column configured - duplicate check skipped");
    else if (idI < 0) add(1, "error", `Configured id column ${cfg.idColumn} is outside the file`);
    if (!(cfg.priceColumns || []).length) add(1, "warn", "No price columns configured - price checks skipped");
    else if (prI.length !== new Set(cfg.priceColumns).size) add(1, "error", "A configured price column is outside the file");
    if (cfg.currencyColumn == null) add(1, "warn", "No currency column configured");
    else if (cuI < 0) add(1, "error", `Configured currency column ${cfg.currencyColumn} is outside the file`);
  }
  const seen = new Map();
  for (const r of rows.slice(hdr ? 1 : 0)) {
    if (r.f.every(v => !v.trim())) { add(r.line, "warn", "Empty line"); continue; }
    if (r.f.length !== exp) { add(r.line, "error", `${r.f.length} columns, expected ${exp}`); continue; }
    if (r.multi) add(r.line, "error", "Line break inside quoted field (Vusion splits these into records)");
    if (idI >= 0) {
      const id = r.f[idI].trim();
      if (!id) add(r.line, "error", "Empty id");
      else if (seen.has(id)) add(r.line, "error", `Duplicate id ${id} (first on line ${seen.get(id)})`);
      else seen.set(id, r.line);
    }
    for (const i of prI) {
      const v = r.f[i].trim();
      const column = hdr ? head[i] : `column ${i + 1}`;
      if (v && !/^[-+]?\d+(?:[.,]\d+)?$/.test(v)) add(r.line, "error", `Bad number in ${column}: ${v}`);
      else if (v.includes(",")) add(r.line, "warn", `Comma decimal in ${column}: ${v}`);
    }
    if (cuI >= 0) {
      const c = r.f[cuI].trim();
      if (c && !/^[A-Z]{3}$/.test(c)) add(r.line, "warn", `Currency is not a 3-letter code: ${c}`);
    }
  }
  if (cfg.pattern && !fname.includes(cfg.pattern))
    add(0, "error", `API filename "${fname}" does not contain Studio pattern "${cfg.pattern}"`);
  return { out, rows, exp, data: rows.length - (hdr ? 1 : 0), errors: out.filter(x => x.sev === "error").length, warns: out.filter(x => x.sev === "warn").length, detectedSep };
}
if (typeof module !== "undefined") module.exports = { parseCSV, checkCSV, decodeCSV };