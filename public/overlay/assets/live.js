/* Read-only production transport. No demo data, local storage or operator commands. */
(function(){
 const empty={stack:{enabled:false,hardHidden:true,items:[]},featured:{enabled:false,current:null},popup:{current:null},ticker:null,editorial:null};
 let socket, retry, stopped=false;
 function render(s){
  window.applyMetrobusSnapshot(s);
  const ticker=document.getElementById('ticker'),editorial=document.getElementById('editorial');
  ticker.hidden=!s.ticker;ticker.textContent=s.ticker?.text??'';
  editorial.hidden=!s.editorial;editorial.classList.toggle('raised',!!s.featured?.current);
  document.getElementById('heading').textContent=s.editorial?.heading??'';
  document.getElementById('subheading').textContent=s.editorial?.subheading??'';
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