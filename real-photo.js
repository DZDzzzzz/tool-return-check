"use strict";

const get = (id) => document.getElementById(id);
const output = get("result");
const preview = get("photo");
let currentUrl;
let revision = 0;
let featurePromise;

function setResult(title, detail, tone = "idle") {
  get("result-label").textContent = title;
  get("result-detail").textContent = detail;
  output.dataset.tone = tone;
}

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load " + url);
  return response.json();
}

const version = new URLSearchParams(location.search).get("model");
const earlierFolders = new Map([["v1", "./real-photo-data/"], ["v2", "./real-photo-data-v2/"]]);
const dataFolder = earlierFolders.get(version) ?? "./real-photo-data-v3/";
if (earlierFolders.has(version)) {
  const versionLink = get("version-link");
  versionLink.href = "./real-photo.html";
  versionLink.textContent = "返回最新扩训模型";
  if (version === "v1") {
    const secondVersion = get("first-version-link");
    secondVersion.href = "?model=v2";
    secondVersion.textContent = "上批 23 类模型";
  }
}
const classifierPromise = json(dataFolder + "model.json").then((model) => {
  if (model.version !== 1 || model.dimensions !== 1280 || model.labels.length < 3 ||
      model.weights.length !== model.dimensions * model.labels.length) throw new Error("Invalid photo model.");
  get("trained-labels").textContent = "本次训练 " + model.labels.length + " 种：" + model.labels.join("、") + "。";
  return { model, candidates: itemMatcher.compile(model.labels, model.samples) };
});
void classifierPromise.catch((error) => {
  console.error(error);
  get("trained-labels").textContent = "无法读取训练类别。";
});
void json(dataFolder + "summary.json").then(({ train, test, addedLabels, addedTest, generatedTraining, generatedLabels }) => {
  const generatedNote = generatedTraining
    ? "（其中 " + generatedTraining + " 张为" + generatedLabels.join("、") + "的 AI 生成训练图）"
    : "";
  get("test-summary").textContent = "训练 " + train + " 张" + generatedNote + "，独立实拍测试 " + test.n + " 张。直接识别正确 " +
    test.acceptedCorrect + " 张、错误 " + test.acceptedIncorrect + " 张、待复核 " + test.review +
    " 张。";
  if (addedTest) {
    const added = document.createElement("p");
    added.textContent = "新增 " + addedLabels.length + " 类，留出 " + addedTest.n + " 张。直接正确 " +
      addedTest.acceptedCorrect + " 张、错误 " + addedTest.acceptedIncorrect + " 张、待复核 " + addedTest.review + " 张。";
    get("test-summary").after(added);
  }
}).catch((error) => {
  console.error(error);
  get("test-summary").textContent = "测试记录未能加载。";
});

function loadFeatures() {
  if (!featurePromise) {
    featurePromise = (async () => {
      try {
        if (tf.getBackend() !== "webgl") await tf.setBackend("webgl");
      } catch (error) {
        console.info("Using CPU inference.", error);
        await tf.setBackend("cpu");
      }
      const network = await tf.loadLayersModel("./four-model/model.json");
      return network.layers[0];
    })().catch((error) => { featurePromise = null; throw error; });
  }
  return featurePromise;
}

function extract(network, img) {
  const size = 224;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  const scale = size / Math.max(img.naturalWidth, img.naturalHeight);
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  context.drawImage(img, img.naturalWidth / 2, img.naturalHeight * .06, 1, 1, 0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  context.fillStyle = "rgb(" + r + "," + g + "," + b + ")";
  context.fillRect(0, 0, size, size);
  context.drawImage(img, Math.floor((size - width) / 2), Math.floor((size - height) / 2), width, height);
  return tf.tidy(() => {
    const input = tf.browser.fromPixels(canvas).toFloat().div(127).sub(1).expandDims(0);
    return Array.from(network.predict(input).dataSync());
  });
}

get("upload").addEventListener("click", () => get("photo-file").click());
get("photo-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const request = ++revision;
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  setResult("正在识别", "读取照片和识别模型。");
  try {
    await image.decode();
    if (request !== revision) return;
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    currentUrl = url;
    preview.src = url;
    get("photo-frame").style.setProperty("--ratio", image.naturalWidth / image.naturalHeight);
    get("photo-frame").hidden = false;
    get("placeholder").hidden = true;
    const [{ model, candidates }, featureNet] = await Promise.all([classifierPromise, loadFeatures()]);
    if (request !== revision) return;
    const { label, score, uncertain } = realPhotoModel.predictPhoto(model, candidates, extract(featureNet, image));
    const candidate = label + " · 模型分数 " + Math.round(score * 100) + "%";
    setResult(uncertain ? "请人工复核" : "候选：" + label,
      uncertain ? "最高候选为 " + candidate + "。建议重拍或核对物品类别。" : candidate, uncertain ? "warn" : "good");
  } catch (error) {
    console.error(error);
    if (request === revision) setResult("识别失败", "请确认图片可读、模型已完整加载后重试。", "bad");
  } finally {
    if (url !== currentUrl) URL.revokeObjectURL(url);
  }
});
