import {CollectorSourceError,type CollectorBatch,type StreamSource} from './source.js';
import type {AccessTokenProvider} from './listSource.js';
/** Official web transport, streaming JSON objects rather than polling. */
export async function* decodeStream(body:ReadableStream<Uint8Array>):AsyncGenerator<CollectorBatch>{
 const reader=body.getReader(),decoder=new TextDecoder();let buffer='',depth=0,quoted=false,escaped=false,start=-1,index=0;
 try{while(true){
  const chunk=await reader.read();if(chunk.done)break;
  buffer+=decoder.decode(chunk.value,{stream:true});
  if(buffer.length>16*1024*1024)throw new CollectorSourceError('transient','Oversized streaming response');
  for(;index<buffer.length;index++){
   const ch=buffer[index];
   if(quoted){if(escaped)escaped=false;else if(ch==='\\')escaped=true;else if(ch==='"')quoted=false;continue;}
   if(ch==='"'){quoted=true;continue;}
   if(ch==='{'){if(depth===0)start=index;depth++;}
   if(ch==='}'&&depth>0){depth--;if(depth===0&&start>=0){
    const value=JSON.parse(buffer.slice(start,index+1));
    if(!Array.isArray(value.items)&&!value.nextPageToken&&!value.offlineAt)throw new CollectorSourceError('transient','Invalid streaming response');
    yield {items:value.items??[],nextPageToken:value.nextPageToken,offlineAt:value.offlineAt,pollingIntervalMillis:value.pollingIntervalMillis};
    buffer=buffer.slice(index+1);index=-1;start=-1;
   }}
  }
 }if(depth!==0)throw new CollectorSourceError('transient','Truncated streaming response');
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createYouTubeStreamSource(token:AccessTokenProvider,transport:typeof fetch=fetch):StreamSource{
 return async function*({liveChatId,pageToken,signal}){
  const url=new URL('https://www.googleapis.com/youtube/v3/liveChat/messages:streamList');
  url.searchParams.set('liveChatId',liveChatId);url.searchParams.set('part','id,snippet,authorDetails');
  if(pageToken)url.searchParams.set('pageToken',pageToken);
  const response=await transport(url,{headers:{Authorization:'Bearer '+await token(),Accept:'application/json'},signal,redirect:'error'});
  if(!response.ok){
   let reason='';try{reason=(await response.json())?.error?.errors?.[0]?.reason??'';}catch{}
   throw new CollectorSourceError(reason==='liveChatEnded'?'ended':reason==='liveChatDisabled'?'disabled':response.status===429||['quotaExceeded','dailyLimitExceeded','rateLimitExceeded'].includes(reason)?'quota':[401,403].includes(response.status)?'auth':[400,404].includes(response.status)?'invalid':'transient','YouTube stream HTTP '+response.status);
  }
  if(!response.body)throw new CollectorSourceError('transient','Missing streaming body');
  yield* decodeStream(response.body);
 };
}
