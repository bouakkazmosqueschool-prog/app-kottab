// Compare sparse luminance samples after compensating for translation.
// Low residual is inconclusive (e.g. a flat picture sliding in front of the camera).
type Box = { x:number; y:number; width:number; height:number };
const grid = 16;
const count = grid*grid;
export function motionMeter() {
  let reference: { x:number; y:number; w:number; h:number; light:Float32Array } | undefined;
  return (ctx:CanvasRenderingContext2D,box:Box) => {
    const x=Math.round(box.x+box.width/2);
    const y=Math.round(box.y+box.height/2);
    const w=reference?.w ?? Math.round(box.width*0.65);
    const h=reference?.h ?? Math.round(box.height*0.62);
    const radius=12;
    const stride=w+2*radius;
    const pixels=ctx.getImageData(x-Math.floor(w/2)-radius,y-Math.floor(h/2)-radius,stride,h+2*radius).data;
    const light=new Float32Array(count);
    const offsets=new Int32Array(count);
    const luminance=(i:number) => (pixels[i]*3+pixels[i+1]*6+pixels[i+2])/10;
    for(let i=0;i<count;i++) {
      const col=Math.floor((i%grid+0.5)*w/grid);
      const row=Math.floor((Math.floor(i/grid)+0.5)*h/grid);
      offsets[i]=4*((row+radius)*stride+col+radius);
      light[i]=luminance(offsets[i]);
    }
    if(!reference) {
      reference={x,y,w,h,light};
      pixels.fill(0);
      return 0;
    }
    let best=255;
    const differences=new Float32Array(count);
    for(let dy=-radius;dy<=radius;dy++) {
      for(let dx=-radius;dx<=radius;dx++) {
        const shift=4*(dy*stride+dx);
        let average=0;
        for(let i=0;i<count;i++) {
          differences[i]=luminance(offsets[i]+shift)-reference.light[i];
          average+=differences[i]/count;
        }
        let error=0;
        for(const value of differences) error+=Math.min(30,Math.abs(value-average));
        best=Math.min(best,error/count);
      }
    }
    pixels.fill(0);
    return best;
  };
}
