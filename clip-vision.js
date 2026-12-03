"use strict";

const clipVision = (() => {
  const size = 224;
  const means = [.48145466, .4578275, .40821073];
  const deviations = [.26862954, .26130258, .27577711];
  let extractorPromise;

  function load() {
    if (!extractorPromise) {
      extractorPromise = (async () => {
        if (!window.ort) throw new Error("ONNX Runtime did not load.");
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.wasmPaths = new URL("./vendor/ort/", document.baseURI).href;
        const session = await ort.InferenceSession.create("./real-photo-data-v6/vision.onnx", {
          executionProviders: ["wasm"]
        });
        return async (rgba) => {
          const plane = size * size;
          const pixels = new Float32Array(3 * plane);
          for (let channel = 0; channel < 3; channel++) {
            for (let i = 0; i < plane; i++) {
              pixels[channel * plane + i] = (rgba[4 * i + channel] / 255 - means[channel]) / deviations[channel];
            }
          }
          const image = new ort.Tensor("float32", pixels, [1, 3, size, size]);
          try {
            const { image_embeds: embedding } = await session.run({ pixel_values: image });
            const values = embedding.data;
            const vector = Array(1280).fill(0);
            // Store the two signs separately for the existing non-negative kernel features.
            for (let i = 0; i < 512; i++) {
              vector[i] = Math.max(0, values[i]);
              vector[i + 512] = Math.max(0, -values[i]);
            }
            embedding.dispose();
            return vector;
          } finally {
            image.dispose();
          }
        };
      })().catch((error) => { extractorPromise = null; throw error; });
    }
    return extractorPromise;
  }

  return { size, load };
})();
