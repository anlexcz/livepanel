import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
const root=resolve('public');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css'};
const server=createServer(async(req,res)=>{
 try{const p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+'/'))throw Error('path');
 const file=await readFile(p);res.writeHead(200,{'Content-Type':mime[extname(p)]||'application/octet-stream'});res.end(file);}
 catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage({viewport:{width:1920,height:1080}});
 await page.route('**/overlay/assets/live.js',r=>r.fulfill({contentType:'text/javascript',body:''}));
 await page.goto('http://127.0.0.1:'+server.address().port+'/overlay/live/index.html');
 await page.evaluate(()=>{
  window.seen=[];
  const root=document.getElementById('stackLayer');
  // Sample visible cards on actual animation frames, not merely DOM insertions.
  function sample(){for(const el of root.children){const id=el.getAttribute('data-message-id');const opacity=Number(getComputedStyle(el).opacity);if(id&&opacity>=0.5&&!window.seen.includes(id))window.seen.push(id);}requestAnimationFrame(sample);}
  sample();
  window.sendStack=(ids,reset=0)=>window.applyMetrobusSnapshot({stack:{enabled:true,hardHidden:false,reset,items:ids.map(id=>({messageId:String(id),authorDisplayName:'Test',messageTextDisplay:String(id),avatarUrl:null}))},featured:{enabled:false,current:null},popup:{current:null}});
  window.sendStack([1,2,3,4]);
 });
 await page.waitForFunction(()=>window.seen.length===4);
 // Deliberately deliver several snapshots within the same browser task (worse than a normal 500ms burst).
 await page.evaluate(()=>{window.sendStack([2,3,4,5]);window.sendStack([3,4,5,6]);window.sendStack([4,5,6,7]);window.sendStack([5,6,7,8]);});
 await page.waitForFunction(()=>window.seen.includes('8'),{},{timeout:10000});
 assert.deepEqual(await page.evaluate(()=>window.seen),['1','2','3','4','5','6','7','8']);
 assert.deepEqual(await page.locator('#stackLayer > article').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-message-id'))),['5','6','7','8']);
 // Clear must cancel both queued snapshots and in-progress animation.
 await page.evaluate(()=>{window.sendStack([6,7,8,9]);window.sendStack([7,8,9,10]);window.sendStack([],1);});
 await page.waitForTimeout(1000);
 assert.equal(await page.locator('#stackLayer > article').count(),0);
 await page.evaluate(()=>window.sendStack([11],1));
 await page.waitForFunction(()=>window.seen.includes('11'));
 assert.equal(await page.locator('#stackLayer > article').count(),1);
 console.log('PASS: Chromium rendered every queued CHAT message and canceled stale animation on clear.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
