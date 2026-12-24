// Before displaying an identity only. A null result denotes a missed detection.
// Errors (another identity, multiple people, camera stopped) always propagate.
export async function recoverFrame<T>(capture:(first:boolean)=>Promise<T|null>,now=()=>performance.now()) {
  const first=await capture(true);
  if(first!==null) return first;
  const until=now()+2600;
  for(let attempt=0;attempt<5 && now()<until;attempt++) {
    const frame=await capture(false);
    if(now()>until) break;
    if(frame!==null) return frame;
  }
  throw new Error('framing');
}

// Freeze three consistent frontal observations. Never update them from later
// matches: a chain of small changes must not move the reference to a new person.
export function faceTrack(distance:(a:number[],b:number[])=>number) {
  const reference:number[][]=[];
  return {
    get started() { return reference.length>0; },
    check(sample:number[],angle:number) {
      const votes=reference.filter(frame=>distance(frame,sample)<=0.45).length;
      if(votes<Math.min(2,reference.length)) throw new Error('changed');
      if(reference.length<3 && Math.abs(angle)<=0.18) reference.push(sample);
    },
  };
}
