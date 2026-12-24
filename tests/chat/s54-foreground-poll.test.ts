import test from 'node:test';
import assert from 'node:assert/strict';
import { startForegroundPoll } from '../../src/lib/chat/foreground-poll';
test('no overlap on timers or visibility; hidden tabs pause and foreground resumes', async () => {
  let count=0;
  let release: () => void = () => {};
  const listeners=new Set<()=>void>();
  const doc={visibilityState:'visible',addEventListener:(_name: string,cb:()=>void)=>listeners.add(cb),removeEventListener:(_name:string,cb:()=>void)=>listeners.delete(cb)};
  let timer=()=>{};let cleared=false;
  const timers={setInterval:(cb:()=>void)=>{timer=cb;return 5;},clearInterval:()=>{cleared=true;}};
  const stop=startForegroundPoll(()=>{count++;return new Promise<void>(r=>{release=r;});},15000,doc as any,timers as any);
  assert.equal(count,1);timer(); listeners.forEach(l=>l());assert.equal(count,1);
  release();await Promise.resolve();doc.visibilityState='hidden';timer();assert.equal(count,1);
  doc.visibilityState='visible';listeners.forEach(l=>l());assert.equal(count,2);
  stop();release();await Promise.resolve();timer();assert.equal(count,2);assert.equal(listeners.size,0);assert.equal(cleared,true);
});
