import { motionMeter } from './faceMotion';
import { loadPresence, presenceScore } from './passivePresence';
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
  await Promise.all([loadPresence(), ...[api.nets.tinyFaceDetector, api.nets.faceLandmark68Net, api.nets.faceRecognitionNet]
    .map(net => net.loadFromUri('/clock-models'))]);
}

let loading: Promise<void> | undefined;
export async function loadModels() {
  loading ??= initialize();
  try { await loading; } catch { loading = undefined; throw new Error('model'); }
}

type Point = { x: number; y: number };
// Project the nose tip on the eye axis, correcting for head tilt and mirrored preview.
function yaw(left: Point[], right: Point[], nose: Point) {
  const mid = (points:Point[]) => ({x:(points[0].x+points[3].x)/2,y:(points[0].y+points[3].y)/2});
  const a=mid(left), b=mid(right);
  const dx=b.x-a.x, dy=b.y-a.y;
  return 0.5-((nose.x-a.x)*dx+(nose.y-a.y)*dy)/(dx*dx+dy*dy);
}

type Hint = (text: string) => void;

export type FaceFrame = {
  width: number; height: number;
  box?: { x: number; y: number; width: number; height: number };
  valid: boolean;
};

export function camera(video: HTMLVideoElement, signal: AbortSignal, hint: Hint, show: (frame: FaceFrame) => void) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently:true })!;
  const motion = motionMeter();
  let last = -1;
  let anchor: number[] | undefined;
  let lastValid = 0;
  let missed = false;

  return async (scanning = false, checkPresence = false) => {
    function guide(text: string) {
      // One missed frame may be retried before showing a name. Never reuse it.
      if (anchor) {
        if (!scanning || missed || performance.now()-lastValid > 800) throw new Error('lost');
        missed = true;
      } else hint(text);
      return null;
    }
    const waiting = performance.now();
    do {
      await new Promise(resolve => setTimeout(resolve, scanning ? 20 : 60));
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
      const angle = yaw(face.landmarks.getLeftEye(),face.landmarks.getRightEye(),face.landmarks.getNose()[3]);
      if (!Number.isFinite(angle)) return adjust('انظر مباشرة إلى الكاميرا');
      const residual = checkPresence ? motion(ctx,box) : 0;
      const scoreLive = checkPresence ? await presenceScore(canvas,box) : null;
      signal.throwIfAborted();
      if (missed && performance.now()-lastValid > 1000) throw new Error('lost');
      missed = false;
      lastValid = performance.now();
      anchor ??= sample;
      show({ ...frame, valid:true });
      return { sample, angle, scoreLive, residual };
    } finally {
      ctx.clearRect(0,0,canvas.width,canvas.height);
    }
  };
}

type Reader = ReturnType<typeof camera>;
type Frame = NonNullable<Awaited<ReturnType<Reader>>>;

function proof(first: Frame, motion: Frame, last: Frame) {
  return { first:first.sample, motion:motion.sample, sample:last.sample,
    residuals:[motion.residual,last.residual],
    scores:[first.scoreLive,motion.scoreLive,last.scoreLive],
    angles:[first.angle,motion.angle,last.angle] };
}

export async function passiveScan(read: Reader, hint: Hint) {
  const frames: Frame[] = [];
  let recaptured = false;
  const until = performance.now()+12000;
  hint('انظر إلى الكاميرا بشكل طبيعي');
  while (frames.length<3) {
    if (performance.now()>until) throw new Error('step');
    const frame = await read(true,true);
    if (!frame) continue;
    if (Math.abs(frame.angle)>0.18) {
      hint('وجّه وجهك مباشرة نحو الكاميرا');
      frames.length=0;
      continue;
    }
    frames.push(frame);
    if (frames.length===3 && !recaptured && performance.now()+3500<until &&
      (frames.filter(f => (f.scoreLive ?? 0)<0.10).length>=2 ||
        frames.every(f => (f.scoreLive ?? 0)<0.35))) {
      // Allow exposure to settle once. Keep checking continuity during the adjustment.
      recaptured=true;
      frames.length=0;
      hint('واجه الضوء وقرّب وجهك قليلًا. سنعيد التحقّق تلقائيًا');
      const settle=performance.now()+1500;
      while (performance.now()<settle) await read(true);
      continue;
    }
    hint('جارٍ التحقّق… ابقَ أمام الكاميرا');
    if (frames.length<3) await new Promise(resolve => setTimeout(resolve,140));
  }
  return { ...proof(frames[0],frames[1],frames[2]), recaptured };
}

export async function headCheck(read: Reader, previous: ReturnType<typeof proof>, direction: string, hint: Hint) {
  if (direction!=='left' && direction!=='right') throw new Error('expired');
  const sign = direction==='right' ? 1 : -1;
  const first = { residual:0, sample:previous.sample, angle:previous.angles[2], scoreLive:previous.scores[2] };
  const until = performance.now()+14000;
  hint(sign===1 ? 'للتأكد، أدر رأسك قليلًا نحو يمينك' : 'للتأكد، أدر رأسك قليلًا نحو يسارك');
  let turned: Frame | undefined;
  while (performance.now()<until) {
    const frame = await read(true,true);
    if (!frame) continue;
    if (!turned && (frame.angle-first.angle)*sign>=0.13 && frame.angle*sign>=0.10) {
      turned=frame;
      hint('انظر إلى الكاميرا من جديد');
    } else if (turned && Math.abs(frame.angle-first.angle)<=0.075 && Math.abs(frame.angle)<=0.15 &&
      (turned.angle-frame.angle)*sign>=0.10) {
      return proof(first,turned,frame);
    }
  }
  throw new Error('step');
}
