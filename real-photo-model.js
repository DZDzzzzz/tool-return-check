"use strict";

const realPhotoModel = (() => {
  const scale = 10;

  function normalize(values) {
    const length = Math.hypot(...values);
    return values.map((value) => length > 0 ? value / length : 0);
  }

  function similarity(query, samples) {
    let best = 0;
    for (const sample of samples) {
      let dot = 0;
      for (let i = 0; i < query.length; i++) dot += query[i] * sample[i];
      best = Math.max(best, dot);
    }
    return Math.min(1, best);
  }

  function predictPhoto(model, candidates, values) {
    const { labels, weights, bias } = model;
    const vector = normalize(values);
    const scores = [...bias];
    for (let i = 0; i < vector.length; i++) {
      const offset = i * labels.length;
      for (let j = 0; j < labels.length; j++) scores[j] += vector[i] * scale * weights[offset + j];
    }
    const peak = Math.max(...scores);
    const exp = scores.map((value) => Math.exp(value - peak));
    const total = exp.reduce((sum, value) => sum + value, 0);
    const ranking = exp.map((value, index) => ({ label: labels[index], index, score: value / total }))
      .sort((a, b) => b.score - a.score);
    const [first, second] = ranking;
    const nearest = similarity(vector, candidates[first.index].samples);
    const uncertain = first.score < .55 || first.score - second.score < .15 || nearest < .58;
    return { label: first.label, score: first.score, similarity: nearest, uncertain };
  }

  return { predictPhoto, normalize, scale };
})();

if (typeof module === "object") module.exports = realPhotoModel;
