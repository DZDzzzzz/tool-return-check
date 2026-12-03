"use strict";

const realPhotoModel = (() => {
  const scale = 10;

  function normalize(values) {
    const length = Math.hypot(...values);
    return values.map((value) => length > 0 ? value / length : 0);
  }

  function cosine(query, sample) {
    let dot = 0;
    for (let i = 0; i < query.length; i++) dot += query[i] * sample[i];
    return Math.max(0, Math.min(1, dot));
  }

  function similarity(query, samples) {
    return samples.reduce((best, sample) => Math.max(best, cosine(query, sample)), 0);
  }

  function predictKernel(model, candidates, values) {
    const { labels, kernel } = model;
    const vector = normalize(values);
    const scores = labels.map(() => 0);
    const nearest = labels.map(() => 0);
    let offset = 0;
    for (const [labelIndex, candidate] of candidates.entries()) {
      for (const sample of candidate.samples) {
        const value = cosine(vector, sample);
        const activation = value ** kernel.power + .01;
        nearest[labelIndex] = Math.max(nearest[labelIndex], value);
        for (let j = 0; j < scores.length; j++) scores[j] += activation * kernel.weights[offset++];
      }
    }
    const [first, second] = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]);
    const score = scores[first];
    const uncertain = score < kernel.scoreFloor || score - scores[second] < kernel.marginFloor ||
      nearest[first] < kernel.similarityFloor;
    return { label: labels[first], score, similarity: nearest[first], uncertain };
  }

  function predictPhoto(model, candidates, values) {
    if (model.type === "kernel") return predictKernel(model, candidates, values);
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

  async function confirmWithPrevious(prediction, similarityFloor, getPrevious) {
    if (!prediction.uncertain || prediction.similarity < similarityFloor) return prediction;
    try {
      const previous = await getPrevious();
      if (!previous.uncertain && previous.label === prediction.label) {
        return { ...prediction, uncertain: false, corroborated: true };
      }
    } catch (error) {
      console.warn("Secondary prediction is unavailable.", error);
    }
    return prediction;
  }

  return { predictPhoto, confirmWithPrevious, normalize, scale };
})();

if (typeof module === "object") module.exports = realPhotoModel;
