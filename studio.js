import { Canvas, Circle, FabricImage, Line, Path, Rect, Textbox } from "fabric";
import JsBarcode from "jsbarcode";
import QRCode from "qrcode";

(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const C = VUSION_SERVICE, Api = window.VUSION_API;
  const state = {
    canvas: null, models: [], model: null, lastExport: "", exporting: false,
    nextObjectId: 1, zoom: 100, resizeObserver: null, chain: null, store: null,
    storeSequence: 0, labelSearchSequence: 0, labelSearchTimer: null,
    labelResults: [], selectedLabelIds: []
  };
  const status = (message, kind = "") => {
    $("studioStatus").textContent = message;
    $("studioStatus").className = `note ${kind}`;
  };
  const publishStatus = (message, kind = "") => {
    $("publishResult").textContent = message;
    $("publishResult").className = `studio-result ${kind}`;
  };

  async function loadModels() {
    const response = await fetch("studio-models.json", { cache: "no-store" });
    if (!response.ok) throw Error(`Could not load studio-models.json (HTTP ${response.status}).`);
    const config = await response.json();
    if (!Array.isArray(config.models) || !config.models.length) throw Error("The model catalog contains no models.");
    state.models = config.models.map(model => {
      if (!model.id || !model.name || !Number.isInteger(model.width) || model.width < 1 ||
          !Number.isInteger(model.height) || model.height < 1 ||
          (model.palette !== undefined && (!Array.isArray(model.palette) ||
            model.palette.some(color => !/^#[0-9a-f]{6}$/i.test(color))))) {
        throw Error(`Invalid model configuration: ${model.id || model.name || "unnamed model"}.`);
      }
      const description = `${model.name} ${model.id}`;
      const fullColor = model.fullColor === true || /\bfull(?:[\s_-]?colou?r)?\b/i.test(description);
      const palette = fullColor ? [] : [...(model.palette || [])];
      const modelColors = description.match(/[BWRGY]{2,}/i)?.[0].toUpperCase() || "";
      const colorValues = {
        B: "#000000",
        W: "#FFFFFF",
        R: "#FF0000",
        Y: "#FFFF00",
        G: "#00FF00"
      };
      for (const code of modelColors) {
        if (!palette.includes(colorValues[code])) palette.push(colorValues[code]);
      }
      if (!fullColor && /\bblue\b/i.test(description) && !palette.includes("#0000FF")) {
        palette.push("#0000FF");
      }
      if (!fullColor && !palette.length) {
        throw Error(`Model ${model.id} needs a palette or a supported color code in its name.`);
      }
      return { ...model, fullColor, palette };
    });
    $("modelSelect").innerHTML = state.models.map((model, index) =>
      `<option value="${index}">${escapeHtml(model.name)}</option>`).join("");
    state.model = state.models[0];
    createCanvas();
    updateModel();
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
  }

  function decodeKey(value, encoded) {
    if (value) return value;
    if (!encoded) return "";
    try { return atob(encoded); } catch { return ""; }
  }

  function apiKeysFor(url, chain = state.chain) {
    if (!chain) return [];
    const keys = chain.apiKeys || {};
    const pro = decodeKey(keys.pro || chain.proApiKey || chain.apiKey, chain.proApiKeyB64 || chain.apiKeyB64);
    const vusion = decodeKey(keys.vusion || chain.vusionApiKey || chain.cloudApiKey, chain.vusionApiKeyB64);
    const ordered = url.startsWith(C.vlinkUrl) ? [pro, vusion] : [vusion, pro];
    return [...new Set(ordered.filter(Boolean))];
  }

  function updateKeyStatus() {
    const hasKey = apiKeysFor(C.vlinkUrl).length > 0;
    $("keyState").textContent = hasKey ? "API key configured" : "No API key";
    $("keyState").className = `pill ${hasKey ? "ok" : "bad"}`;
    $("labelSearch").disabled = !state.store || !hasKey;
    $("sendDesign").disabled = !state.store || !hasKey || !state.selectedLabelIds.length;
  }

  function updatePublishScope() {
    $("publishScope").textContent = state.store
      ? `${state.chain.name} · ${state.store.name} · ${state.store.id}`
      : state.chain
        ? `${state.chain.name} · Select a store to continue`
        : "Choose a retail chain and store above.";
    updateKeyStatus();
  }

  function renderStoreOptions(selectedId = "") {
    const stores = state.chain?.stores || [];
    $("store").innerHTML = `<option value="">Choose a store</option>` +
      stores.map(store => `<option value="${escapeHtml(store.id)}">${escapeHtml(store.name)} · ${escapeHtml(store.id)}</option>`).join("");
    const selected = stores.find(store => store.id === selectedId);
    $("store").value = selected ? selected.id : "";
    state.store = selected || null;
    $("store").disabled = stores.length === 0;
    updatePublishScope();
  }

  async function loadChainStores() {
    const chain = state.chain, sequence = ++state.storeSequence;
    if (!chain) return;
    clearTimeout(state.labelSearchTimer);
    state.labelSearchSequence++;
    state.store = null;
    state.selectedLabelIds = [];
    state.labelResults = [];
    renderSelectedLabels();
    $("labelSearch").value = "";
    $("labelSuggestions").classList.add("hide");
    $("storeLoadStatus").textContent = `Loading stores for ${chain.id}…`;
    $("storeLoadStatus").className = "note";
    $("store").disabled = true;
    $("store").innerHTML = `<option value="">Loading stores…</option>`;
    updatePublishScope();
    try {
      const stores = await Api.discoverStores({
        retailChainId: chain.id,
        requestPage: body => Api.request({
          url: `${C.vlinkUrl}/stores/search`,
          method: "POST",
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
          apiKeys: apiKeysFor(C.vlinkUrl, chain),
          log: []
        })
      });
      if (sequence !== state.storeSequence) return;
      if (stores.length) chain.stores = stores;
      renderStoreOptions();
      $("storeLoadStatus").textContent = stores.length
        ? `${stores.length} store(s) loaded`
        : chain.stores.length
          ? `No stores returned; using ${chain.stores.length} configured store(s).`
          : `No stores found for ${chain.id}.`;
      $("storeLoadStatus").className = stores.length ? "note g" : "note wn";
    } catch (error) {
      if (sequence !== state.storeSequence) return;
      renderStoreOptions();
      const hasFallback = (chain.stores || []).length > 0;
      $("storeLoadStatus").textContent = `Store lookup failed; ${hasFallback ? `using ${chain.stores.length} configured store(s)` : "no stores are available"}. ${String(error.message).replace(/\s+/g, " ").slice(0, 180)}`;
      $("storeLoadStatus").className = hasFallback ? "note wn" : "note e";
    } finally {
      if (sequence === state.storeSequence) $("store").disabled = !(chain.stores || []).length;
    }
  }

  async function initializeScope() {
    if (!C?.chains?.length || !Api) throw Error("Vusion service configuration is unavailable.");
    $("chain").innerHTML = C.chains.map((chain, index) =>
      `<option value="${index}">${escapeHtml(chain.name)} · ${escapeHtml(chain.id)}</option>`).join("");
    const url = new URL(window.location.href);
    const requestedChain = url.searchParams.get("chainId");
    const chainIndex = Math.max(0, C.chains.findIndex(chain => chain.id === requestedChain));
    state.chain = C.chains[chainIndex];
    $("chain").value = String(chainIndex);
    updatePublishScope();
    await loadChainStores();
  }

  function setStore(storeId) {
    clearTimeout(state.labelSearchTimer);
    state.labelSearchSequence++;
    state.store = state.chain?.stores?.find(store => store.id === storeId) || null;
    state.selectedLabelIds = [];
    state.labelResults = [];
    $("labelSearch").value = "";
    $("labelSearchStatus").textContent = "";
    $("labelSuggestions").classList.add("hide");
    renderSelectedLabels();
    updatePublishScope();
  }

  function labelIdOf(label) {
    return String(label?.labelId ?? label?.id ?? "").trim();
  }

  function labelSearchExpression(value) {
    const token = value.trim().toUpperCase()
      .replace(/([+\-=&|><!(){}\[\]^"~*?:\\])/g, "\\$1")
      .replace(/\//g, "\\/");
    return `labelId:${token}*`;
  }

  function responseLabels(data) {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.values)) return data.values;
    if (Array.isArray(data?.items)) return data.items;
    throw Error("Label search response has no values array.");
  }

  function renderLabelSuggestions() {
    const list = $("labelSuggestions");
    const query = $("labelSearch").value.trim().toUpperCase();
    const matches = state.labelResults.filter(label => {
      const id = labelIdOf(label);
      return id && id.toUpperCase().startsWith(query) && !state.selectedLabelIds.includes(id);
    });
    if (!matches.length) {
      list.innerHTML = "";
      list.classList.add("hide");
      return;
    }
    list.innerHTML = matches.map(label => {
      const id = labelIdOf(label);
      const model = label.hardware?.typeName || label.hardware?.typeId || label.connectivity?.status || "";
      return `<button type="button" role="option" data-label-id="${escapeHtml(id)}">
        <b>${escapeHtml(id)}</b><small>${escapeHtml(model)}</small>
      </button>`;
    }).join("");
    list.classList.remove("hide");
  }

  function renderSelectedLabels() {
    $("selectedLabels").innerHTML = state.selectedLabelIds.map(id =>
      `<span class="studio-label-chip">${escapeHtml(id)}<button type="button" data-remove-label="${escapeHtml(id)}" aria-label="Remove label ${escapeHtml(id)}">×</button></span>`
    ).join("");
    updateKeyStatus();
  }

  async function searchLabels(query, sequence) {
    if (!state.store || !state.chain) return;
    const url = new URL(`${C.vlinkUrl}/stores/${encodeURIComponent(state.store.id)}/labels`);
    url.searchParams.set("page", "1");
    url.searchParams.set("pageSize", "50");
    url.searchParams.set("search", labelSearchExpression(query));
    $("labelSearchStatus").textContent = "Searching labels…";
    try {
      const response = await Api.request({
        url: url.href,
        method: "GET",
        apiKeys: apiKeysFor(url.href),
        log: []
      });
      if (sequence !== state.labelSearchSequence) return;
      state.labelResults = responseLabels(response.data)
        .filter(label => labelIdOf(label).toUpperCase().startsWith(query.toUpperCase()));
      renderLabelSuggestions();
      $("labelSearchStatus").textContent = state.labelResults.length
        ? `${state.labelResults.length} matching label(s)`
        : "No matching labels found.";
    } catch (error) {
      if (sequence !== state.labelSearchSequence) return;
      state.labelResults = [];
      renderLabelSuggestions();
      $("labelSearchStatus").textContent = `Label search failed: ${error.message}`;
      $("labelSearchStatus").className = "note e studio-search-status";
    }
  }

  function scheduleLabelSearch() {
    clearTimeout(state.labelSearchTimer);
    const query = $("labelSearch").value.trim();
    const sequence = ++state.labelSearchSequence;
    $("labelSearchStatus").className = "note studio-search-status";
    if (!query) {
      state.labelResults = [];
      $("labelSearchStatus").textContent = "";
      renderLabelSuggestions();
      return;
    }
    if (!state.store) {
      $("labelSearchStatus").textContent = "Choose a store first.";
      return;
    }
    state.labelSearchTimer = setTimeout(() => searchLabels(query, sequence), 250);
  }

  function selectLabel(id) {
    if (!id || state.selectedLabelIds.includes(id)) return;
    if (state.selectedLabelIds.length >= 5000) {
      $("labelSearchStatus").textContent = "The API limit is 5,000 images per request.";
      return;
    }
    state.selectedLabelIds.push(id);
    $("labelSearch").value = "";
    $("labelSearchStatus").textContent = "";
    state.labelResults = [];
    renderLabelSuggestions();
    renderSelectedLabels();
  }

  function createCanvas() {
    state.canvas = new Canvas("designCanvas", {
      width: state.model.width,
      height: state.model.height,
      backgroundColor: "#FFFFFF",
      preserveObjectStacking: true,
      selection: true
    });
    state.canvas.on("selection:created", () => { updateObjectControls(); renderLayers(); });
    state.canvas.on("selection:updated", () => { updateObjectControls(); renderLayers(); });
    state.canvas.on("selection:cleared", () => { updateObjectControls(); renderLayers(); });
    state.canvas.on("object:modified", () => { state.lastExport = ""; renderLayers(); });
    state.canvas.on("object:added", () => { state.lastExport = ""; renderLayers(); });
    state.canvas.on("object:removed", () => { state.lastExport = ""; renderLayers(); });
    state.canvas.on("object:moving", event => constrainObject(event.target));
    state.canvas.on("object:scaling", event => constrainObject(event.target));
    state.canvas.on("object:rotating", event => constrainObject(event.target));
    state.canvas.on("object:modified", event => constrainObject(event.target));
    window.addEventListener("resize", fitCanvas);
    state.resizeObserver = new ResizeObserver(fitCanvas);
    state.resizeObserver.observe($("studioCanvasWrap"));
    fitCanvas();
  }

  function updateModel() {
    const index = Number($("modelSelect").value);
    const model = state.models[index];
    if (!model) return;
    if (state.model && state.canvas && state.canvas.getObjects().length &&
        (state.model.width !== model.width || state.model.height !== model.height)) {
      if (!confirm("Changing model size will clear the current design. Continue?")) {
        $("modelSelect").value = String(state.models.indexOf(state.model));
        return;
      }
      state.canvas.clear();
    }
    state.model = model;
    if (state.canvas) {
      state.canvas.setDimensions({ width: model.width, height: model.height });
      state.canvas.backgroundColor = "#FFFFFF";
      state.canvas.requestRenderAll();
      fitCanvas();
    }
    $("canvasDimensions").textContent = `${model.width} × ${model.height} px`;
    $("exportSize").textContent = `PNG output: ${model.width} × ${model.height} px`;
    $("modelInfo").textContent = model.fullColor
      ? "Export palette: Full RGB"
      : `Export palette: ${model.palette.join(" · ")}`;
    $("exportPaletteNote").textContent = model.fullColor
      ? "Full-color model: original RGB colors are preserved in the exported image."
      : "Full-color choices are converted to the model's available palette before sending.";
    $("exportPreview").removeAttribute("src");
    state.lastExport = "";
    $("canvasZoom").value = "100";
    state.zoom = 100;
    status(`${model.name} canvas ready.`);
  }

  function fitCanvas() {
    if (!state.canvas || !state.model) return;
    const container = state.canvas.wrapperEl;
    const stage = $("studioCanvasWrap");
    if (!container || !stage) return;
    const availableWidth = Math.max(100, stage.clientWidth - 50);
    const availableHeight = Math.max(100, stage.clientHeight - 50);
    const fitScale = Math.min(availableWidth / state.model.width, availableHeight / state.model.height);
    const scale = fitScale * state.zoom / 100;
    const width = Math.max(1, Math.round(state.model.width * scale));
    const height = Math.max(1, Math.round(state.model.height * scale));
    container.style.width = `${width}px`;
    container.style.height = `${height}px`;
    for (const element of [state.canvas.lowerCanvasEl, state.canvas.upperCanvasEl]) {
      element.style.width = `${width}px`;
      element.style.height = `${height}px`;
    }
    state.canvas.calcOffset();
    $("zoomValue").textContent = `${state.zoom}%`;
  }

  function constrainObject(object) {
    if (!object || !state.canvas) return;
    const canvasWidth = state.canvas.getWidth(), canvasHeight = state.canvas.getHeight();
    object.setCoords();
    let bounds = object.getBoundingRect();
    const scale = Math.min(
      1,
      canvasWidth / Math.max(1, bounds.width),
      canvasHeight / Math.max(1, bounds.height)
    );
    if (scale < 1) {
      object.set({ scaleX: object.scaleX * scale, scaleY: object.scaleY * scale });
      object.setCoords();
      bounds = object.getBoundingRect();
    }
    const dx = bounds.left < 0 ? -bounds.left
      : bounds.left + bounds.width > canvasWidth ? canvasWidth - bounds.left - bounds.width : 0;
    const dy = bounds.top < 0 ? -bounds.top
      : bounds.top + bounds.height > canvasHeight ? canvasHeight - bounds.top - bounds.height : 0;
    if (dx || dy) object.set({ left: object.left + dx, top: object.top + dy });
    object.setCoords();
  }

  function selectedObject() {
    return state.canvas.getActiveObject();
  }

  function colorValue(value, fallback) {
    return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  }

  function updateObjectControls() {
    const object = selectedObject();
    const textObject = object && (object.type === "textbox" || object.type === "text");
    if (!object) {
      $("fillColor").disabled = false;
      $("strokeColor").disabled = false;
      $("strokeWidth").disabled = false;
      $("textContent").disabled = true;
      $("fontSize").disabled = true;
      $("fontFamily").disabled = true;
      $("textAlign").disabled = true;
      $("fontBold").disabled = true;
      $("fontItalic").disabled = true;
      return;
    }
    const isLine = object?.type === "line";
    $("fillColor").value = colorValue(object?.fill, "#000000");
    $("fillColor").disabled = isLine || object.type === "image";
    $("strokeColor").value = colorValue(object?.stroke, "#000000");
    $("strokeColor").disabled = false;
    $("strokeWidth").value = String(Math.max(0, Math.min(12, Math.round(object?.strokeWidth || 0))));
    $("strokeWidthValue").textContent = $("strokeWidth").value;
    $("textContent").value = textObject ? object.text : "";
    $("textContent").disabled = !textObject;
    $("fontSize").value = textObject ? Math.round(object.fontSize || 18) : 18;
    $("fontSize").disabled = !textObject;
    $("fontFamily").value = textObject && [...$("fontFamily").options].some(option => option.value === object.fontFamily)
      ? object.fontFamily
      : "Arial";
    $("fontFamily").disabled = !textObject;
    $("textAlign").value = textObject ? object.textAlign || "left" : "left";
    $("textAlign").disabled = !textObject;
    $("fontBold").checked = textObject && object.fontWeight === "bold";
    $("fontItalic").checked = textObject && object.fontStyle === "italic";
    $("fontBold").disabled = !textObject;
    $("fontItalic").disabled = !textObject;
  }

  function renderLayers() {
    if (!state.canvas) return;
    const active = selectedObject();
    const objects = state.canvas.getObjects().slice().reverse();
    $("layerList").innerHTML = objects.map((object, index) =>
      `<li><button type="button" class="${object === active ? "selected" : ""}" data-layer-id="${escapeHtml(object.studioId || "")}" aria-pressed="${object === active}">
        ${escapeHtml(object.studioName || object.type)}<small>${objects.length - index}</small>
      </button></li>`).join("");
  }

  function activate(object, name) {
    object.studioId = `studio-object-${state.nextObjectId++}`;
    object.studioName = name;
    state.canvas.add(object);
    constrainObject(object);
    state.canvas.setActiveObject(object);
    state.canvas.requestRenderAll();
    updateObjectControls();
    renderLayers();
  }

  function addText(text, options = {}) {
    const object = new Textbox(text, {
      left: 8, top: 8, width: Math.max(40, state.model.width - 16), fontSize: 18,
      fontFamily: "Arial", fill: $("fillColor").value, editable: true,
      ...options
    });
    activate(object, text === "$9.99" ? "Price" : "Text");
  }

  function setObjectColor(color) {
    const object = selectedObject();
    if (!object) return;
    object.set("fill", color);
    state.canvas.requestRenderAll();
    state.lastExport = "";
  }

  function setObjectStroke(color) {
    const object = selectedObject();
    if (!object) return;
    object.set("stroke", color);
    state.canvas.requestRenderAll();
    state.lastExport = "";
  }

  function setObjectStrokeWidth(width) {
    const object = selectedObject();
    if (!object) return;
    object.set("strokeWidth", Math.max(0, Math.min(12, Number(width) || 0)));
    state.canvas.requestRenderAll();
    state.lastExport = "";
  }

  function reorderSelected(action) {
    const object = selectedObject();
    if (!object) return;
    const objects = state.canvas.getObjects();
    const index = objects.indexOf(object);
    if (index < 0) return;
    let target = index;
    if (action === "front") target = objects.length - 1;
    else if (action === "back") target = 0;
    else if (action === "forward") target = Math.min(objects.length - 1, index + 1);
    else if (action === "backward") target = Math.max(0, index - 1);
    if (target === index) return;
    state.canvas.moveObjectTo(object, target);
    state.canvas.requestRenderAll();
    renderLayers();
  }

  async function addUploadedImage(file) {
    if (!file || !file.type.startsWith("image/")) throw Error("Choose an image file.");
    if (file.size > 10 * 1024 * 1024) throw Error("Image file exceeds the 10 MB editor limit.");
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error("Could not read the selected image."));
      reader.readAsDataURL(file);
    });
    const sourceImage = new Image();
    sourceImage.src = dataUrl;
    await sourceImage.decode();
    const width = state.model.width, height = state.model.height;
    const cropScale = Math.max(width / sourceImage.naturalWidth, height / sourceImage.naturalHeight);
    const sourceWidth = width / cropScale, sourceHeight = height / cropScale;
    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = width;
    cropCanvas.height = height;
    const context = cropCanvas.getContext("2d");
    if (!context) throw Error("Could not prepare the image for the device canvas.");
    context.drawImage(
      sourceImage,
      (sourceImage.naturalWidth - sourceWidth) / 2,
      (sourceImage.naturalHeight - sourceHeight) / 2,
      sourceWidth,
      sourceHeight,
      0,
      0,
      width,
      height
    );
    const image = await FabricImage.fromURL(cropCanvas.toDataURL("image/png"));
    image.set({ left: 0, top: 0, scaleX: 1, scaleY: 1 });
    activate(image, "Image / logo");
    state.canvas.moveObjectTo(image, 0);
    state.canvas.requestRenderAll();
    renderLayers();
  }

  async function addBarcode() {
    const value = prompt("Enter the value for the Code 128 barcode:");
    if (!value) return;
    const barcodeCanvas = document.createElement("canvas");
    JsBarcode(barcodeCanvas, value, { format: "CODE128", displayValue: true, height: 34, margin: 3, fontSize: 10 });
    const image = await FabricImage.fromURL(barcodeCanvas.toDataURL("image/png"));
    image.set({ left: 4, top: 4 });
    const maxWidth = state.model.width - 8, maxHeight = state.model.height - 8;
    image.scale(Math.min(maxWidth / image.width, maxHeight / image.height, 1));
    activate(image, "Code 128 barcode");
  }

  async function addQr() {
    const value = prompt("Enter the text or URL for the QR code:");
    if (!value) return;
    const width = Math.max(72, Math.min(180, Math.max(state.model.width, state.model.height)));
    const dataUrl = await QRCode.toDataURL(value, { width, margin: 1, errorCorrectionLevel: "M" });
    const image = await FabricImage.fromURL(dataUrl);
    image.set({ left: 8, top: 8 });
    image.scale(Math.min((state.model.width - 16) / image.width, (state.model.height - 16) / image.height, 1));
    activate(image, "QR code");
  }

  function addShape() {
    const fill = $("fillColor").value;
    const stroke = $("strokeColor").value;
    const strokeWidth = Number($("strokeWidth").value);
    const type = $("shapeType").value;
    if (type === "rect") {
      activate(new Rect({ left: 10, top: 10, width: 52, height: 32, fill, stroke, strokeWidth }), "Rectangle");
    } else if (type === "circle") {
      activate(new Circle({ left: 10, top: 10, radius: 20, fill, stroke, strokeWidth }), "Circle");
    } else {
      activate(new Line([10, 10, Math.min(90, state.model.width - 10), Math.min(90, state.model.height - 10)], {
        stroke, strokeWidth: Math.max(strokeWidth, 1)
      }), "Line");
    }
  }

  function addCustomPath() {
    const data = $("customPath").value.trim();
    if (!data) throw Error("Enter SVG path data first.");
    if (data.length > 5000) throw Error("Custom path is limited to 5,000 characters.");
    const path = new Path(data, {
      left: 8, top: 8, fill: $("fillColor").value, stroke: $("strokeColor").value,
      strokeWidth: Number($("strokeWidth").value), objectCaching: false
    });
    activate(path, "Custom path");
  }

  async function makeExport() {
    if (state.exporting) throw Error("An export is already in progress.");
    state.exporting = true;
    try {
      state.canvas.requestRenderAll();
      const source = state.canvas.toDataURL({ format: "png", multiplier: 1, enableRetinaScaling: false });
      const image = new Image();
      image.src = source;
      await image.decode();
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = state.model.width;
      exportCanvas.height = state.model.height;
      const context = exportCanvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0, exportCanvas.width, exportCanvas.height);
      let outputDescription;
      if (state.model.fullColor) {
        outputDescription = "full RGB color preserved";
      } else {
        const pixels = context.getImageData(0, 0, exportCanvas.width, exportCanvas.height);
        const palette = state.model.palette.map(hex => ({
          hex,
          r: parseInt(hex.slice(1, 3), 16),
          g: parseInt(hex.slice(3, 5), 16),
          b: parseInt(hex.slice(5, 7), 16)
        }));
        for (let i = 0; i < pixels.data.length; i += 4) {
          const alpha = pixels.data[i + 3] / 255;
          const r = Math.round(pixels.data[i] * alpha + 255 * (1 - alpha));
          const g = Math.round(pixels.data[i + 1] * alpha + 255 * (1 - alpha));
          const b = Math.round(pixels.data[i + 2] * alpha + 255 * (1 - alpha));
          let closest = palette[0], bestDistance = Infinity;
          for (const color of palette) {
            const distance = (r - color.r) ** 2 + (g - color.g) ** 2 + (b - color.b) ** 2;
            if (distance < bestDistance) { bestDistance = distance; closest = color; }
          }
          pixels.data[i] = closest.r;
          pixels.data[i + 1] = closest.g;
          pixels.data[i + 2] = closest.b;
          pixels.data[i + 3] = 255;
        }
        context.putImageData(pixels, 0, 0);
        outputDescription = `converted to ${palette.length} model colors`;
      }
      state.lastExport = exportCanvas.toDataURL("image/png");
      $("exportPreview").src = state.lastExport;
      status(`Export ready: ${state.model.width} × ${state.model.height} px, ${outputDescription}.`, "g");
      return state.lastExport;
    } finally {
      state.exporting = false;
    }
  }

  function parseLabelIds() {
    const unique = [...new Set(state.selectedLabelIds)];
    if (!unique.length) throw Error("Search for a label and select it first.");
    if (unique.length > 5000) throw Error("The API supports no more than 5,000 images per request.");
    return unique;
  }

  async function publish() {
    const storeId = state.store?.id;
    const registrationCode = $("registrationCode").value.trim();
    const page = Number($("pageNumber").value);
    const partialUpdate = $("partialUpdate").checked;
    if (!storeId) throw Error("Choose a store first.");
    if (!apiKeysFor(C.vlinkUrl).length) throw Error("The selected retail chain has no VLink API key configured.");
    if (!Number.isInteger(page) || page < 0) throw Error("Page number must be a non-negative integer.");
    const ids = parseLabelIds();
    const replacing = !partialUpdate;
    const approved = confirm(
      `Send this ${state.model.width} × ${state.model.height} image to ${ids.length} label(s) in store ${storeId}?\n\n` +
      (replacing ? "This replaces existing page images on the labels." : "Pages not included in this request will be preserved.")
    );
    if (!approved) return;
    $("sendDesign").disabled = true;
    publishStatus("Rendering image and sending request…", "warn");
    try {
      const dataUrl = await makeExport();
      const image = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const payload = ids.map(labelId => ({
        labelId,
        registrationCode: registrationCode || null,
        pages: [{ page, preload: false, image }]
      }));
      const byteLength = new Blob([JSON.stringify(payload)]).size;
      if (byteLength > 20 * 1024 * 1024) throw Error("Request exceeds the API's 20 MB limit.");
      const query = new URLSearchParams({ transmissionStrategy: $("transmissionStrategy").value });
      if (partialUpdate) query.set("partialUpdate", "true");
      const url = `${C.vlinkUrl}/stores/${encodeURIComponent(storeId)}/labels/pages?${query}`;
      const response = await Api.request({
        url,
        method: "POST",
        body: JSON.stringify(payload),
        headers: { "Content-Type": "application/json" },
        apiKeys: apiKeysFor(url),
        log: []
      });
      publishStatus(`Request accepted (HTTP ${response.status}) for ${ids.length} label(s).\n\n${JSON.stringify(response.data, null, 2)}`, "ok");
    } finally {
      $("sendDesign").disabled = false;
    }
  }

  function bindEvents() {
    $("chain").addEventListener("change", () => {
      state.chain = C.chains[Number($("chain").value)];
      loadChainStores();
    });
    $("store").addEventListener("change", event => setStore(event.target.value));
    $("labelSearch").addEventListener("input", scheduleLabelSearch);
    $("labelSearch").addEventListener("keydown", event => {
      if (event.key === "Escape") $("labelSuggestions").classList.add("hide");
      if (event.key === "Enter") {
        event.preventDefault();
        const query = $("labelSearch").value.trim().toUpperCase();
        const first = state.labelResults.find(label => {
          const id = labelIdOf(label);
          return id.toUpperCase().startsWith(query) && !state.selectedLabelIds.includes(id);
        });
        if (first) selectLabel(labelIdOf(first));
      }
    });
    $("labelSuggestions").addEventListener("click", event => {
      const option = event.target.closest("[data-label-id]");
      if (option) selectLabel(option.dataset.labelId);
    });
    $("selectedLabels").addEventListener("click", event => {
      const remove = event.target.closest("[data-remove-label]");
      if (!remove) return;
      state.selectedLabelIds = state.selectedLabelIds.filter(id => id !== remove.dataset.removeLabel);
      renderSelectedLabels();
    });
    $("modelSelect").addEventListener("change", updateModel);
    $("addText").addEventListener("click", () => addText("Text"));
    $("addPrice").addEventListener("click", () => addText("$9.99", { fontSize: 26, fontWeight: "bold" }));
    $("imageFile").addEventListener("change", async event => {
      try { await addUploadedImage(event.target.files[0]); status("Image added."); }
      catch (error) { status(error.message, "e"); }
      finally { event.target.value = ""; }
    });
    $("addBarcode").addEventListener("click", async () => {
      try { await addBarcode(); status("Barcode added."); }
      catch (error) { status(error.message, "e"); }
    });
    $("addQr").addEventListener("click", async () => {
      try { await addQr(); status("QR code added."); }
      catch (error) { status(error.message, "e"); }
    });
    $("addShape").addEventListener("click", addShape);
    $("addCustomPath").addEventListener("click", () => {
      try { addCustomPath(); status("Custom shape added."); }
      catch (error) { status(error.message, "e"); }
    });
    $("fillColor").addEventListener("input", event => setObjectColor(event.target.value));
    $("strokeColor").addEventListener("input", event => setObjectStroke(event.target.value));
    $("strokeWidth").addEventListener("input", event => {
      $("strokeWidthValue").textContent = event.target.value;
      setObjectStrokeWidth(event.target.value);
    });
    $("fontSize").addEventListener("input", event => {
      const object = selectedObject();
      if (object && (object.type === "textbox" || object.type === "text")) {
        object.set("fontSize", Math.max(5, Math.min(state.model.height, Number(event.target.value) || 18)));
        state.canvas.requestRenderAll();
        state.lastExport = "";
      }
    });
    $("textContent").addEventListener("input", event => {
      const object = selectedObject();
      if (object && (object.type === "textbox" || object.type === "text")) {
        object.set("text", event.target.value);
        state.canvas.requestRenderAll();
        state.lastExport = "";
        renderLayers();
      }
    });
    $("fontFamily").addEventListener("change", event => {
      const object = selectedObject();
      if (object && (object.type === "textbox" || object.type === "text")) {
        object.set("fontFamily", event.target.value);
        state.canvas.requestRenderAll();
        state.lastExport = "";
      }
    });
    $("textAlign").addEventListener("change", event => {
      const object = selectedObject();
      if (object && (object.type === "textbox" || object.type === "text")) {
        object.set("textAlign", event.target.value);
        state.canvas.requestRenderAll();
        state.lastExport = "";
      }
    });
    $("fontBold").addEventListener("change", event => {
      const object = selectedObject();
      if (object && (object.type === "textbox" || object.type === "text")) {
        object.set("fontWeight", event.target.checked ? "bold" : "normal");
        state.canvas.requestRenderAll();
        state.lastExport = "";
      }
    });
    $("fontItalic").addEventListener("change", event => {
      const object = selectedObject();
      if (object && (object.type === "textbox" || object.type === "text")) {
        object.set("fontStyle", event.target.checked ? "italic" : "normal");
        state.canvas.requestRenderAll();
        state.lastExport = "";
      }
    });
    $("moveToFront").addEventListener("click", () => reorderSelected("front"));
    $("moveForward").addEventListener("click", () => reorderSelected("forward"));
    $("moveBackward").addEventListener("click", () => reorderSelected("backward"));
    $("moveToBack").addEventListener("click", () => reorderSelected("back"));
    $("layerList").addEventListener("click", event => {
      const button = event.target.closest("[data-layer-id]");
      if (!button) return;
      const object = state.canvas.getObjects().find(item => item.studioId === button.dataset.layerId);
      if (object) {
        state.canvas.setActiveObject(object);
        state.canvas.requestRenderAll();
        updateObjectControls();
        renderLayers();
      }
    });
    $("deleteObject").addEventListener("click", () => {
      const object = selectedObject();
      if (object) { state.canvas.remove(object); state.canvas.discardActiveObject(); state.canvas.requestRenderAll(); }
    });
    $("clearCanvas").addEventListener("click", () => {
      if (state.canvas.getObjects().length && confirm("Clear all objects from this design?")) {
        state.canvas.clear();
        state.canvas.backgroundColor = "#FFFFFF";
        state.canvas.requestRenderAll();
        renderLayers();
      }
    });
    $("canvasZoom").addEventListener("input", event => {
      state.zoom = Number(event.target.value);
      fitCanvas();
    });
    $("fitCanvas").addEventListener("click", () => {
      $("canvasZoom").value = "100";
      state.zoom = 100;
      fitCanvas();
    });
    $("previewImage").addEventListener("click", async () => {
      try { await makeExport(); }
      catch (error) { status(error.message, "e"); }
    });
    $("downloadImage").addEventListener("click", async () => {
      try {
        const image = await makeExport();
        const anchor = document.createElement("a");
        anchor.href = image;
        anchor.download = `${state.model.id}-label-design.png`;
        anchor.click();
      } catch (error) { status(error.message, "e"); }
    });
    $("sendDesign").addEventListener("click", async () => {
      try { await publish(); }
      catch (error) { publishStatus(error.message, "bad"); }
    });
    document.addEventListener("keydown", event => {
      if (event.key !== "Delete" || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
      const object = selectedObject();
      if (object) { state.canvas.remove(object); state.canvas.discardActiveObject(); state.canvas.requestRenderAll(); }
    });
  }

  bindEvents();
  loadModels().catch(error => {
    status(error.message, "e");
    publishStatus(error.message, "bad");
  });
  initializeScope().catch(error => {
    $("storeLoadStatus").textContent = error.message;
    $("storeLoadStatus").className = "note e";
    publishStatus(error.message, "bad");
  });
})();
