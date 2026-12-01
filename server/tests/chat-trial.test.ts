import test from 'node:test';
import assert from 'node:assert/strict';
import {ChatTrial} from '../src/collector/trial.js';
test('unconfigured trial refuses to start',async()=>{const t=new ChatTrial(null);assert.equal(t.start('abcdefghijk'),false);assert.equal(t.snapshot().configured,false);await t.stop();});
test('trial has one source, normalizes real-shaped messages and stops',async()=>{
 const transport:typeof fetch=async input=>{
 const url=String(input);
 if(url.includes('/videos?'))return Response.json({items:[{id:'abcdefghijk',liveStreamingDetails:{activeLiveChatId:'chat_1'}}]});
 return Response.json({items:[{id:'m1',snippet:{type:'textMessageEvent',publishedAt:'2026-01-01T00:00:00Z',displayMessage:'test'},authorDetails:{displayName:'Viewer'}}],pollingIntervalMillis:10000});
 };
 const t=new ChatTrial(async()=> 'synthetic',transport);
 assert.equal(t.start('abcdefghijk'),true);assert.equal(t.start('abcdefghijk'),false);
 try{for(let i=0;i<100&&t.snapshot().status!=='connected';i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(t.snapshot().status,'connected');assert.equal(t.snapshot().messages[0]?.text,'test');}
 finally{await t.stop();}
 assert.equal(t.snapshot().status,'stopped');
});
