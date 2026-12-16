const services = {
  '/service/diagnostika/':'Диагностика автомобиля',
  '/service/tehobsluzhivanie/':'Техническое обслуживание автомобиля',
  '/service/remont-hodovoj-chasti/':'Ремонт ходовой части автомобиля',
  '/services/3d-shod-razval/':'3D сход-развал',
} as const;

// Decision inventory, not runtime redirects. Staging and demo must stay noindex.
export const migrationInventory = [
  {legacy:'/',state:'keep',target:'/'},
  {legacy:'/contacts/',state:'pending',target:null},
  {legacy:'/service/diagnostika/',state:'keep',target:'/service/diagnostika/'},
  {legacy:'/service/tehobsluzhivanie/',state:'keep',target:'/service/tehobsluzhivanie/'},
  {legacy:'/service/3d-shod-razval/',state:'candidate-301',target:'/services/3d-shod-razval/'},
  {legacy:'/service/remont-hodovoj-chasti/',state:'keep',target:'/service/remont-hodovoj-chasti/'},
  {legacy:'/service/protochka-tormoznyh-diskov/',state:'pending',target:null},
  {legacy:'/service/shinomontazh/',state:'pending',target:null},
  {legacy:'/service/remont-kondicionerov/',state:'pending',target:null},
  {legacy:'/service/kuzovnoj-remont/',state:'pending',target:null},
  {legacy:'/service/udalenie-vmjatin-bez-pokraski/',state:'pending',target:null},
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
