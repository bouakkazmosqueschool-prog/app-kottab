import { copyFile, mkdir } from 'node:fs/promises';

const destination = new URL('../public/clock-models/', import.meta.url);
await mkdir(destination, { recursive: true });
// Same TensorFlow.js version as the runtime bundled with face-api 1.7.15.
for (const suffix of ['', '-simd', '-threaded-simd']) {
  const file = 'tfjs-backend-wasm' + suffix + '.wasm';
  await copyFile(new URL('../node_modules/@tensorflow/tfjs-backend-wasm/dist/' + file, import.meta.url), new URL(file, destination));
}
for (const model of ['tiny_face_detector', 'face_landmark_68', 'face_recognition']) {
  for (const suffix of ['_model.bin', '_model-weights_manifest.json']) {
    const file = model + suffix;
    await copyFile(new URL('../node_modules/@vladmandic/face-api/model/' + file, import.meta.url), new URL(file, destination));
  }
}
