const services = {
  '/service/udalenie-vmjatin-bez-pokraski/':'Удаление вмятин без покраски',
  '/service/kuzovnoj-remont/':'Кузовной ремонт',
  '/service/remont-kondicionerov/':'Ремонт автомобильных кондиционеров',
  '/service/shinomontazh/':'Шиномонтаж',
  '/service/protochka-tormoznyh-diskov/':'Проточка тормозных дисков',
  '/service/diagnostika/':'Диагностика автомобиля',
  '/service/tehobsluzhivanie/':'Техническое обслуживание автомобиля',
  '/service/remont-hodovoj-chasti/':'Ремонт ходовой части автомобиля',
  '/services/3d-shod-razval/':'3D сход-развал',
} as const;

// Decision inventory, not runtime redirects. Staging and demo must stay noindex.
export const migrationInventory = [
  {legacy:'/',state:'keep',target:'/'},
  {legacy:'/contacts/',state:'keep',target:'/contacts/'},
  {legacy:'/service/diagnostika/',state:'keep',target:'/service/diagnostika/'},
  {legacy:'/service/tehobsluzhivanie/',state:'keep',target:'/service/tehobsluzhivanie/'},
  {legacy:'/service/3d-shod-razval/',state:'candidate-301',target:'/services/3d-shod-razval/'},
  {legacy:'/service/remont-hodovoj-chasti/',state:'keep',target:'/service/remont-hodovoj-chasti/'},
  {legacy:'/service/protochka-tormoznyh-diskov/',state:'keep',target:'/service/protochka-tormoznyh-diskov/'},
  {legacy:'/service/shinomontazh/',state:'keep',target:'/service/shinomontazh/'},
  {legacy:'/service/remont-kondicionerov/',state:'keep',target:'/service/remont-kondicionerov/'},
  {legacy:'/service/kuzovnoj-remont/',state:'keep',target:'/service/kuzovnoj-remont/'},
  {legacy:'/service/udalenie-vmjatin-bez-pokraski/',state:'keep',target:'/service/udalenie-vmjatin-bez-pokraski/'},
] as const;

export const businessName = 'АБС Автосервис';
export function serviceSchema(pathname:string) {
  const name = Object.hasOwn(services,pathname) ? services[pathname as keyof typeof services] : null;
  if (!name) return null;
  return {
    '@context':'https://schema.org',
    '@type':'Service',
    name,
    areaServed:{'@type':'City',name:'Волгоград'},
    provider:{'@type':'AutoRepair',name:businessName},
  };
}
