import Fastify from 'fastify';
import type Database from 'better-sqlite3';
import { ProductionStore } from './production/store.js';
import { CommandProcessor } from './communication/processor.js';
import { registerDevSockets } from './communication/socket.js';
import { registerOperatorSocket } from './communication/operatorSocket.js';
import { AuthService } from './auth/service.js';
import { registerAuthHttp } from './auth/http.js';
import { ChatTrial, registerChatTrial } from './collector/trial.js';
import { registerOverlay } from './production/overlay.js';
import { ProductionRuntime } from './production/runtime.js';

import type {AccessTokenProvider} from './collector/listSource.js';

export type AppOptions = { devSockets?:boolean; publicOrigin?:string; youtubeAccessTokenProvider?:AccessTokenProvider|null };

export function createApp(db:Database.Database,logLevel='info',options:AppOptions={}) {
  const app=Fastify({
    logger:{level:logLevel,redact:['req.headers.authorization','req.headers.cookie','res.headers.set-cookie','req.body.password']},
    bodyLimit:64*1024,
    trustProxy:false,
  });
  app.decorate('youtubeAccessTokenProvider',options.youtubeAccessTokenProvider??null);
  app.get('/health',async(_request,reply)=>{
    try {db.prepare('SELECT 1').get();return {status:'ok',service:'metrobus-livepanel'};}
    catch {reply.code(503);return {status:'unavailable',service:'metrobus-livepanel'};}
  });

  if(options.devSockets&&options.publicOrigin) throw new Error('Unsafe WebSocket configuration');
  const store=new ProductionStore(db);
  const processor=new CommandProcessor(db,store);
  const runtime=new ProductionRuntime(store,processor);
  runtime.start();
  app.addHook('onClose',async()=>runtime.stop());
  if(options.devSockets) registerDevSockets(app,store,processor);
  if(options.publicOrigin) {
    const auth=new AuthService(db);
    registerAuthHttp(app,auth,options.publicOrigin);
    const overlay=registerOverlay(app,db,store,processor,options.publicOrigin);
    const youtube=new ChatTrial(options.youtubeAccessTokenProvider??null,db,store,processor);
    youtube.onGraphic=overlay.ingest;
    youtube.graphics=overlay;
    overlay.subscribe(()=>youtube.refresh());
    registerChatTrial(app,auth,options.publicOrigin,youtube);
    registerOperatorSocket(app,store,processor,auth,options.publicOrigin,youtube);
    youtube.resume();
  }

  app.setNotFoundHandler((_request,reply)=>{reply.code(404).send({error:'not_found'});});
  app.setErrorHandler((error,_request,reply)=>{
    app.log.error({err:error},'HTTP request failed');
    const status=typeof error==='object'&&error!==null&&'statusCode' in error&&typeof error.statusCode==='number'?error.statusCode:500;
    reply.code(status>=400&&status<500?status:500).send({error:'request_failed'});
  });
  return app;
}
