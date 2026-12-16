import { formatRubles, getPriceByCode } from '../data/services.ts';
import { symptoms } from './symptoms.ts';

export const bookingVehicleExamples = [
  { id:'sedan', label:'Седан (пример)' },
  { id:'hatchback', label:'Хэтчбек (пример)' },
  { id:'crossover', label:'Кроссовер (пример)' },
] as const;
export const bookingVisitExamples = ['До обеда','После обеда'] as const;

type QuoteSelection = { symptom:string; price?:string; serviceCode?:string };
export type BookingContext = { comment:string; car?:string; wish_time?:string; service_code?:string };
const knownSymptoms = new Set(symptoms.map(({label})=>label));
// Cards can reverse independent conditions: «седан, две оси» is the same
// condition as «две оси, седан». The visible amount itself must match exactly.
const normalize = (text:string) => text.toLocaleLowerCase('ru').replace(/\s+/g,' ').trim();
const compareQuote = (text:string) => {
  const match = /^(.*?₽)(.*)$/.exec(normalize(text));
  if (!match) return '';
  const conditions = match[2].split(/[·,;—–]/).map(normalize).filter(Boolean).sort();
  return JSON.stringify([match[1],conditions]);
};

function bookingQuote(selection:QuoteSelection, vehicleKey:string) {
  const vehicle = bookingVehicleExamples.find(item=>item.id===vehicleKey);
  const known = selection.serviceCode ? getPriceByCode(selection.serviceCode) : null;
  const conditions = (known?.note ?? '').split(/[·,;—–]/).map(normalize).filter(Boolean);
  const mismatch = !!vehicle && vehicle.id!=='sedan' && conditions.includes('седан');
  const catalogQuote = known ? ['от '+formatRubles(known.amount),known.note].filter(Boolean).join(' · ') : '';
  const shown = !mismatch && selection.price && catalogQuote && compareQuote(catalogQuote)===compareQuote(selection.price);
  return {vehicle,known,conditions,mismatch,quote:shown ? catalogQuote : ''};
}

export function bookingPresentation(selection:QuoteSelection & {service:string}, vehicleKey:string) {
  const pricing = bookingQuote(selection,vehicleKey);
  return {
    service: pricing.mismatch ? pricing.known?.title ?? selection.service : selection.service,
    priceNotice: pricing.mismatch ? 'Для выбранного авто цену уточнит сотрудник'
      : selection.price ? 'Ориентир: '+selection.price : ''
  };
}

export function buildBookingContext(selection:QuoteSelection, vehicleKey:string, visit:string):BookingContext {
  const {vehicle,conditions,mismatch,quote} = bookingQuote(selection,vehicleKey);
  const car = vehicle?.label;
  const wishTime = bookingVisitExamples.find(value=>value===visit);
  const requestedScope = mismatch ? conditions.find(item=>item==='одна ось' || item==='две оси') : undefined;
  // Older readers can recover the same non-personal context from comment.
  // Never send an amount, a quote acceptance, or a proposed booking status.
  const comment = [
    knownSymptoms.has(selection.symptom) && 'Симптом: '+selection.symptom,
    car && 'Автомобиль: '+car,
    wishTime && 'Предпочтение по времени: '+wishTime,
    requestedScope && 'Выбранный вариант: '+requestedScope,
    quote && 'Ориентир на сайте: '+quote+' (не согласованная стоимость)',
  ].filter(Boolean).join('\n');
  return {
    comment,
    ...(car ? {car} : {}),
    ...(wishTime ? {wish_time:wishTime} : {}),
    ...(quote && selection.serviceCode ? {service_code:selection.serviceCode} : {}),
  };
}

export function bookingReceipt(stage:boolean, status:'accepted'|'duplicate', leadNo:string) {
  const base = stage
    ? 'Стенд вернул номер '+leadNo
    : 'Тестовый запрос '+leadNo+' создан только в демо';
  return base+(status==='duplicate' ? ' для прежнего запроса. Дубликата нет.' : '.')+' Время визита не подтверждено.';
}
