import { services } from '../data/services.ts';
import { getSymptomRecommendation, symptoms } from './symptoms.ts';

declare const symptomCode: unique symbol;
type SymptomId = string & { readonly [symptomCode]: true };
type Symptom = Omit<(typeof symptoms)[number], 'id'> & { id: SymptomId };
const lookup = new Map(symptoms.map(symptom => [symptom.id, { ...symptom, id: symptom.id as SymptomId }]));

export function findSymptom(id: string): Symptom | null {
  return lookup.get(id) ?? null;
}

export function readSymptom(search: string): Symptom | null {
  const values = new URLSearchParams(search).getAll('symptom');
  return values.length === 1 ? findSymptom(values[0]) : null;
}

export function matchingSymptom(symptom: Symptom | null, serviceGroup: string): Symptom | null {
  return symptom && getSymptomRecommendation(symptom.id)?.serviceId === serviceGroup ? symptom : null;
}

const allowedTargets = new Set(['/podbor-uslugi/', '/services/', '/services/#alignment', ...services.map(service => service.href)]);
export function symptomHref(target: string, symptom: Symptom | null): string {
  if (!target.startsWith('/') || target.startsWith('//')) return '/services/';
  const base = /^[^?#]*/.exec(target)?.[0] ?? '';
  const fragment = target.includes('#') ? target.slice(target.indexOf('#')) : '';
  if (!allowedTargets.has(base + fragment)) return '/services/';
  const id = symptom && lookup.has(symptom.id) ? symptom.id : null;
  return base + (id ? '?symptom=' + encodeURIComponent(id) : '') + fragment;
}

export function exactSymptomServiceCode(symptom: Symptom | null): string | undefined {
  const match = symptom && getSymptomRecommendation(symptom.id);
  if (!match?.price) return undefined;
  return services.find(service => service.id === match.serviceId)?.anchorCode ?? undefined;
}

export function formatPriceContext(price?: string | null, condition?: string | null): string | undefined {
  return price ? [price, condition].filter(Boolean).join(' · ') : undefined;
}

const normalize = (value: string) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е')
  .replace(/[‐‑‒–—-]+/g, ' ').trim().replace(/\s+/g, ' ');

export function matchesPriceQuery(query: string, serviceGroup: string, catalogText: string): boolean {
  const text = normalize(query);
  if (!text) return true;
  if (/^(то|техобслуживание|техническое обслуживание)$/.test(text)) return serviceGroup === 'maintenance';
  if (/^(?:(?:3d|3д) )?(?:сход развал|развал сход|развал схождение|схождение развал)$/.test(text)) {
    return serviceGroup === 'alignment';
  }
  const haystack = normalize(catalogText);
  return text.split(' ').every(word => {
    if (word.length <= 3) return haystack.split(/[^а-яa-z0-9]+/).some(token => token === word);
    const stem = word.length > 4 ? word.replace(/[аояиыую]$/, '') : word;
    return haystack.includes(stem);
  });
}
