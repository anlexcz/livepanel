import type {FastifyInstance} from 'fastify';
import type Database from 'better-sqlite3';
import {WebSocket,WebSocketServer} from 'ws';
import type {ProductionStore} from './store.js';
import type {CommandProcessor} from '../communication/processor.js';
import type {NormalizedMessage} from '../collector/model.js';
export function graphicMessage(m:NormalizedMessage,shownAt:number,expiresAt:number){
 return {messageId:m.externalId,authorDisplayName:m.author.name,messageTextDisplay:m.text,avatarUrl:m.author.avatarUrl,amountDisplayString:m.amount?.display??null,shownAt:new Date(shownAt).toISOString(),expiresAt:new Date(expiresAt).toISOString(),isHighlighted:false};
}
export function registerOverlay(app:FastifyInstance,db:Database.Database,store:ProductionStore,processor:CommandProcessor,origin:string){
 const wss=new WebSocketServer({noServer:true,maxPayload:1024,perMessageDeflate:false});
 const clients=new Set<WebSocket>();
 let chat:ReturnType<typeof graphicMessage>[]=[];
 let stream:string|null=null;
 let signature='';
 let timer:ReturnType<typeof setTimeout>|undefined;
 let featureStart=0,featureId:string|null=null;
 const readMessage=(video:string,id:string)=>{const row=db.prepare("SELECT payload FROM collector_messages WHERE video_id=? AND external_id=? AND json_extract(payload,'$.kind')='chat'").get(video,id) as {payload:string}|undefined;return row?JSON.parse(row.payload) as NormalizedMessage:null;};
 function snapshot(){
  const {streamId,state}=store.read(),now=Date.now();
  if(stream!==streamId){stream=streamId;chat=[];featureId=null;featureStart=0;}
  chat=chat.filter(m=>Date.parse(m.expiresAt)>now);
  let current=null;
  if(streamId&&state.featured.messageId&&state.featured.expiresAtMs&&state.featured.expiresAtMs>now){
   const m=readMessage(streamId,state.featured.messageId);
   if(m){if(featureId!==m.externalId){featureId=m.externalId;featureStart=now;}
    current=graphicMessage(m,featureStart,state.featured.expiresAtMs);}
  }else featureId=null;
  return {stack:{enabled:!!streamId&&state.chat.mode!=='disabled',hardHidden:false,items:state.chat.mode==='disabled'?[]:chat},featured:{enabled:!!streamId,current},popup:{current:null},ticker:null,editorial:null};
 }
 function publish(force=false){
  if(timer)clearTimeout(timer);
  const value=snapshot(),json=JSON.stringify({type:'OVERLAY',value});
  if(force||signature!==json){signature=json;for(const ws of clients){if(ws.readyState===WebSocket.OPEN){if(ws.bufferedAmount>128*1024)ws.terminate();else ws.send(json);}}}
  if(clients.size&&value.featured.current&&stream){
   db.prepare('UPDATE collector_messages SET featured_shown=1 WHERE video_id=? AND external_id=? AND featured_shown=0').run(stream,value.featured.current.messageId);
  }
  const next=chat.map(m=>Date.parse(m.expiresAt)).sort((a,b)=>a-b)[0];
  if(next!==undefined){timer=setTimeout(()=>publish(),Math.max(1,next-Date.now()));timer.unref();}
 }
 const unsubscribe=processor.subscribe(()=>publish());
 const upgrade=(req:import('node:http').IncomingMessage,socket:import('node:stream').Duplex,head:Buffer)=>{
  if(new URL(req.url??'/','http://localhost').pathname!=='/ws/overlay')return;
  if(clients.size>=16||(req.headers.origin&&req.headers.origin!==origin)){socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');socket.destroy();return;}
  wss.handleUpgrade(req,socket,head,ws=>{
   clients.add(ws);
   ws.on('message',()=>ws.close(1008,'Read only'));
   ws.on('error',()=>{clients.delete(ws);});
   ws.on('close',()=>clients.delete(ws));
   publish(true);
  });
 };
 app.server.on('upgrade',upgrade);
 const heartbeat=setInterval(()=>{for(const ws of clients){if(ws.readyState===WebSocket.OPEN)ws.ping();}},30000);heartbeat.unref();
 app.addHook('preClose',async()=>{clearInterval(heartbeat);if(timer)clearTimeout(timer);unsubscribe();app.server.off('upgrade',upgrade);for(const ws of clients)ws.terminate();await new Promise<void>(resolve=>wss.close(()=>resolve()));});
 return {connected:()=>clients.size>0,ingest(m:NormalizedMessage,recovered:boolean){
  if(recovered||m.kind!=='chat'||!clients.size)return;
  const s=store.read();if(!s.streamId||s.state.chat.mode!=='enabled')return;
  if(stream!==s.streamId){stream=s.streamId;chat=[];}
  const now=Date.now();chat=[...chat,graphicMessage(m,now,now+20000)].slice(-4);publish();
 }};
}
