import {connect,type ClientHttp2Stream} from 'node:http2';
import {CollectorSourceError,type CollectorBatch,type StreamSource} from './source.js';
import type {AccessTokenProvider} from './listSource.js';
// Wire field numbers: Google YouTube Streaming Live Chat stream_list.proto,
// https://developers.google.com/youtube/data/live/streaming-live-chat (Apache-2.0 sample).
type Field={number:number;value:Buffer|bigint};
function varint(value:bigint):Buffer{const bytes:number[]=[];while(value>=128n){bytes.push(Number(value&127n)|128);value>>=7n;}bytes.push(Number(value));return Buffer.from(bytes);}
function readVarint(data:Buffer,offset:number):[bigint,number]{let v=0n;for(let i=0;i<10&&offset<data.length;i++){const b=data[offset++];v|=BigInt(b&127)<<BigInt(i*7);if(!(b&128))return [v,offset];}throw Error('Invalid protobuf varint');}
function fields(data:Buffer):Field[]{const result:Field[]=[];let i=0;while(i<data.length){let tag:bigint;[tag,i]=readVarint(data,i);const number=Number(tag>>3n),wire=Number(tag&7n);if(!number)throw Error('Invalid protobuf tag');if(wire===0){let value:bigint;[value,i]=readVarint(data,i);result.push({number,value});}else if(wire===2){let length:bigint;[length,i]=readVarint(data,i);if(length>BigInt(data.length-i))throw Error('Truncated protobuf field');const end=i+Number(length);result.push({number,value:data.subarray(i,end)});i=end;}else if(wire===1||wire===5){i+=wire===1?8:4;if(i>data.length)throw Error('Truncated protobuf field');}else throw Error('Unsupported protobuf wire type');}return result;}
const bytes=(f:Field[],n:number)=>f.find(x=>x.number===n&&Buffer.isBuffer(x.value))?.value as Buffer|undefined;
const str=(f:Field[],n:number)=>bytes(f,n)?.toString('utf8');
const num=(f:Field[],n:number)=>f.find(x=>x.number===n&&typeof x.value==='bigint')?.value as bigint|undefined;
const nested=(f:Field[],n:number)=>fields(bytes(f,n)??Buffer.alloc(0));
function stringField(n:number,s:string){const b=Buffer.from(s);return Buffer.concat([varint(BigInt(n)*8n+2n),varint(BigInt(b.length)),b]);}
export function encodeRequest(chat:string,page?:string){return Buffer.concat([stringField(1,chat),...(page?[stringField(99,page)]:[]),...['id','snippet','authorDetails'].map(p=>stringField(100,p))]);}
const types:Record<number,string>={1:'textMessageEvent',2:'tombstone',3:'fanFundingEvent',4:'chatEndedEvent',5:'sponsorOnlyModeStartedEvent',6:'sponsorOnlyModeEndedEvent',7:'newSponsorEvent',10:'userBannedEvent',15:'superChatEvent',16:'superStickerEvent',17:'memberMilestoneChatEvent',18:'membershipGiftingEvent',19:'giftMembershipReceivedEvent',20:'pollEvent',21:'giftEvent'};
function amount(f:Field[]){return {amountMicros:num(f,1)?.toString(),currency:str(f,2),amountDisplayString:str(f,3)};}
export function decodeResponse(data:Buffer):CollectorBatch{const f=fields(data);const items=f.filter(x=>x.number===1007&&Buffer.isBuffer(x.value)).map(x=>{const m=fields(x.value as Buffer),s=nested(m,2),a=nested(m,3);return {id:str(m,101),snippet:{type:types[Number(num(s,1))]??'unknown',publishedAt:str(s,4),displayMessage:str(s,16),textMessageDetails:{messageText:str(nested(s,19),1)},...(bytes(s,27)?{superChatDetails:amount(nested(s,27))}:{}),...(bytes(s,28)?{superStickerDetails:amount(nested(s,28))}:{})},authorDetails:{channelId:str(a,10101)??str(s,301),displayName:str(a,103),profileImageUrl:str(a,104),isChatOwner:num(a,5)===1n,isChatSponsor:num(a,6)===1n,isChatModerator:num(a,7)===1n}};});return {items,nextPageToken:str(f,100602),offlineAt:str(f,2)};}
export async function* decodeFrames(source:AsyncIterable<Buffer>):AsyncGenerator<CollectorBatch>{let pending=Buffer.alloc(0);for await(const chunk of source){pending=Buffer.concat([pending,chunk]);while(pending.length>=5){const length=pending.readUInt32BE(1);if(pending[0]!==0||length>16*1024*1024)throw Error('Unsupported gRPC frame');if(pending.length<length+5)break;const message=pending.subarray(5,length+5);pending=pending.subarray(length+5);yield decodeResponse(message);}}if(pending.length)throw Error('Truncated gRPC frame');}
export function grpcFailure(code:number):CollectorSourceError{const reason=code===16||code===7?'auth':code===8?'quota':code===9?'disabled':code===3||code===5?'invalid':'transient';return new CollectorSourceError(reason,'YouTube streamList gRPC status '+code);}
export function createYouTubeStreamSource(token:AccessTokenProvider):StreamSource{
 return async function*({liveChatId,pageToken,signal}){
  const accessToken=await token();signal.throwIfAborted();
  const session=connect('https://youtube.googleapis.com:443');
  let request:ClientHttp2Stream|undefined;let grpcStatus:number|undefined;let httpStatus:number|undefined;
  const abort=()=>{request?.destroy();session.destroy();};
  session.on('error',()=>{request?.destroy(Error('gRPC connection failed'));});
  signal.addEventListener('abort',abort,{once:true});
  // Deadline renews the bearer token; not a chat inactivity watchdog.
  const deadline=setTimeout(abort,55*60*1000);deadline.unref();
  try{
   request=session.request({':method':'POST',':path':'/youtube.api.v3.V3DataLiveChatMessageService/StreamList','content-type':'application/grpc','te':'trailers','authorization':'Bearer '+accessToken,'grpc-accept-encoding':'identity'});
   request.on('error',()=>{});
   request.on('response',h=>{httpStatus=Number(h[':status']);if(h['grpc-status']!==undefined)grpcStatus=Number(h['grpc-status']);});
   request.on('trailers',h=>{if(h['grpc-status']!==undefined)grpcStatus=Number(h['grpc-status']);});
   const payload=encodeRequest(liveChatId,pageToken),header=Buffer.alloc(5);header.writeUInt32BE(payload.length,1);request.end(Buffer.concat([header,payload]));
   try{yield* decodeFrames(request as AsyncIterable<Buffer>);}catch(error){if(grpcStatus!==undefined&&grpcStatus!==0)throw grpcFailure(grpcStatus);throw error;}
   if(signal.aborted)return;
   if(grpcStatus!==undefined&&grpcStatus!==0)throw grpcFailure(grpcStatus);
   if(httpStatus!==200||grpcStatus!==0)throw new CollectorSourceError('transient','streamList transport unavailable');
  }finally{clearTimeout(deadline);signal.removeEventListener('abort',abort);request?.destroy();session.destroy();}
 };
}
