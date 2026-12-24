import assert from 'node:assert/strict';
import test from 'node:test';
import { recoverFrame } from '../src/lib/recoverFrame.ts';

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
  await assert.rejects(recoverFrame(async()=>{count++;return null;}),/lost/);
  assert.equal(count,3);
  let time=0;
  await assert.rejects(recoverFrame(async first=>{
    if(first) return null;
    time+=1501;
    return 'late';
  },()=>time),/lost/);
});

test('a changed face, a second person or cancellation stops recovery immediately',async()=>{
  for(const reason of ['lost','multiple','aborted']) {
    let count=0;
    await assert.rejects(recoverFrame(async first=>{
      count++;
      if(first) return null;
      throw new Error(reason);
    }),new RegExp(reason));
    assert.equal(count,2);
  }
});
