# YouTube OAuth and configuration

Status: implementation foundation; real Google authorization pending verification. The collector is not automatically started and no chat is delivered to Production State yet.

## Google Cloud setup
Use a project with YouTube Data API v3 enabled. Configure Google Auth consent (External for a personal Google account), add the personal account as a test user if the app is in Testing, and create a Desktop OAuth client. The requested scope is youtube.readonly. Testing-mode refresh tokens for this scope can expire after seven days. Do not commit the downloaded client credentials.

## Local provisioning (PowerShell)
From the repository server directory with Node.js >=22:
```powershell
npm ci
npm run build
$env:YOUTUBE_CLIENT_ID = Read-Host "OAuth client ID"
$env:YOUTUBE_CLIENT_SECRET = Read-Host "OAuth client secret" -MaskInput
node dist/src/collector/authorizeCli.js
Remove-Item Env:YOUTUBE_CLIENT_ID, Env:YOUTUBE_CLIENT_SECRET
```
Use PowerShell 7 for MaskInput. Open the printed authorization URL in a browser on the same machine and select the intended YouTube account/channel. The loopback listener uses PKCE and state, expires after five minutes, and writes .livepanel-youtube-oauth.json in the user home directory without overwriting existing credentials. This file contains plaintext secrets; restrict its Windows ACL to the current user before real use and keep it outside shared or synced folders. Never send it in chat or commit it. For reauthorization, securely remove or relocate the previous file first.

## Backend configuration
Set LIVEPANEL_YOUTUBE_CREDENTIALS_FILE to the absolute path of the credential JSON file. On Linux use a service-owned file with mode 0600 in a private directory. On Windows use a private user directory and restricted ACL. Without the variable the provider is disabled; invalid configuration emits a generic warning and backend startup continues. No Google API request is made at startup. The provider is registered on the Fastify instance for later collector integration. Changing the credential file requires restarting the backend.

Personal test channel and Metrobus production channel must use separate credential files. No source changes are required when switching accounts. Real chat streaming, durable checkpoints, integration with Production State and deployment remain separate work.

## SSH loopback provisioning
Set `LIVEPANEL_OAUTH_CALLBACK_PORT=3187` on the VPS and open an SSH local forward from the browser computer: `ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3187:127.0.0.1:3187 anlex@YOUR_VPS`. Run the CLI on the VPS as the service user, then open its authorization URL locally. The listener remains bound to 127.0.0.1. Unset the variable (or use 0) for an ephemeral port. Never publish callback URLs containing authorization codes or credentials.
