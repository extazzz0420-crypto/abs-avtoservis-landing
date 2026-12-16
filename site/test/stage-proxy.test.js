import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createStageServer } from '../tools/stage-proxy.mjs';

const bind = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:'+server.address().port)));
const close = server => new Promise(resolve => server.close(resolve));

test('isolated proxy serves built site and only stages approved server routes', async () => {
  const dist = await mkdtemp(join(tmpdir(),'abs-proxy-'));
  await writeFile(join(dist,'index.html'),'<!doctype html><h1>ABS</h1>');
  const requests = [];
  const backend = createServer((req,res) => {
    requests.push(new URL(req.url,'http://127.0.0.1').pathname);
    res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':'should-not-leave-upstream=1'});
    res.end(JSON.stringify({ok:true,status:'accepted',lead_no:'ABS-TEST'}));
  });
  const upstream = await bind(backend);
  const srv = await createStageServer({dist,upstream});
  const base = await bind(srv);
  try {
    assert.match(await (await fetch(base)).text(),/<h1>ABS/);
    const lead = await fetch(base+'/api/abs/v1/lead',{method:'POST',headers:{'Content-Type':'application/json','Origin':base},body:JSON.stringify({client_request_id:'synthetic'})});
    assert.equal((await lead.json()).lead_no,'ABS-TEST');
    assert.equal(lead.headers.get('set-cookie'),null);
    assert.equal(lead.headers.get('cache-control'),'no-store');
    assert.equal((await fetch(base+'/api/abs/v1/staff')).status,404);
    assert.equal((await fetch(base+'/api/abs/v1/lead',{method:'POST',headers:{'content-type':'application/json','origin':'https://example.test'},body:'{}'})).status,403);
    assert.equal((await fetch(base+'/api/abs/v1/chat/updates?chat_token=synthetic&after=0')).status,200);
    assert.deepEqual(requests,['/webhook/abs/v1/lead','/webhook/abs/v1/chat/updates']);
  } finally {await close(srv); await close(backend); await rm(dist,{recursive:true});}
});

test('rejects non-loopback upstream configuration', async () => {
  await assert.rejects(createStageServer({dist:'.',upstream:'https://example.test'}),/loopback/);
});
