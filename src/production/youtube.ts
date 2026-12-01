import type {EventItem,TickerItem,EditorialItem} from '../mock/directing';
export type GraphicsView={connected:boolean;visible:Record<'chat'|'featured'|'event'|'ticker'|'editorial',boolean>;chatPaused:boolean;eventPaused:boolean;events:EventItem[];activeEvent:EventItem|null;eventHistory:EventItem[];tickerItems:TickerItem[];editorialItems:EditorialItem[];editorial:EditorialItem|null;duration:number;interval:number;tickerRunning:boolean;tickerPaused:boolean;tickerCurrent:TickerItem|null;tickerNextAt:number|null};
export async function graphicsAction(action:string,payload:Record<string,unknown>={}){
 const res=await fetch('/api/auth/youtube/graphics',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,payload})});
 if(!res.ok)throw Error('Grafika: HTTP '+res.status);
}
export type ChatTrialState={graphics?:GraphicsView;configured:boolean;channel:string|null;status:string;videoId:string|null;reason:string|null;lastSuccess:number|null;method:string|null;messages:{externalId:string;favorite?:boolean;featuredShown?:boolean;text:string;publishedAtMs:number;author:{name:string;member:boolean;moderator:boolean;owner:boolean;avatarUrl?:string|null}}[]};
export async function youtubeAction(action:string,input?:string){
  const res=await fetch('/api/auth/youtube/'+action,{method:'POST',credentials:'same-origin',cache:'no-store',headers:input===undefined?{}:{'Content-Type':'application/json'},body:input===undefined?undefined:JSON.stringify({input})});
  if(!res.ok)throw Error('YouTube: HTTP '+res.status);
  return res.json();
}
export async function setMessageFavorite(id:string,favorite:boolean){
 const response=await fetch('/api/auth/youtube/favorite',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,favorite})});
 if(!response.ok)throw Error('Favorite: HTTP '+response.status);
}
