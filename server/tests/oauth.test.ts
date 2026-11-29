import test from 'node:test';
import assert from 'node:assert/strict';
import {createYouTubeAccessTokenProvider} from '../src/collector/oauth.js';
import {CollectorSourceError} from '../src/collector/source.js';
const credentials={clientId:'client',clientSecret:'secret',refreshToken:'refresh'};
test('refreshes once for concurrent callers and caches until expiry margin',async()=>{
  let calls=0;
  let time=0;
  const transport:typeof fetch=async(input,init)=>{
    assert.equal(String(input),'https://oauth2.googleapis.com/token');
    assert.equal(init?.method,'POST');
    assert.equal(init?.redirect,'error');
    const body=init?.body as URLSearchParams;
    assert.equal(body.get('grant_type'),'refresh_token');
    assert.equal(body.get('refresh_token'),'refresh');
    assert.equal(body.get('client_secret'),'secret');
    return Response.json({access_token:'token-'+(++calls),expires_in:3600,token_type:'Bearer'});
  };
  const provider=createYouTubeAccessTokenProvider(credentials,transport,()=>time);
  assert.deepEqual(await Promise.all([provider(),provider()]),['token-1','token-1']);
  time=3500000;
  assert.equal(await provider(),'token-1');
  time=3550000;
  assert.equal(await provider(),'token-2');
  assert.equal(calls,2);
});
test('revoked credentials fail without exposing response secrets and allow later retry',async()=>{
  let calls=0;
  const provider=createYouTubeAccessTokenProvider(credentials,async()=>{
    if(++calls===1)return Response.json({error:'invalid_grant',error_description:'private-secret'},{status:400});
    return Response.json({access_token:'new-token',expires_in:3600,token_type:'Bearer'});
  });
  await assert.rejects(provider(),(error:unknown)=>error instanceof CollectorSourceError&&
    error.reason==='auth'&&!error.message.includes('private-secret'));
  assert.equal(await provider(),'new-token');
});
test('classifies quota and malformed responses',async()=>{
  for(const [response,reason] of [
    [new Response('',{status:429}),'quota'],
    [Response.json({access_token:'token',expires_in:0,token_type:'Bearer'}),'transient'],
  ] as const){
    const provider=createYouTubeAccessTokenProvider(credentials,async()=>response);
    await assert.rejects(provider(),(error:unknown)=>error instanceof CollectorSourceError&&error.reason===reason);
  }
});
