/* Read-only production transport. No demo data, local storage or operator commands. */
(function(){
 const empty={stack:{enabled:false,hardHidden:true,items:[]},featured:{enabled:false,current:null},popup:{current:null},ticker:null,editorial:null};
 let socket, retry, stopped=false;
 const ticker=document.getElementById('ticker'), editorial=document.getElementById('editorial');
 const featuredLayer=document.getElementById('featuredLayer');
 const heading=document.getElementById('heading'), subheading=document.getElementById('subheading');
 const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
 const states=new Map();
 function updateInfo(el,value,write,immediate=false){
  let state=states.get(el);
  if(!state){state={key:null,timer:null};states.set(el,state);}
  const key=value===null?null:JSON.stringify(value);
  if(key===state.key&&!immediate)return;
  state.key=key;clearTimeout(state.timer);state.timer=null;
  el.classList.remove('info-enter','info-exit');
  if(value===null){
   if(el.hidden||immediate||reduced()){el.hidden=true;return;}
   el.classList.add('info-exit');
   state.timer=setTimeout(()=>{el.hidden=true;el.classList.remove('info-exit');},180);
   return;
  }
  write(value);el.hidden=false;
  if(!reduced()){void el.offsetWidth;el.classList.add('info-enter');state.timer=setTimeout(()=>el.classList.remove('info-enter'),240);}
 }
 function positionEditorial(){
  const height=featuredLayer.classList.contains('is-empty')?0:featuredLayer.offsetHeight;
  editorial.style.setProperty('--editorial-bottom',(32+(height?height+12:0))+'px');
 }
 new ResizeObserver(positionEditorial).observe(featuredLayer);
 new MutationObserver(positionEditorial).observe(featuredLayer,{attributes:true,attributeFilter:['class']});
 positionEditorial();
 function render(s){
  window.applyMetrobusSnapshot(s);
  updateInfo(ticker,s.ticker?{text:s.ticker.text}:null,v=>{ticker.textContent=v.text;},s===empty);
  updateInfo(editorial,s.editorial?{heading:s.editorial.heading,subheading:s.editorial.subheading??''}:null,v=>{heading.textContent=v.heading;subheading.textContent=v.subheading;},s===empty);
  positionEditorial();
 }
 function connect(){
  if(stopped)return;
  socket=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws/overlay');
  socket.onmessage=e=>{try{const m=JSON.parse(e.data);if(m.type==='OVERLAY'&&m.value?.stack&&m.value?.featured&&m.value?.popup)render(m.value);}catch{}};
  socket.onclose=()=>{render(empty);if(!stopped)retry=setTimeout(connect,2000);};
 }
 addEventListener('pagehide',()=>{stopped=true;clearTimeout(retry);socket?.close();});
 render(empty);connect();
})();