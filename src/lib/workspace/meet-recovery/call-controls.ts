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
