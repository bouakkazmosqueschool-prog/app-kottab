import assert from 'node:assert/strict';
import test from 'node:test';
import { blinkCandidate, exposure, faceCrop, noseTracker, patchChange } from '../src/lib/webcamQuality.ts';

test('tracking removes common horizontal and vertical motion despite brightness change',()=>{
  let dx=0,dy=0;
  const ctx={getImageData(x:number,y:number,w:number,h:number) {
    const data=new Uint8ClampedArray(4*w*h);
    for(let i=0;i<w*h;i++) {
      const a=x+i%w-dx,b=y+Math.floor(i/w)-dy;
      data.fill((a*a*7+b*b*11+a*b)%175+dx,4*i,4*i+3);
    }
    return {data};
  }} as CanvasRenderingContext2D;
  const track=noseTracker(ctx,{x:150,y:130});
  dx=13;dy=-6;
  assert.deepEqual(track(),{dx,dy});
});

test('both eyes must change independently from the central face',()=>{
  assert.equal(blinkCandidate([25,23,4]),true);
  assert.equal(blinkCandidate([25,2,4]),false);
  assert.equal(blinkCandidate([25,23,20]),false);
  assert.equal(blinkCandidate([1,1,0]),false);
});

test('translation and exposure alone cannot count as a blink',()=>{
  const patch=(shift:number,light:number)=>Float32Array.from({length:384},(_,i)=>((i-shift)*19)%160+light);
  const first=patch(0,20);
  assert.equal(patchChange(first,patch(1,60)),0);
  assert.ok(patchChange(first,new Float32Array(384).fill(120))>16);
});

test('webcam waits for stable exposure and detects clipped regions',()=>{
  const pixels=(light:number)=>new Uint8ClampedArray(400).fill(light);
  assert.equal(exposure(pixels(10)).issue,'dark');
  assert.equal(exposure(pixels(250)).issue,'bright');
  assert.equal(exposure(pixels(90),55).issue,'changing');
  for(const light of [30,75,160,220]) assert.equal(exposure(pixels(light),light+4).issue,undefined);
});

test('retry crop covers the jaw and forehead, falling back at image edges',()=>{
  const box={x:50,y:20,width:240,height:300};
  const jaw=[{x:80,y:125},{x:170,y:290},{x:260,y:125}];
  const crop=faceCrop(box,jaw,[{x:170,y:120}],640,480);
  assert.ok(crop.width<box.width && crop.x<80 && crop.x+crop.width>260);
  assert.ok(crop.y<120 && crop.y+crop.height>290);
  assert.equal(faceCrop(box,jaw,[{x:170,y:35}],640,480),box);
  assert.equal(faceCrop(box,[],[],640,480),box);
});
