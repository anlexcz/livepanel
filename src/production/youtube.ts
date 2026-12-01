import {useEffect,useState} from 'react';
export type ChatTrialState={configured:boolean;channel:string|null;status:string;videoId:string|null;reason:string|null;lastSuccess:number|null;method:string|null;messages:{externalId:string;text:string;publishedAtMs:number;author:{name:string;member:boolean;moderator:boolean}}[]};
export async function youtubeAction(action:string,input?:string){
  const res=await fetch('/api/auth/youtube/'+action,{method:'POST',credentials:'same-origin',cache:'no-store',headers:input===undefined?{}:{'Content-Type':'application/json'},body:input===undefined?undefined:JSON.stringify({input})});
  if(!res.ok)throw Error('YouTube: HTTP '+res.status);
  return res.json();
}
export function useChatTrial(enabled:boolean){
 const [state,setState]=useState<ChatTrialState|null>(null);
 useEffect(()=>{if(!enabled)return;let stopped=false;let ws:WebSocket|null=null;let timer:ReturnType<typeof setTimeout>;
 const connect=()=>{if(stopped)return;ws=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws/operator');
 ws.onmessage=e=>{try{const m=JSON.parse(e.data);if(m.type==='YOUTUBE')setState(m.value);}catch{}};
 ws.onclose=()=>{if(!stopped){setState(null);timer=setTimeout(connect,2000);}};};
 connect();return()=>{stopped=true;clearTimeout(timer);ws?.close();};},[enabled]);return state;
}
