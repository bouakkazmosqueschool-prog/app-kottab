import assert from 'node:assert/strict';
import test from 'node:test';
import { exposure, faceCrop, patchChange } from '../src/lib/webcamQuality.ts';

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
