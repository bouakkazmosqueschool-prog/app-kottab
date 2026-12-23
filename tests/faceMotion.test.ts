import assert from 'node:assert/strict';
import test from 'node:test';
import { motionMeter } from '../src/lib/faceMotion.ts';

test('flat shifts and brightness changes are not independent facial motion', () => {
  const read = motionMeter();
  const frame = (shift: number, light: number, change=false) => ({
    getImageData(x: number,y: number,width: number,height: number) {
      const data = new Uint8ClampedArray(4*width*height);
      for (let i=0;i<width*height;i++) {
        const col=x+i%width-shift;
        const row=y+Math.floor(i/width);
        const value=(col*13+row*7)%150+light+(change && row>110 ? 40 : 0);
        data.fill(value,4*i,4*i+3);
      }
      return { data };
    },
  }) as CanvasRenderingContext2D;
  const box={x:60,y:60,width:100,height:100};
  assert.equal(read(frame(0,0),box),0);
  assert.equal(read(frame(7,12),box),0);
  assert.ok(read(frame(5,10,true),box)>3.5);
});
