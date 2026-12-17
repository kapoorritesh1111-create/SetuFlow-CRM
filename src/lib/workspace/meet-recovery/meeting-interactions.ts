/** Per-call UI state: never persisted in CRM, Mail, or a transcript. */
export const meetingReactions = ['thumbs-up','heart','clap','celebrate','laugh'] as const;
export type MeetingReaction = typeof meetingReactions[number];
type Actor = string;
type Signal = {kind:'hand';raised:boolean;sequence:number} |
  {kind:'reaction';reaction:MeetingReaction;sequence:number};
const reactionPublic = new Set<string>(meetingReactions);
const reactionTtl = 3500;
const actorLimit = 32;
const visibleLimit = 12;
const cooldown = 450;
const actorFormat = /^[\w-]{1,100}$/;

export function parseMeetingInteraction(value:unknown):Signal|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const wire=value as Record<string,unknown>;
  if(!Number.isSafeInteger(wire.sequence)||Number(wire.sequence)<1||Object.keys(wire).length!==3)return null;
  const sequence=Number(wire.sequence);
  if(wire.kind==='hand'&&typeof wire.raised==='boolean')return {kind:'hand',raised:wire.raised,sequence};
  if(wire.kind==='reaction'&&typeof wire.reaction==='string'&&reactionPublic.has(wire.reaction))
    return {kind:'reaction',reaction:wire.reaction as MeetingReaction,sequence};
  return null;
}

export function createMeetingInteractions(now:()=>number){
  const actors=new Map<Actor,{hand:boolean;sequence:number;lastReaction:number}>();
  let pulses:{actor:Actor;reaction:MeetingReaction;expiresAt:number}[]=[];
  let participantsVisible=true;
  const purge=(time:number)=>{pulses=pulses.filter(x=>x.expiresAt>time);};
  return {
    // The caller must source this identity from the authenticated room adapter,
    // not from message JSON, a display name, or the parallel CRM chat.
    participantJoined(actor:Actor){
      if(!actorFormat.test(actor)||actors.has(actor)||actors.size>=actorLimit)return false;
      actors.set(actor,{hand:false,sequence:0,lastReaction:-Infinity});return true;
    },
    participantLeft(actor:Actor){
      actors.delete(actor);pulses=pulses.filter(x=>x.actor!==actor);
    },
    setParticipantsVisible(visible:boolean){participantsVisible=visible;},
    apply(actor:Actor,value:unknown){
      const signal=parseMeetingInteraction(value),member=actors.get(actor),time=now();
      if(!signal||!member||!Number.isFinite(time)||signal.sequence<=member.sequence)return false;
      member.sequence=signal.sequence;
      if(signal.kind==='hand'){member.hand=signal.raised;return true;}
      purge(time);
      if(time-member.lastReaction<cooldown)return false;
      member.lastReaction=time;
      pulses.push({actor,reaction:signal.reaction,expiresAt:time+reactionTtl});
      if(pulses.length>visibleLimit)pulses.shift();
      return true;
    },
    snapshot(){
      const time=now();if(Number.isFinite(time))purge(time);
      return {participantsVisible,raisedHands:[...actors].filter(([,x])=>x.hand).map(([actor])=>actor),
        reactions:pulses.map(x=>({...x}))};
    },
    reset(){actors.clear();pulses=[];participantsVisible=true;}
  };
}
