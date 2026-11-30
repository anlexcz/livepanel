import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {CollectorSourceError} from './source.js';
import {YOUTUBE_READONLY_SCOPE} from './oauth.js';

export function createAuthorization(clientId:string,redirectUri:string){
  const redirect=new URL(redirectUri);
  if(redirect.protocol!=='http:'||redirect.hostname!=='127.0.0.1'||!redirect.port||redirect.username||redirect.password||redirect.search||redirect.hash)
    throw new CollectorSourceError('invalid','Expected loopback OAuth redirect');
  const state=randomBytes(32).toString('base64url');
  const verifier=randomBytes(32).toString('base64url');
  const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,response_type:'code',
    scope:YOUTUBE_READONLY_SCOPE,access_type:'offline',prompt:'consent',state,
    code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString();
  return {url:url.toString(),state,verifier,redirectUri};
}
export function readAuthorizationCode(callback:string,attempt:ReturnType<typeof createAuthorization>):string{
  const url=new URL(callback);
  const expected=new URL(attempt.redirectUri);
  const state=Buffer.from(url.searchParams.get('state')??'');
  const original=Buffer.from(attempt.state);
  if(url.origin!==expected.origin||url.pathname!==expected.pathname||
    state.length!==original.length||!timingSafeEqual(state,original))
    throw new CollectorSourceError('auth','Invalid OAuth callback');
  const code=url.searchParams.get('code');
  if(url.searchParams.has('error')||!code)throw new CollectorSourceError('auth','OAuth authorization denied');
  return code;
}
export async function exchangeAuthorizationCode(clientId:string,clientSecret:string,code:string,
  attempt:ReturnType<typeof createAuthorization>,transport:typeof fetch=fetch):Promise<string>{
  let response:Response;
  try{response=await transport('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',
    signal:AbortSignal.timeout(15000),body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,
      code,code_verifier:attempt.verifier,redirect_uri:attempt.redirectUri,grant_type:'authorization_code'})});}
  catch{throw new CollectorSourceError('transient','OAuth exchange unavailable');}
  if(!response.ok)throw new CollectorSourceError(response.status===429?'quota':response.status>=500?'transient':'auth','OAuth exchange failed');
  let data;
  try{data=await response.json();}catch{throw new CollectorSourceError('transient','Invalid OAuth response');}
  if(typeof data?.refresh_token!=='string'||!data.refresh_token)
    throw new CollectorSourceError('auth','OAuth refresh token missing');
  return data.refresh_token;
}

/** Unset or zero selects an ephemeral loopback port. */
export function readCallbackPort(value:string|undefined):number {
  if(value===undefined||value==='0')return 0;
  if(!/^[1-9][0-9]{0,4}$/.test(value)||Number(value)>65535)
    throw new Error('Invalid LIVEPANEL_OAUTH_CALLBACK_PORT');
  return Number(value);
}
