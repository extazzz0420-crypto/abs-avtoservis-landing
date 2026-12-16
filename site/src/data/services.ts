import priceSnapshot from '../../data/official-prices.json' with { type: 'json' };

interface PriceEntry {
  code: string;
  title: string;
  price: number;
  price_from: boolean;
  note?: string;
}

interface PriceCategory {
  items: PriceEntry[];
}

interface AnchorPrice {
  amount: number;
  from: boolean;
  note: string | null;
  title: string;
}

interface ServiceRecord {
  id: string;
  title: string;
  short: string;
  href: string;
  anchorCode: string | null;
}

export interface Service extends ServiceRecord {
  price: AnchorPrice | null;
}

const snapshot = priceSnapshot as { categories: PriceCategory[] };
const priceItems = new Map<string, PriceEntry>(
  snapshot.categories.flatMap(({ items }) => items.map((item) => [item.code, item])),
);

const serviceRecords: ServiceRecord[] = [
  { id: 'diagnostics', title: 'Диагностика', short: 'Проверить и понять, с чего начать', href: '/services/#diagnostics', anchorCode: 'diag_suspension' },
  { id: 'maintenance', title: 'Техническое обслуживание', short: 'Масло и другие позиции прайса', href: '/services/#maintenance', anchorCode: 'to_engine_oil' },
  { id: 'suspension', title: 'Ходовая часть', short: 'Работы по подвеске автомобиля', href: '/services/#suspension', anchorCode: 'susp_stabilizer_link' },
  { id: 'brakes', title: 'Тормозная система', short: 'Работы по тормозам по прайсу', href: '/services/#brakes', anchorCode: 'susp_brake_pads' },
  { id: 'tires', title: 'Шиномонтаж', short: 'Монтаж и балансировка колёс', href: '/services/#tires', anchorCode: 'tire_set_complect' },
  { id: 'alignment', title: '3D сход-развал', short: 'Проверка геометрии колёс', href: '/services/3d-shod-razval/', anchorCode: 'shod_razval_one_axle_sedan' },
  { id: 'air-conditioning', title: 'Кондиционер', short: 'Работы с системой кондиционирования', href: '/services/#air-conditioning', anchorCode: 'ac_refill' },
  { id: 'body-repair', title: 'Кузовной ремонт', short: 'Ремонт и окраска элементов кузова', href: '/services/#body-repair', anchorCode: 'body_wing_repair_paint' },
  { id: 'dent-removal', title: 'Удаление вмятин', short: 'Удаление без покраски по размеру вмятины', href: '/services/#dent-removal', anchorCode: 'dent_removal_up_to_3cm' },
];

export function getPriceByCode(code: string): AnchorPrice | null {
  const item = priceItems.get(code);
  if (!item || !item.price_from || !Number.isFinite(item.price) || item.price <= 0) return null;
  return { amount: item.price, from: item.price_from, note: item.note ?? null, title: item.title };
}

export const services: Service[] = serviceRecords.map(service => ({
  ...service,
  price: service.anchorCode ? getPriceByCode(service.anchorCode) : null,
}));

export function getAnchorPrice(serviceId: string): AnchorPrice | null {
  return services.find(({ id }) => id === serviceId)?.price ?? null;
}

export function formatRubles(amount: number): string {
  return `${new Intl.NumberFormat('ru-RU').format(amount).replace(/[\u00a0\u202f]/g, ' ')} ₽`;
}
