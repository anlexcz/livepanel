import {useEffect,useState} from 'react';
export type ChatTrialState={configured:boolean;channel:string|null;status:string;videoId:string|null;reason:string|null;lastSuccess:number|null;method:string;messages:{externalId:string;text:string;publishedAtMs:number;author:{name:string;member:boolean;moderator:boolean}}[]};
export async function youtubeAction(action:string,input?:string){
  const res=await fetch('/api/auth/youtube/'+action,{method:'POST',credentials:'same-origin',cache:'no-store',headers:input===undefined?{}:{'Content-Type':'application/json'},body:input===undefined?undefined:JSON.stringify({input})});
  if(!res.ok)throw Error('YouTube: HTTP '+res.status);
  return res.json();
}
export function useChatTrial(enabled:boolean){
  const [state,setState]=useState<ChatTrialState|null>(null);
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      try{
        const res=await fetch('/api/auth/youtube/status',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
        if(!res.ok)throw Error('Unavailable');
        const value=await res.json();
        if(!controller.signal.aborted)setState(value);
      }catch{if(!controller.signal.aborted)setState(null);}
      if(!controller.signal.aborted)timer=setTimeout(poll,3000);
    };
    void poll();return ()=>{controller.abort();clearTimeout(timer);};
  },[enabled]);
  return state;
}
