import {CollectorSourceError} from './source.js';
import type {AccessTokenProvider} from './listSource.js';

const validId=(id:string)=>/^[A-Za-z0-9_-]{11}$/.test(id);
export function parseVideoId(input:string):string {
  const value=input.trim();
  if(validId(value))return value;
  let url:URL;
  try{url=new URL(value);}catch{throw new CollectorSourceError('invalid','Invalid YouTube video URL');}
  let id='';
  if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port){
    if(url.hostname==='youtu.be')id=url.pathname.slice(1);
    else if(['youtube.com','www.youtube.com','m.youtube.com'].includes(url.hostname)){
      if(url.pathname==='/watch')id=url.searchParams.get('v')??'';
      else id=/^\/live\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1]??'';
    }
  }
  if(!validId(id))throw new CollectorSourceError('invalid','Invalid YouTube video URL');
  return id;
}
export async function discoverLiveChat(input:string,getAccessToken:AccessTokenProvider,
  signal:AbortSignal,transport:typeof fetch=fetch):Promise<{videoId:string;liveChatId:string}> {
  const videoId=parseVideoId(input);
  signal.throwIfAborted();
  const token=await getAccessToken();
  if(!token)throw new CollectorSourceError('auth','YouTube authorization missing');
  const url=new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part','liveStreamingDetails');
  url.searchParams.set('id',videoId);
  let response:Response;
  try{response=await transport(url,{headers:{Authorization:`Bearer ${token}`,Accept:'application/json'},signal,redirect:'error'});}
  catch(error){if(signal.aborted)throw error;throw new CollectorSourceError('transient','YouTube discovery unavailable');}
  if(!response.ok){
    let reason='';
    try{reason=(await response.json())?.error?.errors?.[0]?.reason??'';}catch{}
    throw new CollectorSourceError(
      response.status===429||['quotaExceeded','dailyLimitExceeded','rateLimitExceeded'].includes(reason)?'quota':
      [401,403].includes(response.status)?'auth':[400,404].includes(response.status)?'invalid':'transient',
      `YouTube discovery failed (${response.status})`);
  }
  let data;
  try{data=await response.json();}catch{throw new CollectorSourceError('transient','Invalid YouTube response');}
  if(!Array.isArray(data?.items))throw new CollectorSourceError('transient','Missing video results');
  const video=data.items.find((item:{id?:string}|null)=>item?.id===videoId);
  if(!video)throw new CollectorSourceError('invalid','Video unavailable');
  const details=video.liveStreamingDetails;
  if(details?.actualEndTime)throw new CollectorSourceError('ended','Broadcast ended');
  const liveChatId=details?.activeLiveChatId;
  if(typeof liveChatId!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(liveChatId))
    throw new CollectorSourceError('disabled','No active live chat available');
  return {videoId,liveChatId};
}
