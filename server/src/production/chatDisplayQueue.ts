/** Live-only FIFO. Archive ingestion is independent of this bounded display buffer. */
export class ChatDisplayQueue<T extends {externalId:string}> {
 private pending:T[]=[];
 private nextAt=0;
 constructor(private readonly spacingMs=500,private readonly capacity=20){}
 push(message:T){if(this.pending.some(x=>x.externalId===message.externalId))return;this.pending.push(message);if(this.pending.length>this.capacity)this.pending.shift();}
 take(now:number):T|undefined{if(!this.pending.length||now<this.nextAt)return;this.nextAt=now+this.spacingMs;return this.pending.shift();}
 deadline(){return this.pending.length?this.nextAt:Infinity;}
 remove(id:string){this.pending=this.pending.filter(x=>x.externalId!==id);}
 clear(){this.pending=[];this.nextAt=0;}
}
