import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createAuthorization,readAuthorizationCode,exchangeAuthorizationCode,readCallbackPort} from '../src/collector/authorization.js';
const redirect='http://127.0.0.1:12345/oauth/callback';
test('authorization uses PKCE and offline access',()=>{
  const attempt=createAuthorization('client',redirect);
  const url=new URL(attempt.url);
  assert.equal(url.origin,'https://accounts.google.com');
  assert.equal(url.searchParams.get('access_type'),'offline');
  assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  assert.equal(url.searchParams.get('code_challenge'),createHash('sha256').update(attempt.verifier).digest('base64url'));
  assert.equal(url.searchParams.get('state'),attempt.state);
  assert.notEqual(createAuthorization('client',redirect).state,attempt.state);
  assert.throws(()=>createAuthorization('client','https://example.test/callback'));
});
test('callback validates state, origin and path',()=>{
  const attempt=createAuthorization('client',redirect);
  const query='?code=sample&state='+attempt.state;
  assert.equal(readAuthorizationCode(redirect+query,attempt),'sample');
  assert.throws(()=>readAuthorizationCode(redirect+'?code=sample&state=bad',attempt));
  assert.throws(()=>readAuthorizationCode('http://127.0.0.1:12346/oauth/callback'+query,attempt));
  assert.throws(()=>readAuthorizationCode(redirect+'?error=access_denied&state='+attempt.state,attempt));
});
test('exchange sends verifier and requires refresh token',async()=>{
  const attempt=createAuthorization('client',redirect);
  const transport:typeof fetch=async(input,init)=>{
    assert.equal(String(input),'https://oauth2.googleapis.com/token');
    const body=init?.body as URLSearchParams;
    assert.equal(body.get('code_verifier'),attempt.verifier);
    assert.equal(body.get('redirect_uri'),redirect);
    assert.equal(body.get('grant_type'),'authorization_code');
    return Response.json({refresh_token:'synthetic-refresh'});
  };
  assert.equal(await exchangeAuthorizationCode('client','secret','code',attempt,transport),'synthetic-refresh');
  await assert.rejects(exchangeAuthorizationCode('client','secret','code',attempt,async()=>Response.json({access_token:'only'})));
});

test('callback port supports SSH forwarding and rejects malformed values',()=>{
  assert.equal(readCallbackPort(undefined),0);
  assert.equal(readCallbackPort('0'),0);
  assert.equal(readCallbackPort('3187'),3187);
  assert.equal(readCallbackPort('65535'),65535);
  for(const value of ['', '-1','65536','3.5',' 3187','1e3','03187'])
    assert.throws(()=>readCallbackPort(value));
});
