import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';

env.wasm.numThreads = 1;
env.wasm.wasmPaths = '/clock-models/';
let session: Promise<InferenceSession> | undefined;

export function loadPresence() {
  session ??= InferenceSession.create('/anti-spoof/anti-spoof-mn3.onnx', {
    executionProviders: ['wasm'],
  }).catch(() => {
    session = undefined;
    throw new Error('model');
  });
  return session;
}

const side = 128;
const plane = side * side;
const mean = [151.2405,119.5950,107.8395];
const scale = [63.0105,56.4570,55.0035];

// Open Model Zoo anti-spoof-mn3, original ONNX: RGB, NCHW, class 0 = real.
export async function presenceScore(source: HTMLCanvasElement, box: { x:number; y:number; width:number; height:number }) {
  const model = await loadPresence();
  const crop = document.createElement('canvas');
  crop.width = crop.height = side;
  const context = crop.getContext('2d', { willReadFrequently:true })!;
  context.imageSmoothingQuality='high';
  context.drawImage(source,box.x,box.y,box.width,box.height,0,0,side,side);
  const rgb = context.getImageData(0,0,side,side).data;
  context.clearRect(0,0,side,side);
  const input = new Float32Array(plane*3);
  for (let c=0;c<3;c++) {
    for (let i=0;i<plane;i++) input[c*plane+i]=(rgb[4*i+c]-mean[c])/scale[c];
  }
  rgb.fill(0);
  const tensor = new Tensor('float32',input,[1,3,side,side]);
  try {
    const result = await model.run({actual_input_1:tensor});
    const output = result.output1;
    const real = Number(output.data[0]);
    const spoof = Number(output.data[1]);
    output.dispose();
    if (!(real>=0 && real<=1 && spoof>=0 && spoof<=1 && Math.abs(real+spoof-1)<0.001)) throw new Error();
    return real;
  } catch {
    throw new Error('model');
  } finally {
    input.fill(0);
    tensor.dispose();
  }
}
