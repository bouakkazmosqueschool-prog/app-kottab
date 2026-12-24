import { motionMeter } from './faceMotion';
import { faceTrack, recoverFrame } from './recoverFrame';
import { aperture, blinkCandidate, exposure, eyePatch, faceCrop, noseTracker, patchChange, textureFloor } from './webcamQuality';
import { loadPresence, presenceScore } from './passivePresence';
import * as api from '@vladmandic/face-api';

// face-api bundles the JS backend, but its declarations omit the backend controls.
const runtime = api.tf as typeof api.tf & {
  setWasmPaths(path: string): void;
  setBackend(name: string): Promise<boolean>;
  ready(): Promise<void>;
};
let secondaryReady=false;
async function initialize() {
  // Avoid compiling WebGL shaders on the first live frame (especially software GL).
  runtime.setWasmPaths('/clock-models/');
  if (!await runtime.setBackend('wasm').catch(() => false)) {
    if (!await runtime.setBackend('webgl').catch(() => false)) await runtime.setBackend('cpu');
  }
  await runtime.ready();
  await Promise.all([loadPresence(), ...[api.nets.tinyFaceDetector, api.nets.faceLandmark68Net, api.nets.faceRecognitionNet]
    .map(net => net.loadFromUri('/clock-models'))]);
  // The normal path can start while the optional second detector downloads.
  void api.nets.ssdMobilenetv1.loadFromUri('/clock-models').then(()=>{
    secondaryReady=true;
  }).catch(()=>{ secondaryReady=false; });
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

export function camera(video: HTMLVideoElement, signal: AbortSignal, hint: Hint, show: (frame: FaceFrame) => void, attendance:boolean) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently:true })!;
  let motion = motionMeter();
  const original=document.createElement('canvas');
  const full=original.getContext('2d',{willReadFrequently:true})!;
  let previousLight:number | undefined;
  let useLandmarks=false;
  let ready=false;
  let last = -1;
  let anchor: number[] | undefined;
  const tracking=faceTrack((a,b)=>api.euclideanDistance(a,b));
  const started=()=>attendance ? tracking.started : !!anchor;

  let regions:Point[][]=[];
  let track:ReturnType<typeof noseTracker>|undefined;
  async function capture(scanning:boolean, checkPresence:boolean, retryCrop:boolean, baseline?:Float32Array[]) {
    if(retryCrop) {
      useLandmarks=true;
      if(!baseline) motion=motionMeter();
    }
    function guide(text: string) {
      if (started() && !scanning) throw new Error('framing');
      if (!started() || attendance) hint(text);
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
    let noseChange:number|undefined;
    try {
      if(baseline && track) {
        // Inspect intermediate webcam frames without running all networks on each one.
        // Only the candidate is kept, until the normal full-face checks below.
        const end=performance.now()+1650;
        const floors=baseline.slice(0,2).map(textureFloor);
        while(performance.now()<end) {
          signal.throwIfAborted();
          if(video.readyState>=2 && video.currentTime!==last) {
            last=video.currentTime;
            ctx.drawImage(video,0,0,canvas.width,canvas.height);
            const {dx,dy}=track();
            const delta=regions.map((points,i)=>patchChange(baseline[i],
              eyePatch(ctx,points.map(p=>({x:p.x+dx,y:p.y+dy})))));
            if(blinkCandidate(delta) && floors.every((floor,i)=>delta[i]>=floor)) {
              noseChange=delta[2];
              break;
            }
          }
          await new Promise(resolve=>setTimeout(resolve,24));
        }
      }
      signal.throwIfAborted();
      full.drawImage(video,0,0);
      ctx.drawImage(original,0,0,canvas.width,canvas.height);
      // Detect first so low-quality or group frames never reach the descriptor network.
      const detect = async (inputSize: number, scoreThreshold: number) => {
        const results = await api.detectAllFaces(canvas, new api.TinyFaceDetectorOptions({ inputSize, scoreThreshold })).run();
        signal.throwIfAborted();
        if (results.length > 1) throw new Error('multiple');
        return results[0];
      };
      const primary = await detect(416,0.4);
      let detection = primary ?? await detect(320,0.4);
      const inBounds=(box:NonNullable<typeof detection>['box'])=>box.x>1 && box.y>1 &&
        box.right<canvas.width-1 && box.bottom<canvas.height-1;
      // Use the complete frame so a second visible face cannot be cropped out.
      if(secondaryReady && (!detection || detection.score<0.7 || !inBounds(detection.box))) {
        const alternatives=await api.detectAllFaces(canvas,
          new api.SsdMobilenetv1Options({minConfidence:0.5,maxResults:3})).run();
        signal.throwIfAborted();
        if(alternatives.length>1) throw new Error('multiple');
        const other=alternatives[0];
        if(other && detection) {
          const a=detection.box,b=other.box;
          if(Math.abs(a.x+a.width/2-b.x-b.width/2)>a.width*0.3 ||
            Math.abs(a.y+a.height/2-b.y-b.height/2)>a.height*0.3) throw new Error('multiple');
        }
        if(other && other.score>=0.8 && inBounds(other.box)) detection=other;
      }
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
      if (!inBounds(box))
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
      const angle = yaw(face.landmarks.getLeftEye(),face.landmarks.getRightEye(),face.landmarks.getNose()[3]);
      if (!Number.isFinite(angle)) return adjust('انظر مباشرة إلى الكاميرا');
      if(attendance) {
        // The exposure/warmup read precedes the ticket. It is not identity evidence.
        if(scanning || tracking.started) tracking.check(sample,angle);
      } else if(anchor && api.euclideanDistance(anchor,sample)>0.45) throw new Error('changed');
      const residual = checkPresence ? motion(ctx,box) : 0;
      const crop=useLandmarks ? faceCrop(box,face.landmarks.getJawOutline(),
        [...face.landmarks.getLeftEyeBrow(),...face.landmarks.getRightEyeBrow()],canvas.width,canvas.height) : box;
      const sx=original.width/canvas.width, sy=original.height/canvas.height;
      const scoreLive = checkPresence ? await presenceScore(original,{
        x:crop.x*sx,y:crop.y*sy,width:crop.width*sx,height:crop.height*sy,
      }) : null;
      signal.throwIfAborted();
      if(!attendance) anchor ??= sample;
      show({ ...frame, valid:true });
      const eyes=[aperture(face.landmarks.getLeftEye()),aperture(face.landmarks.getRightEye())];
      const nose=face.landmarks.getNose();
      track=checkPresence ? noseTracker(ctx,nose[3]) : undefined;
      regions=[face.landmarks.getLeftEye(),face.landmarks.getRightEye(),[nose[4],nose[5],nose[7],nose[8]]];
      const patches=checkPresence ? regions.map(points=>eyePatch(ctx,points)) : [];
      return { sample, angle, scoreLive, residual, eyes, patches, noseChange };
    } finally {
      full.clearRect(0,0,original.width,original.height);
      ctx.clearRect(0,0,canvas.width,canvas.height);
    }
  }
  return async (scanning=false, checkPresence=false, retryCrop=false, baseline?:Float32Array[]) => {
    if(!scanning || !started()) return capture(scanning,checkPresence,retryCrop,baseline);
    // A replacement must be a fresh, fully verified frame. Never replay the
    // candidate eye patches or reset the identity anchor after an interruption.
    return recoverFrame(first=>capture(true,checkPresence,first && retryCrop,first ? baseline : undefined));
  };
}

type Reader = ReturnType<typeof camera>;
type Frame = NonNullable<Awaited<ReturnType<Reader>>>;

type First = Omit<Frame,'eyes'|'patches'|'noseChange'>;
function proof(first: First, motion: Frame, last: Frame) {
  return { first:first.sample, motion:motion.sample, sample:last.sample,
    residuals:[motion.residual,last.residual],
    scores:[first.scoreLive,motion.scoreLive,last.scoreLive],
    angles:[first.angle,motion.angle,last.angle] };
}

export async function passiveScan(read: Reader, hint: Hint, attendance:boolean) {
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
    if (frames.length===3 && performance.now()+4000<until) {
      const scores=frames.map(f=>f.scoreLive??0);
      const weak=scores.filter(v=>v<0.1).length>=2 || Math.max(...scores)<0.35;
      const doubt=Math.min(...scores)<0.75 || scores.reduce((a,b)=>a+b,0)<2.7 ||
        Math.min(frames[1].residual,frame.residual)<3.5 ||
        api.euclideanDistance(frames[0].sample,frames[1].sample)<0.005 ||
        api.euclideanDistance(frames[1].sample,frame.sample)<0.005;
      if(attendance && doubt && Math.abs(frame.angle)<=0.15 && frame.eyes.every(v=>v>=0.14 && v<=0.6)) {
        hint('جارٍ التحقّق من الحضور… انظر إلى الكاميرا');
        const peak=await read(true,true,weak,frame.patches);
        if(!peak) throw new Error('lost');
        if(peak.noseChange!==undefined && Math.abs(peak.angle)<=0.15) {
          // The final pre-blink observation may already show closing eyelids.
          const front=frames.filter(f=>Math.abs(f.angle)<=0.15 && Math.abs(f.angle-peak.angle)<0.055 &&
            f.eyes.every((v,i)=>v>=0.14 && v<=0.6 && peak.eyes[i]<v*0.94))
            .sort((a,b)=>Math.min(...b.eyes)-Math.min(...a.eyes))[0];
          for(let attempt=0;front && attempt<2;attempt++) {
            const back=await read(true,true);
            if(!back) throw new Error('lost');
            if(Math.abs(back.angle)<=0.15 && Math.abs(back.angle-front.angle)<0.055 &&
              Math.abs(back.angle-peak.angle)<0.055 && back.eyes.every((v,i)=>v<=0.6 &&
                v>Math.max(front.eyes[i]*0.86,peak.eyes[i]*1.045))) {
              const evidence=eyeEvidence(front,peak,back);
              const [a,b,c,d]=evidence.eyeChanges;
              if(blinkCandidate([a,b,peak.noseChange]) && c<a*0.65 && d<b*0.65 &&
                api.euclideanDistance(peak.sample,back.sample)>0.01) {
                return {...proof(front,peak,back),...evidence,noseChange:peak.noseChange,recaptured:weak};
              }
            }
          }
        }
      }
      if(!recaptured && (attendance ? doubt : weak) && performance.now()+2200<until) {
        recaptured=true;
        frames.length=0;
        hint('ابقَ أمام الكاميرا… نعيد المسح تلقائيًا');
        await read(true,false,true);
        continue;
      }
    }
    hint('جارٍ التحقّق… ابقَ أمام الكاميرا');
    if (frames.length<3) await new Promise(resolve => setTimeout(resolve,140));
  }
  return { ...proof(frames[0],frames[1],frames[2]), recaptured };
}

function eyeEvidence(front:Frame,closed:Frame,back:Frame) {
  const delta=(f:Frame)=>front.patches.slice(0,2).map((p,i)=>patchChange(p,f.patches[i]));
  return {eyes:[...front.eyes,...closed.eyes,...back.eyes],eyeChanges:[...delta(closed),...delta(back)],
    eyeAngles:[front.angle,closed.angle],closedSample:closed.sample};
}

export async function enrollmentCheck(read: Reader, previous: ReturnType<typeof proof>, direction: string, hint: Hint, requireEyes=false) {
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
      const evidence=eyeEvidence(baseline,closed,frame);
      const [a,b,c,d]=evidence.eyeChanges;
      if(c>a*0.75 || d>b*0.75) continue;
      return {...proof(first,turned,frame),...evidence};
    }
  }
  throw new Error('eyes');
}
