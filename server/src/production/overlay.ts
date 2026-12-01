import type {FastifyInstance} from 'fastify';
import type Database from 'better-sqlite3';
import {WebSocket,WebSocketServer} from 'ws';
import type {ProductionStore} from './store.js';
import type {CommandProcessor} from '../communication/processor.js';
import {ChatDisplayQueue} from './chatDisplayQueue.js';
import {GraphicsEngine} from './graphics.js';
import type {NormalizedMessage} from '../collector/model.js';
export function graphicMessage(m:NormalizedMessage,shownAt:number,expiresAt:number){
 return {messageId:m.externalId,authorDisplayName:m.author.name,messageTextDisplay:m.text,avatarUrl:m.author.avatarUrl,amountDisplayString:m.amount?.display??null,shownAt:new Date(shownAt).toISOString(),expiresAt:new Date(expiresAt).toISOString(),isHighlighted:false};
}
export function registerOverlay(app:FastifyInstance,db:Database.Database,store:ProductionStore,processor:CommandProcessor,origin:string){
 const wss=new WebSocketServer({noServer:true,maxPayload:1024,perMessageDeflate:false});
 const clients=new Set<WebSocket>();
 const alive=new WeakSet<WebSocket>();
 const engine=new GraphicsEngine(db);
 let notify=()=>{};
 let operatorSignature='';
 let closing=false;
 const pendingChat=new ChatDisplayQueue<NormalizedMessage>();
 let stackReset=0;
 let chat:ReturnType<typeof graphicMessage>[]=[];
 let stream:string|null=null;
 let signature='';
 let timer:ReturnType<typeof setTimeout>|undefined;
 let featureStart=0,featureId:string|null=null;
 const readMessage=(video:string,id:string)=>{const row=db.prepare("SELECT payload FROM collector_messages WHERE video_id=? AND external_id=? AND json_extract(payload,'$.kind')='chat'").get(video,id) as {payload:string}|undefined;return row?JSON.parse(row.payload) as NormalizedMessage:null;};
 function snapshot(){
  const {streamId,state}=store.read(),now=Date.now();
  if(stream!==streamId){stream=streamId;chat=[];pendingChat.clear();stackReset++;featureId=null;featureStart=0;}
  engine.sync(streamId);engine.tick(clients.size>0);
  const graphics=engine.view(clients.size>0),out=engine.output();
  chat=chat.filter(m=>Date.parse(m.expiresAt)>now);
  if(!streamId||!clients.size||graphics.chatPaused||!graphics.visible.chat)pendingChat.clear();
  else{const next=pendingChat.take(now);if(next)chat=[...chat,graphicMessage(next,now,now+20000)].slice(-4);}
  let current=null;
  if(streamId&&state.featured.messageId&&state.featured.expiresAtMs&&state.featured.expiresAtMs>now){
   const m=readMessage(streamId,state.featured.messageId);
   if(m){if(featureId!==m.externalId){featureId=m.externalId;featureStart=now;}
    current=graphicMessage(m,featureStart,state.featured.expiresAtMs);}
  }else featureId=null;
  return {stack:{enabled:!!streamId&&graphics.visible.chat,hardHidden:false,reset:stackReset,items:!graphics.visible.chat?[]:chat},featured:{enabled:!!streamId&&graphics.visible.featured,current:graphics.visible.featured?current:null},popup:{current:out.event?{...graphicMessage(out.event.message,out.event.until-8000,out.event.until),jobId:out.event.message.externalId,popupKind:out.event.message.amount?'money':'membership',typeLabel:out.event.message.subtype}:null},ticker:out.ticker,editorial:out.editorial};
 }
 function publish(force=false){
  if(closing)return;
  if(timer)clearTimeout(timer);
  const value=snapshot(),json=JSON.stringify({type:'OVERLAY',value});
  if(force||signature!==json){signature=json;for(const ws of clients){if(ws.readyState===WebSocket.OPEN){if(ws.bufferedAmount>128*1024)ws.terminate();else ws.send(json);}}}
  let flagsChanged=false;
  if(clients.size&&value.featured.current&&stream){
   flagsChanged=db.prepare('UPDATE collector_messages SET featured_shown=1 WHERE video_id=? AND external_id=? AND featured_shown=0').run(stream,value.featured.current.messageId).changes>0;
  }
  const operator=JSON.stringify(engine.view(clients.size>0));if(flagsChanged||operator!==operatorSignature){operatorSignature=operator;notify();}
  const next=Math.min(engine.deadline(),pendingChat.deadline(),...chat.map(m=>Date.parse(m.expiresAt)));
  if(Number.isFinite(next)){timer=setTimeout(()=>publish(),Math.max(1,next-Date.now()));timer.unref();}
 }
 const unsubscribe=processor.subscribe(()=>publish());
 publish();
 const upgrade=(req:import('node:http').IncomingMessage,socket:import('node:stream').Duplex,head:Buffer)=>{
  if(new URL(req.url??'/','http://localhost').pathname!=='/ws/overlay')return;
  if(clients.size>=16||(req.headers.origin&&req.headers.origin!==origin)){socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');socket.destroy();return;}
  wss.handleUpgrade(req,socket,head,ws=>{
   clients.add(ws);alive.add(ws);ws.on('pong',()=>alive.add(ws));
   ws.on('message',()=>ws.close(1008,'Read only'));
   ws.on('error',()=>{clients.delete(ws);publish();});
   ws.on('close',()=>{clients.delete(ws);publish();});
   publish(true);
  });
 };
 app.server.on('upgrade',upgrade);
 const heartbeat=setInterval(()=>{for(const ws of clients){if(!alive.has(ws)){ws.terminate();continue;}alive.delete(ws);if(ws.readyState===WebSocket.OPEN)ws.ping();}},30000);heartbeat.unref();
 app.addHook('preClose',async()=>{closing=true;clearInterval(heartbeat);if(timer)clearTimeout(timer);unsubscribe();app.server.off('upgrade',upgrade);for(const ws of clients)ws.terminate();await new Promise<void>(resolve=>wss.close(()=>resolve()));});
 return {connected:()=>clients.size>0,view:()=>engine.view(clients.size>0),subscribe(fn:()=>void){notify=fn;},command(action:string,p:Record<string,unknown>){engine.sync(store.read().streamId);engine.command(action,p,clients.size>0);if(action==='chat.clear'||(action==='visibility'&&p.category==='chat'&&p.value===false)){chat=[];pendingChat.clear();stackReset++;}if(action==='chat.pause'&&p.value===true)pendingChat.clear();publish();},ingest(m:NormalizedMessage,recovered:boolean){
  engine.sync(store.read().streamId);if(m.kind==='event'){engine.ingest(m,recovered);publish();return;}
  if(m.kind==='moderation'&&m.targetMessageId){chat=chat.filter(x=>x.messageId!==m.targetMessageId);pendingChat.remove(m.targetMessageId);stackReset++;publish();return;}
  if(recovered||m.kind!=='chat'||!clients.size)return;
  const s=store.read();if(!s.streamId||engine.view(clients.size>0).chatPaused||!engine.view(clients.size>0).visible.chat)return;
  if(stream!==s.streamId){stream=s.streamId;chat=[];pendingChat.clear();stackReset++;}
  pendingChat.push(m);publish();
 }};
}
