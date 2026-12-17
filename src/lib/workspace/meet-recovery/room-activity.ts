import {meetingReactions,type MeetingReaction} from './meeting-interactions';

export const meetActivityTopic='setu.meet.room-activity.v1';
export const messageLimit=300;
type Payload={kind:'hand';raised:boolean}|{kind:'reaction';reaction:MeetingReaction}|{kind:'chat';text:string};
type Item=Payload&{sequence:number};
type Member={name:string;hand:boolean;seen:Partial<Record<Payload['kind'],number>>;lastChat:number;lastReaction:number};
export type MeetActivity={raised:string[];reactions:{id:string;name:string;reaction:MeetingReaction;until:number}[];messages:{id:string;name:string;text:string;local:boolean}[]};
export const emptyMeetActivity=():MeetActivity=>({raised:[],reactions:[],messages:[]});
const maxBytes=1250;
const emoji=new Set<string>(meetingReactions);
const decoder=new TextDecoder('utf-8',{fatal:true});
const encoder=new TextEncoder();

function message(value:unknown){
  if(typeof value!=='string'||value.length>messageLimit)return null;
  const cleaned=value.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu,' ').trim();
  return cleaned||null;
}
function parse(value:unknown):Item|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const v=value as Record<string,unknown>;
  if(Object.keys(v).length!==3||!Number.isSafeInteger(v.sequence)||Number(v.sequence)<1)return null;
  const sequence=Number(v.sequence);
  if(v.kind==='hand'&&typeof v.raised==='boolean')return {kind:'hand',raised:v.raised,sequence};
  if(v.kind==='reaction'&&typeof v.reaction==='string'&&emoji.has(v.reaction))return {kind:'reaction',reaction:v.reaction as MeetingReaction,sequence};
  const text=message(v.text);
  if(v.kind==='chat'&&text)return {kind:'chat',text,sequence};
  return null;
}
export function decodeMeetActivity(bytes:Uint8Array){
  if(bytes.length===0||bytes.length>maxBytes)return null;
  try{return parse(JSON.parse(decoder.decode(bytes)));}catch{return null;}
}

export function createMeetActivity(clock:()=>number){
  const members=new Map<string,Member>();
  const sequences: Record<Payload['kind'],number>={hand:0,reaction:0,chat:0};
  let localId='';
  let activity=emptyMeetActivity();
  const purge=(now:number)=>{activity.reactions=activity.reactions.filter(row=>row.until>now);};
  return {
    people(list:readonly {id:string;name:string;local:boolean}[]){
      const ids=new Set(list.map(p=>p.id));
      for(const id of members.keys())if(!ids.has(id))members.delete(id);
      for(const p of list.slice(0,32)){
        if(p.local)localId=p.id;
        const state=members.get(p.id);
        if(state)state.name=p.name;
        else members.set(p.id,{name:p.name,hand:false,seen:{},lastChat:-Infinity,lastReaction:-Infinity});
      }
    },
    encode(payload:Payload){
      const result=parse({...payload,sequence:++sequences[payload.kind]});
      if(!result)return null;
      const bytes=encoder.encode(JSON.stringify(result));
      return bytes.length<=maxBytes?{result,bytes}:null;
    },
    apply(id:string,item:Item){
      const member=members.get(id),now=clock();
      if(!member||!Number.isFinite(now)||item.sequence<=(member.seen[item.kind]??0))return false;
      if(item.kind==='chat'&&now-member.lastChat<500||item.kind==='reaction'&&now-member.lastReaction<450)return false;
      member.seen[item.kind]=item.sequence;
      if(item.kind==='hand'){member.hand=item.raised;return true;}
      if(item.kind==='chat'){
        member.lastChat=now;
        activity.messages=[...activity.messages.slice(-79),{id:id+':'+item.sequence,name:member.name,text:item.text,local:id===localId}];
      }else{
        member.lastReaction=now;
        purge(now);
        activity.reactions=[...activity.reactions.slice(-11),{id:id+':'+item.sequence,name:member.name,reaction:item.reaction,until:now+2800}];
      }
      return true;
    },
    localHand(){return members.get(localId)?.hand??false;},
    snapshot():MeetActivity{
      purge(clock());
      return {raised:[...members].filter(([,m])=>m.hand).map(([id])=>id),reactions:[...activity.reactions],messages:[...activity.messages]};
    },
    close(){members.clear();activity=emptyMeetActivity();localId='';}
  };
}
