import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeRequest,decodeResponse,decodeFrames,grpcFailure} from '../src/collector/streamSource.js';
test('gRPC request uses documented field tags and requested parts',()=>{assert.equal(encodeRequest('chat','p').toString('hex'),'0a04636861749a060170a206026964a20607736e6970706574a2060d617574686f7244657461696c73');});
test('gRPC response decodes empty batch and split frames',async()=>{const payload=Buffer.from('d28f310161','hex');const header=Buffer.alloc(5);header.writeUInt32BE(payload.length,1);const wire=Buffer.concat([header,payload]);async function* chunks(){yield wire.subarray(0,3);yield wire.subarray(3);}const batches=[];for await(const b of decodeFrames(chunks()))batches.push(b);assert.deepEqual(batches,[decodeResponse(payload)]);assert.equal(batches[0].nextPageToken,'a');});
test('gRPC status does not confuse precondition with confirmed end',()=>{assert.equal(grpcFailure(9).reason,'disabled');assert.equal(grpcFailure(12).reason,'transient');assert.equal(grpcFailure(7).reason,'auth');assert.equal(grpcFailure(8).reason,'quota');});
