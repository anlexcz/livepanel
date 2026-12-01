import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../src/db/database.js';
import {ChatDisplayQueue} from '../src/production/chatDisplayQueue.js';
import {GraphicsEngine} from '../src/production/graphics.js';
import {registerOverlay} from '../src/production/overlay.js';
import {ProductionStore} from '../src/production/store.js';
import {CommandProcessor} from '../src/communication/processor.js';
import {createApp} from '../src/app.js';
import type {NormalizedMessage} from '../src/collector/model.js';
import Fastify from 'fastify';
import {WebSocket} from 'ws';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
const msg=(id:string,kind:NormalizedMessage['kind']='event'):NormalizedMessage=>({source:'youtube',liveChatId:'test-chat',externalId:id,kind,subtype:kind==='event'?'superChatEvent':'textMessageEvent',author:{channelId:'private-channel',name:'Test author',avatarUrl:null,moderator:false,owner:false,member:false},text:'Test '+id,publishedAtMs:1000,receivedAtMs:1000});
function fixture(fn:(g:GraphicsEngine,advance:(ms:number)=>void,db:ReturnType<typeof openDatabase>,clock:()=>number)=>void){
 const db=openDatabase(':memory:');let now=1000;const clock=()=>now;const g=new GraphicsEngine(db,clock);g.sync('test-video');try{fn(g,ms=>{now+=ms;},db,clock);}finally{db.close();}
}
test('CHAT pause and visibility are independent, and persist',()=>fixture((g,_advance,db,clock)=>{
 g.command('chat.pause',{value:true},false);g.command('visibility',{category:'chat',value:false},false);
 g.command('visibility',{category:'chat',value:true},false);
 assert.equal(g.view(false).chatPaused,true);assert.equal(g.view(false).visible.chat,true);
 assert.equal(new GraphicsEngine(db,clock).view(false).chatPaused,true);
}));
test('EVENT FIFO waits offline, restarts interrupted item, deduplicates and archives completed items',()=>fixture((g,advance,db,clock)=>{
 g.ingest(msg('a'),false);g.ingest(msg('a'),false);g.ingest(msg('b'),false);g.ingest(msg('old'),true);
 g.tick(false);assert.deepEqual(g.view(false).events.map(x=>x.id),['a','b']);
 g.tick(true);assert.equal(g.output().event?.message.externalId,'a');
 advance(4000);g.tick(false);assert.equal(g.output().event,null);assert.equal(g.view(false).eventHistory.length,0);
 const restored=new GraphicsEngine(db,clock);restored.tick(true);
 advance(7999);restored.tick(true);assert.equal(restored.output().event?.message.externalId,'a');
 advance(1);restored.tick(true);assert.equal(restored.output().event?.message.externalId,'b');
 assert.deepEqual(restored.view(true).eventHistory.map(x=>x.id),['a']);
 restored.sync(null);assert.equal(restored.output().event,null);assert.equal(restored.view(false).events.length,0);
}));
test('TICKER freezes batch text and timing; next batch uses edits and start-to-start interval',()=>fixture((g,advance)=>{
 g.command('ticker.save',{id:'a',text:'Original',enabled:true},true);g.command('ticker.save',{id:'b',text:'Second',enabled:true},true);
 g.command('ticker.next',{},true);assert.equal(g.output().ticker?.text,'Original');
 g.command('ticker.save',{id:'a',text:'Edited',enabled:true},true);g.command('ticker.delete',{id:'b'},true);g.command('ticker.timing',{duration:10,interval:2},true);
 advance(20000);g.tick(true);assert.equal(g.output().ticker?.text,'Second');
 advance(20000);g.tick(true);assert.equal(g.output().ticker,null);assert.equal(g.view(true).tickerNextAt,301000);
 advance(260000);g.tick(true);assert.equal(g.output().ticker?.text,'Edited');assert.equal(g.view(true).tickerNextAt,311000);
}));
test('EDITORIAL snapshot survives editing, deletion, restart and hides on session stop',()=>fixture((g,_advance,db,clock)=>{
 g.command('editorial.save',{id:'a',heading:'Original',subheading:'Role'},true);g.command('editorial.show',{id:'a'},true);
 g.command('editorial.save',{id:'a',heading:'Edited',subheading:''},true);g.command('editorial.delete',{id:'a'},true);
 assert.equal(g.output().editorial?.heading,'Original');const restored=new GraphicsEngine(db,clock);assert.equal(restored.output().editorial?.heading,'Original');restored.sync(null);assert.equal(restored.output().editorial,null);
}));
test('invalid graphics actions cannot mutate libraries',()=>fixture(g=>{
 assert.throws(()=>g.command('ticker.timing',{duration:0,interval:5},true));
 assert.throws(()=>g.command('visibility',{category:'__proto__',value:false},true));
 assert.equal(g.view(true).duration,20);assert.equal(g.view(true).visible.chat,true);
}));
test('public overlay receives real server projection and cannot issue commands',{timeout:10000},async()=>{
 const db=openDatabase(':memory:');const app=Fastify({logger:false});const store=new ProductionStore(db);const processor=new CommandProcessor(db,store);const origin='https://panel.metrobus.cz';const overlay=registerOverlay(app,db,store,processor,origin);let ws:WebSocket|undefined;
 try{
  const addr=await app.listen({host:'127.0.0.1',port:0});ws=new WebSocket(addr.replace('http:','ws:')+'/ws/overlay',{origin});
  const queue:any[]=[];ws.on('message',x=>queue.push(JSON.parse(x.toString()).value));await once(ws,'open');
  const wait=async(predicate:(v:any)=>boolean)=>{for(let i=0;i<200;i++){const found=queue.find(predicate);if(found)return found;await new Promise(r=>setTimeout(r,10));}throw Error('Missing overlay update');};
  await wait(v=>v.stack.enabled===false);
  assert.equal(processor.execute({type:'COMMAND',commandId:randomUUID(),action:'session.start',payload:{streamId:'private-video'}}).ok,true);
  overlay.ingest(msg('old','chat'),true);overlay.ingest(msg('fresh','chat'),false);
  const visible=await wait(v=>v.stack.items.some((x:any)=>x.messageId==='fresh'));assert.equal(visible.stack.items.length,1);assert.ok(!JSON.stringify(visible).includes('private-channel'));assert.ok(!JSON.stringify(visible).includes('private-video'));
  overlay.command('chat.clear',{});await wait(v=>v.stack.enabled&&v.stack.items.length===0);
  ws.send(JSON.stringify({type:'COMMAND',action:'session.stop'}));await once(ws,'close');assert.equal(store.read().streamId,'private-video');
 }finally{ws?.terminate();await app.close();db.close();}
});
test('graphics HTTP endpoint rejects anonymous and cross-origin requests',{timeout:10000},async()=>{
 const db=openDatabase(':memory:');const app=createApp(db,'silent',{publicOrigin:'https://panel.metrobus.cz'});
 try{const req={method:'POST' as const,url:'/api/auth/youtube/graphics',payload:{action:'chat.clear',payload:{}}};
 assert.equal((await app.inject({...req,headers:{origin:'https://other.invalid'}})).statusCode,403);
 assert.equal((await app.inject({...req,headers:{origin:'https://panel.metrobus.cz'}})).statusCode,401);
 }finally{await app.close();db.close();}
});

test('CHAT burst is paced FIFO without skipping and clear discards pending messages',()=>{
 const q=new ChatDisplayQueue<{externalId:string}>();
 for(let i=1;i<=6;i++)q.push({externalId:String(i)});
 const seen:string[]=[];
 for(let now=1000;now<=3500;now+=500){const next=q.take(now);assert.ok(next);seen.push(next.externalId);assert.equal(q.take(now+499),undefined);}
 assert.deepEqual(seen,['1','2','3','4','5','6']);assert.equal(q.deadline(),Infinity);
 q.push({externalId:'old'});q.clear();assert.equal(q.take(4000),undefined);
});
test('CHAT bounded queue drops oldest waiting items only when overloaded',()=>{
 const q=new ChatDisplayQueue<{externalId:string}>(500,3);
 for(let i=1;i<=5;i++)q.push({externalId:String(i)});
 q.remove('4');assert.equal(q.take(1000)?.externalId,'3');assert.equal(q.take(1500)?.externalId,'5');assert.equal(q.take(2000),undefined);
});
test('public overlay emits each message of a rapid burst in order',{timeout:10000},async()=>{
 const db=openDatabase(':memory:');const app=Fastify({logger:false});const store=new ProductionStore(db);const processor=new CommandProcessor(db,store);const origin='https://panel.metrobus.cz';const overlay=registerOverlay(app,db,store,processor,origin);let ws:WebSocket|undefined;
 try{
  const addr=await app.listen({host:'127.0.0.1',port:0});ws=new WebSocket(addr.replace('http:','ws:')+'/ws/overlay',{origin});
  const seen:string[]=[];let max=0;
  ws.on('message',x=>{const items=JSON.parse(x.toString()).value.stack.items;max=Math.max(max,items.length);const id=items.at(-1)?.messageId;if(id&&!seen.includes(id))seen.push(id);});
  await once(ws,'open');processor.execute({type:'COMMAND',commandId:randomUUID(),action:'session.start',payload:{streamId:'burst'}});
  for(let i=1;i<=6;i++)overlay.ingest(msg(String(i),'chat'),false);
  for(let i=0;i<350&&seen.length<6;i++)await new Promise(r=>setTimeout(r,10));
  assert.deepEqual(seen,['1','2','3','4','5','6']);assert.equal(max,4);
  overlay.ingest(msg('pending','chat'),false);overlay.command('chat.pause',{value:true});overlay.command('chat.pause',{value:false});
  await new Promise(r=>setTimeout(r,650));assert.ok(!seen.includes('pending'));
 }finally{ws?.terminate();await app.close();db.close();}
});
