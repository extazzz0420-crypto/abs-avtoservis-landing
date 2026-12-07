(function(){
'use strict';
var F = document.getElementById('lead-form');
if(!F) return;
var D = document, q = function(i ){ return D.getElementById(i); };
var CONSENT = 'site-consent-v2';
var LEAD_NO = /^A-[0-9]{4,}$/;
var base = '', mode = 'transfer', step = 1, code = null, chosen = '', busy = false, rid = null, channel = 'telegram', startSent = false;
var frozen = null, frozenSig = '';
var steps = F.querySelectorAll('[data-step-indicator]');
var panes = F.querySelectorAll('.lead__pane');
var chips = F.querySelectorAll('.chip[data-service]');
var sIn = q('lead-service'), pIn = q('lead-phone'), ok = q('lead-consent'), stt = q('lead-status'), st1 = q('lead-service-status');
var picked = q('lead-picked'), pName = q('lead-picked-name'), less = matchMedia('(prefers-reduced-motion: reduce)').matches;
var card = q('lead-card');   // настройки страницы живут на карточке, а не на форме
var sb = function( ){ return less ? 'auto' : 'smooth'; };
function newId( ){ if(window.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, ''); return 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'.replace(/x/g, function( ){ return Math.floor(Math.random()*16).toString(16); }); }
function safeUrl(v){
try {
var u = new URL(String(v || ''));
return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
} catch(e ){ return null; }
}
function cut(v, n ){ var t = String(v || '').trim(); return t ? t.slice(0, n) : null; }
// База API — только из успешно прочитанного конфига. Абсолютный адрес обязан быть https
// без логина, query и hash; относительный путь допустим лишь как явно согласованный
// same-origin прокси ('/api/abs/v1'). Любой другой '/…' — не API, а случайный маршрут.
var PROXY_BASE = '/api/abs/v1';
function resolveBase(raw){
var v = typeof raw === 'string' ? raw.trim() : '';
if(!v) return '';
if(/^\//.test(v)){
  var clean = v.replace(/\/+$/, '');
  return clean === PROXY_BASE ? clean : '';
}
try {
var u = new URL(v);
if(u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return '';
return u.href.replace(/\/+$/, '');
} catch(e) { return ''; }
}
// Успех — это HTTP 200 + ok:true + статус операции + номер заявки по контракту.
// Приём ловушки (accepted с lead_no:null) успехом не считается: номер обязателен.
function acceptedLead(d){
return !!d && d.ok === true &&
(d.status === 'accepted' || d.status === 'duplicate') &&
typeof d.lead_no === 'string' && LEAD_NO.test(d.lead_no);
}
function validPhone(v ){ return /^[78]?\d{10}$/.test(String(v || '').replace(/\D/g, '')); }
function st(text, bad, phoneToo){
stt.className = 'lead__status' + (bad ? ' is-err' : '');
stt.replaceChildren(D.createTextNode(text || ''));
if(!phoneToo) return;
var a = D.createElement('a');
a.href = 'tel:+79370854888';
a.dataset.tel = 'form-error';
a.textContent = '8-937-085-48-88';
stt.append(D.createTextNode(' '), a, D.createTextNode('.'));
}
// Ошибка шага 1 должна быть видимой: #lead-status лежит внутри скрытой панели шага 2.
function st1show(text, bad){
if(!st1) return;
st1.className = 'lead__status' + (bad ? ' is-err' : '');
st1.replaceChildren(D.createTextNode(text || ''));
}
function err(field, text){
var i = q(field), b = q(field + '-error');
if(i) text ? i.setAttribute('aria-invalid', 'true') : i.removeAttribute('aria-invalid');
if(b ){ b.textContent = text || ''; b.hidden = !text; }
return i;
}
function applyMode(next, b){
mode = next;
if(b) base = String(b).replace(/\/+$/, '');
q('lead-card').dataset.mode = mode;
F.querySelector('[data-send-api]').hidden = mode !== 'api';
F.querySelector('[data-send-transfer]').hidden = mode === 'api';
var m = D.querySelector('[data-motiv-api]');
if(m) m.hidden = mode !== 'api';
}
// Конфиг говорит «api», но сам API может отсутствовать: одни и те же файлы уезжают
// и на контур с прокси /api/abs/v1, и на статический предпросмотр. Поэтому слой
// подтверждаем запросом без ПДн и без записи: GET /prices — публичный read-only
// метод контракта. Проба отвечает тремя состояниями:
//   'ok'   — 200 + JSON по форме контракта;
//   'api'  — JSON-ответ слоя (4xx/5xx maintenance): API есть, прайс приболел;
//   'none' — HTML/редирект/сеть: API нет, только ручная передача.
// Заявка не должна зависеть от здоровья /prices: 'api' тоже включает отправку,
// иначе падение прайса превращает рабочую воронку в «скопируйте текст».
function probeApi(b ){
var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
var timer = null;
var opts = { method: 'GET', cache: 'no-store', redirect: 'error', headers: { accept: 'application/json' } };
if(ctrl){ opts.signal = ctrl.signal; timer = setTimeout(function( ){ ctrl.abort(); }, 2500); }
return fetch(b + '/prices', opts).then(function(r ){
var ct = (r.headers && r.headers.get('content-type')) || '';
if(!/application\/json/i.test(ct)) return 'none';
// Тело читаем и разбираем сразу: невычитанный ответ висит в сети и держит networkidle.
return r.json().then(function(d ){
if(!d || typeof d !== 'object') return 'none';
if(r.status === 200 && d.ok !== false &&
(Array.isArray(d) || Array.isArray(d.prices) || d.ok === true || typeof d.version === 'string')) return 'ok';
return 'api';
}, function( ){ return 'none'; });
}).catch(function( ){ return 'none'; }).then(function(state ){
if(timer) clearTimeout(timer);
return state;
});
}
function initMode(){
var forced = /(^|\.)github\.io$/i.test(location.hostname);
var cfgUrl = (card && card.dataset.config) || F.dataset.config || 'site-config.json';
if(forced) return applyMode('transfer');
fetch(cfgUrl, { cache: 'no-store', redirect: 'error' })
.then(function(r ){ return r.ok ? r.json() : null; })
.then(function(c ){
if(!c || c.lead_mode !== 'api') return applyMode('transfer');
var b = resolveBase(c.api_base);
// Конфиг обещает api, но адреса по контракту нет — это не «относительный по умолчанию»,
// а честная ручная передача: иначе POST ушёл бы на статический хостинг.
if(!b) return applyMode('transfer');
// Пока проба идёт, и карточка, и режим помечены pending: ни «отправлено»,
// ни «соберите текст» — submit в этом состоянии не уходит никуда.
mode = 'pending';
card.dataset.mode = 'pending';
q('lead-card').dataset.mode = 'pending';
return probeApi(b).then(function(state ){ applyMode(state === 'none' ? 'transfer' : 'api', b); });
})
.catch(function( ){ applyMode('transfer'); });
}
function track(name, extra){
if(mode !== 'api' || !base) return;
if(!rid) rid = newId();
var body = { type: name, page: location.pathname.slice(0, 300), idem: newId() };
Object.assign(body, extra || {});
try {
fetch(base + '/event', { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive: true });
} catch(e) {}
}
// Ровно одно событие form_start на первый контакт: started-флаг на весь файл.
function startForm(block){
if(startSent || mode !== 'api') return;
startSent = true;
track('form_start', block ? { block: block } : null);
}
function setStep(n, focus){
step = n;
panes.forEach(function(p){
var on = Number(p.dataset.step) === n;
p.hidden = !on;
p.classList.remove('is-in');
if(on && !less ){ void p.offsetWidth; p.classList.add('is-in'); }
});
steps.forEach(function(li){
var k = Number(li.dataset.stepIndicator);
li.classList.toggle('is-done', k < n);
if(k === n) li.setAttribute('aria-current', 'step');
else li.removeAttribute('aria-current');
});
if(!focus) return;
var t = n === 1 ? F.querySelector('.chip') : pIn;
setTimeout(function( ){ t.focus({ preventScroll: true }); }, 40);
}
function paint(){
chips.forEach(function(c ){ c.setAttribute('aria-pressed', String(c.dataset.service === chosen)); });
picked.hidden = !chosen;
if(chosen) pName.textContent = chosen;
}
function setService(el){
chosen = String(el.dataset.service || '').trim().slice(0, 120);
code = el.dataset.serviceCode || null;
if(code) sIn.value = '';
err('lead-service');
paint();
}
// Страница услуги приходит с готовой ситуацией: клиенту не нужно выбирать её заново.
var preService = (card && card.dataset.preselect) || F.dataset.preselect;
if(preService){
  chosen = String(preService).trim().slice(0, 120);
  code = (card && card.dataset.preselectCode) || F.dataset.preselectCode || null;
  paint();
}
function toLead( ){ q('lead').scrollIntoView({ behavior: sb(), block: 'start' }); }
// Канал ответа — радиогруппа в шаге 2. MAX здесь выбор, а не ссылка: ни href, ни data-max.
var chanInputs = F.querySelectorAll('input[name="reply_channel"]');
function readChannel(){
var on = F.querySelector('input[name="reply_channel"]:checked');
channel = on && on.value === 'max' ? 'max' : 'telegram';
var n = q('lead-chan'), hint = q('chan-hint');
if(hint) hint.hidden = channel === 'max';
if(n) n.hidden = channel !== 'max';
return channel;
}
function resetChannel(){
chanInputs.forEach(function(r){ r.checked = r.value === 'telegram'; });
readChannel();
}
chanInputs.forEach(function(r){ r.addEventListener('change', readChannel); });
// MAX ещё не подключён: кнопка не притворяется ссылкой, а открывает форму
// и заранее ставит «ответить в MAX». Бейдж «скоро» на кнопке говорит правду.
D.addEventListener('click', function(e){
var m = e.target.closest && e.target.closest('[data-max-stub]');
if(!m) return;
e.preventDefault();
var r = F.querySelector('input[name="reply_channel"][value="max"]');
if(r && !r.disabled){ r.checked = true; readChannel(); }
var box = q('lead');
if(box) box.scrollIntoView({ behavior: sb(), block: 'start' });
setTimeout(function( ){
  var t = F.querySelector('.chip[data-service]') || pIn;
  if(t) t.focus({ preventScroll: true });
}, less ? 0 : 300);
track('max_stub_click');
});
D.addEventListener('click', function(e){
var el = e.target.closest && e.target.closest('.chip[data-service], .sit[data-service]');
if(!el || !F) return;
setService(el);
setStep(2, el.classList.contains('chip'));
if(el.classList.contains('sit')){
toLead();
setTimeout(function( ){ pIn.focus({ preventScroll: true }); }, less ? 0 : 260);
}
startForm(el.classList.contains('sit') ? 'situation' : 'chip');
});
// Один старт на первый контакт: блок берём с элемента, который получил фокус.
F.addEventListener('focusin', function(e){
var t = e.target;
startForm(t && t.closest ? (t.closest('.sit[data-service]') ? 'situation' : t.closest('.chip[data-service]') ? 'chip' : '') : '');
}, { once: true });
sIn.addEventListener('input', function(){
if(sIn.value.trim() ){ chosen = ''; code = null; paint(); err('lead-service'); }
});
q('lead-next').addEventListener('click', function( ){ if(checkStep()) setStep(2, true); });
q('lead-back').addEventListener('click', function( ){ setStep(1, true); });
q('lead-edit').addEventListener('click', function( ){ setStep(1, true); });
function checkStep(){
if(!code && !sIn.value.trim()){
err('lead-service', 'Выберите ситуацию или опишите работу своими словами').focus({ preventScroll: true });
st1show('Выберите ситуацию или коротко опишите работу — без этого не перейти дальше.', true);
if(st1) st1.scrollIntoView({ behavior: sb(), block: 'center' });
st('Проверьте выделенные поля и отправьте ещё раз.', true);
return false;
}
err('lead-service');
st1show('');
return true;
}
function checkContact(){
var first = null;
if(!validPhone(pIn.value)) first = err('lead-phone', 'Проверьте российский номер — 10 цифр после +7 или 8');
else err('lead-phone');
if(!ok.checked){
ok.setAttribute('aria-invalid', 'true');
var b = q('lead-consent-error');
b.textContent = 'Нужно согласие на обработку данных';
b.hidden = false;
if(!first) first = ok;
} else { ok.removeAttribute('aria-invalid'); err('lead-consent'); }
if(!first) return true;
st('Проверьте выделенные поля и отправьте ещё раз.', true);
first.focus({ preventScroll: true });
first.scrollIntoView({ behavior: sb(), block: 'center' });
return false;
}
function messengers(m){
var box = q('lead-messengers'), n = 0;
box.replaceChildren();
// Ссылка на мессенджер принимается только с сервера и только как настоящий t.me:
// подставленный или битый URL не должен выглядеть рабочим переходом.
function tgLink(v){
var href = safeUrl(v);
if(!href) return null;
try {
var u = new URL(href);
return (u.hostname === 't.me' || u.hostname === 'telegram.me') && u.pathname.length > 1 ? u.href : null;
} catch(e) { return null; }
}
// Кнопка «Продолжить в Telegram» — только при выбранном канале Telegram.
var list = channel === 'max'
  ? []
  : [['telegram_url', 'Продолжить в Telegram', 'telegram']];
list.forEach(function(c){
var href = tgLink(m && m[c[0]]);
if(!href) return;
var a = D.createElement('a');
a.className = 'btn btn--navy';
a.href = href;
a.target = '_blank';
a.rel = 'noopener';
a.textContent = c[1];
a.addEventListener('click', function( ){ track('messenger_click', { src: c[2] }); });
box.append(a);
n += 1;
});
box.hidden = !n;
}
function showDone(kind, title, no, text){
var dTitle = q('lead-done-title'), num = q('lead-no'), msg = q('lead-done-message'), box = q('lead-done');
if(title) dTitle.textContent = title;
num.textContent = no ? 'Номер заявки: ' + no : '';
num.hidden = !no;
msg.textContent = text || '';
F.hidden = true;
box.hidden = false;
q('lead-done-api').hidden = kind !== 'api';
q('lead-done-transfer').hidden = kind !== 'transfer';
var cn = q('lead-chan-done');
if(cn) cn.hidden = kind !== 'api' || channel !== 'max';
if(kind === 'api') q('lead-check').classList.add('is-on');
st('');
box.focus({ preventScroll: true });
box.scrollIntoView({ behavior: sb(), block: 'center' });
}
// Шаблон из copy.md §3: без эмодзи, «Ответить в» выводится всегда, телефон до него.
function buildText(){
var t = ['Заявка с сайта · АБС-Автосервис'];
t.push('Услуга: ' + (chosen || sIn.value.trim()).slice(0, 120));
var car = cut(q('lead-car').value, 60), when = cut(q('lead-time').value, 80), name = cut(q('lead-name').value, 80);
if(car) t.push('Автомобиль: ' + car);
if(when) t.push('Когда удобно: ' + when);
if(name) t.push('Имя: ' + name);
t.push('Телефон: ' + pIn.value.trim());
t.push('Ответить в: ' + (channel === 'max' ? 'MAX' : 'Telegram'));
t.push('Прошу подтвердить время.');
return t.join('\n');
}
var copyBtn = q('lead-copy'), copyLabel = copyBtn.querySelector('span'), copyTimer = null;
function copied(){
copyLabel.textContent = 'Текст скопирован';
clearTimeout(copyTimer);
copyTimer = setTimeout(function( ){ copyLabel.textContent = 'Скопировать текст заявки'; }, 2600);
}
function fallback(area){
try {
area.focus();
area.select();
if(D.execCommand('copy')) copied();
} catch(e) {}
}
function copyText(){
var area = q('lead-text');
if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(area.value).then(copied, function( ){ fallback(area); });
else fallback(area);
}
copyBtn.addEventListener('click', copyText);
var tgCopy = q('lead-done-transfer').querySelector('a[data-tg]');
if(tgCopy) tgCopy.addEventListener('click', copyText);
function submitTransfer( ){
q('lead-text').value = buildText();
showDone('transfer');
}
function setBusy(v){
busy = v;
var b = q('lead-send');
b.disabled = v;
F.setAttribute('aria-busy', String(v));
if(mode === 'api') b.querySelector('[data-send-api]').textContent = v ? 'Отправляем…' : 'Отправить заявку';
}
function payload(){
var p = new URLSearchParams(location.search), utm = {}, ref = p.get('ref');
p.forEach(function(v, k ){ if(k.indexOf('utm_') === 0 && v.trim()) utm[k] = v.trim().slice(0, 300); });
var body = {
client_request_id: rid, kind: 'booking', phone: pIn.value.trim(),
name: cut(q('lead-name').value, 80), car: cut(q('lead-car').value, 120),
service: cut(chosen || sIn.value, 120), wish_time: cut(q('lead-time').value, 80),
page: location.pathname.slice(0, 300),
consent: { pd: ok.checked, ads: false, text_version: CONSENT },
website: q('lead-website').value
};
if(code && /^[a-z0-9_]{2,64}$/.test(code)) body.service_code = code;
if(channel === 'max') body.comment = 'Клиент выбрал ответ в MAX.';
if(Object.keys(utm).length) body.utm = utm;
if(ref && /^[A-Za-z0-9_-]{4,32}$/.test(ref)) body.ref = ref;
return body;
}
function handle(res){
var data = res.data || {}, fields = data.fields || {};
// Приём — ровно HTTP 200 по контракту. 201/202/204 с похожим телом успехом не считаем.
if(res.status === 200 && acceptedLead(data)){
var dup = data.status === 'duplicate';
messengers(data.messenger);
// Серверное поле message на экран не выводится (copy.md §3): только строки канона.
var msg = dup ? 'Повторно отправлять не нужно: номер заявки тот же.'
  : (channel === 'max' ? '' : 'Продолжим в Telegram: уточним детали и предложим время.');
showDone('api', dup ? 'Заявка уже у нас' : 'Заявка у нас', data.lead_no || '', msg);
// Событие уходит только после подтверждённого приёма и с фактическим статусом сервера.
track('lead_accepted', { status: data.status, scenario: code || 'manual' });
rid = null;
frozen = null;
frozenSig = '';
return;
}
// Любой 2xx без контрактного 200 — что бы ни было в теле (ok:false, чужой JSON,
// HTML, 201): доказательства приёма нет, поэтому «не удалось подтвердить», а не «не отправлено».
if(res.status >= 200 && res.status < 300){
track('form_error', { reason: 'unconfirmed' });
st('Не удалось подтвердить приём заявки. Проверьте связь и повторите — или позвоните:', true, true);
return;
}
if(res.status === 422){
if(fields.service_code){
err('lead-service', 'Эта позиция прайса обновилась. Выберите работу заново.');
code = null;
chosen = '';
paint();
setStep(1, true);
track('form_error', { reason: 'validation' });
rid = newId();
frozen = null;
frozenSig = '';
return;
}
if(fields.service) setStep(1, true);
var map = { phone: 'lead-phone', name: 'lead-name', car: 'lead-car', service: 'lead-service', wish_time: 'lead-time', consent: 'lead-consent', consent_pd: 'lead-consent' };
var first = null;
Object.keys(fields).forEach(function(k){
if(!map[k]) return;
var c = fields[k];
var node = err(map[k], c === 'required' ? 'Заполните поле' : c === 'too_long' ? 'Слишком длинное значение' : 'Проверьте значение');
if(node && !first) first = node;
});
st('Проверьте выделенные поля и отправьте ещё раз.', true);
if(first) first.focus({ preventScroll: true });
track('form_error', { reason: 'validation' });
rid = newId();
frozen = null;
frozenSig = '';
return;
}
if(res.status === 429){
var wait = Number(data.retry_after) > 0 ? ' Повторить можно через ' + Number(data.retry_after) + ' с.' : '';
st('Слишком много заявок. Попробуйте позже.' + wait, true);
track('form_error', { reason: 'rate_limit' });
return;
}
// 5xx/502 — доставка неизвестна: прокси мог не дойти до сервера, а мог успеть.
// Поэтому «не подтверждено», а не «не отправлено», и без автоперевода в transfer.
if(res.status >= 500){
track('form_error', { reason: 'server' });
st('Не удалось подтвердить получение заявки. Проверьте связь и повторите — или позвоните:', true, true);
return;
}
// Остальные 4xx: отказом считаем только явный ответ API (JSON с ok:false или error).
// 408, HTML-страница прокси и прочие неоднозначные ответы — доставка неизвестна.
var refused = res.status !== 408 && data && typeof data === 'object' &&
(data.ok === false || typeof data.error === 'string');
if(res.status >= 400 && res.status < 500 && refused){
track('form_error', { reason: 'rejected' });
st('Заявка не отправлена: сервис отклонил запрос. Проверьте данные и повторите — или позвоните:', true, true);
return;
}
track('form_error', { reason: 'server' });
st('Не удалось подтвердить получение заявки. Проверьте связь и повторите — или позвоните:', true, true);
}
function submitApi(){
// Повтор после ошибки сохраняет client_request_id и тело: сервер вернёт исходный
// результат, а не создаст вторую заявку. Изменили поля — это новое намерение,
// и ему нужен новый client_request_id, иначе сервер проигнорирует правку как дубль.
var body = payload();
var sig = JSON.stringify(Object.assign({}, body, { client_request_id: null }));
if(!frozen || sig !== frozenSig){
rid = newId();
body = payload();
frozen = body;
frozenSig = sig;
}
var ctrl = new AbortController(), timer = setTimeout(function( ){ ctrl.abort(); }, 15000);
var init = { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(frozen), signal: ctrl.signal };
setBusy(true);
st('');
fetch(base + '/lead', init).then(function(r){
return r.json().catch(function( ){ return null; }).then(function(data ){ return { status: r.status, ok: r.ok, data: data }; });
}).then(function(res ){ clearTimeout(timer); setBusy(false); handle(res); })
.catch(function(e){
clearTimeout(timer);
setBusy(false);
// Таймаут/обрыв: доставка неизвестна. Категорически «не отправлено» не говорим
// и в ручную передачу не переводим — только честное «приём не подтверждён».
track('form_error', { reason: 'network' });
st('Не удалось подтвердить получение заявки. Проверьте связь и повторите — или позвоните:', true, true);
});
}
F.addEventListener('submit', function(e){
e.preventDefault();
if(busy) return;
if(!checkStep()) return setStep(1, true);
if(step === 1) return setStep(2, true);
if(!checkContact()) return;
// Пока конфиг/проба не ответили, ни одного POST: иначе заявка уйдёт вслепую.
if(mode === 'pending'){
st('Проверяем канал отправки — подождите секунду и нажмите ещё раз.');
return;
}
if(mode === 'api') submitApi(); else submitTransfer();
});
ok.addEventListener('change', function(){
if(ok.checked ){ ok.removeAttribute('aria-invalid'); err('lead-consent'); }
});
q('lead-again').addEventListener('click', function(){
F.reset();
['lead-service', 'lead-phone', 'lead-consent'].forEach(function(f ){ err(f); });
chosen = '';
code = null;
paint();
rid = null;
frozen = null;
frozenSig = '';
resetChannel();
F.hidden = false;
q('lead-done').hidden = true;
q('lead-check').classList.remove('is-on');
st('');
setBusy(false);
setStep(1, false);
toLead();
setTimeout(function( ){ F.querySelector('.chip').focus({ preventScroll: true }); }, less ? 0 : 320);
});
D.querySelectorAll('[data-form]').forEach(function(a){
a.addEventListener('click', function(){
if(F.hidden) return;
resetChannel();
setTimeout(function(){
var t = a.dataset.leadFocus === 'service' ? sIn : step === 1 ? F.querySelector('.chip') : pIn;
if(a.dataset.leadFocus === 'service' && step !== 1) setStep(1, false);
t.focus({ preventScroll: true });
}, less ? 0 : 420);
});
});
D.addEventListener('click', function(e){
var a = e.target.closest && e.target.closest('a[data-tel]');
if(a) track('tel_click', { src: a.dataset.tel });
});
initMode();
readChannel();
setStep(1, false);
})();
