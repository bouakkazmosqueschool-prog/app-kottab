import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile } from 'node:fs/promises';

const destination = new URL('../public/clock-models/', import.meta.url);
await mkdir(destination, { recursive: true });
const model = await readFile(new URL('../public/anti-spoof/anti-spoof-mn3.onnx',import.meta.url));
if (createHash('sha384').update(model).digest('hex') !==
  '6de4534964b723397b3e8c995cadcf43bc007cc2f9930b95ae25f76adccece5d1d4d058d0b15117b9e4a9f758424f92a') {
  throw new Error('Unexpected anti-spoof-mn3 weights');
}
for (const runtime of ['ort-wasm-simd-threaded.wasm','ort-wasm-simd-threaded.mjs']) {
  await copyFile(new URL('../node_modules/onnxruntime-web/dist/'+runtime,import.meta.url), new URL(runtime,destination));
}
// Same TensorFlow.js version as the runtime bundled with face-api 1.7.15.
for (const suffix of ['', '-simd', '-threaded-simd']) {
  const file = 'tfjs-backend-wasm' + suffix + '.wasm';
  await copyFile(new URL('../node_modules/@tensorflow/tfjs-backend-wasm/dist/' + file, import.meta.url), new URL(file, destination));
}
for (const model of ['tiny_face_detector', 'ssd_mobilenetv1', 'face_landmark_68', 'face_recognition']) {
  for (const suffix of ['_model.bin', '_model-weights_manifest.json']) {
    const file = model + suffix;
    await copyFile(new URL('../node_modules/@vladmandic/face-api/model/' + file, import.meta.url), new URL(file, destination));
  }
}
