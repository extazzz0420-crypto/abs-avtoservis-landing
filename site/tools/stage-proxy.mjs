/** Loopback-only preview runner. Not intended as production infrastructure. */
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const allowed = new Map([
  ['/api/abs/v1/lead','POST'], ['/api/abs/v1/chat','POST'],
  ['/api/abs/v1/chat/updates','GET'], ['/api/abs/v1/prices','GET'],
]);
const assetTypes = new Map(Object.entries({
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.webp':'image/webp','.avif':'image/avif','.png':'image/png','.jpg':'image/jpeg',
  '.svg':'image/svg+xml','.woff2':'font/woff2',
}));
const MAX_INPUT = 16_384;
const MAX_OUTPUT = 524_288;
function reply(res,status,data,type='application/json; charset=utf-8') {
  res.writeHead(status,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff',
    'referrer-policy':'no-referrer','x-robots-tag':'noindex, nofollow'});
  res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
}
async function limited(stream,maxBytes) {
  const buffers=[]; let bytes=0;
  for await (const chunk of stream) {
    const data=Buffer.from(chunk);
    bytes+=data.length;
    if(bytes>maxBytes) throw new RangeError('payload too large');
    buffers.push(data);
  }
  return Buffer.concat(buffers,bytes);
}
function loopbackOrigin(value) {
  let u;
  try {u=new URL(value);} catch {throw new Error('inbound operations require an explicit loopback upstream');}
  if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.pathname!=='/'||u.search||u.hash||u.username||u.password)
    throw new Error('stage upstream must be loopback http://127.0.0.1:<port>');
  return u.origin;
}
export async function createStageServer({dist,upstream}) {
  const origin=loopbackOrigin(upstream);
  const root=await realpath(dist);
  return createServer(async (req,res)=>{
    const port=res.socket?.localPort;
    const local=`http://127.0.0.1:${port}`;
    if(req.headers.host!==`127.0.0.1:${port}`) return reply(res,403,{ok:false,error:'loopback_only'});
    const method=req.method;
    let url;
    try{url=new URL(req.url,local);}catch{return reply(res,400,{ok:false,error:'invalid_request'});}
    if(url.origin!==local) return reply(res,400,{ok:false,error:'invalid_request'});
    try {
      if(url.pathname.startsWith('/api/')) {
        if(req.headers.origin&&req.headers.origin!==local || req.headers['sec-fetch-site']==='cross-site')
          return reply(res,403,{ok:false,error:'wrong_origin'});
        const expected=allowed.get(url.pathname);
        if(!expected)return reply(res,404,{ok:false,error:'not_found'});
        if(method!==expected)return reply(res,405,{ok:false,error:'method_not_allowed'});
        const target=new URL('/webhook'+url.pathname.slice(4),origin);
        if(url.pathname.endsWith('/updates')){
          for(const [key,value] of url.searchParams){
            if(!['chat_token','after'].includes(key)||target.searchParams.has(key)||value.length>256)
              return reply(res,400,{ok:false,error:'invalid_query'});
            target.searchParams.set(key,value);
          }
        } else if(url.search) return reply(res,400,{ok:false,error:'invalid_query'});
        let body;
        if(method==='POST'){
          if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return reply(res,415,{ok:false,error:'expected_json'});
          if(Number(req.headers['content-length']??0)>MAX_INPUT)return reply(res,413,{ok:false,error:'request_too_large'});
          try{body=await limited(req,MAX_INPUT);}catch{return reply(res,413,{ok:false,error:'request_too_large'});}
          try{const parsed=JSON.parse(body);if(!parsed||Array.isArray(parsed)||typeof parsed!=='object')throw new Error();}catch{return reply(res,400,{ok:false,error:'invalid_json'});}
        }
        try {
          const resp=await fetch(target,{method,headers:body?{'content-type':'application/json'}:{},body,
            redirect:'error',signal:AbortSignal.timeout(8500)});
          if(!/^application\/json(?:;|$)/i.test(resp.headers.get('content-type')??'')) throw new Error();
          const response=await limited(resp.body,MAX_OUTPUT);
          JSON.parse(response);
          return reply(res,resp.status,response);
        } catch {return reply(res,502,{ok:false,error:'upstream_unavailable'});}
      }
      if(method!=='GET')return reply(res,405,{ok:false,error:'method_not_allowed'});
      const path=decodeURIComponent(url.pathname);
      if(!/^\/(?:[A-Za-z0-9_][A-Za-z0-9_.\/-]*)?$/.test(path)||path.split('/').some(s=>s.startsWith('.')))
        return reply(res,404,{ok:false,error:'not_found'});
      let name=join(root,path);
      try {
        if((await stat(name)).isDirectory())name=join(name,'index.html');
        name=await realpath(name);
        const inside=relative(root,name);
        const type=assetTypes.get(extname(name));
        if(!inside||inside.startsWith('..')||!type||!(await stat(name)).isFile())throw new Error();
        return reply(res,200,await readFile(name),type);
      } catch {return reply(res,404,{ok:false,error:'not_found'});}
    } catch {if(!res.headersSent)reply(res,400,{ok:false,error:'invalid_request'});}
  });
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const dist=resolve(dirname(fileURLToPath(import.meta.url)),'../dist');
  const port=Number(process.env.ABS_STAGE_PORT??4871);
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('invalid ABS_STAGE_PORT');
  const server=await createStageServer({dist,upstream:process.env.ABS_STAGE_N8N_ORIGIN});
  server.listen(port,'127.0.0.1',()=>console.log(`ABS private stage: http://127.0.0.1:${port}`));
}
