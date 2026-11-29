import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadYouTubeAccessTokenProvider} from '../src/collector/config.js';
test('unconfigured YouTube is optional',async()=>{
  assert.equal(await loadYouTubeAccessTokenProvider({}),null);
  await assert.rejects(loadYouTubeAccessTokenProvider({LIVEPANEL_YOUTUBE_CREDENTIALS_FILE:'relative.json'}));
});
test('loads valid credentials and rejects missing or malformed files',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'livepanel-oauth-'));
  const path=join(dir,'credentials.json');
  const env={LIVEPANEL_YOUTUBE_CREDENTIALS_FILE:path};
  try{
    await assert.rejects(loadYouTubeAccessTokenProvider(env));
    for(const value of ['not json','null','[]','{"clientId":"secret-marker"}']){
      await writeFile(path,value);
      await assert.rejects(loadYouTubeAccessTokenProvider(env),(error:unknown)=>
        error instanceof Error&&!error.message.includes('secret-marker'));
    }
    await writeFile(path,JSON.stringify({clientId:'client',clientSecret:'secret',refreshToken:'refresh'}));
    assert.equal(typeof await loadYouTubeAccessTokenProvider(env),'function');
  }finally{await rm(dir,{recursive:true,force:true});}
});
