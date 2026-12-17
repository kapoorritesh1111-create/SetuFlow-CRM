// One speaker's lack of eligible audio never settles another speaker's input.
// Callers must supply verified meeting/track state, not client claims or arrival timestamps.
type Source = {
  participantId:string;
  role:'organizer'|'guest';
  eligibleSinceMs:number|null;
  consent:'acknowledged'|'pending'|'declined'|'revoked';
  currentPublicationId:string|null;
  currentEpoch:number;
  muted:boolean;
};

type ProvenAudio = {
  participantId:string;
  publicationId:string;
  epoch:number;
  firstCapturedAtMs:number;
  lastCapturedAtMs:number;
  trustedCaptureTime:boolean;
  hasSpeech:boolean;
};

export function eligibleTranscriptSources(sources:readonly Source[], inputs:readonly ProvenAudio[],
  window:{startMs:number;endMs:number}) {
  const t=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
  if(!t(window.startMs)||!t(window.endMs)||window.endMs<=window.startMs)return [];
  const seen=new Set<string>();
  const ambiguous=new Set<string>();
  for(const s of sources) {
    if(seen.has(s.participantId))ambiguous.add(s.participantId);
    seen.add(s.participantId);
  }
  const eligible=new Map(sources.filter(s=>!ambiguous.has(s.participantId)&&!!s.participantId&&
    s.consent==='acknowledged'&&s.muted===false&&!!s.currentPublicationId&&t(s.currentEpoch)&&
    t(s.eligibleSinceMs)&&s.eligibleSinceMs!<window.endMs).map(s=>[s.participantId,s]));
  return inputs.filter(a=>{
    const s=eligible.get(a.participantId);
    return !!s&&a.publicationId===s.currentPublicationId&&a.epoch===s.currentEpoch&&
      a.trustedCaptureTime===true&&a.hasSpeech===true&&t(a.firstCapturedAtMs)&&t(a.lastCapturedAtMs)&&
      a.firstCapturedAtMs>=Math.max(window.startMs,s.eligibleSinceMs!)&&a.lastCapturedAtMs>=a.firstCapturedAtMs&&
      a.lastCapturedAtMs<window.endMs;
  });
}
