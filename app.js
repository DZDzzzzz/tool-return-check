"use strict";

const byId = (id) => document.getElementById(id);
const ui = Object.fromEntries([
  "model-status", "photo-kind", "viewer", "photo-frame", "photo", "placeholder",
  "crop", "overlay-a", "overlay-b", "upload", "photo-file", "reset", "photo-error",
  "summary", "summary-label", "summary-detail", "result-a", "result-b", "verify"
].map((id) => [id, byId(id)]));
const exampleButtons = [...document.querySelectorAll(".example")];
const expected = ["剪刀", "螺丝刀"];
const slotIds = ["A", "B"];
const examples = {
  normal: { label: "全部归位", crop: [75, 102, 1364, 978, 724] },
  swap: { label: "两件互换", crop: [92, 113, 1344, 983, 719] },
  missing: { label: "缺少一件", crop: [101, 102, 1344, 980, 723] }
};
const state = { photo: null, crop: null, request: 0, revision: 0, check: 0, loading: false, checking: false };
const inputCanvas = document.createElement("canvas");
const inputContext = inputCanvas.getContext("2d");
let modelPromise;
let activeDrag;

function updateButtons() {
  ui.verify.disabled = !state.photo || state.loading || state.checking;
  ui.verify.textContent = state.checking ? "正在核验" : "核验工具";
  ui.reset.disabled = !state.photo || state.loading;
  ui.viewer.setAttribute("aria-busy", String(state.loading));
}

function loadModel() {
  if (modelPromise) return modelPromise;
  ui["model-status"].textContent = "加载识别模型";
  ui["model-status"].dataset.tone = "idle";
  modelPromise = (async () => {
    if (!window.tf) throw new Error("TensorFlow.js did not load.");
    const response = await fetch("./model/metadata.json");
    if (!response.ok) throw new Error("Model metadata is unavailable.");
    const metadata = await response.json();
    const { labels, imageSize } = metadata;
    if (!Array.isArray(labels) || labels.length !== 3 ||
        ![...expected, "空格"].every((label) => labels.includes(label)) || imageSize !== 224) {
      throw new Error("Unexpected model labels or image size.");
    }
    // Prefer WebGL and use CPU when the browser lacks a WebGL backend.
    try {
      if (tf.getBackend() !== "webgl") await tf.setBackend("webgl");
    } catch (error) {
      console.info("WebGL is unavailable. Using CPU inference.", error);
      await tf.setBackend("cpu");
    }
    const network = await tf.loadLayersModel("./model/model.json");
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
  if (!pixels) return { x0: .045, y0: .055, x1: .955, y1: .945, split: .5 };
  const [x0, y0, x1, y1, split] = pixels;
  return { x0: x0 / image.naturalWidth, y0: y0 / image.naturalHeight,
    x1: x1 / image.naturalWidth, y1: y1 / image.naturalHeight, split: split / image.naturalWidth };
}

function showPhotoError(message) {
  ui["photo-error"].textContent = message;
  ui["photo-error"].hidden = !message;
}

async function setPhoto(src, { exampleName, objectUrl } = {}) {
  const request = ++state.request;
  state.revision++;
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
    ui.photo.src = src;
    ui.photo.alt = example ? "模拟收纳板照片" : "上传的收纳板照片";
    ui["photo-frame"].style.setProperty("--ratio", image.naturalWidth / image.naturalHeight);
    ui["photo-frame"].hidden = false;
    ui.placeholder.hidden = true;
    ui["photo-kind"].textContent = example ? "模拟示例 · " + example.label : "已上传照片";
    for (const button of exampleButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.example === exampleName));
    }
    if (previousUrl) URL.revokeObjectURL(previousUrl);
    renderCrop();
    renderResult("等待核验", "确认框线与纸边及分隔线对齐，再核验两个格子。");
  } catch (error) {
    if (objectUrl) URL.revokeObjectURL(src);
    if (request === state.request) {
      showPhotoError("无法读取这张照片，请尝试 JPG、PNG 或 WebP 图片。");
      if (!state.photo) ui["photo-kind"].textContent = "请选择照片";
    }
    return;
  } finally {
    if (request === state.request) {
      state.loading = false;
      updateButtons();
    }
  }
  if (exampleName) await verify(true);
}

function useExample(name) {
  return setPhoto("./examples/" + name + ".png", { exampleName: name });
}

function renderCrop() {
  const { x0, y0, x1, y1, split } = state.crop;
  const properties = {
    "--crop-left": x0, "--crop-top": y0, "--crop-width": x1 - x0, "--crop-height": y1 - y0,
    "--split": (split - x0) / (x1 - x0)
  };
  for (const [key, value] of Object.entries(properties)) ui.crop.style.setProperty(key, value * 100 + "%");
}

function updateCrop(handle, x, y) {
  if (state.loading) return;
  const crop = state.crop;
  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  if (handle === "split") {
    crop.split = clamp(x, crop.x0 + .075, crop.x1 - .075);
  } else {
    crop.split = clamp(crop.split, .075, .925);
    if (handle.endsWith("w")) crop.x0 = clamp(x, 0, crop.x1 - .16);
    if (handle.endsWith("e")) crop.x1 = clamp(x, crop.x0 + .16, 1);
    if (handle.startsWith("n")) crop.y0 = clamp(y, 0, crop.y1 - .15);
    if (handle.startsWith("s")) crop.y1 = clamp(y, crop.y0 + .15, 1);
    crop.split = clamp(crop.split, crop.x0 + .075, crop.x1 - .075);
  }
  state.revision++;
  renderCrop();
  renderResult("框线已调整", "重新核验，查看调整后的结果。");
}

function handlePoint(handle) {
  const { x0, y0, x1, y1, split } = state.crop;
  if (handle === "split") return { x: split, y: (y0 + y1) / 2 };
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
    if (!delta || !state.crop || (handle.dataset.handle === "split" && delta[0] === 0)) return;
    event.preventDefault();
    const point = handlePoint(handle.dataset.handle);
    const step = event.shiftKey ? .035 : .009;
    updateCrop(handle.dataset.handle, point.x + delta[0] * step, point.y + delta[1] * step);
  });
}

function predictSlot(model, image, region) {
  const { network, labels, imageSize } = model;
  const [left, top, right, bottom] = region;
  const sourceX = left * image.naturalWidth;
  const sourceY = top * image.naturalHeight;
  const sourceWidth = (right - left) * image.naturalWidth;
  const sourceHeight = (bottom - top) * image.naturalHeight;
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
  const scores = tf.tidy(() => {
    const input = tf.browser.fromPixels(inputCanvas).toFloat().div(127).sub(1).expandDims(0);
    return Array.from(network.predict(input).dataSync());
  });
  if (scores.length !== labels.length || !scores.every(Number.isFinite)) throw new Error("Invalid model prediction.");
  const ranked = labels.map((label, index) => ({ label, score: scores[index] })).sort((a, b) => b.score - a.score);
  const [first, second] = ranked;
  return { ...first, uncertain: first.score < .75 || first.score - second.score < .15 };
}

function classifySlot(prediction, index) {
  if (prediction.uncertain) return { tone: "warn", status: "待复核" };
  if (prediction.label === expected[index]) return { tone: "good", status: "已归位" };
  if (prediction.label === "空格") return { tone: "bad", status: "格子为空" };
  return { tone: "warn", status: "位置放错" };
}

function summarize(predictions) {
  const [left, right] = predictions;
  const review = predictions.flatMap((item, index) => item.uncertain ? [slotIds[index] + " 格"] : []);
  if (review.length) return ["请人工复核", review.join("、") + "识别结果接近或把握较低，请调整框线或重新拍照。", "warn"];
  if (left.label !== "空格" && left.label === right.label) {
    return ["请人工复核", "两格识别成了同一种工具，请对照原图检查。", "warn"];
  }
  if (left.label === expected[0] && right.label === expected[1]) {
    return ["全部归位", "A 格的剪刀与 B 格的螺丝刀均放在指定位置。", "good"];
  }
  if (left.label === expected[1] && right.label === expected[0]) {
    return ["两件工具放反", "请交换 A 格的螺丝刀与 B 格的剪刀。", "warn"];
  }
  const detected = predictions.map(({ label }) => label);
  const moves = expected.flatMap((tool, index) => {
    const actualIndex = detected.indexOf(tool);
    if (actualIndex < 0 || actualIndex === index) return [];
    return ["将 " + slotIds[actualIndex] + " 格的" + tool + "移到 " + slotIds[index] + " 格"];
  });
  const missing = expected.flatMap((tool, index) => {
    if (detected.includes(tool)) return [];
    const emptySlot = detected[index] === "空格" ? slotIds[index] + " 格为空，" : "";
    return [emptySlot + tool + "未在收纳板上识别到"];
  });
  if (missing.length) {
    return ["存在空格", [...moves, ...missing].join("。") + "。", "bad"];
  }
  return ["位置有误", "请按 A 格剪刀、B 格螺丝刀的标准位置归还。", "warn"];
}

function renderResult(title, detail, tone = "idle", predictions) {
  ui["summary-label"].textContent = title;
  ui["summary-detail"].textContent = detail;
  ui.summary.dataset.tone = tone;
  for (const [index, slot] of ["a", "b"].entries()) {
    const prediction = predictions?.[index];
    const card = ui["result-" + slot];
    const status = prediction ? classifySlot(prediction, index) : { tone: "idle", status: "待核验" };
    ui["overlay-" + slot].dataset.tone = status.tone;
    card.dataset.tone = status.tone;
    card.querySelector(".slot-status").textContent = status.status;
    card.querySelector("p").textContent = prediction ?
      (prediction.uncertain ? "候选 " : "识别到 ") + prediction.label + " · " + Math.round(prediction.score * 100) + "%" :
      "等待识别";
  }
}

async function verify(replace = false) {
  if (!state.photo || state.loading || (state.checking && !replace)) return;
  const check = ++state.check;
  const revision = state.revision;
  const { image } = state.photo;
  const { x0, y0, x1, y1, split } = state.crop;
  state.checking = true;
  updateButtons();
  renderResult("正在核验", "正在识别左右两格。");
  try {
    const model = await loadModel();
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    if (revision !== state.revision) return;
    const predictions = [[x0, y0, split, y1], [split, y0, x1, y1]].map((region) =>
      predictSlot(model, image, region));
    renderResult(...summarize(predictions), predictions);
  } catch (error) {
    console.error(error);
    if (revision === state.revision) {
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
  state.revision++;
  renderCrop();
  renderResult("已重置框线", "点击核验工具，检查标准位置。");
});
ui.verify.addEventListener("click", () => void verify());
for (const button of exampleButtons) {
  button.addEventListener("click", () => void useExample(button.dataset.example));
}

void useExample("swap");
