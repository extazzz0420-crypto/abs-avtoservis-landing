const modes = {
  overview: ['Подвеска, тормозной диск и колесо',null],
  suspension: ['Стойка и поворотный кулак','strut'],
  brakes: ['Диск с тормозным суппортом','rotor'],
  alignment: ['Колесо и ступица','wheel'],
  'air-conditioning': ['Компрессор кондиционера','air'],
  'body-repair': ['Контур кузова',null],
};
const map = new WeakMap();
export function mountedMechanics(root) {
  if (!root || map.has(root)) return root ? map.get(root) : undefined;
  const nodes=[...root.querySelectorAll('[data-layer]')], reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const detail=document.querySelector('#mechanics-detail');
  let active=root.dataset.mechanism || 'overview', motion=[];
  let detailObserver;
  const cancel=()=>{motion.forEach(a=>a.cancel());motion=[];};
  const capture=()=>nodes.map(n=>getComputedStyle(n).transform);
  function paintDetail(mode){
    if (!detail) return;
    const asset=nodes.find(x=>x.dataset.layer===modes[mode][1])?.querySelector('img')?.dataset.asset;
    detail.hidden=!asset;
    if(asset) detail.style.setProperty('--mechanic-close', `url("${asset}")`);
    else detail.style.removeProperty('--mechanic-close');
    detailObserver?.disconnect();
    detailObserver=undefined;
    if (!asset || reduce.matches || typeof IntersectionObserver !== 'function') return;
    detailObserver=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting)) return;
      detailObserver?.disconnect();
      detailObserver=undefined;
      motion.push(detail.animate([
        {clipPath:'circle(29% at 50% 50%)',transform:'translateY(8px) scale(.93)'},
        {clipPath:'circle(72% at 50% 50%)',transform:'translateY(0) scale(1)'},
      ],{duration:420,easing:'cubic-bezier(.22,.6,.36,1)'}));
    },{threshold:.18});
    detailObserver.observe(detail);

  }
  function select(raw) {
    const mode=Object.hasOwn(modes,raw)?raw:'overview';
    if (mode===active) return;
    const start=reduce.matches?[]:capture();
    cancel();
    root.dataset.mechanism=mode; root.setAttribute('aria-label','Иллюстрация: '+modes[mode][0]);
    active=mode; paintDetail(mode);
    if(mode==='air-conditioning'){
      const image=root.querySelector('[data-layer="air"] img');
      if(image && !image.getAttribute('src')){
        image.src=image.dataset.asset;
        image.srcset=image.dataset.candidates;
      }
    }
    if (reduce.matches) return;
    const end=capture();root.dataset.pulse='';const pack=capture();delete root.dataset.pulse;
    const grouped=mode!=='air-conditioning'&&mode!=='body-repair'&&mode!=='overview';
    nodes.forEach((node,i)=>{
      const part=node.dataset.layer;const group=part!=='air'&&part!=='body';
      if (grouped&&group) {
        motion.push(node.animate([{transform:start[i],offset:0},{transform:pack[i],offset:.46},{transform:end[i],offset:1}],
          {duration:680,delay:i*21,easing:'cubic-bezier(.28,.65,.25,1)'}));
      } else if ((mode==='air-conditioning'&&part==='air')||(mode==='body-repair'&&part==='body')) {
        motion.push(node.animate([{transform:'translate(-8%,7%) rotate(-7deg) scale(.83)',opacity:.18},{transform:end[i],opacity:1}],
          {duration:470,easing:'cubic-bezier(.16,.71,.18,1)'}));
      }
    });
    const trace=root.querySelector('path[data-trace="'+mode+'"]');
    if(trace?.getTotalLength){
      const size=trace.getTotalLength(),line=String(size);
      motion.push(trace.animate([{strokeDasharray:line,strokeDashoffset:size},{strokeDasharray:line,strokeDashoffset:0}],
        {duration:520,delay:grouped?170:15,easing:'ease-out'}));
    }
  }
  reduce.addEventListener?.('change',()=>{cancel(); detailObserver?.disconnect();});
  const api={select};map.set(root,api);return api;
}
