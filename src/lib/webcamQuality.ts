type Box = { x:number; y:number; width:number; height:number };
type Point = { x:number; y:number };

export function aperture(eye:Point[]) {
  const gap=(i:number,j:number)=>Math.hypot(eye[i].x-eye[j].x,eye[i].y-eye[j].y);
  return (gap(1,5)+gap(2,4))/(2*gap(0,3));
}

// Sample small, eye-aligned patches. Compare after compensating for brightness
// and landmark jitter. The patches stay local to the active challenge.
export function eyePatch(ctx:CanvasRenderingContext2D,eye:Point[]) {
  const dx=eye[3].x-eye[0].x, dy=eye[3].y-eye[0].y;
  const side=Math.ceil(Math.hypot(dx,dy)*2);
  const x=Math.floor(eye[0].x+dx/2-side/2), y=Math.floor(eye[0].y+dy/2-side/2);
  const data=ctx.getImageData(x,y,side,side).data;
  const patch=new Float32Array(24*16);
  for(let i=0;i<patch.length;i++) {
    const u=(i%24-1.5)/20, v=(Math.floor(i/24)-7.5)/20;
    const j=4*(Math.round(eye[0].y-y+u*dy+v*dx)*side+Math.round(eye[0].x-x+u*dx-v*dy));
    patch[i]=(3*data[j]+6*data[j+1]+data[j+2])/10;
  }
  data.fill(0);
  return patch;
}

export function patchChange(a:Float32Array,b:Float32Array) {
  let best=255;
  for(let dx=-2;dx<=2;dx++) for(let dy=-2;dy<=2;dy++) {
    const shift=dy*24+dx;
    let sum=0,squares=0;
    for(let y=3;y<13;y++) for(let x=2;x<22;x++) {
      const i=y*24+x;
      const d=a[i]-b[i+shift];
      sum+=d;
      squares+=d*d;
    }
    best=Math.min(best,Math.sqrt(Math.max(0,squares/200-(sum/200)**2)));
  }
  return best;
}

// Look for a short local change in BOTH eyes while the nose stays stable.
// This only selects a candidate. Recheck its landmarks and identity afterwards.
export function blinkCandidate(delta:number[]) {
  const [left,right,nose]=delta;
  return Math.min(left,right)>=18 && nose<=10 && Math.min(left,right)>=nose*2.5;
}

// High contrast edges magnify subpixel jitter. Require a larger change there.
export function textureFloor(patch:Float32Array) {
  let sum=0,squares=0;
  for(const x of patch) {sum+=x;squares+=x*x;}
  return Math.max(18,0.46*Math.sqrt(Math.max(0,squares/patch.length-(sum/patch.length)**2)));
}

// Track a small square around the nose across fast frames. Subtract the same
// translation from both eyes before looking for independent eyelid changes.
export function noseTracker(ctx:CanvasRenderingContext2D,point:Point) {
  const radius=18, side=68;
  const x=Math.round(point.x)-side/2,y=Math.round(point.y)-side/2;
  function capture() {
    const pixels=ctx.getImageData(x,y,side,side).data;
    const light=new Uint8Array(side*side);
    for(let i=0;i<light.length;i++) light[i]=(3*pixels[4*i]+6*pixels[4*i+1]+pixels[4*i+2])/10;
    pixels.fill(0);
    return light;
  }
  const base=capture();
  return ()=>{
    const next=capture();
    let best=Infinity,dx=0,dy=0;
    for(let v=-radius;v<=radius;v++) for(let u=-radius;u<=radius;u++) {
      let sum=0,squares=0;
      const offset=v*side+u;
      for(let row=radius;row<side-radius;row+=2) for(let col=radius;col<side-radius;col+=2) {
        const i=row*side+col;
        const d=next[i+offset]-base[i];
        sum+=d;
        squares+=d*d;
      }
      const error=squares/256-(sum/256)**2;
      if(error<best) {best=error;dx=u;dy=v;}
    }
    return {dx,dy};
  };
}

// Use the jaw and brow line to remove excess background on the second capture.
// Keep the detector crop when the landmarks would truncate the face.
export function faceCrop(box:Box, jaw:Point[], brows:Point[], width:number, height:number):Box {
  const left=Math.min(...jaw.map(p=>p.x));
  const right=Math.max(...jaw.map(p=>p.x));
  const bottom=Math.max(...jaw.map(p=>p.y));
  const brow=Math.min(...brows.map(p=>p.y));
  const w=right-left, h=bottom-brow;
  const x=left-w*0.06, y=brow-h*0.35;
  if (!(w>box.width*0.55 && w<box.width*1.2 && h>box.height*0.4 &&
    h<box.height && x>=0 && y>=0 && right+w*0.06<=width && bottom+h*0.04<=height)) return box;
  return {x,y,width:w*1.12,height:h*1.39};
}

// Only warn about clipping or rapidly changing exposure. No skin-colour target.
export function exposure(pixels:Uint8ClampedArray, previous?:number) {
  let dark=0, bright=0, sum=0;
  const n=pixels.length/4;
  for(let i=0;i<pixels.length;i+=4) {
    const luma=(pixels[i]*3+pixels[i+1]*6+pixels[i+2])/10;
    if(luma<16) dark++;
    if(luma>244) bright++;
    sum+=luma;
  }
  const mean=sum/n;
  const issue=dark>n*0.35 ? 'dark' : bright>n*0.3 ? 'bright' :
    previous!==undefined && Math.abs(mean-previous)>18 ? 'changing' : undefined;
  return {mean,issue};
}
