import type {FastifyInstance} from 'fastify';
import {AuthService,cookieToken} from '../auth/service.js';
import {discoverLiveChat} from './discovery.js';
import {createYouTubeListSource,type AccessTokenProvider} from './listSource.js';
import {normalizeYouTubeMessage,type NormalizedMessage} from './model.js';
import {abortableDelay,classifyError} from './source.js';

/** Explicit, bounded REST integration test. Not the production streamList transport. */
export class ChatTrial {
  private controller:AbortController|null=null;
  private task:Promise<void>|null=null;
  private status='stopped';
  private videoId:string|null=null;
  private reason:string|null=null;
  private messages:NormalizedMessage[]=[];
  private seen=new Set<string>();
  private channel:string|null=null;
  private identifying:Promise<string|null>|null=null;
  private lastSuccess:number|null=null;
  constructor(private readonly token:AccessTokenProvider|null,private readonly transport:typeof fetch=fetch){}
  snapshot(){return {configured:!!this.token,channel:this.channel,status:this.status,videoId:this.videoId,
    reason:this.reason,lastSuccess:this.lastSuccess,method:'list-test',messages:this.messages};}
  async identify(){
    if(!this.token)return null;
    if(this.channel)return this.channel;
    if(this.identifying)return this.identifying;
    this.identifying=this.lookupChannel().finally(()=>{this.identifying=null;});
    return this.identifying;
  }
  private async lookupChannel(){
    const token=await this.token!();
    const response=await this.transport('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',{
      headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!response.ok)throw Error('Channel lookup failed');
    const data=await response.json();
    this.channel=typeof data?.items?.[0]?.snippet?.title==='string'?data.items[0].snippet.title:null;
    return this.channel;
  }
  start(input:string){
    if(!this.token||this.controller)return false;
    const controller=new AbortController();
    this.controller=controller;this.status='connecting';this.reason=null;this.videoId=null;
    this.messages=[];this.seen.clear();this.lastSuccess=null;
    this.task=this.run(input,controller.signal).catch(error=>{
      if(!controller.signal.aborted){this.status='error';this.reason=classifyError(error).reason;}
    }).finally(()=>{if(this.controller===controller){this.controller=null;if(this.status!=='error')this.status='stopped';}});
    return true;
  }
  async stop(){this.controller?.abort();await this.task;this.status='stopped';this.reason=null;}
  private async run(input:string,signal:AbortSignal){
    const token=this.token!;
    const discovery=await discoverLiveChat(input,token,AbortSignal.any([signal,AbortSignal.timeout(20000)]),this.transport);
    this.videoId=discovery.videoId;
    const list=createYouTubeListSource(token,this.transport);
    let pageToken:string|undefined;
    // A test is deliberately limited to ten minutes and 60 API calls.
    const deadline=Date.now()+600000;
    for(let i=0;i<60&&!signal.aborted&&Date.now()<deadline;i++){
      const batch=await list({liveChatId:discovery.liveChatId,pageToken,signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])});
      if(signal.aborted)return;
      for(const item of batch.items){
        const m=normalizeYouTubeMessage(item,discovery.liveChatId,Date.now());
        if(!m||this.seen.has(m.externalId))continue;
        if(this.seen.size>=20000){this.reason='test_limit';return;}
        this.seen.add(m.externalId);
        if(m.kind==='chat')this.messages.push(m);
        if(m.kind==='moderation'&&m.targetMessageId)this.messages=this.messages.filter(x=>x.externalId!==m.targetMessageId);
      }
      this.messages=this.messages.slice(-200);
      this.lastSuccess=Date.now();this.status='connected';
      if(batch.offlineAt){this.reason='ended';return;}
      if(!batch.nextPageToken){this.reason='missing_continuation';return;}
      pageToken=batch.nextPageToken;
      await abortableDelay(Math.min(600000,Math.max(10000,batch.pollingIntervalMillis??10000)),signal);
    }
    if(!signal.aborted)this.reason='test_limit';
  }
}
export function registerChatTrial(app:FastifyInstance,auth:AuthService,origin:string,trial:ChatTrial){
  app.addHook('onClose',async()=>trial.stop());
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
  app.post('/api/auth/youtube/stop',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if(req.headers.origin!==origin)return reply.code(403).send({error:'forbidden'});
    if(!auth.authenticate(cookieToken(req.headers.cookie)))return reply.code(401).send({error:'unauthorized'});
    await trial.stop();return trial.snapshot();
  });
}
