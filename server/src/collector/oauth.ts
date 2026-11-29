import {CollectorSourceError} from './source.js';
import type {AccessTokenProvider} from './listSource.js';

export const YOUTUBE_READONLY_SCOPE='https://www.googleapis.com/auth/youtube.readonly';
export interface YouTubeOAuthCredentials {
  clientId:string;
  clientSecret:string;
  refreshToken:string;
}

/** In-memory access token cache; refresh credentials remain server-side. */
export function createYouTubeAccessTokenProvider(credentials:YouTubeOAuthCredentials,
  transport:typeof fetch=fetch,now:()=>number=Date.now):AccessTokenProvider {
  let cached:{token:string;expiresAt:number}|undefined;
  let pending:Promise<string>|undefined;
  async function refresh():Promise<string>{
    const {clientId,clientSecret,refreshToken}=credentials;
    if(!clientId||!clientSecret||!refreshToken)
      throw new CollectorSourceError('auth','YouTube OAuth credentials missing');
    const body=new URLSearchParams({client_id:clientId,client_secret:clientSecret,
      refresh_token:refreshToken,grant_type:'refresh_token'});
    let response:Response;
    try{
      response=await transport('https://oauth2.googleapis.com/token',{
        method:'POST',body,redirect:'error',signal:AbortSignal.timeout(15000),
      });
    }catch{throw new CollectorSourceError('transient','YouTube OAuth transport unavailable');}
    if(!response.ok){
      throw new CollectorSourceError(response.status===429?'quota':
        response.status>=500?'transient':'auth',`YouTube OAuth refresh failed (${response.status})`);
    }
    let data;
    try{data=await response.json();}catch{throw new CollectorSourceError('transient','Invalid OAuth response');}
    if(typeof data?.access_token!=='string'||!data.access_token||
      typeof data.expires_in!=='number'||!Number.isFinite(data.expires_in)||data.expires_in<=0||
      typeof data.token_type!=='string'||data.token_type.toLowerCase()!=='bearer')
      throw new CollectorSourceError('transient','Invalid OAuth token response');
    cached={token:data.access_token,expiresAt:now()+data.expires_in*1000};
    return cached.token;
  }
  return async()=>{
    if(cached&&cached.expiresAt-now()>60000)return cached.token;
    if(!pending)pending=refresh().finally(()=>{pending=undefined;});
    return pending;
  };
}
