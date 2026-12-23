import * as api from '@vladmandic/face-api';

let loading: Promise<void[]> | undefined;
export async function loadModels() {
  loading ??= Promise.all([api.nets.tinyFaceDetector, api.nets.faceLandmark68Net, api.nets.faceRecognitionNet]
    .map(net => net.loadFromUri('/clock-models')));
  try { await loading; } catch { loading = undefined; throw new Error('model'); }
}

type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x-b.x, a.y-b.y);
const eye = (points: Point[]) => (distance(points[1], points[5]) + distance(points[2], points[4]))
  / (2 * distance(points[0], points[3]));

export function camera(video: HTMLVideoElement, signal: AbortSignal) {
  // Freeze one frame for all three networks. Never serialize the canvas.
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  let last = -1;
  let anchor: number[] | undefined;
  return async () => {
    do {
      await new Promise(resolve => setTimeout(resolve, 90));
      signal.throwIfAborted();
    } while (video.readyState < 2 || video.currentTime === last);
    last = video.currentTime;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.drawImage(video, 0, 0);
    const faces = await api.detectAllFaces(canvas, new api.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 }))
      .withFaceLandmarks().withFaceDescriptors();
    ctx.clearRect(0,0,canvas.width,canvas.height);
    signal.throwIfAborted();
    if (faces.length > 1) throw new Error('multiple');
    const face = faces[0];
    if (!face) {
      if (anchor) throw new Error('lost');
      return null;
    }
    const { box, score } = face.detection;
    if (score < 0.7 || box.width < canvas.width * 0.23 || box.x <= 1 || box.y <= 1
      || box.right >= canvas.width-1 || box.bottom >= canvas.height-1) {
      if (anchor) throw new Error('lost');
      return null;
    }
    const sample = Array.from(face.descriptor);
    // Only compare against this live sequence to clear the screen on a switch.
    if (anchor && api.euclideanDistance(anchor, sample) > 0.45) throw new Error('lost');
    anchor ??= sample;
    const mouth = face.landmarks.getMouth();
    const lips = distance(mouth[14],mouth[18]) / distance(mouth[0],mouth[6]);
    const eyes = (eye(face.landmarks.getLeftEye()) + eye(face.landmarks.getRightEye())) / 2;
    return { sample, eyes, lips };
  };
}

export async function challenge(read: ReturnType<typeof camera>, gesture: string, hint: (text:string)=>void) {
  const neutral = async () => {
    hint('انظر إلى الكاميرا وافتح عينيك وأغلق فمك');
    for (;;) {
      const frame = await read();
      if (frame && frame.eyes >= 0.21 && frame.lips <= 0.09) return frame;
    }
  };
  const start = await neutral();
  const blink = gesture === 'eyes';
  hint(blink ? 'أغمض عينيك لثانية ثم افتحهما' : 'افتح فمك لثانية ثم أغلقه');
  for (;;) {
    const frame = await read();
    if (!frame || (blink ? frame.eyes > 0.17 : frame.lips < 0.22)) continue;
    const end = await neutral();
    return { first:start.sample, motion:frame.sample, sample:end.sample,
      before:start.eyes, after:end.eyes, closed:start.lips, rest:end.lips,
      change:blink ? frame.eyes : frame.lips };
  }
}
