"use strict";

const clipVision = (() => {
  const size = 224;
  const means = [.48145466, .4578275, .40821073];
  const deviations = [.26862954, .26130258, .27577711];
  // Asset versions are prefixes of the SHA-256 hashes of the uncompressed files.
  const vision = ["./real-photo-data-v6/vision.onnx", 89117001, "583fd1110a51"];
  const bank = ["./real-photo-data-v6/model.json", 1513856, "591e66b614cb"];
  const wasmSimd = ["./vendor/ort/ort-wasm-simd.wasm", 10595041, "f533b5f21790"];
  const wasm = ["./vendor/ort/ort-wasm.wasm", 9758086, "ebe7ec327f83"];
  let cachePromise;
  let extractorPromise;
  let ready = false;

  async function openCache() {
    try {
      return await caches.open("tool-return-check-model-assets");
    } catch {
      return null;
    }
  }

  async function unpack(response, compressed, length) {
    if (!compressed) return response.arrayBuffer();
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    const bytes = await new Response(stream).arrayBuffer();
    if (bytes.byteLength !== length) throw new Error("Incomplete compressed model asset.");
    return bytes;
  }

  async function loadAsset([path, length, version], compressed = typeof DecompressionStream === "function") {
    const url = new URL(compressed ? path + ".gz" : path, document.baseURI);
    url.searchParams.set("v", version);
    if (!cachePromise) cachePromise = openCache();
    const cache = await cachePromise;
    const saved = await cache?.match(url.href).catch(() => undefined);
    if (saved) {
      try {
        return await unpack(saved, compressed, length);
      } catch {
        await cache.delete(url.href).catch(() => {});
      }
    }

    const response = await fetch(url.href);
    if (compressed && response.status === 404) return loadAsset([path, length, version], false);
    if (!response.ok) throw new Error("Could not load " + url.pathname);
    const saving = cache?.put(url.href, response.clone()).catch(() => {});
    try {
      const bytes = await unpack(response, compressed, length);
      await saving;
      return bytes;
    } catch (error) {
      await saving;
      await cache?.delete(url.href).catch(() => {});
      throw error;
    }
  }

  async function loadBank() {
    return JSON.parse(new TextDecoder().decode(await loadAsset(bank)));
  }

  function supportsSimd() {
    // Use the same SIMD probe as the bundled ONNX Runtime.
    return WebAssembly.validate(new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 30, 1, 28,
      0, 65, 0, 253, 15, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 186, 1, 26, 11
    ]));
  }

  function load() {
    if (!extractorPromise) {
      extractorPromise = (async () => {
        if (!window.ort) throw new Error("ONNX Runtime did not load.");
        const runtime = supportsSimd() ? wasmSimd : wasm;
        const [modelBytes, runtimeBytes] = await Promise.all([loadAsset(vision), loadAsset(runtime)]);
        const wasmUrl = URL.createObjectURL(new Blob([runtimeBytes], { type: "application/wasm" }));
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.wasmPaths = { [runtime[0].split("/").pop()]: wasmUrl };
        let session;
        try {
          session = await ort.InferenceSession.create(new Uint8Array(modelBytes), { executionProviders: ["wasm"] });
        } finally {
          URL.revokeObjectURL(wasmUrl);
        }
        ready = true;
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

  return { size, load, loadBank, isReady: () => ready };
})();
