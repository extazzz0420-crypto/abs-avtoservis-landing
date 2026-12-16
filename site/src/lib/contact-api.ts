import type { Chat, Lead, Send } from './mock-api.ts';

const prefix='/api/abs/v1';
const string=(v:unknown): v is string => typeof v === 'string';
const tokenShape=/^[A-Za-z0-9_-]{20,64}$/;
const cursor=(v:unknown): v is number => typeof v==='number' && Number.isSafeInteger(v) && v>=0;
type Failure={ok:false,error:string,retry_after?:number};
type Success={ok:true,status:'accepted'|'duplicate',lead_no:string,message:string,working_now:boolean,
  messenger?:{telegram_url:string|null,max_url:null}};
type Reply<T>={status:number,body:T|Failure};
type Handoff =
  | {chat_token:string;handoff_action:'prepare'}
  | {chat_token:string;handoff_action:'confirm';handoff_code:string};
type StageLead=Lead & {wish_time?:string;service_code?:string;page:string};
type StageSend=Send & {page:string};
export type StageChat=Chat & {handoff_stage?:'none'|'issued'|'pending'|'linked'};
type RecordValue=Record<string,unknown>;
const object=(value:unknown): value is RecordValue => value!==null && typeof value==='object' && !Array.isArray(value);
const message=(m:unknown): m is Chat['messages'][number] => object(m) && cursor(m.id)
  && (m.author==='bot' || m.author==='staff') && string(m.text) && string(m.created_at);

function accepted(value:unknown):Success|null {
  if (!object(value) || value.ok!==true || (value.status!=='accepted' && value.status!=='duplicate')
      || !string(value.lead_no) || !/^A-[0-9]{4,}$/.test(value.lead_no) || !string(value.message)
      || typeof value.working_now!=='boolean') return null;
  return {ok:true,status:value.status,lead_no:value.lead_no,message:value.message,working_now:value.working_now,
    messenger:{telegram_url:object(value.messenger)&&string(value.messenger.telegram_url)?value.messenger.telegram_url:null,max_url:null}};
}
function conversation(value:unknown,expectedToken?:string):StageChat|null {
  if (!object(value) || value.ok!==true || !string(value.chat_token) || !tokenShape.test(value.chat_token)
      || (expectedToken && value.chat_token!==expectedToken) || (value.last_id!==null && !cursor(value.last_id))
      || !Array.isArray(value.messages) || value.messages.length>50 || !value.messages.every(message)
      || typeof value.operator!=='boolean' || typeof value.ask_phone!=='boolean' || typeof value.working_now!=='boolean') return null;
  return {ok:true, chat_token:value.chat_token, last_id:value.last_id, messages:[...value.messages].sort((a,b)=>a.id-b.id),
    operator:value.operator, ask_phone:value.ask_phone, working_now:value.working_now,
    ask_channel:value.ask_channel===true, channel_choice:value.channel_choice==='telegram'?'telegram':null,
    linked:value.linked===true,
    ...(value.handoff_stage==='none'||value.handoff_stage==='issued'||value.handoff_stage==='pending'||value.handoff_stage==='linked'
      ? {handoff_stage:value.handoff_stage}:{}),
    phone_known:value.phone_known===true, wish_time:string(value.wish_time)?value.wish_time:null,
    continue:{telegram_url:object(value.continue)&&string(value.continue.telegram_url)?value.continue.telegram_url:null,max_url:null,max_ready:false}};
}

export function isStageOrigin(value:unknown) {
  return typeof value==='string' && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(value)
    && Number(value.split(':').at(-1))>=1024 && Number(value.split(':').at(-1))<=65535;
}

export function stageTelegram(raw:unknown, bot:unknown, subject:'lead'|'handoff') {
  if (!string(bot) || !/^[A-Za-z][A-Za-z0-9_]{3,30}bot$/i.test(bot) || !string(raw)) return null;
  const start='https://t.me/'+bot+'?start=';
  if (!raw.startsWith(start)) return null;
  const value=raw.slice(start.length);
  if (subject==='lead') return /^site_[a-f0-9]{32}$/.test(value)?raw:null;
  return /^h_[a-f0-9]{32}$/.test(value)?raw:null;
}

export function createStageContact(request:typeof fetch=fetch) {
  async function send<T>(path:string, payload:unknown, read:(raw:unknown)=>T|null,
      upstream?:AbortSignal):Promise<Reply<T>> {
    const timeout=AbortSignal.timeout(10000);
    const signal=upstream?AbortSignal.any([upstream,timeout]):timeout;
    const init:RequestInit={method:payload===undefined?'GET':'POST',cache:'no-store',mode:'same-origin',
      credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer',signal,
      headers:payload===undefined?{Accept:'application/json'}:{Accept:'application/json','Content-Type':'application/json'},
      ...(payload===undefined?{}:{body:JSON.stringify(payload)})};
    const reply=await request(prefix+path,init);
    let raw:unknown=null;
    try {
      if (/^application\/(?:[\w.+-]*\+)?json\b/i.test(reply.headers.get('content-type')??'')) raw=await reply.json();
    } catch (error) {
      // Preserve connection/abort ambiguity so a retry will reuse the same request ID.
      if (signal.aborted) throw error;
    }
    const value=reply.status===200 ? read(raw) : null;
    if (value) return {status:reply.status,body:value};
    const retry=object(raw)&&cursor(raw.retry_after)?raw.retry_after:Number(reply.headers.get('retry-after'));
    return {status:reply.status,body:{ok:false,error:object(raw)&&string(raw.error)?raw.error:'unconfirmed_response',
      ...(reply.status===429 && retry>0 && Number.isFinite(retry)?{retry_after:Math.min(600, Math.ceil(retry))}:{})}};
  }
  return {
    lead: (payload:StageLead,signal?:AbortSignal) => send('/lead',payload,accepted,signal),
    chat: (payload:StageSend,signal?:AbortSignal) => send('/chat',payload,(raw)=>conversation(raw,payload.chat_token),signal),
    handoff: (chat_token:string,code?:string) => {
      const payload:Handoff=code===undefined ? {chat_token,handoff_action:'prepare'} : {chat_token,handoff_action:'confirm',handoff_code:code};
      return send('/chat',payload,(raw)=>conversation(raw,chat_token));
    },
    updates: (input:{chat_token:string;after:number},signal?:AbortSignal) => {
      const query=new URLSearchParams({chat_token:input.chat_token,after:String(input.after)});
      return send('/chat/updates?'+query,undefined,(raw)=>conversation(raw,input.chat_token),signal);
    }
  };
}
