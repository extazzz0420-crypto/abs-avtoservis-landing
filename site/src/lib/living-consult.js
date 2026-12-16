import { canonicalLivingQuote, createLivingIntake, intakeTimes, intakeVehicles, livingIntakeExamples, parseDemoText } from './living-intake.js';
export { parseDemoText } from './living-intake.js';

const topics = [
  {id:'suspension-knock',label:'Стук на неровностях',rules:[/стук|стуч/u,/кочк|неровност|ям/u],question:'Стук слышен на мелких неровностях или только на глубоких ямах?',example:'На небольших кочках'},
  {id:'crooked-steering-wheel',label:'Руль стоит неровно',rules:[/рул[ьяеюи]|рулев/u,/крив|неровн|перекос|не ровно/u],question:'Машину тянет в сторону или только руль стоит неровно?',example:'На прямой не тянет'},
  {id:'uneven-tire-wear',label:'Шины стираются неровно',rules:[/шин|резин/u,/износ|стира/u,/неровн|неравномерн|с одной сторон/u],question:'Износ заметен на одном колесе или с двух сторон?',example:'На одном переднем колесе'},
  {id:'brake-noise',label:'Шум при торможении',rules:[/тормоз|тормож/u,/шум|скрип|скрежет/u],question:'Шум слышен при лёгком нажатии на тормоз или только при сильном?',example:'Слышно при лёгком нажатии'},
  {id:'ac-warm-air',label:'Кондиционер не холодит',rules:[/кондиционер|климат/u,/не (?:холод|охлажд|работ)|плохо (?:холод|охлажд)|дует тепл|тепл/u],question:'Тёплый воздух идёт сразу или охлаждение пропадает спустя несколько минут?',example:'Дует тёплым сразу'},
  {id:'body-dent',label:'Вмятина на кузове',rules:[/вмятин/u,/кузов|двер|крыл|бампер|капот|кры[шж]/u],question:'Вмятина меньше 3 см или крупнее? Если не уверены, оценивать на глаз не нужно.',example:'Около 5 см'},
];
const unknown = {id:'unknown',label:'Причина пока неясна',question:'В какой момент это заметнее: во время движения, при торможении или на стоянке?',example:'Слышно, когда машина стоит'};
const vehicles=intakeVehicles, times=intakeTimes;
const mounts = new WeakMap();
const unknownResult = {
  title:'Обсудить с администратором',
  guidance:'Не удалось уверенно определить направление. Передайте сотруднику описание, чтобы выбрать первую проверку.',
  price:null, href:null,
};
const priceMissing = 'Стоимость проверки уточните в сервисе.';
const normalize = text => text.toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/\s+/gu,' ').trim();
const byTopic = id => topics.find(s=>s.id===id) || unknown;

export function selectTopic(note, visualHint) {
  const clean = normalize(note);
  if (/(?:без|нет|не слышно)\s+(?:шум|скрип|стук|скрежет)|(?:шум|скрип|стук|скрежет)\S*(?:\s+\S+){0,3}\s+нет/u.test(clean)) return unknown;
  const matches = topics.filter(row=>row.rules.every(rule=>rule.test(clean)));
  if (matches.length > 1) return unknown;
  return matches[0] ?? byTopic(visualHint);
}

function safeLocal(value) {
  return typeof value === 'string' && /^(?:#[a-zA-Z][\w-]*|\/(?!\/)[a-zA-Z0-9_\-/]*(?:#[a-zA-Z][\w-]*)?)$/.test(value) ? value : null;
}

function inferredVehicle(note) {
  const text=normalize(note);
  const hits=[[/седан/u,'Седан'],[/кроссовер|паркетник|внедорожник/u,'Кроссовер'],[/х[эе]тчб[еэ]к/u,'Хэтчбек'],[/универсал|купе|минив[эе]н/u,'Другой кузов']]
    .filter(([rule])=>rule.test(text));
  return hits.length===1 ? hits[0][1] : '';
}

export function recommendationFor(id, rules={}, checkedOn, vehicle, note='') {
  const item = id==='unknown' ? null : Object.hasOwn(rules,id) && rules[id];
  if (!item || !item.serviceTitle || !item.detail) return {...unknownResult, fallback:priceMissing};
  const quote=canonicalLivingQuote(id,item,checkedOn,vehicle,note);
  const price=quote.price ? {
    amount:quote.price.amount,condition:quote.price.condition,date:quote.price.checked_on.split('-').reverse().join('.'),
  } : null;
  const fallback = quote.reason==='vehicle' ? 'Для выбранного кузова стоимость уточнит сотрудник.'
    : quote.reason==='size' ? 'Для такого размера стоимость уточнят после осмотра.' : priceMissing;
  return {title:item.serviceTitle,guidance:item.detail,href:safeLocal(item.href),price,fallback};
}

export function contextFor({original,description,clarification,vehicle,time}) {
  return {
    original:parseDemoText(original).value || '',
    description:parseDemoText(description).value || '',
    clarification:parseDemoText(clarification,2).value || '',
    vehicle:vehicles.includes(vehicle) ? vehicle : '',
    requestedTime:times.includes(time) ? time : '',
  };
}

function fillSelect(select, options, placeholder) {
  select.replaceChildren(new Option(placeholder,''));
  for (const label of options) select.add(new Option(label,label));
}
const money = value => new Intl.NumberFormat('ru-RU').format(value).replace(/[\u00a0\u202f]/g,' ')+' ₽';

export function mountLivingConsult(root,{
  recommendations={}, priceCheckedOn, contactsHref='#contacts', bookingHref, phoneHref, intakeMode,
}={}) {
  if (!root || !root.querySelector('[data-lc-composer]')) return null;
  if (mounts.has(root)) return mounts.get(root);
  const el = key => root.querySelector('[data-lc-'+key+']');
  const composer = el('composer'), input = el('input'), summaryForm = el('summary'), noteField = el('description'), clarificationField = el('clarification');
  const conversation = el('turns'), history=el('history'), historyTitle=el('history-title');
  const compactScreen=matchMedia('(max-width:760px)'), reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
  function focusPanel(heading,panel) {
    if (!compactScreen.matches) { heading.focus();return; }
    heading.focus({preventScroll:true});
    panel.scrollIntoView({block:'start',behavior:reduceMotion.matches?'instant':'smooth'});
  }
  function showHistory(compact=false) {
    history.hidden=!conversation.childElementCount;
    historyTitle.hidden=!compact;
    history.open=!compact;
  }
  let session;
  let mode;
  let draftInitialized=false;
  const requestedMode=root.dataset.lcIntake || 'demo';
  // A caller can narrow, never upgrade, the mode compiled into the component.
  const allowedMode=intakeMode===undefined || intakeMode===requestedMode ? requestedMode : 'locked';
  const createIntake=()=>createLivingIntake({mode:allowedMode,origin:location.origin,catalog:{recommendations,priceCheckedOn}});
  const actualMode=createIntake().mode;
  const stageSection=el('stage'),stageConsent=el('stage-consent'),stageSubmit=el('stage-submit'),stageReceipt=el('stage-receipt');
  if (actualMode!=='demo') {
    el('mode-label').textContent=actualMode==='synthetic' ? 'ПОДБОР ПРОВЕРКИ · СТЕНД' : 'ПОДБОР ПРОВЕРКИ · БЕЗ ОТПРАВКИ';
    el('mode-description').textContent=actualMode==='synthetic'
      ? 'Произвольное описание остаётся в этом окне. Отправка на локальный стенд доступна только для готового вымышленного примера.'
      : 'Текст остаётся в этом окне. Отправка на стенд недоступна.';
  }
  if (stageSection) stageSection.hidden=actualMode!=='synthetic';
  if (actualMode==='locked') {
    el('preview-hint').hidden=true;
    for (const button of root.querySelectorAll('[data-lc-channel]')) button.hidden=true;
  }
  for (const link of root.querySelectorAll('[data-lc-contacts]')) link.href=safeLocal(contactsHref) || '#contacts';
  if (/^tel:\+?[0-9]{7,15}$/.test(phoneHref || '')) {
    for (const link of root.querySelectorAll('[data-lc-phone]')) {
      link.href=phoneHref; link.hidden=false;
    }
  }
  if (safeLocal(bookingHref)) { el('booking').href=bookingHref; el('booking').hidden=false; }
  fillSelect(el('vehicle'),vehicles,'Не указан');
  fillSelect(el('time'),times,'Не указано');

  function bubble(author,text,focus=false,tag='') {
    const row = document.createElement('li');
    row.className='lc-bubble';
    row.dataset.author=author;
    if (tag) row.dataset.lcTurn=tag;
    const label = document.createElement('span');
    label.textContent=author==='you' ? 'Вы' : 'Помощник · демо';
    const p = document.createElement('p');
    p.textContent=text;
    row.append(label,p);
    conversation.append(row);
    history.hidden=false;
    if(focus) {
      p.tabIndex=-1;
      p.focus();
    }
  }

  function showError(field,status,result) {
    status.textContent=result.ok ? '' : result.message;
    if (result.ok) field.removeAttribute('aria-invalid');
    else { field.setAttribute('aria-invalid','true'); field.focus(); }
  }

  function setMode(next) {
    mode=next;
    composer.hidden=next==='result';
    const isStart=next==='start';
    const isQuestion=next==='question';
    el('input-label').textContent=isStart ? 'Опишите, что заметили' : isQuestion ? 'Ваш ответ' : 'Что добавить к описанию?';
    input.placeholder=isStart ? 'Например, слышен стук на небольших кочках' : isQuestion ? session.topic.example : 'Например, добавилось биение на руле';
    el('send').textContent=isStart ? 'Подобрать проверку' : isQuestion ? 'Ответить' : 'Уточнить сводку';
    el('skip').hidden=!isQuestion;
    el('sample').hidden=!isStart;
    input.value='';
    showError(input,el('error'),{ok:true});
  }

  function clearHandoff() {
    el('handoff').hidden=true;
    for (const node of el('handoff').querySelectorAll('dd')) node.textContent='';
  }

  function reset({focus=false}={}) {
    session=undefined;
    draftInitialized=false;
    conversation.replaceChildren();
    showHistory();
    summaryForm.reset();
    noteField.removeAttribute('aria-invalid');
    clarificationField.removeAttribute('aria-invalid');
    el('summary-error').textContent='';
    if (stageConsent) stageConsent.checked=false;
    if (stageSubmit) {stageSubmit.disabled=true;stageSubmit.textContent='Проверить приём на стенде';}
    if (stageReceipt) {stageReceipt.hidden=true;stageReceipt.textContent='';}
    clearHandoff();
    summaryForm.hidden=true;
    el('result').hidden=true;
    el('site-held').hidden=true;
    el('restart').hidden=true;
    setMode('start');
    if (focus) input.focus();
  }

  function resume() {
    if (!el('handoff').hidden) focusPanel(el('handoff-title'),el('handoff'));
    else if (!summaryForm.hidden) focusPanel(el('summary-heading'),summaryForm);
    else if (!composer.hidden) input.focus();
    else if (!el('result').hidden) el('service-title').focus();
  }

  function start(note,{topic,focus=true}={}) {
    const checked=parseDemoText(note);
    if (!checked.ok) return checked;
    const matched=selectTopic(checked.value,topic);
    if (session?.original===checked.value && session.seedTopic.id===matched.id) {
      if (focus) resume();
      return {ok:true,question:matched.question,topic:matched.id,reused:true};
    }
    reset();
    session={original:checked.value, description:checked.value, seedTopic:matched, topic:matched, clarification:'', vehicle:inferredVehicle(checked.value), time:'',intake:createIntake(), sending:false};
    el('restart').hidden=false;
    setMode('question');
    bubble('you',checked.value,false,'original');
    bubble('demo',matched.question,focus,'question');
    return {ok:true,question:matched.question,topic:matched.id,reused:false};
  }

  function latestResult({focus=false}={}) {
    const id=session.topic.id;
    const output=recommendationFor(id,recommendations,priceCheckedOn,session.vehicle,[session.original,session.description,session.clarification].join(' '));
    el('service-title').textContent=output.title;
    el('guidance').textContent=output.guidance;
    el('price').textContent=output.price ? 'от '+money(output.price.amount) : output.fallback;
    el('price-note').textContent=output.price
      ? [output.price.condition,'Ориентир из прайса на '+output.price.date+'. Итог уточнит сотрудник.'].filter(Boolean).join(' · ')
      : '';
    const serviceLink = el('services');
    serviceLink.hidden = !output.href;
    if (output.href) serviceLink.href = output.href;
    else serviceLink.removeAttribute('href');
    el('result').hidden=false;
    if (focus) el('service-title').focus();
    return output;
  }

  function finish(answer,{focus=true}={}) {
    if (answer) bubble('you',answer,false,'answer');
    session.clarification=answer || '';
    if (answer) session.vehicle=inferredVehicle(answer) || session.vehicle;
    setMode('result');
    latestResult({focus});
  }

  composer.addEventListener('submit', event=>{
    event.preventDefault();
    const raw=input.value;
    if (mode==='start') {
      showError(input,el('error'),start(raw));
      return;
    }
    const checked=parseDemoText(raw,2);
    showError(input,el('error'),checked);
    if (!checked.ok) return;
    if (mode==='question') finish(checked.value);
    else if (mode==='refine') {
      const previous=draftInitialized ? clarificationField.value : session.clarification;
      const combined=[previous,checked.value].filter(Boolean).join('\n');
      const fit=parseDemoText(combined,2);
      if (!fit.ok) {
        showError(input,el('error'),{ok:false,message:'Откройте сводку и сократите уточнение либо уберите личные данные.'});
        return;
      }
      session.clarification=fit.value;
      if(draftInitialized) clarificationField.value=combined;
      session.vehicle=inferredVehicle(checked.value) || session.vehicle;
      if(draftInitialized && !el('vehicle').value) el('vehicle').value=session.vehicle;
      bubble('you',checked.value,false,'refinement');
      bubble('demo','Добавили деталь в сводку. Её можно показать сотруднику при обращении; из демо ничего не отправляется.');
      setMode('result');
      latestResult({focus:true});
    }
  });
  el('skip').addEventListener('click',()=>finish(''));
  el('sample').addEventListener('click',()=>{
    input.value='На небольших кочках слышу стук спереди.\nНа ровной дороге тихо.';
    input.focus();
  });
  el('refine').addEventListener('click',()=>{
    summaryForm.hidden=true;
    showHistory();
    clearHandoff();
    if (mode!=='refine') setMode('refine');
    else composer.hidden=false;
    input.focus();
  });
  el('restart').addEventListener('click',()=>reset({focus:true}));

  function openSummary() {
    clearHandoff();
    el('site-held').hidden=true;
    if (!draftInitialized) {
      noteField.value=session.description;
      clarificationField.value=session.clarification;
      el('vehicle').value=session.vehicle;
      el('time').value=session.time;
      draftInitialized=true;
    }
    composer.hidden=true;
    summaryForm.hidden=false;
    showHistory(true);
    focusPanel(el('summary-heading'),summaryForm);
  }
  function saveContext() {
    const detail=parseDemoText(noteField.value);
    showError(noteField,el('summary-error'),detail);
    if (!detail.ok) return null;
    const clarification=clarificationField.value ? parseDemoText(clarificationField.value,2) : {ok:true,value:''};
    showError(clarificationField,el('summary-error'),clarification);
    if (!clarification.ok) return null;
    const moved=session.description!==detail.value;
    session.description=detail.value;
    session.clarification=clarification.value;
    session.vehicle=el('vehicle').value || inferredVehicle(detail.value+' '+clarification.value);
    session.time=el('time').value;
    if (moved) session.topic=selectTopic(detail.value);
    latestResult();
    return {
      original:session.original,description:session.description,answer:session.clarification,
      symptom_id:session.topic.id,vehicle:session.vehicle,preferred_time:session.time,
    };
  }

  el('open-summary').addEventListener('click',openSummary);
  summaryForm.addEventListener('submit',event=>event.preventDefault());
  el('vehicle').addEventListener('change',()=>{
    session.vehicle=el('vehicle').value || inferredVehicle(session.description+' '+session.clarification);
    latestResult();
  });
  el('stay').addEventListener('click',()=>{
    if (!saveContext()) return;
    clearHandoff();
    el('site-held').hidden=false;
    el('site-held').focus();
  });
  for (const action of root.querySelectorAll('[data-lc-channel]')) {
    action.addEventListener('click',()=>{
      const raw=saveContext();
      const snap=raw && session.intake.preview(action.dataset.lcChannel,raw);
      if (!snap) return;
      const result=latestResult();
      const quote=result.price
        ? ['от '+money(result.price.amount),result.price.condition,'Прайс на '+result.price.date].filter(Boolean).join(' · ') : '';
      const values={original:snap.original,description:snap.description===snap.original?'':snap.description,
        clarification:snap.answer,vehicle:snap.vehicle,requestedTime:snap.preferred_time,
        service:result.title,price:quote,source:'Сайт АБС · демо'};
      for(const field of el('handoff').querySelectorAll('[data-lc-summary-key]')){
        field.querySelector('dd').textContent=values[field.dataset.lcSummaryKey] || '';
        field.hidden=!values[field.dataset.lcSummaryKey];
      }
      el('handoff-title').textContent='Пример переноса в '+action.dataset.lcChannel;
      el('site-held').hidden=true;
      el('handoff').hidden=false;
      focusPanel(el('handoff-title'),el('handoff'));
    });
  }
  if (actualMode==='synthetic' && stageSection && stageConsent && stageSubmit && stageReceipt) {
    el('stage-sample').addEventListener('click',()=>{
      const example=livingIntakeExamples[0];
      reset();
      const started=start(example.original,{topic:example.symptom_id,focus:false});
      if(!started.ok) return;
      finish(example.answer,{focus:false});
      session.description=example.description;
      session.vehicle=example.vehicle;
      session.time=example.preferred_time;
      latestResult();
      openSummary();
    });
    stageConsent.addEventListener('change',()=>{stageSubmit.disabled=!stageConsent.checked || session?.sending===true;});
    stageSubmit.addEventListener('click',async ()=>{
      const active=session;
      if (!stageConsent.checked || !active || active.sending) return;
      const payload=saveContext();
      if (!payload) return;
      active.sending=true;
      stageSubmit.disabled=true;
      stageReceipt.hidden=false;
      stageReceipt.textContent='Проверяем приём вымышленного примера на локальном стенде…';
      const result=await active.intake.submit(payload,{synthetic:stageConsent.checked});
      if (session!==active) return; // Clearing the dialogue also discards its pending UI result.
      active.sending=false;
      stageSubmit.disabled=!stageConsent.checked;
      if (result.error!=='fixture_required') stageSubmit.textContent='Повторить ту же проверку';
      if (result.ok) {
        stageReceipt.textContent=result.status==='duplicate'
          ? 'Стенд распознал повтор. Номер теста: '+result.receipt_id+'. Второй записи нет.'
          : 'Стенд принял вымышленный пример. Номер теста: '+result.receipt_id+'. Визит не забронирован.';
      } else {
        stageReceipt.textContent=result.error==='fixture_required'
          ? 'Этот текст остался на странице. Чтобы проверить приём, начните готовый вымышленный тест.'
          : result.error==='changed_snapshot'
          ? 'Сводка изменилась. Для повтора верните прежние значения или начните новый тест.'
          : result.error==='conflict'
            ? 'Стенд отклонил повтор с изменениями. Новое поступление не подтверждено.'
            : 'Стенд не подтвердил приём. Можно повторить тот же тест, не меняя сводку.';
      }
      stageReceipt.focus();
    });
  }

  el('close-handoff').addEventListener('click',()=>{
    clearHandoff();
    focusPanel(el('summary-heading'),summaryForm);
  });
  const api={start,resume,reset:()=>reset()};
  mounts.set(root,api);
  reset();
  return api;
}
