import { getAnchorPrice, services } from '../data/services.ts';

export const symptoms = [
  { id: 'suspension-knock', label: 'Стук на неровностях', node: 'suspension', part: 'Ходовая' },
  { id: 'crooked-steering-wheel', label: 'Руль стоит неровно', node: 'alignment', part: 'Сход-развал' },
  { id: 'uneven-tire-wear', label: 'Шины стираются неровно', node: 'tires', part: 'Шины' },
  { id: 'brake-noise', label: 'Шум при торможении', node: 'brakes', part: 'Тормоза' },
  { id: 'ac-warm-air', label: 'Кондиционер не холодит', node: 'air-conditioning', part: 'Кондиционер' },
  { id: 'body-dent', label: 'Вмятина на кузове', node: 'body-repair', part: 'Кузов' },
];

interface SymptomRule {
  inspection?: string;
  serviceId: string;
  detail: string;
}

export interface SymptomRecommendation {
  description: string;
  detail: string;
  price: number | null;
  priceNote: string | null;
  serviceId: string;
  serviceTitle: string;
  href: string;
}

const recommendations: Record<string, SymptomRule> = {
  'suspension-knock': { serviceId: 'diagnostics', detail: 'Стук на неровностях — повод обсудить диагностику подвески.' },
  'crooked-steering-wheel': { serviceId: 'alignment', detail: 'Неровное положение руля может быть поводом проверить геометрию колёс. Сам симптом не определяет причину.' },
  'uneven-tire-wear': { serviceId: 'alignment', detail: 'Неравномерный износ шин — повод обсудить проверку геометрии колёс. На износ могут влиять разные причины.' },
  'brake-noise': { serviceId: 'brakes', inspection: 'Проверка тормозной системы', detail: 'Шум при торможении требует очной проверки тормозной системы.' },
  'ac-warm-air': { serviceId: 'air-conditioning', inspection: 'Проверка кондиционера', detail: 'Если кондиционер стал хуже охлаждать, причину можно определить после проверки системы.' },
  'body-dent': { serviceId: 'dent-removal', detail: 'Удаление без покраски подходит не для каждого повреждения. Возможность определяют после осмотра.' },
};

export function getSymptomRecommendation(symptomId: string): SymptomRecommendation | null {
  const entry = recommendations[symptomId];
  if (!entry) return null;

  const service = services.find(({ id }) => id === entry.serviceId);
  if (!service) return null;

  // Замена колодок и заправка не являются ценами проверки.
  const anchor = getAnchorPrice(service.id);
  const price = !entry.inspection && anchor?.from ? anchor : null;
  return {
    description: 'Подбор подсказывает направление и не подтверждает неисправность.',
    detail: entry.detail,
    price: price?.amount ?? null,
    priceNote: price?.note ?? null,
    serviceId: service.id,
    serviceTitle: entry.inspection ?? price?.title ?? service.title,
    href: service.href,
  };
}
