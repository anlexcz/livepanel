import {readFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {createYouTubeAccessTokenProvider,type YouTubeOAuthCredentials} from './oauth.js';
import type {AccessTokenProvider} from './listSource.js';

export async function loadYouTubeAccessTokenProvider(env:NodeJS.ProcessEnv=process.env):
  Promise<AccessTokenProvider|null>{
  const path=env.LIVEPANEL_YOUTUBE_CREDENTIALS_FILE;
  if(!path)return null;
  if(!isAbsolute(path))throw new Error('YouTube credentials path must be absolute');
  let raw:unknown;
  try{raw=JSON.parse(await readFile(path,'utf8'));}catch{
    throw new Error('YouTube credentials file cannot be read or parsed');
  }
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Invalid YouTube credentials');
  const data=raw as Record<string,unknown>;
  const {clientId,clientSecret,refreshToken}=data;
  if(typeof clientId!=='string'||!clientId.trim()||typeof clientSecret!=='string'||!clientSecret.trim()||
    typeof refreshToken!=='string'||!refreshToken.trim())throw new Error('Invalid YouTube credentials');
  const credentials:YouTubeOAuthCredentials={clientId,clientSecret,refreshToken};
  return createYouTubeAccessTokenProvider(credentials);
}
