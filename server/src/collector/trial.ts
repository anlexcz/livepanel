
import type Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {AuthService,cookieToken} from '../auth/service.js';
import {discoverLiveChat,parseVideoId} from './discovery.js';
import {createYouTubeListSource,type AccessTokenProvider} from './listSource.js';
import {createYouTubeStreamSource} from './streamSource.js';
import {YouTubeCollector,type CollectorDiagnostics} from './collector.js';
import type {NormalizedMessage} from './model.js';
import {abortableDelay,classifyError} from './source.js';
import type {ProductionStore} from '../production/store.js';
import type {CommandProcessor} from '../communication/processor.js';

export class ChatTrial {
 graphics?:{view:()=>unknown;command:(action:string,p:Record<string,unknown>)=>void};
 refresh(){this.emit();}
 onGraphic?:(message:NormalizedMessage,recovered:boolean)=>void;
 private controller:AbortController|null=null;
 private task:Promise<void>|null=null;
 private collector:YouTubeCollector|null=null;
 private status='stopped';
 private videoId:string|null=null;
 private reason:string|null=null;
 private channel:string|null=null;
 private identifying:Promise<string|null>|null=null;
 private diagnostics:CollectorDiagnostics|null=null;
 private listeners=new Set<()=>void>();
 private unsubscribe:()=>void;
 constructor(private readonly token:AccessTokenProvider|null,private readonly db:Database.Database,private readonly store:ProductionStore,private readonly processor:CommandProcessor,private readonly transport:typeof fetch=fetch){
  this.unsubscribe=processor.subscribe(()=>{if(this.controller&&this.store.read().streamId!==this.videoId)this.controller.abort();});
 }
 subscribe(fn:()=>void){this.listeners.add(fn);return ()=>{this.listeners.delete(fn);};}
 private emit(){for(const fn of this.listeners){try{fn();}catch{}}}
 snapshot(){
  const rows=this.videoId?this.db.prepare("SELECT payload,favorite,featured_shown FROM collector_messages WHERE video_id=? AND json_extract(payload,'$.kind')='chat' ORDER BY received_at_ms DESC,rowid DESC LIMIT 200").all(this.videoId) as {payload:string;favorite:number;featured_shown:number}[]:[];
  const messages=rows.reverse().map(x=>({...JSON.parse(x.payload) as NormalizedMessage,favorite:x.favorite===1,featuredShown:x.featured_shown===1})).filter(x=>x.kind==='chat');
  return {configured:!!this.token,channel:this.channel,status:this.status,videoId:this.videoId,reason:this.reason,
   lastSuccess:this.diagnostics?.lastSuccessfulAtMs??null,method:this.diagnostics?.method??null,diagnostics:this.diagnostics,graphics:this.graphics?.view(),messages};
 }
 setFavorite(id:string,value:boolean):boolean{
  const video=this.store.read().streamId;
  if(!video||video!==this.videoId)return false;
  const result=this.db.prepare("UPDATE collector_messages SET favorite=? WHERE video_id=? AND external_id=? AND json_extract(payload,'$.kind')='chat'").run(value?1:0,video,id);
  if(!result.changes)return false;
  this.emit();return true;
 }
 async identify(){
  if(!this.token)return null;if(this.channel)return this.channel;
  if(!this.identifying)this.identifying=this.lookupChannel().finally(()=>{this.identifying=null;});
  return this.identifying;
 }
 private async lookupChannel(){
  const response=await this.transport('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',{headers:{Authorization:'Bearer '+await this.token!()},signal:AbortSignal.timeout(15000),redirect:'error'});
  if(!response.ok)throw Error('Channel lookup failed');
  const data=await response.json();this.channel=typeof data?.items?.[0]?.snippet?.title==='string'?data.items[0].snippet.title:null;this.emit();return this.channel;
 }
 start(input:string){
  if(!this.token||this.controller)return false;
  let id:string;try{id=parseVideoId(input);}catch{return false;}
  const existing=this.store.read().streamId;
  if(existing&&existing!==id)return false;
  if(!existing&&!this.processor.execute({type:'COMMAND',commandId:randomUUID(),action:'session.start',payload:{streamId:id}}).ok)return false;
  const controller=new AbortController();this.controller=controller;this.videoId=id;this.status='connecting';this.reason=null;this.diagnostics=null;this.emit();
  this.task=this.run(id,controller.signal).catch(e=>{if(!controller.signal.aborted){this.status='error';this.reason=classifyError(e).reason;}}).finally(async()=>{
   await this.collector?.stop();this.collector=null;
   if(this.controller===controller){this.controller=null;if(this.status!=='error')this.status='stopped';this.emit();}
  });return true;
 }
 resume(){const id=this.store.read().streamId;if(id&&/^[A-Za-z0-9_-]{11}$/.test(id))this.start(id);}
 async stop(closeSession=true){
  this.controller?.abort();await this.task;
  if(closeSession&&this.store.read().streamId!==null)this.processor.execute({type:'COMMAND',commandId:randomUUID(),action:'session.stop',payload:{}});
  this.status='stopped';this.reason=null;this.videoId=null;this.emit();
 }
 async close(){this.unsubscribe();await this.stop(false);}
 private async run(id:string,signal:AbortSignal){
  let unavailableSince:number|null=null;
  while(!signal.aborted){
   let chat:string;
   try{chat=(await discoverLiveChat(id,this.token!,AbortSignal.any([signal,AbortSignal.timeout(20000)]),this.transport)).liveChatId;unavailableSince=null;}
   catch(e){
    if(signal.aborted)return;const reason=classifyError(e).reason;
    if(reason==='ended'){this.finish();return;}
    if(reason==='disabled'){this.status='waiting';this.reason='waiting_for_chat';this.emit();await abortableDelay(60000,signal);continue;}
    if(reason!=='transient'){this.status='error';this.reason=reason;return;}
    unavailableSince??=Date.now();this.status='reconnecting';this.reason=Date.now()-unavailableSince>=900000?'unverified_15m':reason;this.emit();
    if(Date.now()-unavailableSince>=7200000){this.finish();return;}
    await abortableDelay(60000,signal);continue;
   }
   const collector=new YouTubeCollector({
    stream:createYouTubeStreamSource(this.token!),
    list:createYouTubeListSource(this.token!,(url,init)=>this.transport(url,{...init,signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])})),
    loadCheckpoint:method=>(this.db.prepare('SELECT token FROM collector_checkpoints WHERE live_chat_id=? AND method=?').get(chat,method) as {token:string}|undefined)?.token,
    saveCheckpoint:(method,token)=>{this.db.prepare('INSERT INTO collector_checkpoints VALUES(?,?,?) ON CONFLICT(live_chat_id,method) DO UPDATE SET token=excluded.token').run(chat,method,token);},
    onMessage:({message,recovered})=>{
     const result=this.db.prepare('INSERT OR IGNORE INTO collector_messages(live_chat_id,external_id,video_id,payload,received_at_ms,recovered) VALUES(?,?,?,?,?,?)').run(chat,message.externalId,id,JSON.stringify(message),message.receivedAtMs,recovered?1:0);
     if(result.changes){this.onGraphic?.(message,recovered);this.emit();}
    },
    onStatus:d=>{this.diagnostics=d;this.status=d.status==='streaming'?'connected':d.status;this.reason=d.reason;this.emit();}
   });
   this.collector=collector;collector.start(chat);
   while(!signal.aborted&&collector.diagnostics().status!=='error')await abortableDelay(1000,signal);
   const reason=collector.diagnostics().reason;await collector.stop();this.collector=null;
   if(signal.aborted)return;
   if(reason==='ended'){this.finish();return;}
   if(reason==='disabled'){await abortableDelay(60000,signal);continue;}
   this.status='error';this.reason=reason;return;
  }
 }
 private finish(){this.processor.execute({type:'COMMAND',commandId:randomUUID(),action:'session.stop',payload:{}});this.status='stopped';this.reason='ended';this.videoId=null;}
}
export function registerChatTrial(app:FastifyInstance,auth:AuthService,origin:string,trial:ChatTrial){
  app.addHook('preClose',async()=>trial.close());
  app.get('/api/auth/youtube/status',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if(!auth.authenticate(cookieToken(req.headers.cookie)))return reply.code(401).send({error:'unauthorized'});
    return trial.snapshot();
  });
  app.post('/api/auth/youtube/identify',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if(req.headers.origin!==origin)return reply.code(403).send({error:'forbidden'});
    if(!auth.authenticate(cookieToken(req.headers.cookie)))return reply.code(401).send({error:'unauthorized'});
    try{return {channel:await trial.identify()};}catch{return reply.code(502).send({error:'youtube_unavailable'});}
  });
  app.post('/api/auth/youtube/start',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if(req.headers.origin!==origin)return reply.code(403).send({error:'forbidden'});
    if(!auth.authenticate(cookieToken(req.headers.cookie)))return reply.code(401).send({error:'unauthorized'});
    const input=(req.body as {input?:unknown}|null)?.input;
    if(typeof input!=='string'||input.length>2048||!input.trim())return reply.code(400).send({error:'invalid_input'});
    if(!trial.start(input))return reply.code(409).send({error:'collector_unavailable_or_running'});
    return reply.code(202).send(trial.snapshot());
  });
  app.post('/api/auth/youtube/favorite',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if(req.headers.origin!==origin)return reply.code(403).send({error:'forbidden'});
    if(!auth.authenticate(cookieToken(req.headers.cookie)))return reply.code(401).send({error:'unauthorized'});
    const body=req.body as {id?:unknown;favorite?:unknown}|null;
    if(typeof body?.id!=='string'||body.id.length>256||typeof body.favorite!=='boolean')return reply.code(400).send({error:'invalid_input'});
    if(!trial.setFavorite(body.id,body.favorite))return reply.code(409).send({error:'message_unavailable'});
    return {ok:true};
  });
  app.post('/api/auth/youtube/graphics',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if(req.headers.origin!==origin)return reply.code(403).send({error:'forbidden'});
    if(!auth.authenticate(cookieToken(req.headers.cookie)))return reply.code(401).send({error:'unauthorized'});
    const b=req.body as {action?:unknown;payload?:unknown}|null;
    if(typeof b?.action!=='string'||!b.payload||typeof b.payload!=='object'||Array.isArray(b.payload)||!trial.graphics)return reply.code(400).send({error:'invalid_input'});
    try{trial.graphics.command(b.action,b.payload as Record<string,unknown>);trial.refresh();return {ok:true};}catch{return reply.code(409).send({error:'invalid_graphics_action'});}
  });
  app.post('/api/auth/youtube/stop',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if(req.headers.origin!==origin)return reply.code(403).send({error:'forbidden'});
    if(!auth.authenticate(cookieToken(req.headers.cookie)))return reply.code(401).send({error:'unauthorized'});
    await trial.stop();return trial.snapshot();
  });
}
