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
 let overlaySocket;
 await page.routeWebSocket('**/ws/overlay',ws=>{overlaySocket=ws;});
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
 const send=(ticker,editorial,featured=null)=>overlaySocket.send(JSON.stringify({type:'OVERLAY',value:{stack:{enabled:false,items:[]},featured:{enabled:!!featured,current:featured},popup:{current:null},ticker,editorial}}));
 assert.ok(overlaySocket);
 send({text:'Díky!'},{heading:'Jan Novák',subheading:'Moderátor Metrobusu'});
 await page.waitForFunction(()=>!document.getElementById('ticker').hidden&&!document.getElementById('editorial').hidden);
 assert.ok(await page.locator('#ticker').evaluate(el=>el.offsetWidth)<200);
 assert.equal(await page.locator('#subheading').evaluate(el=>getComputedStyle(el).fontWeight),'400');
 assert.equal(await page.locator('#heading').evaluate(el=>getComputedStyle(el).fontWeight),'700');
 assert.ok(await page.locator('#subheading').evaluate(el=>el.offsetTop<document.getElementById('heading').offsetTop));
 send({text:'Velmi dlouhá informační zpráva '.repeat(20)},{heading:'Jan Novák',subheading:''});
 await page.waitForFunction(()=>document.getElementById('ticker').textContent.length>100&&document.getElementById('subheading').textContent==='');
 assert.equal(await page.locator('#ticker').evaluate(el=>el.offsetWidth),620);
 assert.equal(await page.locator('#subheading').evaluate(el=>el.offsetHeight),10);
 const featured={messageId:'f',authorDisplayName:'Test',messageTextDisplay:'Testovací komentář',avatarUrl:null,shownAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()};
 send(null,{heading:'Jan Novák',subheading:''},featured);
 await page.waitForFunction(()=>{const e=document.getElementById('editorial'),f=document.getElementById('featuredLayer');return f.offsetHeight>0&&parseFloat(getComputedStyle(e).bottom)>=32+f.offsetHeight+11;});
 send(null,null);
 await page.waitForFunction(()=>document.getElementById('editorial').hidden&&document.getElementById('ticker').hidden);
 console.log('PASS: TICKER intrinsic width, EDITORIAL hierarchy, empty subtitle and dynamic FEATURED spacing.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
