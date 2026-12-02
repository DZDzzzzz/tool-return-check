"use strict";

const itemMatcher = (() => {
  const dimensions = 1280;
  const maxSamples = 6;

  function norm(values) {
    return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  }

  function pack(values) {
    if (values.length !== dimensions || !values.every(Number.isFinite)) throw new Error("Invalid feature vector.");
    const scale = Math.max(...values);
    if (scale <= 0) throw new Error("Empty feature vector.");
    return btoa(String.fromCharCode(...values.map((value) =>
      Math.max(0, Math.min(255, Math.round(value * 255 / scale))))));
  }

  function unpack(data) {
    const bytes = atob(data);
    if (bytes.length !== dimensions) throw new Error("Invalid saved sample.");
    const vector = Float32Array.from(bytes, (byte) => byte.charCodeAt(0));
    const length = norm(vector);
    if (length <= 0) throw new Error("Empty saved sample.");
    return vector.map((value) => value / length);
  }

  function isPacked(data) {
    return typeof data === "string" && data.length === Math.ceil(dimensions / 3) * 4 &&
      /^[A-Za-z0-9+/]+=$/.test(data) && /[^A=]/.test(data);
  }

  function compile(labels, saved) {
    return labels.map((label) => ({
      label, samples: (saved[label] ?? []).map(unpack)
    }));
  }

  function classify(values, candidates) {
    const length = norm(values);
    if (!Number.isFinite(length) || length <= 0 || values.length !== dimensions) {
      return { label: "未确认", score: 0, uncertain: true };
    }
    const query = Float32Array.from(values, (value) => value / length);
    const ranked = candidates.map(({ label, samples }) => {
      let score = 0;
      for (const sample of samples) {
        let dot = 0;
        for (let i = 0; i < dimensions; i++) dot += query[i] * sample[i];
        score = Math.max(score, Math.min(1, dot));
      }
      return { label, score };
    }).sort((a, b) => b.score - a.score);
    const [first, second] = ranked;
    if (!first || !second || first.score < .7) return { label: "未确认", score: first?.score ?? 0, uncertain: true };
    return { ...first, uncertain: first.score - second.score < .08 };
  }

  return { maxSamples, pack, unpack, isPacked, compile, classify };
})();

if (typeof module === "object") module.exports = itemMatcher;
