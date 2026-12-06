"use strict";

const customLayout = (() => {
  const { tools: defaults, slots, empty } = fourRules;
  const { maxSamples, pack, isPacked, compile, classify } = itemMatcher;
  const storageKey = "tool-return-reference-v1";
  const labels = [...itemLibrary, empty];
  const known = new Set(itemLibrary);
  const el = (id) => document.getElementById(id);
  let binding;
  let pending = false;
  let workspace = { expected: [...defaults], samples: {} };

  function loadWorkspace(recoverInvalid = false) {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { expected: [...defaults], samples: {} };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      if (!recoverInvalid) throw error;
    }
    const validLayout = Array.isArray(parsed?.expected) && parsed.expected.length === slots.length &&
      parsed.expected.every((label, index) => typeof label === "string" &&
        (label === "" || parsed.expected.indexOf(label) === index));
    const validSamples = parsed?.samples && typeof parsed.samples === "object" && !Array.isArray(parsed.samples);
    if (!recoverInvalid && (!validLayout || !validSamples)) throw new Error("Invalid saved layout.");
    const samples = {};
    if (validSamples) {
      for (const label of labels) {
        const saved = parsed.samples[label];
        if (Array.isArray(saved) && saved.length <= maxSamples && saved.every(isPacked)) samples[label] = saved;
      }
    }
    const expected = validLayout ? parsed.expected.map((label) => known.has(label) ? label : "") : [...defaults];
    return { expected, samples };
  }

  function commit(update) {
    const latest = loadWorkspace(true);
    update(latest);
    localStorage.setItem(storageKey, JSON.stringify(latest));
    workspace = latest;
    return latest;
  }

  function showStatus(message, error = false) {
    el("registration-status").textContent = message;
    el("registration-status").dataset.tone = error ? "bad" : "idle";
  }

  function fillSelect(select, groups, preferred) {
    for (const { name, items } of groups) {
      if (!items.length) continue;
      const group = document.createElement("optgroup");
      group.label = name;
      for (const label of items) group.append(new Option(label, label, false, label === preferred));
      select.append(group);
    }
  }

  function renderSamples() {
    const current = el("reference-item").value;
    const count = workspace.samples[current]?.length ?? 0;
    el("reference-count").textContent = current + "已录入 " + count + " 张参考样本" +
      (count >= maxSamples ? "，已达上限" : "");
    for (const id of ["reference-file-button", "sample-from-board"]) el(id).disabled = pending || count >= maxSamples;
    el("remove-reference").disabled = pending || count === 0;

    if (workspace.expected.includes("")) {
      el("profile-status").textContent = "选齐四格并保存板位后即可核验。";
      return;
    }
    const entries = [...workspace.expected, empty];
    const missing = entries.filter((name) => !workspace.samples[name]?.length);
    if (el("verify-mode").value === "model") {
      el("profile-status").textContent = "请从已训练的 50 类中选择四件物品，上传整板照片后核验。";
      return;
    }
    el("profile-status").textContent = missing.length
      ? "当前方案待录入：" + missing.join("、")
      : "当前方案已就绪，可以核验";
  }

  function renderLibrary() {
    const query = el("item-search").value.toLowerCase().replace(/\s+/g, "");
    const category = el("category-filter").value;
    const root = el("library-entries");
    root.replaceChildren();
    let count = 0;
    for (const { name, items } of itemGroups) {
      if (category && category !== name) continue;
      for (const item of items) {
        if (query && !item.toLowerCase().replace(/\s+/g, "").includes(query)) continue;
        count++;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "library-item";
        const referenceCount = workspace.samples[item]?.length ?? 0;
        button.textContent = item;
        button.dataset.ready = String(referenceCount > 0);
        button.setAttribute("aria-label", item + "，" + (referenceCount ? referenceCount + " 张参考样本" : "待录入"));
        button.addEventListener("click", () => {
          el("reference-item").value = item;
          renderSamples();
          el("reference-item").focus();
        });
        root.append(button);
      }
    }
    el("library-count").textContent = "显示 " + count + " 种，共 " + itemLibrary.length + " 种";
  }

  function render(message = "") {
    for (const [index, id] of slots.entries()) el("layout-" + id).value = workspace.expected[index];
    el("layout-message").textContent = workspace.expected.includes("")
      ? "原方案含已移除物品，请重新选择空缺板位。" : message;
    binding.resetResult(workspace.expected);
    renderSamples();
    renderLibrary();
  }

  async function addSample(label, image, region) {
    if (pending) return;
    pending = true;
    renderSamples();
    showStatus("正在提取参考样本特征…");
    try {
      const entry = pack(await binding.loadFeatures(image, region));
      let added = false;
      commit(({ samples }) => {
        const current = samples[label] ?? [];
        if (current.includes(entry) || current.length >= maxSamples) return;
        samples[label] = [...current, entry];
        added = true;
      });
      showStatus(added ? "已为" + label + "保存参考样本。" : label + "已有此样本或已达到录入上限。");
      binding.resetResult(workspace.expected);
      renderLibrary();
    } catch (error) {
      console.error(error);
      showStatus("录入失败，请检查模型是否已载入，以及浏览器本地存储是否可用。", true);
    } finally {
      pending = false;
      renderSamples();
    }
  }

  function getProfile() {
    const expected = [...workspace.expected];
    const mode = el("verify-mode").value;
    const needsLayout = expected.includes("");
    if (needsLayout || mode === "model") return { expected, mode, needsLayout, missing: [] };
    const targets = [...expected, empty];
    const missing = targets.filter((name) => !workspace.samples[name]?.length);
    const candidates = missing.length ? [] : compile(targets, workspace.samples);
    return { expected, mode: "reference", missing, candidates };
  }

  function connect(handlers) {
    binding = handlers;
    try {
      workspace = loadWorkspace();
    } catch (error) {
      console.error(error);
      showStatus("无法读取已保存的方案。请重新选择并保存板位。", true);
    }
    for (const [index, id] of slots.entries()) {
      const select = el("layout-" + id);
      select.append(new Option("请选择物品", ""));
      fillSelect(select, itemGroups, workspace.expected[index]);
    }
    fillSelect(el("reference-item"), [{ name: "收纳板", items: [empty] }, ...itemGroups], defaults[0]);
    for (const { name } of itemGroups) el("category-filter").append(new Option(name, name));
    el("item-search").addEventListener("input", renderLibrary);
    el("category-filter").addEventListener("change", renderLibrary);
    el("reference-item").addEventListener("change", renderSamples);
    el("verify-mode").addEventListener("change", () => {
      binding.resetResult(workspace.expected);
      renderSamples();
    });

    el("layout-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const desired = slots.map((id) => el("layout-" + id).value);
      if (desired.some((label) => !known.has(label)) || new Set(desired).size !== slots.length) {
        el("layout-message").textContent = "请选择四种不同物品。";
        return;
      }
      try {
        commit((data) => { data.expected = desired; });
        render("新方案已保存。");
        if (!pending) showStatus("");
      } catch (error) {
        console.error(error);
        el("layout-message").textContent = "方案保存失败，请检查浏览器本地存储。";
      }
    });

    el("sample-from-board").addEventListener("click", () => {
      const index = slots.indexOf(el("reference-slot").value);
      const sample = binding.selectBoardSlot(index);
      if (!sample) {
        showStatus("请先在下方上传整板照片并对齐框线。", true);
        return;
      }
      void addSample(el("reference-item").value, sample.image, sample.region);
    });
    el("reference-file-button").addEventListener("click", () => el("reference-file").click());
    el("reference-file").addEventListener("change", async (event) => {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file || pending) return;
      const label = el("reference-item").value;
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
        await addSample(label, image, [0, 0, 1, 1]);
      } catch (error) {
        showStatus("无法读取这张照片，请尝试 JPG、PNG 或 WebP。", true);
      } finally {
        URL.revokeObjectURL(url);
      }
    });
    el("remove-reference").addEventListener("click", () => {
      const label = el("reference-item").value;
      try {
        commit(({ samples }) => { if (samples[label]?.length) samples[label].pop(); });
        showStatus("已移除" + label + "最近一张样本。");
        binding.resetResult(workspace.expected);
        renderSamples();
        renderLibrary();
      } catch (error) {
        console.error(error);
        showStatus("无法修改样本，请检查浏览器本地存储。", true);
      }
    });

    window.addEventListener("storage", (event) => {
      if (event.key !== storageKey && event.key !== null) return;
      try {
        workspace = loadWorkspace();
        render();
      } catch (error) {
        console.error(error);
        showStatus("无法同步本地方案。", true);
      }
    });
    render();
  }

  return { connect, getProfile, classify };
})();
