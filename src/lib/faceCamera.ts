import { motionMeter } from './faceMotion';
import { aperture, exposure, eyePatch, faceCrop, patchChange } from './webcamQuality';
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
  const original=document.createElement('canvas');
  const full=original.getContext('2d',{willReadFrequently:true})!;
  let previousLight:number | undefined;
  let useLandmarks=false;
  let ready=false;
  let last = -1;
  let anchor: number[] | undefined;
  let lastValid = 0;
  let missed = false;

  return async (scanning = false, checkPresence = false, retryCrop = false) => {
    if(retryCrop) useLandmarks=true;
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
    if (original.width !== video.videoWidth || original.height !== video.videoHeight) {
      original.width = video.videoWidth;
      original.height = video.videoHeight;
      const ratio=Math.min(1,480/Math.min(original.width,original.height));
      canvas.width = Math.round(original.width*ratio);
      canvas.height = Math.round(original.height*ratio);
      ctx.imageSmoothingQuality='high';
    }
    // Keep motion and descriptors at the old scale. Use the same instant in HD for presence.
    full.drawImage(video,0,0);
    try {
      ctx.drawImage(original,0,0,canvas.width,canvas.height);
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
      if (!ready) {
        const pixels=ctx.getImageData(box.x+box.width*0.25,box.y+box.height*0.3,
          box.width*0.5,box.height*0.45).data;
        const light=exposure(pixels,previousLight);
        pixels.fill(0);
        const first=previousLight===undefined;
        previousLight=light.mean;
        if(light.issue==='dark') return adjust('الوجه مظلم. أضئ وجهك من الأمام وابتعد عن النافذة خلفك');
        if(light.issue==='bright') return adjust('الضوء قوي على الوجه. ابتعد قليلًا عن مصدر الضوء');
        if(first || light.issue) return adjust('انتظر لحظة حتى تستقرّ إضاءة الكاميرا');
        ready=true;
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
      const crop=useLandmarks ? faceCrop(box,face.landmarks.getJawOutline(),
        [...face.landmarks.getLeftEyeBrow(),...face.landmarks.getRightEyeBrow()],canvas.width,canvas.height) : box;
      const sx=original.width/canvas.width, sy=original.height/canvas.height;
      const scoreLive = checkPresence ? await presenceScore(original,{
        x:crop.x*sx,y:crop.y*sy,width:crop.width*sx,height:crop.height*sy,
      }) : null;
      signal.throwIfAborted();
      if (missed && performance.now()-lastValid > 1000) throw new Error('lost');
      missed = false;
      lastValid = performance.now();
      anchor ??= sample;
      show({ ...frame, valid:true });
      const eyes=[aperture(face.landmarks.getLeftEye()),aperture(face.landmarks.getRightEye())];
      const patches=checkPresence ? [eyePatch(ctx,face.landmarks.getLeftEye()),eyePatch(ctx,face.landmarks.getRightEye())] : [];
      return { sample, angle, scoreLive, residual, eyes, patches };
    } finally {
      full.clearRect(0,0,original.width,original.height);
      ctx.clearRect(0,0,canvas.width,canvas.height);
    }
  };
}

type Reader = ReturnType<typeof camera>;
type Frame = NonNullable<Awaited<ReturnType<Reader>>>;

type First = Omit<Frame,'eyes'|'patches'>;
function proof(first: First, motion: Frame, last: Frame) {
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
      hint('انظر مباشرة إلى العدسة. سنضبط إطار الوجه ونعيد التحقّق تلقائيًا');
      const settle=performance.now()+1500;
      while (performance.now()<settle) await read(true,false,true);
      continue;
    }
    hint('جارٍ التحقّق… ابقَ أمام الكاميرا');
    if (frames.length<3) await new Promise(resolve => setTimeout(resolve,140));
  }
  return { ...proof(frames[0],frames[1],frames[2]), recaptured };
}

export async function headCheck(read: Reader, previous: ReturnType<typeof proof>, direction: string, hint: Hint, requireEyes=false) {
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
      const turn=proof(first,turned,frame);
      const scores=turn.scores.map(v=>v??0);
      if (!requireEyes && scores[2]>=0.35 && scores.reduce((a,b)=>a+b,0)>=1.05 &&
        scores.filter(v=>v<0.10).length<2) return turn;
      return eyeCheck(read,first,turned,frame,hint,until+6000);
    }
  }
  throw new Error('step');
}

async function eyeCheck(read:Reader,first:First,turned:Frame,front:Frame,hint:Hint,until:number) {
  let baseline=front;
  let closed:Frame|undefined;
  hint('انظر إلى العدسة وافتح عينيك');
  while(performance.now()<until) {
    const frame=await read(true,true);
    if(!frame || Math.abs(frame.angle-first.angle)>0.075 || Math.abs(frame.angle)>0.15 ||
      (turned.angle-frame.angle)*Math.sign(turned.angle)<0.10) continue;
    if(!closed) {
      if(Math.min(...frame.eyes)>Math.min(...baseline.eyes)) baseline=frame;
      if(!baseline.eyes.every(v=>v>=0.14 && v<=0.6)) continue;
      hint('أغمض عينيك لثانية ثم افتحهما');
      if(frame.eyes.every((v,i)=>v<=baseline.eyes[i]*0.94 &&
        patchChange(baseline.patches[i],frame.patches[i])>=16) && Math.abs(frame.angle-baseline.angle)<=0.06) {
        closed=frame;
        hint('افتح عينيك وانظر إلى العدسة');
      }
    } else if(frame.eyes.every((v,i)=>v>=Math.max(baseline.eyes[i]*0.86,closed!.eyes[i]*1.045) && v<=0.6) &&
      Math.abs(frame.angle-baseline.angle)<=0.06 && Math.abs(frame.angle-closed.angle)<=0.06) {
      const delta=(f:Frame)=>baseline.patches.map((p,i)=>patchChange(p,f.patches[i]));
      const change=delta(closed), restored=delta(frame);
      if(!restored.every((v,i)=>v<=change[i]*0.75)) continue;
      return {...proof(first,turned,frame), eyes:[...baseline.eyes,...closed.eyes,...frame.eyes],
        eyeChanges:[...change,...restored],eyeAngles:[baseline.angle,closed.angle],closedSample:closed.sample};
    }
  }
  throw new Error('eyes');
}
