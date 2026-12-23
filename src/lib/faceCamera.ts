import * as api from '@vladmandic/face-api';

// face-api bundles the JS backend, but its declarations omit the backend controls.
const runtime = api.tf as typeof api.tf & {
  setWasmPaths(path: string): void;
  setBackend(name: string): Promise<boolean>;
  ready(): Promise<void>;
};
async function initialize() {
  // Avoid compiling WebGL shaders on the first live frame (especially software GL).
  runtime.setWasmPaths('/clock-models/');
  if (!await runtime.setBackend('wasm').catch(() => false)) {
    if (!await runtime.setBackend('webgl').catch(() => false)) await runtime.setBackend('cpu');
  }
  await runtime.ready();
  await Promise.all([api.nets.tinyFaceDetector, api.nets.faceLandmark68Net, api.nets.faceRecognitionNet]
    .map(net => net.loadFromUri('/clock-models')));
}

let loading: Promise<void> | undefined;
export async function loadModels() {
  loading ??= initialize();
  try { await loading; } catch { loading = undefined; throw new Error('model'); }
}

type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x-b.x, a.y-b.y);
const eye = (points: Point[]) => (distance(points[1], points[5]) + distance(points[2], points[4]))
  / (2 * distance(points[0], points[3]));

type Hint = (text: string) => void;

export type FaceFrame = {
  width: number; height: number;
  box?: { x: number; y: number; width: number; height: number };
  valid: boolean;
};

export function camera(video: HTMLVideoElement, signal: AbortSignal, hint: Hint, show: (frame: FaceFrame) => void) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently:true })!;
  let last = -1;
  let anchor: number[] | undefined;
  let lastValid = 0;
  let missed = false;

  return async (duringGesture = false) => {
    function guide(text: string) {
      // One missed frame may be retried before showing a name. Never reuse it.
      if (anchor) {
        if (!duringGesture || missed || performance.now()-lastValid > 800) throw new Error('lost');
        missed = true;
      } else hint(text);
      return null;
    }
    const waiting = performance.now();
    do {
      await new Promise(resolve => setTimeout(resolve, duringGesture ? 20 : 60));
      signal.throwIfAborted();
      if (performance.now()-waiting > 3000) throw new Error('stalled');
    } while (video.readyState < 2 || !video.videoWidth || !video.videoHeight || video.currentTime === last);
    last = video.currentTime;
    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    ctx.drawImage(video, 0, 0);
    try {
      // Detect first so low-quality or group frames never reach the descriptor network.
      const detect = async (inputSize: number, scoreThreshold: number) => {
        const results = await api.detectAllFaces(canvas, new api.TinyFaceDetectorOptions({ inputSize, scoreThreshold })).run();
        signal.throwIfAborted();
        if (results.length > 1) throw new Error('multiple');
        return results[0];
      };
      const primary = await detect(416,0.4);
      const detection = primary ?? await detect(320,0.4);
      const frame = { width:canvas.width, height:canvas.height, box:detection?.box };
      if (!detection) {
        show({ ...frame, valid:false });
        return guide('لم يظهر وجه بعد. واجه الضوء ووسّط وجهك في الصورة');
      }
      const { box, score } = detection;
      const adjust = (message: string) => {
        show({ ...frame, valid:false });
        return guide(message);
      };
      if (box.width < Math.min(canvas.width,canvas.height)*0.25)
        return adjust('اقترب قليلًا من الكاميرا');
      if (box.x <= 1 || box.y <= 1 || box.right >= canvas.width-1 || box.bottom >= canvas.height-1)
        return adjust('ابتعد قليلًا حتى يظهر وجهك بالكامل');
      if (score < 0.7) {
        // A weak box must be independently located at the other scale.
        const other = (await detect(primary ? 320 : 512,0.3))?.box;
        if (!other) return adjust('حسّن الإضاءة واقترب قليلًا من الكاميرا');
        if (Math.abs(other.x+other.width/2-box.x-box.width/2)>box.width*0.3 ||
            Math.abs(other.y+other.height/2-box.y-box.height/2)>box.height*0.3) throw new Error('multiple');
      }
      // Use real promises between networks so a failed stage rejects instead of hanging.
      const detected = api.extendWithFaceDetection({}, detection);
      const landmarks = await new api.DetectAllFaceLandmarksTask(Promise.resolve([detected]),canvas,false).run();
      signal.throwIfAborted();
      if (!landmarks.length) return adjust('انظر مباشرة إلى الكاميرا');
      const [face] = await new api.ComputeAllFaceDescriptorsTask(Promise.resolve(landmarks),canvas).run();
      signal.throwIfAborted();
      const sample = Array.from(face.descriptor);
      if (sample.length !== 128 || !sample.every(Number.isFinite)) throw new Error('model');
      if (anchor && api.euclideanDistance(anchor, sample) > 0.45) throw new Error('lost');
      const mouth = face.landmarks.getMouth();
      // Average three vertical gaps on each lip contour, normalized by mouth width.
      const width = distance(mouth[0],mouth[6]);
      const gap = (a: number,b: number) => distance(mouth[a],mouth[b])/width;
      const lips = (gap(13,19)+gap(14,18)+gap(15,17))/3;
      const outer = (gap(2,10)+gap(3,9)+gap(4,8))/3;
      const eyes = (eye(face.landmarks.getLeftEye()) + eye(face.landmarks.getRightEye())) / 2;
      if (!Number.isFinite(lips+outer+eyes)) return adjust('انظر مباشرة إلى الكاميرا');
      if (missed && performance.now()-lastValid > 1000) throw new Error('lost');
      missed = false;
      lastValid = performance.now();
      anchor ??= sample;
      show({ ...frame, valid:true });
      return { sample, eyes, lips, outer };
    } finally {
      ctx.clearRect(0,0,canvas.width,canvas.height);
    }
  };
}

export async function challenge(read: ReturnType<typeof camera>, gesture: string, hint: Hint, progress: (value: number | null) => void) {
  if (gesture !== 'mouth' && gesture !== 'double') throw new Error('expired');
  type Frame = NonNullable<Awaited<ReturnType<typeof read>>>;
  async function neutral(label: string, motion?: Frame) {
    const until = performance.now()+10000;
    hint(label);
    while (performance.now()<until) {
      const frame = await read(true);
      if (!frame) continue;
      if (frame.eyes < 0.14 || frame.eyes > 0.65) {
        hint('ظهر وجهك. انظر مباشرة إلى الكاميرا وافتح عينيك');
      } else if (frame.lips > 0.16 || (motion && (motion.lips-frame.lips < 0.04 || motion.outer-frame.outer < 0.045))) {
        hint('أطبق شفتيك برفق دون ابتسام واثبت');
      } else return frame;
    }
    throw new Error('step');
  }
  async function open(label: string, base: Frame) {
    const until = performance.now()+10000;
    hint(label);
    let smallMovement = false;
    progress(0);
    while (performance.now()<until) {
      const frame = await read(true);
      if (!frame) { smallMovement = false; continue; }
      const innerGain = frame.lips-base.lips;
      const outerGain = frame.outer-base.outer;
      const clear = frame.lips >= 0.12 && innerGain >= 0.08 && outerGain >= 0.085;
      const moving = frame.lips >= 0.085 && frame.lips <= 1 && innerGain >= 0.05 && outerGain >= 0.06;
      // A smaller movement must persist across two independently analyzed frames.
      if (moving && (clear || smallMovement)) {
        progress(1);
        return frame;
      }
      smallMovement = moving;
      const change = Math.min(innerGain / Math.max(0.05,0.085-base.lips),outerGain / 0.06);
      progress(Math.max(0,Math.min(0.99,change)));
      hint(moving ? 'اثبت لحظة' : change > 0.25 ? 'افتح فمك أكثر قليلًا واثبت' :
        performance.now() > until-6500 ? 'أغلق فمك ثم افتحه ببطء مع إبقاء رأسك ثابتًا' : label);
    }
    throw new Error('step');
  }
  const start = await neutral('ضع وجهك وسط الصورة وأغلق فمك');
  const motion = await open('افتح فمك قليلًا واثبت لحظة',start);
  const middle = await neutral('أغلق فمك الآن واثبت',motion);
  const again = gesture === 'double' ? await open('افتح فمك مرة ثانية واثبت',middle) : null;
  const end = again ? await neutral('أغلق فمك مرة أخرى واثبت',again) : middle;
  progress(null);
  return { first:start.sample, motion:motion.sample, sample:end.sample,
    before:start.eyes, after:end.eyes, closed:start.lips, rest:end.lips, change:motion.lips,
    outerStart:start.outer, outerOpen:motion.outer, outerEnd:end.outer,
    ...(again && { middle:middle.sample, again:again.sample, between:middle.lips, second:again.lips,
      outerMiddle:middle.outer, outerSecond:again.outer }) };
}
