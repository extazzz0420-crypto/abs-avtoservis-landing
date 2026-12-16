// Browser-local contract fixture. No HTTP transport, storage, credentials or live targets.
export const api = {
  lead: '/api/abs/v1/lead',
  chat: '/api/abs/v1/chat',
  updates: '/api/abs/v1/chat/updates',
} as const;

export type Scenario = 'ok' | '422' | '429' | '502' | 'lost' | 'empty';
export type Lead = {
  client_request_id: string; kind: 'booking'; service: string; comment: string;
  phone: string; consent: { pd: boolean; text_version: string }; website: string;
};
type Failure = { ok: false; error: string; message?: string; fields?: Record<string,string>; retry_after?: number };
type Saved = {
  ok: true; status: 'accepted' | 'duplicate'; lead_no: string | null;
  message: string; working_now: boolean; messenger?: { telegram_url: string | null; max_url: null };
};
type Reply<T> = { status: number; body: T | Failure };
type Message = { id: number; author: 'bot' | 'staff'; text: string; created_at: string };
export type Chat = {
  ok: true; chat_token: string; messages: Message[]; last_id: number | null;
  operator: boolean; ask_phone: boolean; working_now: boolean; ask_channel: boolean;
  channel_choice: 'telegram' | null; linked: boolean; phone_known: boolean;
  wish_time: string | null; continue: { telegram_url: string | null; max_url: null; max_ready: false };
};
export type Send = { client_message_id: string; message: string; chat_token?: string; consent_version: string };
type Channel = { chat_token: string; channel_choice: 'telegram' };

export const newId = () => crypto.randomUUID().replaceAll('-', '');
export function savedLead(reply: Reply<Saved>) {
  const b = reply.body;
  return reply.status === 200 && b?.ok === true && typeof b.message === 'string'
    && typeof b.working_now === 'boolean' && (b.status === 'accepted' || b.status === 'duplicate')
    && typeof b.lead_no === 'string' && /^A-[0-9]{4,}$/.test(b.lead_no) ? b : null;
}

// Only the test recipient is permitted. Never navigate, including on an otherwise valid URL.
const recipient = 'https://t.me/abs_fixture_bot?start=';
export function canContinue(url: unknown, channel: 'lead' | 'chat', token?: string) {
  if (typeof url !== 'string' || !url.startsWith(recipient)) return false;
  const start = url.slice(recipient.length);
  return channel === 'lead' ? /^site_[a-f0-9]{32}$/.test(start)
    : /^c_[A-Za-z0-9_-]{20,64}$/.test(start) && start === 'c_' + token;
}

export function createMock() {
  const leads = new Map<string, Saved>();
  const attempted = new Set<string>();
  const sent = new Map<string, number>();
  let token = '', cursor = 0, operator = false, linked = false, chosen = false;
  let pending: 'bot' | 'staff' | null = null;
  const history: Message[] = [];
  const expired = { status: 404, body: { ok: false, error: 'chat_not_found', message:'Чат не найден' } } as const;
  const invalid = (fields: Record<string,string>) =>
    ({status:422, body:{ok:false,error:'validation_error',message:'Проверьте поля',fields}} as const);

  function lead(input: Lead, scenario: Scenario): Reply<Saved> {
    const key = input.client_request_id;
    const previous = leads.get(key);
    if (previous) return {status:200,body:{...previous,status:'duplicate'}};
    if (!input.consent.pd || !input.consent.text_version) return invalid({consent:'required'});
    if (input.website || scenario === 'empty') return {status:200,body:{
      ok:true,status:'accepted',lead_no:null,message:'',working_now:false
    }};
    if (!attempted.has(key)) {
      attempted.add(key);
      if (scenario === '422') return invalid({phone:'invalid'});
      if (scenario === '429') return {status:429,body:{ok:false,error:'rate_limit_exceeded',message:'Повторите позже',retry_after:5}};
      if (scenario === '502') return {status:502,body:{ok:false,error:'upstream_unavailable'}};
    }
    const body: Saved = {ok:true,status:'accepted',lead_no:'A-'+(1001+leads.size),
      message:'Тестовый запрос получен',working_now:false,
      messenger:{telegram_url:recipient+'site_'+newId(),max_url:null}};
    leads.set(key,body);
    if (scenario === 'lost') throw new Error('timeout');
    return {status:200,body};
  }

  function response(after: number): Reply<Chat> {
    const ask = !linked && history.length > 0;
    return {status:200,body:{
      ok:true,chat_token:token,last_id:cursor,messages:history.filter(m => m.id>after),
      operator,ask_phone:false,working_now:false,phone_known:false,wish_time:null,
      ask_channel:ask,channel_choice:chosen?'telegram':null,linked,
      continue:{telegram_url:ask?recipient+'c_'+token:null,max_ready:false,max_url:null}
    }};
  }

  function chat(input: Send | Channel): Reply<Chat> {
    if ('channel_choice' in input) {
      if (!token || input.chat_token !== token) return expired;
      chosen = true;
    } else {
      const previous = sent.get(input.client_message_id);
      if (previous !== undefined) return response(previous);
      if (token && input.chat_token !== token) return expired;
      token ||= newId();
      sent.set(input.client_message_id, ++cursor);
      pending = input.message === 'Позовите администратора' ? 'staff' : 'bot';
    }
    return response(cursor);
  }

  function updates({chat_token, after}: {chat_token:string;after:number}): Reply<Chat> {
    if (!token || chat_token !== token) return expired;
    if (pending && !linked) {
      operator = pending === 'staff';
      const text = operator ? 'Администратор, АБС-Автосервис\nУточним детали перед визитом. Время пока не согласовано.'
        : 'Сообщите мастеру, когда проявляется симптом. Точную причину можно определить после проверки.';
      history.push({id:++cursor,author:pending,text,created_at:new Date().toISOString()});
      pending = null;
    }
    return response(after);
  }

  // Local equivalent of an external confirmation from the bot, distinct from channel_choice.
  function simulateClaim(url: string) {
    if (linked || !chosen || !history.length || !canContinue(url,'chat',token)) return false;
    linked = true;
    return true;
  }
  return {lead,chat,updates,simulateClaim};
}
