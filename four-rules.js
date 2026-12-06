"use strict";

const fourRules = (() => {
  const tools = ["剪刀", "螺丝刀", "绝缘胶带", "短直尺"];
  const slots = ["A", "B", "C", "D"];
  const empty = "空格";
  const other = "其他物品";
  const unknown = "未确认";

  function rankPrediction(labels, scores) {
    if (scores.length !== labels.length || !scores.every(Number.isFinite)) {
      throw new Error("Invalid model prediction.");
    }
    const ranked = labels.map((label, i) => ({ label, score: scores[i] })).sort((a, b) => b.score - a.score);
    const [first, second] = ranked;
    return { ...first, uncertain: first.score < .75 || first.score - second.score < .15 };
  }

  function evaluate(predictions, expected = tools, { allowForeign = false } = {}) {
    const detected = predictions.map(({ label, uncertain }) => uncertain ? null : label);
    const foreign = predictions.map(({ label, uncertain, manual }) => (allowForeign || manual) && !uncertain &&
      label !== empty && !expected.includes(label));
    const duplicates = expected.map((label) => predictions.flatMap((prediction, i) =>
      prediction.manual && detected[i] === label ? [i] : [])).filter((indices) => indices.length > 1);
    const repeated = new Set(duplicates.flat());
    const reviews = predictions.map(({ uncertain, label, manual }, i) => uncertain || (
      label !== empty && !foreign[i] &&
      (!expected.includes(label) || (!manual && detected.filter((item) => item === label).length > 1))));
    const cards = predictions.map(({ label }, i) => {
      if (reviews[i]) return { tone: "warn", status: "待复核" };
      if (repeated.has(i)) return { tone: "warn", status: "物品重复" };
      if (foreign[i]) return { tone: "warn", status: "非本板物品" };
      if (label === expected[i]) return { tone: "good", status: "已归位" };
      if (label === empty) return { tone: "bad", status: "格子为空" };
      return { tone: "warn", status: "位置放错" };
    });
    const locations = expected.map((tool) => detected.indexOf(tool));
    const reviewSlots = slots.filter((_, i) => reviews[i]);
    const swaps = [];
    const moves = [];
    for (let target = 0; target < expected.length; target++) {
      const from = locations[target];
      if (from < 0 || from === target || reviews[from] || reviews[target] ||
          repeated.has(from) || repeated.has(target)) continue;
      if (locations[from] === target) {
        if (target < from) swaps.push([from, target]);
      } else {
        moves.push({ from, target, tool: expected[target] });
      }
    }
    const missing = reviewSlots.length ? [] : expected.filter((_, i) => locations[i] < 0);
    let title = "全部归位";
    let tone = "good";
    const detail = [];
    if (reviewSlots.length) {
      title = "请人工复核";
      tone = "warn";
      detail.push(reviewSlots.join("、") + " 格有低把握或重复识别，请核对照片后再确认归位情况。");
    } else if (duplicates.length) {
      title = missing.length ? "有重复物品且有缺件" : "有重复物品";
      tone = "warn";
    } else if (missing.length) {
      title = moves.length || swaps.length ? "位置有误且有缺件" : "有工具未识别到";
      tone = "bad";
    } else if (swaps.length === 1 && !moves.length) {
      title = "两件工具放反";
      tone = "warn";
    } else if (swaps.length || moves.length) {
      title = "位置有误";
      tone = "warn";
    } else {
      detail.push("四件工具都在对应的格子里。");
    }
    for (const [from, target] of swaps) {
      detail.push("请交换 " + slots[target] + " 格的" + detected[target] + "与 " + slots[from] + " 格的" + detected[from] + "。");
    }
    for (const { from, target, tool } of moves) {
      detail.push("将 " + slots[from] + " 格的" + tool + "归到 " + slots[target] + " 格。");
    }
    for (const indices of duplicates) {
      detail.push(indices.map((index) => slots[index]).join("、") + " 格均为" + detected[indices[0]] + "，请检查重复放置。");
    }
    for (const [index, isForeign] of foreign.entries()) {
      if (!isForeign) continue;
      const item = detected[index];
      const name = item === other ? "其他物品" : "非本板物品" + item;
      detail.push(slots[index] + (predictions[index].manual ? " 格人工确认有" : " 格识别到") + name + "。");
    }
    if (missing.length) detail.push(missing.join("、") + "未在收纳板上识别到。");
    return { title, tone, detail: detail.join(""), cards, missing, swaps, moves, reviewSlots };
  }

  function getRegions({ x0, y0, x1, y1, split, row }) {
    return [[x0, y0, split, row], [split, y0, x1, row], [x0, row, split, y1], [split, row, x1, y1]];
  }

  function applyReview(predictions, choices) {
    return predictions.map((prediction, i) => choices[i]
      ? { label: choices[i], uncertain: choices[i] === unknown, manual: true }
      : prediction);
  }

  return { tools, slots, empty, other, unknown, rankPrediction, evaluate, applyReview, getRegions };
})();

if (typeof module === "object") module.exports = fourRules;
