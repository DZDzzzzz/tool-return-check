"use strict";

const byId = (id) => document.getElementById(id);
const ui = Object.fromEntries([
  "model-status", "photo-kind", "viewer", "photo-frame", "photo", "placeholder",
  "crop", "overlay-a", "overlay-b", "overlay-c", "overlay-d", "upload", "photo-file", "reset", "photo-error",
  "summary", "summary-label", "summary-detail", "result-a", "result-b", "result-c", "result-d", "verify"
].map((id) => [id, byId(id)]));
const exampleButtons = [...document.querySelectorAll(".example")];
const { tools: expected, slots: slotIds, empty, rankPrediction, evaluate, getRegions } = fourRules;
const examples = fourExamples;
const custom = typeof customLayout === "undefined" ? null : customLayout;
const reviewForm = byId("review-form");
const state = { photo: null, crop: null, needsAlignment: false, request: 0, revision: 0, check: 0, loading: false, checking: false };
const inputCanvas = document.createElement("canvas");
const inputContext = inputCanvas.getContext("2d");
let modelPromise;
const autoClassifiers = new Map();
let activeDrag;
let reviewRun;

function updateButtons() {
  ui.verify.disabled = !state.photo || state.loading || state.checking;
  ui.verify.textContent = state.checking ? "正在核验" : (state.needsAlignment ? "确认框线并核验" : "核验工具");
  ui.reset.disabled = !state.photo || state.loading;
  ui.viewer.setAttribute("aria-busy", String(state.loading));
  if (reviewForm) byId("review-start").disabled = !state.photo || state.loading;
}

function loadModel() {
  if (modelPromise) return modelPromise;
  ui["model-status"].textContent = "加载识别模型";
  ui["model-status"].dataset.tone = "idle";
  modelPromise = (async () => {
    if (!window.tf) throw new Error("TensorFlow.js did not load.");
    const response = await fetch("./four-model/metadata.json");
    if (!response.ok) throw new Error("Model metadata is unavailable.");
    const metadata = await response.json();
    const { labels, imageSize } = metadata;
    if (!Array.isArray(labels) || labels.length !== expected.length + 1 ||
        ![...expected, empty].every((label) => labels.includes(label)) || imageSize !== 224) {
      throw new Error("Unexpected model labels or image size.");
    }
    // Prefer WebGL and use CPU when the browser lacks a WebGL backend.
    try {
      if (tf.getBackend() !== "webgl") await tf.setBackend("webgl");
    } catch (error) {
      console.info("WebGL is unavailable. Using CPU inference.", error);
      await tf.setBackend("cpu");
    }
    const network = await tf.loadLayersModel("./four-model/model.json");
    ui["model-status"].textContent = "模型已就绪";
    ui["model-status"].dataset.tone = "good";
    return { network, labels, imageSize };
  })().catch((error) => {
    modelPromise = null;
    ui["model-status"].textContent = "模型加载失败";
    ui["model-status"].dataset.tone = "bad";
    throw error;
  });
  return modelPromise;
}

function imageCrop(image, pixels) {
  if (!pixels) {
    if (!custom) return { x0: .045, y0: .055, x1: .955, y1: .945, split: .5, row: .5 };
    const canvas = document.createElement("canvas");
    const scale = 320 / Math.max(image.naturalWidth, image.naturalHeight);
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = context.getImageData(0, 0, canvas.width, canvas.height);
    return boardVision.detectCrop(data.data, data.width, data.height);
  }
  const [x0, y0, x1, y1, split, row] = pixels;
  return { x0: x0 / image.naturalWidth, y0: y0 / image.naturalHeight,
    x1: x1 / image.naturalWidth, y1: y1 / image.naturalHeight, split: split / image.naturalWidth, row: row / image.naturalHeight };
}

function showPhotoError(message) {
  ui["photo-error"].textContent = message;
  ui["photo-error"].hidden = !message;
}

async function setPhoto(src, { exampleName, objectUrl } = {}) {
  const request = ++state.request;
  state.revision++;
  state.check++;
  state.checking = false;
  state.loading = true;
  updateButtons();
  showPhotoError("");
  const image = new Image();
  image.src = src;
  try {
    await image.decode();
    if (request !== state.request) {
      if (objectUrl) URL.revokeObjectURL(src);
      return;
    }
    const previousUrl = state.photo?.objectUrl;
    const example = examples[exampleName];
    const initialCrop = imageCrop(image, example?.crop);
    state.photo = { image, objectUrl: objectUrl ? src : null, initialCrop };
    state.crop = { ...initialCrop };
    state.needsAlignment = Boolean(custom && initialCrop.detected === false);
    ui.photo.src = src;
    ui.photo.alt = example ? "模拟收纳板照片" : "上传的收纳板照片";
    ui["photo-frame"].style.setProperty("--ratio", image.naturalWidth / image.naturalHeight);
    ui["photo-frame"].hidden = false;
    ui.placeholder.hidden = true;
    ui["photo-kind"].textContent = example ? "模拟示例 · " + example.label : "已上传照片" +
      (custom ? (initialCrop.detected ? " · 已找到四格框线" : " · 已居中分格，请对齐框线") : "");
    for (const button of exampleButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.example === exampleName));
    }
    if (previousUrl) URL.revokeObjectURL(previousUrl);
    renderCrop();
    renderResult("等待核验", "确认框线与纸边及分隔线对齐，再核验四个格子。");
  } catch (error) {
    if (objectUrl) URL.revokeObjectURL(src);
    if (request === state.request) {
      showPhotoError("无法读取这张照片，请尝试 JPG、PNG 或 WebP 图片。");
      ui["photo-kind"].textContent = state.photo ? "上一张照片 · 新照片读取失败" : "请选择照片";
      renderResult("新照片读取失败", state.photo
        ? "当前显示的是上一张照片。请重新上传，或重新核验上一张照片。"
        : "请重新上传可读取的照片。", "bad");
    }
    return;
  } finally {
    if (request === state.request) {
      state.loading = false;
      updateButtons();
    }
  }
  if (exampleName || (custom?.getProfile().mode === "model" && !state.needsAlignment)) await verify(true);
}

function useExample(name) {
  return setPhoto("./examples-four/" + name + ".png", { exampleName: name });
}

function renderCrop() {
  const { x0, y0, x1, y1, split, row } = state.crop;
  const properties = {
    "--crop-left": x0, "--crop-top": y0, "--crop-width": x1 - x0, "--crop-height": y1 - y0,
    "--split": (split - x0) / (x1 - x0), "--row": (row - y0) / (y1 - y0)
  };
  for (const [key, value] of Object.entries(properties)) ui.crop.style.setProperty(key, value * 100 + "%");
}

function updateCrop(handle, x, y) {
  if (state.loading) return;
  const crop = state.crop;
  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  if (handle === "split") {
    crop.split = clamp(x, crop.x0 + .075, crop.x1 - .075);
  } else if (handle === "row") {
    crop.row = clamp(y, crop.y0 + .075, crop.y1 - .075);
  } else {
    if (handle.endsWith("w")) crop.x0 = clamp(x, 0, crop.x1 - .16);
    if (handle.endsWith("e")) crop.x1 = clamp(x, crop.x0 + .16, 1);
    if (handle.startsWith("n")) crop.y0 = clamp(y, 0, crop.y1 - .15);
    if (handle.startsWith("s")) crop.y1 = clamp(y, crop.y0 + .15, 1);
    crop.split = clamp(crop.split, crop.x0 + .075, crop.x1 - .075);
    crop.row = clamp(crop.row, crop.y0 + .075, crop.y1 - .075);
  }
  state.revision++;
  renderCrop();
  renderResult("框线已调整", "重新核验，查看调整后的结果。");
}

function handlePoint(handle) {
  const { x0, y0, x1, y1, split, row } = state.crop;
  if (handle === "split") return { x: split, y: y0 };
  if (handle === "row") return { x: x0, y: row };
  return { x: handle.endsWith("w") ? x0 : x1, y: handle.startsWith("n") ? y0 : y1 };
}

for (const handle of document.querySelectorAll(".handle")) {
  handle.addEventListener("pointerdown", (event) => {
    if (!state.crop || state.loading || event.button !== 0) return;
    activeDrag = { id: event.pointerId, startX: event.clientX, startY: event.clientY,
      point: handlePoint(handle.dataset.handle) };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (activeDrag?.id !== event.pointerId) return;
    const { width, height } = ui["photo-frame"].getBoundingClientRect();
    const x = activeDrag.point.x + (event.clientX - activeDrag.startX) / width;
    const y = activeDrag.point.y + (event.clientY - activeDrag.startY) / height;
    updateCrop(handle.dataset.handle, x, y);
  });
  handle.addEventListener("lostpointercapture", () => { activeDrag = null; });
  handle.addEventListener("keydown", (event) => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!delta || !state.crop
        || (handle.dataset.handle === "split" && delta[0] === 0)
        || (handle.dataset.handle === "row" && delta[1] === 0)) return;
    event.preventDefault();
    const point = handlePoint(handle.dataset.handle);
    const step = event.shiftKey ? .035 : .009;
    updateCrop(handle.dataset.handle, point.x + delta[0] * step, point.y + delta[1] * step);
  });
}

function drawSlot(image, region, imageSize) {
  const [left, top, right, bottom] = region;
  // Exclude the divider and paper edge, matching the training crops.
  const inset = .012;
  const sourceX = (left + (right - left) * inset) * image.naturalWidth;
  const sourceY = (top + (bottom - top) * inset) * image.naturalHeight;
  const sourceWidth = (right - left) * (1 - 2 * inset) * image.naturalWidth;
  const sourceHeight = (bottom - top) * (1 - 2 * inset) * image.naturalHeight;
  const scale = imageSize / Math.max(sourceWidth, sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  inputCanvas.width = imageSize;
  inputCanvas.height = imageSize;
  inputContext.imageSmoothingQuality = "high";

  // Use nearby paper color for the same square padding as the training images.
  inputContext.drawImage(image, sourceX + sourceWidth * .5, sourceY + sourceHeight * .06, 1, 1, 0, 0, 1, 1);
  const color = inputContext.getImageData(0, 0, 1, 1).data;
  inputContext.fillStyle = "rgb(" + [color[0], color[1], color[2]].join(",") + ")";
  inputContext.fillRect(0, 0, imageSize, imageSize);
  inputContext.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight,
    (imageSize - width) / 2, (imageSize - height) / 2, width, height);
  return inputCanvas;
}

function preprocessSlot(image, region, imageSize) {
  return tf.browser.fromPixels(drawSlot(image, region, imageSize)).toFloat().div(127).sub(1).expandDims(0);
}

function predictSlot(model, image, region) {
  const { network, labels, imageSize } = model;
  const scores = tf.tidy(() => Array.from(network.predict(preprocessSlot(image, region, imageSize)).dataSync()));
  return rankPrediction(labels, scores);
}

function extractFeatures(model, image, region) {
  const { network, imageSize } = model;
  return tf.tidy(() => Array.from(network.layers[0].predict(preprocessSlot(image, region, imageSize)).dataSync()));
}

function resetReview() {
  if (!reviewForm) return;
  reviewRun = undefined;
  reviewForm.hidden = true;
  byId("review-start").setAttribute("aria-expanded", "false");
  byId("review-undo").disabled = true;
  byId("review-fields").replaceChildren();
}

function renderResult(title, detail, tone = "idle", predictions, cards, mode) {
  if (!predictions) resetReview();
  ui["summary-label"].textContent = title;
  ui["summary-detail"].textContent = detail;
  ui.summary.dataset.tone = tone;
  for (const [index, slotId] of slotIds.entries()) {
    const slot = slotId.toLowerCase();
    const prediction = predictions?.[index];
    const card = ui["result-" + slot];
    const status = cards?.[index] ?? { tone: "idle", status: "待核验" };
    ui["overlay-" + slot].dataset.tone = status.tone;
    card.dataset.tone = status.tone;
    card.querySelector(".slot-status").textContent = status.status;
    card.querySelector("p").textContent = prediction?.manual ?
      (prediction.uncertain ? "人工标记：无法确认" : "人工确认：" + prediction.label) : prediction ?
      (prediction.label === "未确认" ? "未找到把握足够的物品样本" :
        (status.status === "待复核" ? "候选 " : "识别到 ") + prediction.label + " · " +
        (prediction.blank ? "浅色空格" : prediction.corroborated ? "两种模型一致" :
          (mode === "reference" ? "相似度 " : mode === "model" ? "模型分数 " : "") +
        Math.round(Math.max(0, Math.min(1, prediction.score)) * 100) + "%")) :
      "等待识别";
  }
}

function showBoardVerdict(predictions, expected, mode) {
  const { title, detail, tone, cards } = evaluate(predictions, expected, { allowForeign: mode === "model" });
  const reviewed = slotIds.filter((_, i) => predictions[i].manual);
  const reviewNote = reviewed.length ? "已人工复核 " + reviewed.join("、") + " 格。" : "";
  const heading = reviewed.length && title === "全部归位" ? "人工复核后全部归位" : title;
  renderResult(heading, reviewNote + detail, tone, predictions, cards, mode);
}

function openReview() {
  const profile = custom.getProfile();
  if (profile.needsLayout) {
    renderResult("请先保存板位", "为未设置的格子选择物品，再保存板位。", "warn");
    return;
  }
  if (!reviewRun) {
    // An unfinished model check must never overwrite the review of this photo.
    state.check++;
    state.checking = false;
    updateButtons();
    const predictions = slotIds.map(() => ({ label: fourRules.unknown, uncertain: true }));
    reviewRun = { predictions, expected: profile.expected, mode: profile.mode, hasModelResult: false };
    showBoardVerdict(predictions, profile.expected, profile.mode);
  }
  const fields = byId("review-fields");
  if (!fields.childElementCount) {
    for (const slot of slotIds) {
      const label = document.createElement("label");
      const select = document.createElement("select");
      label.textContent = slot + " 格实际物品";
      select.append(new Option(reviewRun.hasModelResult ? "沿用识别结果" : "暂未选择", ""),
        new Option(empty), new Option(fourRules.other), new Option("无法确认", fourRules.unknown));
      const boardItems = document.createElement("optgroup");
      boardItems.label = "本板物品";
      for (const item of reviewRun.expected) boardItems.append(new Option(item));
      select.append(boardItems);
      for (const group of itemGroups) {
        const items = group.items.filter((item) => !reviewRun.expected.includes(item));
        if (!items.length) continue;
        const options = document.createElement("optgroup");
        options.label = group.name;
        for (const item of items) options.append(new Option(item));
        select.append(options);
      }
      label.append(select);
      fields.append(label);
    }
  }
  reviewForm.hidden = false;
  byId("review-start").setAttribute("aria-expanded", "true");
  byId("review-title").focus();
}

function applyBoardReview() {
  if (!reviewRun || state.loading) return;
  const choices = [...reviewForm.querySelectorAll("select")].map((select) => select.value);
  const { predictions, expected, mode } = reviewRun;
  showBoardVerdict(fourRules.applyReview(predictions, choices), expected, mode);
  byId("review-undo").disabled = !choices.some(Boolean);
}

function loadAutoModel(version = "v6") {
  if (!autoClassifiers.has(version)) {
    const data = version === "v6" ? clipVision.loadBank() : fetch("./real-photo-data-" + version + "/model.json").then((response) => {
      if (!response.ok) throw new Error("50-class model could not load.");
      return response.json();
    });
    const load = data.then((bank) => boardVision.makeClassifier(bank, itemMatcher, realPhotoModel)).catch((error) => {
      autoClassifiers.delete(version);
      throw error;
    });
    autoClassifiers.set(version, load);
  }
  return autoClassifiers.get(version);
}

async function predictAutoSlot(classifier, extract, image, region) {
  const size = clipVision.size;
  drawSlot(image, region, size);
  const pixels = inputContext.getImageData(0, 0, size, size).data;
  const prediction = await classifier.classifyAsync({ pixels, size, features: () => extract(pixels) });
  return realPhotoModel.confirmWithPrevious(prediction, classifier.minimumSimilarity, async () => {
    const [legacy, network] = await Promise.all([loadAutoModel("v4"), loadModel()]);
    return legacy.classify({ pixels, size, features: () => extractFeatures(network, image, region) });
  });
}

async function verify(replace = false) {
  if (!state.photo || state.loading || (state.checking && !replace)) return;
  const profile = custom?.getProfile();
  if (profile?.needsLayout) {
    renderResult("请先保存板位", "为未设置的格子选择已训练的物品，再保存板位。", "warn");
    return;
  }
  if (profile?.missing.length) {
    renderResult("请先录入参考样本", "待录入：" + profile.missing.join("、") + "。", "warn");
    return;
  }
  state.needsAlignment = false;
  const check = ++state.check;
  const revision = state.revision;
  const { image } = state.photo;
  const regions = getRegions(state.crop);
  state.checking = true;
  updateButtons();
  const usingAuto = profile?.mode === "model";
  renderResult("正在核验", usingAuto && !clipVision.isReady()
    ? "正在准备识别模型，首次使用需下载文件。"
    : "正在准备识别四个格子。");
  try {
    const [automatic, featureNet] = await (usingAuto
      ? Promise.all([loadAutoModel(), clipVision.load()])
      : Promise.all([null, loadModel()]));
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    if (revision !== state.revision || check !== state.check) return;
    if (usingAuto) {
      ui["model-status"].textContent = "模型已就绪";
      ui["model-status"].dataset.tone = "good";
    }
    const unsupported = automatic ? profile.expected.filter((name) => !automatic.labels.has(name)) : [];
    if (unsupported.length) {
      renderResult("方案有未训练类别", unsupported.join("、") + "不可用于核验，请刷新页面并修改板位。", "warn");
      return;
    }
    const predictions = [];
    for (const [index, region] of regions.entries()) {
      ui["summary-detail"].textContent = "正在识别第 " + (index + 1) + " 格，共 " + regions.length + " 格。";
      if (automatic) predictions.push(await predictAutoSlot(automatic, featureNet, image, region));
      else if (profile) predictions.push(custom.classify(extractFeatures(featureNet, image, region), profile.candidates));
      else predictions.push(predictSlot(featureNet, image, region));
      if (revision !== state.revision || check !== state.check) return;
    }
    if (custom) reviewRun = { predictions, expected: profile.expected, mode: profile.mode, hasModelResult: true };
    showBoardVerdict(predictions, profile?.expected, profile?.mode);
  } catch (error) {
    console.error(error);
    if (revision === state.revision && check === state.check) {
      renderResult("核验失败", "请确认页面和模型文件已完整载入，再点击核验工具。", "bad");
    }
  } finally {
    if (check === state.check) {
      state.checking = false;
      updateButtons();
    }
  }
}

ui.upload.addEventListener("click", () => ui["photo-file"].click());
ui["photo-file"].addEventListener("change", (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) void setPhoto(URL.createObjectURL(file), { objectUrl: true });
});
ui.reset.addEventListener("click", () => {
  state.crop = { ...state.photo.initialCrop };
  state.needsAlignment = state.crop.detected === false;
  state.revision++;
  renderCrop();
  renderResult("已重置框线", state.needsAlignment
    ? "请对齐纸边和分隔线，再点击确认框线并核验。"
    : "点击核验工具，检查标准位置。");
  updateButtons();
});
ui.verify.addEventListener("click", () => void verify());
for (const button of exampleButtons) {
  button.addEventListener("click", () => void useExample(button.dataset.example));
}

if (custom) {
  byId("review-start").addEventListener("click", openReview);
  reviewForm.addEventListener("submit", (event) => {
    event.preventDefault();
    applyBoardReview();
  });
  byId("review-undo").addEventListener("click", () => {
    reviewForm.reset();
    applyBoardReview();
  });
  custom.connect({
    loadFeatures: async (image, region) => extractFeatures(await loadModel(), image, region),
    selectBoardSlot: (index) => state.photo && !state.loading
      ? { image: state.photo.image, region: getRegions(state.crop)[index] }
      : null,
    resetResult: (names) => {
      state.revision++;
      for (const [i, slot] of slotIds.entries()) {
        ui["result-" + slot.toLowerCase()].querySelector("h3").textContent = names[i] ? names[i] + "位置" : "未设置板位";
      }
      const reference = custom.getProfile().mode === "reference";
      renderResult("等待核验", reference ? "录入当前四种物品和空格的参考样本，再上传收纳板照片核验。" :
        "找到分隔线后自动核验。若无法定位，请手动对齐框线后核验。");
    }
  });
  updateButtons();
} else {
  void useExample("swap");
}
