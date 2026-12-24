import assert from 'node:assert/strict';
import test from 'node:test';
import { faceTrack, recoverFrame } from '../src/lib/recoverFrame.ts';

test('two matching frontal references tolerate an isolated poor first sample, without drift',()=>{
  const track=faceTrack((a,b)=>Math.abs(a[0]-b[0]));
  track.check([0.9],0.3);
  assert.equal(track.started,false);
  for(const x of [0.31,0,0.01,-0.18,-0.29,-0.4]) track.check([x],0);
  assert.throws(()=>track.check([-0.51],0),/changed/);
  assert.throws(()=>track.check([0.64],0),/changed/);
});

test('a different face cannot become part of the initial reference',()=>{
  const track=faceTrack((a,b)=>Math.abs(a[0]-b[0]));
  track.check([0],0);
  assert.throws(()=>track.check([0.7],0),/changed/);
  track.check([0.1],0);
  assert.throws(()=>track.check([0.5],0),/changed/);
});

test('slow cameras can recover more than two consecutive missed frames',async()=>{
  let time=0;
  const result=await recoverFrame(async()=>{time+=550;return time>=2750?'fresh':null;},()=>time);
  assert.equal(result,'fresh');
});

test('the passive observation window does not consume recovery time',async()=>{
  let time=0;
  const calls:boolean[]=[];
  const result=await recoverFrame(async first=>{
    calls.push(first);
    time+=first?2100:420;
    return calls.length===3?'fresh':null;
  },()=>time);
  assert.equal(result,'fresh');
  assert.deepEqual(calls,[true,false,false]);
});

test('a prolonged absence or a late result cannot continue the scan',async()=>{
  let count=0;
  await assert.rejects(recoverFrame(async()=>{count++;return null;}),/framing/);
  assert.equal(count,6);
  let time=0;
  await assert.rejects(recoverFrame(async first=>{
    if(first) return null;
    time+=2601;
    return 'late';
  },()=>time),/framing/);
});

test('a changed face, a second person or cancellation stops recovery immediately',async()=>{
  for(const reason of ['changed','multiple','aborted']) {
    let count=0;
    await assert.rejects(recoverFrame(async first=>{
      count++;
      if(first) return null;
      throw new Error(reason);
    }),new RegExp(reason));
    assert.equal(count,2);
  }
});
