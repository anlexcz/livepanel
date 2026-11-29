import test from 'node:test';
import assert from 'node:assert/strict';
import {parseVideoId,discoverLiveChat} from '../src/collector/discovery.js';
import {CollectorSourceError} from '../src/collector/source.js';
const id='abcdefghijk';
const signal=new AbortController().signal;
const token=async()=> 'synthetic-token';
test('accepts video IDs and supported HTTPS URLs',()=>{
  for(const input of [id,'https://youtu.be/'+id,'https://www.youtube.com/watch?v='+id,'https://youtube.com/live/'+id])
    assert.equal(parseVideoId(input),id);
  for(const input of ['https://youtube.com.evil.test/watch?v='+id,'http://youtube.com/watch?v='+id,'https://youtube.com/@metrobus'])
    assert.throws(()=>parseVideoId(input),CollectorSourceError);
});
test('discovers chat using official videos endpoint',async()=>{
  const transport:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));
    assert.equal(url.origin,'https://www.googleapis.com');
    assert.equal(url.pathname,'/youtube/v3/videos');
    assert.equal(url.searchParams.get('id'),id);
    assert.equal(url.searchParams.get('part'),'liveStreamingDetails');
    assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer synthetic-token');
    return Response.json({items:[{id,liveStreamingDetails:{activeLiveChatId:'chat_1'}}]});
  };
  assert.deepEqual(await discoverLiveChat(id,token,signal,transport),{videoId:id,liveChatId:'chat_1'});
});
test('classifies ended, unavailable and quota failures',async()=>{
  for(const [response,reason] of [
    [Response.json({items:[{id,liveStreamingDetails:{actualEndTime:'2026-11-14T12:00:00Z'}}]}),'ended'],
    [Response.json({items:[{id}]}),'disabled'],
    [Response.json({items:[]}),'invalid'],
    [Response.json({error:{errors:[{reason:'quotaExceeded'}]}},{status:403}),'quota'],
  ] as const){
    await assert.rejects(discoverLiveChat(id,token,signal,async()=>response),
      (error:unknown)=>error instanceof CollectorSourceError&&error.reason===reason);
  }
});
