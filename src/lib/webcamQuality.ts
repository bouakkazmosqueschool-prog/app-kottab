type Box = { x:number; y:number; width:number; height:number };
type Point = { x:number; y:number };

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
