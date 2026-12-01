import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeStream} from '../src/collector/streamSource.js';
test('stream decoder handles split JSON and multiple responses',async()=>{
 const enc=new TextEncoder();const body=new ReadableStream<Uint8Array>({start(c){c.enqueue(enc.encode('[{"items":['));c.enqueue(enc.encode('],"nextPageToken":"a"},{"items":[],"nextPageToken":"b"}]'));c.close();}});
 const tokens=[];for await(const batch of decodeStream(body))tokens.push(batch.nextPageToken);
 assert.deepEqual(tokens,['a','b']);
});
