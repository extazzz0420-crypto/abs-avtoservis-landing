import { services } from '../data/services.ts';
import { getSymptomRecommendation, symptoms } from './symptoms.ts';
import snapshot from '../../data/official-prices.json' with {type:'json'};

export const intakeConsentVersion = 'abs-intake-test-v1';
export const intakePath = '/api/abs/v1/intake-preview';
export const intakeVehicles = Object.freeze(['Седан','Кроссовер','Хэтчбек','Другой кузов']);
export const intakeTimes = Object.freeze(['Утром','После обеда','Ближе к вечеру']);
const alignmentOriginal='  Руль стоит неровно.\nНа прямой дороге.  ';
const alignmentDescription='После замены шин руль стоит неровно.';
export const livingIntakeExamples = Object.freeze([
  Object.freeze({original:alignmentOriginal,description:alignmentDescription,answer:'Машину не тянет, заметил на прямой.',
    symptom_id:'crooked-steering-wheel',vehicle:'Кроссовер',preferred_time:'После обеда'}),
  Object.freeze({original:alignmentOriginal,description:alignmentDescription,answer:'Машину не тянет.',
    symptom_id:'crooked-steering-wheel',vehicle:'Седан',preferred_time:'После обеда'}),
]);
const channels = new Set(['Telegram','MAX']);
const titlesById = new Map(symptoms.map(({id})=>[id,getSymptomRecommendation(id)]));
const serviceCodes = new Map(services.map(service=>[service.id,service.anchorCode]));
const privatePattern = /@|(?:https?:|www\.)|(?:\d[\s()+-]*){7}|гос[\s-]*номер|\bvin\b|(?:^|[^а-я])вин(?:[^а-я]|$)|\b[A-HJ-NPR-Z0-9]{17}\b|(?:^|[^а-яa-z0-9])[АВЕКМНОРСТУХABEKMHOPCTYX]\s?\d{3}\s?[АВЕКМНОРСТУХABEKMHOPCTYX]{2}(?:\s?\d{2,3})?(?:$|[^а-яa-z0-9])/iu;
const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const failure = error => ({ok:false,error});
const fromList = (value,list) => list.includes(value) ? value : null;

export function parseDemoText(value, min=5) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > 230
    || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value) || (value.isWellFormed && !value.isWellFormed()))
    return {ok:false,message:'Напишите короткое описание проблемы (до 230 символов).'};
  if (privatePattern.test(value))
    return {ok:false,message:'Не вводите контакты, ссылку, госномер или VIN. Для примера опишите только проблему.'};
  return {ok:true,value};
}

export function isSyntheticIntakeOrigin(origin) {
  return typeof origin==='string' && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin)
    && Number(origin.split(':').at(-1))>=1024 && Number(origin.split(':').at(-1))<=65535;
}

export function canonicalLivingQuote(id, offer, checkedOn, vehicle, note='') {
  const canonical=titlesById.get(id);
  const condition=canonical?.priceNote || '';
  if (!canonical?.price || !offer || canonical.serviceId!==offer.serviceId || canonical.price!==offer.price
      || condition!==(offer.priceNote || '') || snapshot.checked_on!==checkedOn)
    return {price:null};
  if (vehicle && vehicle!=='Седан' && /седан/iu.test(condition))
    return {price:null,reason:'vehicle'};
  if (id==='body-dent' && [...note.matchAll(/(\d{1,2})(?:[.,]\d+)?\s?см/giu)].some(m=>Number(m[0].replace(/\s?см$/iu,'').replace(',','.'))>3))
    return {price:null,reason:'size'};
  return {price:{amount:canonical.price,condition,checked_on:checkedOn}};
}

export function normalizeLivingSnapshot(raw,{recommendations={},priceCheckedOn}={}) {
  if (!isRecord(raw)) return null;
  const original=parseDemoText(raw.original), description=parseDemoText(raw.description);
  const answer=raw.answer==='' ? {ok:true,value:''} : parseDemoText(raw.answer,2);
  if (!original.ok || !description.ok || !answer.ok) return null;
  const symptomId=titlesById.has(raw.symptom_id) ? raw.symptom_id : null;
  const serviceId=titlesById.get(symptomId)?.serviceId || null;
  const vehicle=fromList(raw.vehicle,intakeVehicles);
  const offer=Object.hasOwn(recommendations,symptomId) ? recommendations[symptomId] : null;
  const {price}=canonicalLivingQuote(symptomId,offer,priceCheckedOn,vehicle,[original.value,description.value,answer.value].join(' '));
  return Object.freeze({
    original:original.value,description:description.value,answer:answer.value,symptom_id:symptomId,
    service_id:serviceId,service_code:price ? serviceCodes.get(serviceId) || null : null,price:price ? Object.freeze(price) : null,
    vehicle,preferred_time:fromList(raw.preferred_time,intakeTimes),source:'site_consultation',
  });
}

function verifiedReceipt(raw,status,clientRequestId) {
  if (!isRecord(raw) || Object.keys(raw).length!==5 || raw.ok!==true || raw.mode!=='synthetic'
    || raw.client_request_id!==clientRequestId || typeof raw.receipt_id!=='string' || !/^DEMO-[A-F0-9]{32}$/.test(raw.receipt_id)
    || !(raw.status==='accepted' && (status===200 || status===201) || raw.status==='duplicate' && status===200))
    return null;
  return {ok:true,status:raw.status,receipt_id:raw.receipt_id};
}

export function createLivingIntake({
  mode='demo',origin,catalog,request=(...args)=>fetch(...args),makeRequestId=()=>crypto.randomUUID(),
}={}) {
  const activeMode=mode==='synthetic' ? isSyntheticIntakeOrigin(origin) ? 'synthetic' : 'locked' : mode==='demo' ? 'demo' : 'locked';
  let sentContext;
  let requestId;
  let pending;
  let confirmed;
  async function send(context) {
    const endpoint=origin+intakePath;
    try {
      const response=await request(endpoint,{
        method:'POST',cache:'no-store',credentials:'omit',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer',
        headers:{Accept:'application/json','Content-Type':'application/json','X-ABS-Synthetic':'living-intake-v1'},
        signal:AbortSignal.timeout(8000),
        body:JSON.stringify({client_request_id:requestId,mode:'synthetic',consent:{synthetic:true,text_version:intakeConsentVersion},context}),
      });
      if (response.redirected || (response.url && response.url!==endpoint)) return failure('unconfirmed');
      if (response.status===409) return failure('conflict');
      if (response.status!==200 && response.status!==201 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || ''))
        return failure('unconfirmed');
      const body=await response.text();
      const receipt=body.length<=1024 ? verifiedReceipt(JSON.parse(body),response.status,requestId) : null;
      if (!receipt || (confirmed && confirmed!==receipt.receipt_id)) return failure('unconfirmed');
      confirmed=receipt.receipt_id;
      return receipt;
    } catch {
      return failure('unconfirmed');
    }
  }

  return Object.freeze({
    mode:activeMode,
    preview(channel,raw) {
      return activeMode==='locked' || !channels.has(channel) ? null : normalizeLivingSnapshot(raw,catalog);
    },
    submit(raw,{synthetic=false}={}) {
      if (activeMode!=='synthetic') return Promise.resolve(failure('locked'));
      if (synthetic!==true) return Promise.resolve(failure('consent_required'));
      const context=normalizeLivingSnapshot(raw,catalog);
      if (!context) return Promise.resolve(failure('invalid_context'));
      const fingerprint=JSON.stringify(context);
      if (sentContext && fingerprint!==sentContext) return Promise.resolve(failure('changed_snapshot'));
      // The exact fixture is the real no-PII boundary, not the general local input heuristic.
      if (!livingIntakeExamples.some(example=>Object.entries(example).every(([key,value])=>context[key]===value)))
        return Promise.resolve(failure('fixture_required'));
      if (pending) return pending;
      if (!requestId) {
        try {
          const candidate=makeRequestId();
          if (typeof candidate!=='string' || !v4.test(candidate)) return Promise.resolve(failure('locked'));
          requestId=candidate;
        } catch {return Promise.resolve(failure('locked'));}
        sentContext=fingerprint;
      }
      pending=send(context).finally(()=>{pending=undefined;});
      return pending;
    },
  });
}
