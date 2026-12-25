export type CallSource='microphone'|'camera'|'screen';
export type CallTransport={
  connect:(signal:AbortSignal)=>Promise<void>;
  capture:(source:CallSource)=>Promise<MediaStream>;
};
export type CallState={
  phase:'idle'|'joining'|'connected'|'reconnecting'|'left'|'error';
  sources:Record<CallSource,boolean>;
  pending:CallSource|null;
  error:string|null;
};

const initial=():CallState=>({phase:'idle',sources:{microphone:false,camera:false,screen:false},pending:null,error:null});
const stop=(stream:MediaStream)=>stream.getTracks().forEach(track=>track.stop());

export function createCallControls(transport:CallTransport,notify:(state:CallState)=>void){
  let state=initial(),generation=0,controller:AbortController|null=null;
  const media=new Map<CallSource,MediaStream>();
  function write(patch:Partial<CallState>){state={...state,...patch};notify(state);}
  function reset(phase:CallState['phase'],silent=false){
    generation++;
    controller?.abort();
    controller=null;
    for(const stream of media.values())stop(stream);
    media.clear();
    if(silent)state={...initial(),phase};else write({...initial(),phase});
  }
  return {
    async connect(){
      if(state.phase==='joining'||state.phase==='reconnecting')return false;
      reset(state.phase==='connected'?'reconnecting':'joining');
      controller=new AbortController();
      const current=generation;
      try{
        await transport.connect(controller.signal);
        if(current!==generation)return false;
        write({phase:'connected'});
        return true;
      }catch{
        if(current===generation)write({phase:'error',error:'Could not connect to the rehearsal. Try again.'});
        return false;
      }finally{
        if(current===generation)controller=null;
      }
    },
    async toggle(source:CallSource){
      if(state.phase!=='connected'||state.pending)return;
      const previous=media.get(source);
      if(previous){media.delete(source);stop(previous);write({sources:{...state.sources,[source]:false},error:null});return;}
      const current=generation;
      write({pending:source,error:null});
      try{
        const stream=await transport.capture(source);
        if(current!==generation){stop(stream);return;}
        if(!stream.getTracks().some(track=>track.readyState==='live')){stop(stream);throw Error('No live track');}
        media.set(source,stream);
        write({sources:{...state.sources,[source]:true}});
        for(const track of stream.getTracks())track.addEventListener('ended',()=>{
          if(media.get(source)!==stream)return;
          media.delete(source);stop(stream);write({sources:{...state.sources,[source]:false}});
        },{once:true});
      }catch{
        if(current===generation)write({error:'Could not start '+source+'. Check browser permissions and try again.'});
      }finally{
        if(current===generation)write({pending:null});
      }
    },
    leave(){reset('left');},
    dispose(){reset('idle',true);},
  };
}

export const initialCallState=initial;

// Browser-local preferences; device IDs and labels are never sent to SETU.
export type MeetDeviceKind='audioinput'|'videoinput'|'audiooutput';
export type MeetDevicePreferences=Record<MeetDeviceKind,string>;
export type MeetDevice={kind:MeetDeviceKind;deviceId:string;label:string};
export const defaultMeetDevices=():MeetDevicePreferences=>({audioinput:'',videoinput:'',audiooutput:''});
export const validMeetDeviceId=(id:unknown):id is string=>typeof id==='string'&&id.length<=512&&!/[\u0000-\u001f\u007f]/.test(id);
const isDeviceKind=(kind:unknown):kind is MeetDeviceKind=>kind==='audioinput'||kind==='videoinput'||kind==='audiooutput';
export async function enumerateMeetDevices(mediaDevices=globalThis.navigator?.mediaDevices):Promise<MeetDevice[]>{
 if(!mediaDevices?.enumerateDevices)return [];
 const devices=await mediaDevices.enumerateDevices();
 return devices.filter(d=>isDeviceKind(d.kind)&&d.deviceId!==''&&validMeetDeviceId(d.deviceId)).map(d=>({kind:d.kind as MeetDeviceKind,deviceId:d.deviceId,label:d.label.slice(0,150)}));
}
export function hardwareDeviceId(track?:MediaStreamTrack|null):string|undefined{
 const id=track?.getSettings?.().deviceId;
 return validMeetDeviceId(id)&&id!==''&&id!=='default'?id:undefined;
}
// Native browser/OS background processing is optional. Never infer success
// from a CSS filter or a recognized constraint alone. A selected blur is
// accepted only when the acquired camera track confirms the setting.
export type MeetCameraPreference='none'|'blur';
export function canUseNativeMeetBlur(mediaDevices=globalThis.navigator?.mediaDevices){
 return (mediaDevices?.getSupportedConstraints?.() as (MediaTrackSupportedConstraints&{backgroundBlur?:boolean})|undefined)?.backgroundBlur===true;
}
export function hasNativeMeetBlur(track:MediaStreamTrack){return (track.getSettings?.() as (MediaTrackSettings&{backgroundBlur?:boolean})|undefined)?.backgroundBlur===true;}
/** Opens a local-only test stream. No published or shared track. */
export async function openMeetDevicePreview(kind:'audioinput'|'videoinput',id:string,mediaDevices=globalThis.navigator?.mediaDevices,blur=false){
 if(blur&&(kind!=='videoinput'||!canUseNativeMeetBlur(mediaDevices)))throw Error('Background blur unavailable');
 if(!mediaDevices?.getUserMedia||!validMeetDeviceId(id))throw Error('Device unavailable');
 const constraint=id&&id!=='default'?{deviceId:{exact:id}}:true;
 const video=blur?{...(typeof constraint==='object'?constraint:{}),backgroundBlur:{exact:true}}:constraint;
 const stream=await mediaDevices.getUserMedia(kind==='audioinput'?{audio:constraint,video:false}:{audio:false,video});
 const tracks=stream.getTracks(),matching=kind==='audioinput'?stream.getAudioTracks():stream.getVideoTracks();
 if(matching.length!==1||matching[0].readyState!=='live'||typeof constraint!=='boolean'&&hardwareDeviceId(matching[0])!==id||blur&&!hasNativeMeetBlur(matching[0])){
  tracks.forEach(t=>t.stop());throw Error('Selected device could not be confirmed');
 }
 tracks.filter(t=>t!==matching[0]).forEach(t=>t.stop());
 return stream;
}
export function canSelectMeetSpeaker(){return typeof HTMLMediaElement!=='undefined'&&typeof (HTMLMediaElement.prototype as HTMLMediaElement&{setSinkId?:(id:string)=>Promise<void>}).setSinkId==='function';}
/** An explicit diagnostic tone, entirely local. Never connected to any call. */
export function meetSpeakerTest(id:string){
 if(!validMeetDeviceId(id)||typeof Audio==='undefined'||(id&&!canSelectMeetSpeaker()))throw Error('Selected speaker unavailable');
 // Tiny mono WAV tone with a soft envelope avoids clicks and stays local.
 const n=8000,rate=16000,bytes=new Uint8Array(44+n*2),d=new DataView(bytes.buffer);
 const tag=(i:number,x:string)=>{for(let j=0;j<x.length;j++)bytes[i+j]=x.charCodeAt(j);};
 tag(0,'RIFF');d.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');d.setUint32(16,16,true);
 d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,rate,true);d.setUint32(28,rate*2,true);d.setUint16(32,2,true);d.setUint16(34,16,true);tag(36,'data');d.setUint32(40,n*2,true);
 for(let i=0;i<n;i++)d.setInt16(44+i*2,Math.round(3500*Math.sin(2*Math.PI*500*i/rate)*Math.min(1,i/320,(n-i)/320)),true);
 const url=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'})),audio=new Audio(url);
 audio.volume=.55;
 let disposed=false;
 const stop=()=>{if(disposed)return;disposed=true;audio.pause();audio.removeAttribute('src');URL.revokeObjectURL(url);};
 audio.addEventListener('ended',stop,{once:true});audio.addEventListener('error',stop,{once:true});
 const play=(async()=>{try{
  const output=audio as HTMLAudioElement&{setSinkId?:(id:string)=>Promise<void>;sinkId?:string};
  if(id&&output.setSinkId){await output.setSinkId(id);if(output.sinkId!==id)throw Error('Speaker not confirmed');}
  if(disposed)throw Error('Speaker test ended');
  await audio.play();
 }catch(e){stop();throw e;}})();
 return {play,stop};
}
