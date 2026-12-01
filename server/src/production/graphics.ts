import type Database from 'better-sqlite3';
import type {NormalizedMessage} from '../collector/model.js';
export type TickerItem={id:string;text:string;enabled:boolean};
export type EditorialItem={id:string;heading:string;subheading:string};
export type EventItem={id:string;type:'Super Chat'|'Super Sticker'|'Členství';author:string;detail:string};
type Entry={id:string;message:NormalizedMessage};
type Data={stream:string|null;visible:Record<'chat'|'featured'|'event'|'ticker'|'editorial',boolean>;chatPaused:boolean;eventPaused:boolean;queue:Entry[];history:EventItem[];eventUntil:number|null;tickerItems:TickerItem[];editorialItems:EditorialItem[];editorial:EditorialItem|null;duration:number;interval:number;batch:TickerItem[];index:number;batchStart:number;effectiveDuration:number;effectiveInterval:number;nextAt:number|null;tickerRunning:boolean;tickerPausedAt:number|null};
const visibility=()=>({chat:true,featured:true,event:true,ticker:true,editorial:true});
const initial=():Data=>({stream:null,visible:visibility(),chatPaused:false,eventPaused:false,queue:[],history:[],eventUntil:null,tickerItems:[],editorialItems:[],editorial:null,duration:20,interval:5,batch:[],index:0,batchStart:0,effectiveDuration:20,effectiveInterval:5,nextAt:null,tickerRunning:false,tickerPausedAt:null});
const eventItem=(e:Entry):EventItem=>({id:e.id,type:e.message.subtype==='superChatEvent'?'Super Chat':e.message.subtype==='superStickerEvent'?'Super Sticker':'Členství',author:e.message.author.name,detail:[e.message.amount?.display,e.message.text].filter(Boolean).join(' · ')});
export class GraphicsEngine{
 private data:Data;
 constructor(private db:Database.Database,private clock:()=>number=Date.now){
  db.exec("CREATE TABLE IF NOT EXISTS graphics_state (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL CHECK(json_valid(payload))) STRICT");
  const row=db.prepare('SELECT payload FROM graphics_state WHERE id=1').get() as {payload:string}|undefined;
  this.data=row?JSON.parse(row.payload):initial();this.data.eventUntil=null;this.save();
 }
 private save(){this.db.prepare('INSERT INTO graphics_state VALUES(1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(JSON.stringify(this.data));}
 private change(fn:()=>void){const before=structuredClone(this.data);try{fn();this.save();}catch(e){this.data=before;throw e;}}
 sync(stream:string|null){if(this.data.stream===stream)return;this.change(()=>{const old=this.data;this.data={...initial(),stream,tickerItems:old.tickerItems,editorialItems:old.editorialItems,duration:old.duration,interval:old.interval,visible:old.visible};});}
 ingest(m:NormalizedMessage,recovered:boolean){if(!this.data.stream||m.kind!=='event'||recovered||this.data.queue.some(e=>e.id===m.externalId)||this.data.history.some(e=>e.id===m.externalId))return;this.change(()=>{this.data.queue.push({id:m.externalId,message:m});});}
 private finish(){const e=this.data.queue.shift();if(e)this.data.history.push(eventItem(e));this.data.eventUntil=null;}
 private begin(){const s=this.data;s.batch=s.tickerItems.filter(x=>x.enabled).map(x=>({...x}));s.index=0;s.batchStart=this.clock();s.effectiveDuration=s.duration;s.effectiveInterval=s.interval;s.tickerRunning=s.batch.length>0;s.tickerPausedAt=null;s.nextAt=s.tickerRunning?s.batchStart+s.effectiveDuration*1000:null;}
 private advance(){const s=this.data,n=this.clock();if(s.index+1<s.batch.length){s.index++;s.nextAt=n+s.effectiveDuration*1000;}else{s.batch=[];s.index=0;s.nextAt=Math.max(n,s.batchStart+s.effectiveInterval*60000);}}
 tick(connected:boolean){const s=this.data,n=this.clock();if(!s.stream)return;let dirty=false;const before=structuredClone(s);
  try{
   if(!connected||!s.visible.event||s.eventPaused){if(s.eventUntil!==null){s.eventUntil=null;dirty=true;}}
   else{if(s.eventUntil!==null&&s.eventUntil<=n){this.finish();dirty=true;}if(s.eventUntil===null&&s.queue.length){s.eventUntil=n+8000;dirty=true;}}
   if(s.tickerRunning&&s.nextAt!==null&&s.nextAt<=n){if(s.batch.length)this.advance();else this.begin();dirty=true;}
   if(dirty)this.save();
  }catch(e){this.data=before;throw e;}
 }
 view(connected:boolean){const s=this.data;return {connected,visible:s.visible,chatPaused:s.chatPaused,eventPaused:s.eventPaused,events:s.queue.slice(s.eventUntil!==null?1:0).map(eventItem),activeEvent:s.eventUntil!==null&&s.queue[0]?eventItem(s.queue[0]):null,eventHistory:s.history,tickerItems:s.tickerItems,editorialItems:s.editorialItems,editorial:s.editorial,duration:s.duration,interval:s.interval,tickerRunning:s.tickerRunning,tickerPaused:s.tickerPausedAt!==null,tickerCurrent:s.batch[s.index]??null,tickerNextAt:s.nextAt};}
 output(){const s=this.data;return {event:s.stream&&s.visible.event&&s.eventUntil!==null&&s.queue[0]?{message:s.queue[0].message,until:s.eventUntil}:null,ticker:s.stream&&s.visible.ticker?s.batch[s.index]??null:null,editorial:s.stream&&s.visible.editorial?s.editorial:null};}
 deadline(){const s=this.data;return Math.min(s.eventUntil??Infinity,s.tickerRunning?s.nextAt??Infinity:Infinity);}
 command(action:string,p:Record<string,unknown>,connected:boolean){const s=this.data;const id=typeof p.id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(p.id)?p.id:null;const text=(v:unknown,max:number)=>typeof v==='string'&&v.trim()&&v.length<=max?v.trim():null;
  this.change(()=>{
   switch(action){
    case 'visibility':if(typeof p.category!=='string'||!Object.hasOwn(s.visible,p.category)||typeof p.value!=='boolean')throw Error('invalid');s.visible[p.category as keyof Data['visible']]=p.value;break;
    case 'chat.pause':if(typeof p.value!=='boolean')throw Error('invalid');s.chatPaused=p.value;break;
    case 'chat.clear':break;
    case 'event.pause':if(typeof p.value!=='boolean')throw Error('invalid');s.eventPaused=p.value;break;
    case 'event.next':if(!connected||s.eventPaused||!s.visible.event)throw Error('invalid');if(s.eventUntil!==null)this.finish();break;
    case 'event.finish':if(s.eventUntil===null)throw Error('invalid');this.finish();s.eventPaused=true;break;
    case 'ticker.save':{const v=text(p.text,500);if(!id||!v||typeof p.enabled!=='boolean')throw Error('invalid');const item={id,text:v,enabled:p.enabled};const i=s.tickerItems.findIndex(x=>x.id===id);if(i<0){if(s.tickerItems.length>=100)throw Error('limit');s.tickerItems.push(item);}else s.tickerItems[i]=item;break;}
    case 'ticker.delete':if(!id)throw Error('invalid');s.tickerItems=s.tickerItems.filter(x=>x.id!==id);break;
    case 'ticker.timing':if(typeof p.duration!=='number'||!Number.isInteger(p.duration)||p.duration<1||p.duration>3600||typeof p.interval!=='number'||!Number.isInteger(p.interval)||p.interval<1||p.interval>1440)throw Error('invalid');s.duration=p.duration;s.interval=p.interval;break;
    case 'ticker.next':if(!s.stream)throw Error('invalid');if(s.batch.length)this.advance();else this.begin();break;
    case 'ticker.pause':if(!s.stream)throw Error('invalid');if(s.tickerRunning){s.tickerRunning=false;s.tickerPausedAt=this.clock();}else if(s.tickerPausedAt!==null){const delta=this.clock()-s.tickerPausedAt;s.nextAt=(s.nextAt??this.clock())+delta;s.batchStart+=delta;s.tickerPausedAt=null;s.tickerRunning=true;}break;
    case 'ticker.stop':s.batch=[];s.index=0;s.nextAt=null;s.tickerRunning=false;s.tickerPausedAt=null;break;
    case 'editorial.save':{const heading=text(p.heading,160);if(!id||!heading||typeof p.subheading!=='string'||p.subheading.length>250)throw Error('invalid');const item={id,heading,subheading:p.subheading.trim()};const i=s.editorialItems.findIndex(x=>x.id===id);if(i<0){if(s.editorialItems.length>=100)throw Error('limit');s.editorialItems.push(item);}else s.editorialItems[i]=item;break;}
    case 'editorial.delete':if(!id)throw Error('invalid');s.editorialItems=s.editorialItems.filter(x=>x.id!==id);break;
    case 'editorial.show':{const item=s.editorialItems.find(x=>x.id===id);if(!s.stream||!item)throw Error('invalid');s.editorial={...item};break;}
    case 'editorial.hide':s.editorial=null;break;
    default:throw Error('invalid');
   }
  });this.tick(connected);
 }
}
