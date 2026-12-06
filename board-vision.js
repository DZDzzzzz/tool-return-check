"use strict";

const boardVision = (() => {
  const fallback = { x0: .045, y0: .055, x1: .955, y1: .945, split: .5, row: .5 };

  function detectCrop(rgba, width, height) {
    const cols = new Float32Array(width);
    const rows = new Float32Array(height);
    const left = Math.floor(width * .09), right = Math.ceil(width * .91);
    const top = Math.floor(height * .09), bottom = Math.ceil(height * .91);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4;
        const hi = Math.max(rgba[p], rgba[p + 1], rgba[p + 2]);
        const lo = Math.min(rgba[p], rgba[p + 1], rgba[p + 2]);
        if (hi > 128 || hi - lo > 40 || rgba[p + 3] < 200) continue;
        if (y >= top && y < bottom) cols[x]++;
        if (x >= left && x < right) rows[y]++;
      }
    }
    function locate(values, min, max, span) {
      const begin = Math.max(1, Math.floor(values.length * min));
      const end = Math.min(values.length - 1, Math.ceil(values.length * max));
      let peak = 0;
      for (let i = begin; i < end; i++) peak = Math.max(peak, values[i]);
      if (peak < span * .66) return null;
      let strength = -Infinity, index = null;
      for (let i = begin; i < end; i++) {
        if (values[i] < peak * .86) continue;
        // Favor thin lines with bright neighbors over wide dark objects.
        const before = values[Math.max(0, i - 4)];
        const after = values[Math.min(values.length - 1, i + 4)];
        const score = values[i] - (before + after) / 2;
        if (score > strength) { strength = score; index = i; }
      }
      return strength > span * .21 ? index / values.length : null;
    }
    const split = locate(cols, .30, .70, bottom - top);
    const row = locate(rows, .30, .70, right - left);
    if (split === null || row === null) return { ...fallback, detected: false };
    return {
      x0: locate(cols, .01, .17, bottom - top) ?? fallback.x0,
      x1: locate(cols, .83, .99, bottom - top) ?? fallback.x1,
      y0: locate(rows, .01, .17, right - left) ?? fallback.y0,
      y1: locate(rows, .83, .99, right - left) ?? fallback.y1,
      split, row, detected: true
    };
  }

  function blankSlot(rgba, width, height) {
    const edge = [];
    const x0 = Math.round(width * .08), x1 = Math.round(width * .92);
    const y0 = Math.round(height * .08), y1 = Math.round(height * .92);
    const read = (x, y, c) => rgba[(y * width + x) * 4 + c];
    for (let x = x0; x < x1; x += 4) edge.push([x, y0], [x, y1]);
    for (let y = y0; y < y1; y += 4) edge.push([x0, y], [x1, y]);
    const paper = [0, 1, 2].map((c) => {
      const samples = edge.map(([x, y]) => read(x, y, c)).sort((a, b) => a - b);
      return samples[Math.floor(samples.length / 2)];
    });
    if (Math.min(...paper) < 175 || Math.max(...paper) - Math.min(...paper) > 27) return false;
    // Check the whole crop for connected foreground, including faint or edge-touching objects.
    const foreground = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (rgba[i * 4 + 3] < 200) return false;
        const difference = Math.max(
          Math.abs(paper[0] - read(x, y, 0)),
          Math.abs(paper[1] - read(x, y, 1)),
          Math.abs(paper[2] - read(x, y, 2))
        );
        if (difference < 12) continue;
        const left = x > 0 ? foreground[i - 1] : 0;
        const above = y > 0 ? foreground[i - width] : 0;
        if (difference >= 28 && (left === 2 || above === 2)) return false;
        if (left && above && foreground[i - width - 1]) return false;
        foreground[i] = difference >= 28 ? 2 : 1;
      }
    }
    return true;
  }

  function makeClassifier(bank, matcher, model) {
    if (bank.labels?.length !== 50 || bank.dimensions !== 1280 || bank.type !== "kernel") {
      throw new Error("Unexpected board classifier.");
    }
    const candidates = matcher.compile(bank.labels, bank.samples);
    const isBlank = (slot) => blankSlot(slot.pixels, slot.size, slot.size);
    const empty = { label: "空格", score: 1, uncertain: false, blank: true };
    return {
      labels: new Set(bank.labels),
      minimumSimilarity: bank.kernel.similarityFloor,
      classify(slot) {
        return isBlank(slot) ? empty : model.predictPhoto(bank, candidates, slot.features());
      },
      async classifyAsync(slot) {
        return isBlank(slot) ? empty : model.predictPhoto(bank, candidates, await slot.features());
      }
    };
  }

  return { detectCrop, blankSlot, makeClassifier };
})();

if (typeof module === "object") module.exports = boardVision;
