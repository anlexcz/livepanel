import {createServer} from 'node:http';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {homedir} from 'node:os';
import {createAuthorization,readAuthorizationCode,exchangeAuthorizationCode,readCallbackPort} from './authorization.js';

async function main(){
  const clientId=process.env.YOUTUBE_CLIENT_ID;
  const clientSecret=process.env.YOUTUBE_CLIENT_SECRET;
  if(!clientId||!clientSecret)throw new Error('Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET');
  const output=resolve(homedir(),'.livepanel-youtube-oauth.json');
  const port=readCallbackPort(process.env.LIVEPANEL_OAUTH_CALLBACK_PORT);
  const server=createServer();
  try{
    await new Promise<void>((ok,fail)=>{
      server.once('error',fail);
      server.listen(port,'127.0.0.1',()=>ok());
    });
    const address=server.address();
    if(!address||typeof address==='string')throw new Error('Loopback listener unavailable');
    const attempt=createAuthorization(clientId,`http://127.0.0.1:${address.port}/oauth/callback`);
    const code=await new Promise<string>((ok,fail)=>{
      const timer=setTimeout(()=>fail(new Error('Authorization timed out')),300000);
      server.on('request',(req,res)=>{
        res.setHeader('Cache-Control','no-store');
        res.setHeader('Content-Type','text/plain; charset=utf-8');
        try{
          if(req.method!=='GET'||!req.url?.startsWith('/oauth/callback?')){
            res.writeHead(404).end('Not found');return;
          }
          const code=readAuthorizationCode(new URL(req.url,attempt.redirectUri).toString(),attempt);
          clearTimeout(timer);
          res.end('Authorization received. Return to the terminal.');
          ok(code);
        }catch{
          res.writeHead(400).end('Invalid authorization callback.');
        }
      });
      console.log('Open this URL in your browser:');
      console.log(attempt.url);
    });
    const refreshToken=await exchangeAuthorizationCode(clientId,clientSecret,code,attempt);
    await writeFile(output,JSON.stringify({clientId,clientSecret,refreshToken},null,2)+'\n',{mode:0o600,flag:'wx'});
    console.log('Credentials saved to '+output);
  }finally{server.closeAllConnections();server.close();}
}
main().catch(()=>{console.error('OAuth provisioning failed. Check credentials, consent, timeout and whether the output file already exists.');process.exitCode=1;});
