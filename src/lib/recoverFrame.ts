// Before displaying an identity only. A null result denotes a missed detection.
// Errors (another identity, multiple people, camera stopped) always propagate.
export async function recoverFrame<T>(capture:(first:boolean)=>Promise<T|null>,now=()=>performance.now()) {
  const first=await capture(true);
  if(first!==null) return first;
  const until=now()+1500;
  for(let attempt=0;attempt<2 && now()<until;attempt++) {
    const frame=await capture(false);
    if(now()>until) break;
    if(frame!==null) return frame;
  }
  throw new Error('lost');
}
