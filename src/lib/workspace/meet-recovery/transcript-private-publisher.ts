'use client';
import {Room,Track} from 'livekit-client';
import type {TranscriptLease} from './organizer-capture-shapes';

/** This room has no playback and subscribes to no track. The bearer must
 * originate in the server-authenticated one-time lease; never retain it. */
export async function publishPrivateTranscriptTrack(track:MediaStreamTrack,lease:TranscriptLease,
  signal:AbortSignal,current:()=>boolean,onLost:()=>void){
  if(signal.aborted||!current()||track.kind!=='audio'||track.readyState!=='live'||
    Date.now()>=lease.publisher.expiresAt)throw Error('Transcript input unavailable');
  const room=new Room({adaptiveStream:false,dynacast:false});
  let closed=false,timer:ReturnType<typeof setTimeout>|undefined;
  const close=async()=>{
    if(closed)return;
    closed=true;clearTimeout(timer);
    signal.removeEventListener('abort',cancel);
    room.off('reconnecting',lost).off('disconnected',lost);
    track.stop();
    await room.disconnect(true);
  };
  function cancel(){void close().catch(()=>{});}
  function lost(){cancel();onLost();}
  function valid(){return !closed&&!signal.aborted&&current()&&track.readyState==='live';}
  signal.addEventListener('abort',cancel,{once:true});
  room.on('reconnecting',lost).on('disconnected',lost);
  try{
    const connect=room.connect(lease.publisher.providerOrigin,lease.publisher.token,{autoSubscribe:false});
    void connect.then(()=>{if(closed)return room.disconnect(true);}).catch(()=>{});
    await Promise.race([connect,new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Transcript input timed out')),6000);
    })]);
    clearTimeout(timer);
    if(!valid()||room.name!==lease.publisher.roomName||await room.getSid()!==lease.publisher.roomSid||!valid())
      throw Error('Transcript room unavailable');
    const publication=await room.localParticipant.publishTrack(track,{name:lease.publicationName,
      source:Track.Source.Microphone,preConnectBuffer:false});
    if(!valid()||!/^TR_[A-Za-z0-9]+$/.test(publication?.trackSid??''))throw Error('Transcript input unavailable');
    return {sid:publication.trackSid,close};
  }catch(error){await close().catch(()=>{});throw error;}
}
