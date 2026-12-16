import { canContinue, createMock, newId, savedLead, type Scenario, type Send } from './mock-api.ts';

import { bookingPresentation, bookingReceipt, buildBookingContext } from './contact-booking.ts';
import { createStageContact, isStageOrigin, stageTelegram, type StageChat, type StageLead } from './contact-api.ts';
import { interpretDemoDescription } from './contact-description.ts';
import { exactSymptomServiceCode, findSymptom, formatPriceContext, symptomHref } from './cro.ts';
import { getSymptomRecommendation } from './symptoms.ts';
import { formatRubles } from '../data/services.ts';

const stage = import.meta.env.PUBLIC_ABS_CONTACT_MODE === 'stage';
const testBot = import.meta.env.PUBLIC_ABS_STAGE_TELEGRAM_BOT as string | undefined;
const testBotConfigured = /^[A-Za-z][A-Za-z0-9_]{3,30}bot$/i.test(testBot ?? '');
const pagePath = () => location.pathname.slice(0,300);
type StageSend = Send & {page:string};

type Selection = { id:string; symptom:string; service:string; price?:string; serviceCode?:string };
const dialogs = new WeakMap<HTMLDialogElement,ReturnType<typeof controller>>();

export function initDemo(trigger:HTMLButtonElement, selection:()=>Selection) {
  const panel = document.querySelector<HTMLDialogElement>('#contact-demo');
  // A staging bundle accidentally served anywhere else cannot submit or fall back.
  if (!trigger || !panel || (stage && !isStageOrigin(location.origin))) return;
  if (!dialogs.has(panel)) dialogs.set(panel,controller(panel));
  trigger.hidden = false;
  trigger.onclick = () => dialogs.get(panel)!(selection(),trigger.dataset.mode === 'chat');
}

function controller(panel:HTMLDialogElement) {
  const el = <T extends HTMLElement = HTMLElement>(selector:string) => panel.querySelector<T>(selector)!;
  const consent = el<HTMLInputElement>('#consent');
  const scenario = el<HTMLSelectElement>('#scenario');
  const visit = el<HTMLSelectElement>('#visit-time');
  const vehicle = el<HTMLSelectElement>('#booking-vehicle');
  const send = el<HTMLButtonElement>('#send-lead');
  const ask = el<HTMLButtonElement>('#ask');
  const telegram = el<HTMLButtonElement>('#telegram');
  const external = el<HTMLAnchorElement>('#open-stage-telegram');
  const handoffForm = el<HTMLFormElement>('#handoff-confirm');
  const handoffCode = el<HTMLInputElement>('#handoff-code');
  const noteForm = panel.querySelector<HTMLFormElement>('#free-symptom-form');
  const noteField = panel.querySelector<HTMLTextAreaElement>('#free-symptom');
  const noteResult = panel.querySelector<HTMLElement>('#free-symptom-result');
  const receipt = el('#receipt');
  const waiting = el('#waiting');
  const pollNotice = el('#poll-notice');
  const log = el('#conversation');
  const continuation = el('#continuation');
  const loss = el<HTMLInputElement>('#chat-loss');
  const requests = createMock();
  const transport = stage ? createStageContact() : null;
  const qa = !stage && new URLSearchParams(location.search).get('qa') === '1';
  const names = stage
    ? { user:'Вы',bot:'Ответ стенда',staff:'Сотрудник · тест' }
    : { user:'Вы',bot:'AI-помощник · пример',staff:'Администратор · пример' };
  let mock = createMock();
  let selected: Selection;
  let noteChoice: Selection | undefined;
  let noteUsed = false;
  const bookingSelection = () => noteChoice ?? selected;
  let attempt: StageLead | undefined;
  let mockLeadUrl: string | null = null;
  let receivedLead = false;
  let linkedUrl: string | undefined;
  let chat: StageChat | undefined;
  let pendingMessage: StageSend | undefined;
  let after = 0;
  let timer: number | undefined;
  let cooldown: number | undefined;
  let chatting = false;
  let busy = false;
  let outbound = '';
  let transferring = false;
  let chatSending = false;
  let chatCooldown:number | undefined;
  let pollRequest:AbortController | undefined;
  let pollDelay = 5000;
  let chatGeneration = 0;

  function channels() {
    const chatUrl = chat?.continue.telegram_url;
    if (stage) {
      // Only a verified stage-bot URL is exposed; no environment can fall back to another bot.
      const pending = chat?.handoff_stage === 'pending' && !chat.linked;
      const canPrepare = testBotConfigured && chat?.ask_channel && !chat.linked
        && (chat.handoff_stage === 'none' || (chat.handoff_stage === 'issued' && !outbound));
      telegram.hidden = !chatting || !canPrepare;
      telegram.disabled = transferring;
      telegram.textContent = 'Подготовить переход в тестовый Telegram';
      const link = chatting && chat?.handoff_stage === 'issued' ? outbound : '';
      external.hidden = !link;
      if (link) external.href = link;
      else external.removeAttribute('href');
      handoffForm.hidden = !chatting || !pending;
      if (handoffForm.hidden) handoffCode.value = '';
      handoffCode.disabled = transferring;
      handoffForm.querySelector('button')!.disabled = transferring;
    } else {
      telegram.hidden = chatting ? !chat?.ask_channel || chat.linked || !canContinue(chatUrl,'chat',chat.chat_token) : !canContinue(mockLeadUrl,'lead');
      telegram.disabled = chatting && chat?.channel_choice === 'telegram';
      telegram.textContent = chatting ? 'Продолжить в Telegram · демо' : 'Показать запрос в Telegram · демо';
    }
    el('.demo-tests').hidden = !qa || (chatting ? !!chat : receivedLead);
    el('#loss-option').hidden = !chatting;
    scenario.hidden = chatting;
  }
  function resetRequest() {
    clearTimeout(cooldown);
    attempt = undefined;
    busy = scenario.disabled = visit.disabled = vehicle.disabled = consent.disabled = consent.checked = false;
    receipt.textContent = continuation.textContent = '';
    send.textContent = 'Отправить тестовый запрос';
    send.disabled = true;
    el('#request-form').hidden = false;
    mockLeadUrl = null;
    receivedLead = false;
    channels();
  }
  function bubble(author:keyof typeof names,text:string) {
    const line = document.createElement('p');
    line.dataset.author = author;
    const label = document.createElement('strong');
    label.textContent = names[author];
    line.append(label,text);
    log.append(line);
    log.scrollTop = log.scrollHeight;
  }
  function renderTransfer() {
    if (!linkedUrl) return;
    const transcript = mock.telegramPreview(linkedUrl);
    if (!transcript) return;
    log.replaceChildren();
    for (const msg of transcript) bubble(msg.author,msg.text);
    waiting.textContent = 'Так диалог продолжился бы в Telegram. В бота ничего не отправлено.';
    el('#demo-heading').textContent = 'Telegram · пример';
    continuation.textContent = '';
  }
  function update(data:StageChat) {
    if (stage && chat && chat.handoff_stage !== data.handoff_stage) {
      outbound = data.handoff_stage === 'issued' ? outbound : '';
      if (chatting && data.handoff_stage === 'pending') continuation.textContent = 'Введите код, полученный в тестовом боте.';
      if (chatting && data.handoff_stage === 'none') continuation.textContent = '';
    }
    chat = data;
    for (const msg of data.messages) {
      if (msg.id <= after) continue;
      bubble(msg.author,msg.text);
      after = msg.id;
      waiting.textContent = '';
      ask.textContent = 'Позвать администратора';
      ask.disabled = false;
    }
    after = Math.max(after,data.last_id ?? 0);
    ask.hidden = data.operator || data.linked || (!stage && data.channel_choice === 'telegram');
    if (data.linked && !stage) renderTransfer();
    if (data.linked && stage && chatting) {
      waiting.textContent = 'Стенд подтвердил переход. Дальше диалог ведётся в тестовом Telegram.';
      continuation.textContent = '';
    }
    channels();
  }
  function schedule() {
    clearTimeout(timer);
    if (!chat || chat.linked || !panel.open || !chatting || document.hidden) {
      pollRequest?.abort();
      return;
    }
    if (chatSending || transferring || pollRequest || (!stage && !ask.disabled && !linkedUrl)) return;
    timer = window.setTimeout(async () => {
      if (!chat || !panel.open || !chatting || document.hidden) return;
      const ctrl = new AbortController();
      const generation = chatGeneration;
      pollRequest = ctrl;
      try {
        const input = {chat_token:chat.chat_token,after};
        const reply = transport ? await transport.updates(input,ctrl.signal) : mock.updates(input);
        if (ctrl.signal.aborted || generation!==chatGeneration) return;
        if (reply.body.ok) {
          pollDelay = 5000;
          pollNotice.textContent = '';
          update(reply.body);
        } else if (reply.status === 404 && reply.body.error === 'chat_not_found') {
          resetChat();
          waiting.textContent = 'Диалог закрыт. Можно начать новый.';
        } else {
          pollDelay = reply.body.retry_after ? reply.body.retry_after*1000 : 15000;
          if (!pollNotice.textContent) pollNotice.textContent = 'Пока не удалось обновить диалог.';
        }
      } catch {
        if (!ctrl.signal.aborted) {
          pollDelay = 15000;
          if (!pollNotice.textContent) pollNotice.textContent = 'Связь со стендом прервалась. Ждём восстановления.';
        }
      } finally {
        if (pollRequest === ctrl) pollRequest = undefined;
        schedule();
      }
    },stage ? pollDelay : 650);
  }
  function resetChat() {
    mock = createMock(selected?.id);
    chatGeneration++;
    pollRequest?.abort();
    pollRequest = undefined;
    outbound = '';
    transferring = chatSending = false;
    pollDelay = 5000;
    pollNotice.textContent = '';
    clearTimeout(chatCooldown);
    clearTimeout(timer);
    chat = linkedUrl = pendingMessage = undefined;
    loss.checked = false;
    after = 0;
    log.replaceChildren();
    waiting.textContent = '';
    ask.textContent = stage ? 'Спросить об услуге' : 'Показать пример диалога';
    noteChoice = undefined;
    noteUsed = false;
    if (noteForm) noteForm.hidden = false;
    if (noteField) noteField.value = '';
    if (noteResult) noteResult.hidden = true;
    ask.disabled = ask.hidden = false;
    channels();
  }
  function showChat(open:boolean) {
    chatting = open;
    el('#chat-view').hidden = !open;
    el('#request-view').hidden = open;
    el('#demo-heading').textContent = open ? 'Консультация' : 'Запрос на запись';
    continuation.textContent = '';
    if (open && chat?.linked) {
      if (stage) waiting.textContent = 'Стенд подтвердил переход. Дальше диалог ведётся в тестовом Telegram.';
      else renderTransfer();
    }
    if (open && !chat && !pendingMessage) {
      waiting.textContent = stage ? 'Пример вопроса: «'+question()+'»' : '';
    }
    if (noteForm) noteForm.hidden = !!(attempt || chat || pendingMessage);
    el('#back-request').textContent = receivedLead ? 'Вернуться к запросу' : 'Перейти к записи';
    el('#open-chat').textContent = chat || noteUsed ? 'Вернуться в чат' : (receivedLead ? 'Задать вопрос' : 'Сначала задать вопрос');
    channels();
    schedule();
  }
  function question() {
    if (location.pathname.startsWith('/services/') || !selected.symptom) {
      return 'Что нужно уточнить перед визитом? '+[selected.symptom,selected.service].filter(Boolean).join(' · ');
    }
    return selected.symptom && selected.symptom !== selected.service
      ? selected.symptom+'. Подойдёт услуга «'+selected.service+'»?'
      : 'Как подготовиться к визиту на услугу «'+selected.service+'»?';
  }
  panel.addEventListener('close',schedule);
  document.addEventListener('visibilitychange',schedule);
  el('#open-chat').onclick = () => {
    showChat(true);
    (noteForm && !noteForm.hidden && noteField ? noteField : ask.hidden || ask.disabled ? el('#back-request') : ask).focus();
  };
  el('#back-request').onclick = () => { showChat(false); (receivedLead ? receipt : vehicle).focus(); };
  consent.onchange = () => { send.disabled = !consent.checked || busy; };
  scenario.onchange = resetRequest;
  function refreshBookingQuote() {
    const choice = bookingSelection();
    const presentation = bookingPresentation(choice,vehicle.value);
    el('#chosen-symptom').textContent = choice.symptom !== choice.service ? choice.symptom : '';
    el('#chosen-service').textContent = presentation.service;
    el('#chosen-price').textContent = presentation.priceNotice;
  }
  vehicle.onchange = refreshBookingQuote;
  noteForm?.addEventListener('submit', event => {
    event.preventDefault();
    // Never use the staging transport or the scripted chat for a free-text description.
    if (stage || attempt || chat || pendingMessage || !noteField || !noteResult) return;
    const hint = interpretDemoDescription(noteField.value);
    noteField.value = '';
    noteChoice = undefined;
    noteUsed = false;
    noteResult.hidden = true;
    const serviceLink = el<HTMLAnchorElement>('#free-symptom-service');
    serviceLink.hidden = true;
    serviceLink.removeAttribute('href');
    if (hint.kind === 'invalid' || hint.kind === 'private') {
      waiting.textContent = hint.kind === 'private'
        ? 'Уберите телефон, ссылку или данные автомобиля. Оставьте только описание симптома.'
        : 'Опишите симптом несколькими словами, не длиннее 220 знаков.';
      ask.hidden = false;
      refreshBookingQuote();
      noteField.focus();
      return;
    }
    waiting.textContent = '';
    ask.hidden = noteUsed = true;
    const symptom = hint.kind === 'match' ? findSymptom(hint.symptomId) : null;
    const result = symptom ? getSymptomRecommendation(symptom.id) : null;
    const heading = el('#free-symptom-title');
    const detail = el('#free-symptom-detail');
    if (symptom && result) {
      noteChoice = {id:symptom.id,symptom:symptom.label,service:result.serviceTitle,
        serviceCode:exactSymptomServiceCode(symptom),
        price:formatPriceContext(result.price ? 'от '+formatRubles(result.price):undefined,result.priceNote)};
      heading.textContent = 'С чего начать: '+result.serviceTitle;
      detail.textContent = result.detail+' Это ориентир, не диагноз.';
      serviceLink.href = symptomHref(result.href,symptom);
      serviceLink.hidden = false;
    } else {
      noteChoice = {id:'unknown',symptom:'',service:'Консультация по автомобилю'};
      heading.textContent = 'По описанию пока не подобрать услугу';
      detail.textContent = 'Уточните у сотрудника, что стоит проверить. Расскажите, когда появился симптом и в каких условиях повторяется.';
    }
    refreshBookingQuote();
    noteResult.hidden = false;
    heading.focus();
  });

  send.onclick = async () => {
    if (!consent.checked || busy || send.disabled) return;
    busy = send.disabled = scenario.disabled = consent.disabled = visit.disabled = vehicle.disabled = true;
    if (!attempt) {
      const choice = bookingSelection();
      const context = buildBookingContext(choice,vehicle.value,visit.value);
      attempt = {
        client_request_id:newId(),kind:'booking',phone:stage?'+79990000001':'+70000000000',service:bookingPresentation(choice,vehicle.value).service.slice(0,120),
        ...(stage ? context : {comment:context.comment}),
        page:pagePath(), website:'',consent:{pd:true,text_version:'synthetic-demo'}
      };
    }
    const current = attempt;
    receipt.textContent = 'Проверяем запрос…';
    await new Promise(resolve => setTimeout(resolve,350));
    if (current !== attempt) return;
    let retry = 0;
    try {
      const reply = transport ? await transport.lead(current) : requests.lead(current, scenario.value as Scenario);
      if (current !== attempt) return;
      const saved = savedLead(reply);
      if (saved) {
        el('#request-form').hidden = true;
        receivedLead = true;
        mockLeadUrl = !stage && 'messenger' in saved ? saved.messenger?.telegram_url ?? null : null;
        receipt.textContent = bookingReceipt(stage,saved.status,saved.lead_no!);
        channels();
        if (panel.open && !chatting) receipt.focus();
      } else if (reply.status === 422) {
        receipt.textContent = stage ? 'Стенд не принял тестовые данные. Запрос не подтверждён.'
          : 'Номер не прошёл проверку. Выберите обычный сценарий и повторите.';
      } else if (reply.status === 429 && !reply.body.ok) {
        retry = reply.body.retry_after ?? 5;
        receipt.textContent = 'Слишком много попыток. Повторите через '+retry+' с.';
      } else {
        receipt.textContent = reply.status === 502 ? 'Сервис недоступен. Приём не подтверждён.' : 'Нет номера запроса. Приём не подтверждён.';
      }
    } catch {
      if (current !== attempt) return;
      receipt.textContent = 'Ответ не пришёл. Повторите запрос, чтобы проверить его статус.';
    }
    busy = scenario.disabled = consent.disabled = false;
    send.textContent = 'Повторить запрос';
    send.disabled = retry > 0 || ['422','empty'].includes(scenario.value);
    consent.disabled = send.disabled;
    if (retry) cooldown = window.setTimeout(() => {
      send.disabled = consent.disabled = false;
      receipt.textContent = 'Теперь можно повторить запрос.';
    },retry*1000);
  };
  ask.onclick = async () => {
    if (ask.disabled || ask.hidden || transferring || chatSending) return;
    if (noteForm) noteForm.hidden = true;
    if (noteField) noteField.value = '';
    const message = chat ? 'Позовите администратора' : question();
    pendingMessage ??= {message:message.slice(0,1000),client_message_id:newId(),consent_version:'synthetic-demo',page:pagePath(),
      ...(chat ? { chat_token: chat.chat_token } : {})};
    const current = pendingMessage;
    chatSending = ask.disabled = true;
    clearTimeout(timer);
    pollRequest?.abort();
    try {
      const result = transport ? await transport.chat(current) : mock.chat(current);
      if (current !== pendingMessage) return;
      if (!result.body.ok || loss.checked) {
        loss.checked = false;
        waiting.textContent = 'Ответ не получен. Повторите отправку без дубликата.';
        ask.textContent = 'Повторить отправку';
        if (!result.body.ok && result.status===429) {
          const wait = result.body.retry_after ?? 5;
          waiting.textContent = 'Стенд ограничил частоту сообщений. Повторите через '+wait+' с.';
          chatCooldown=window.setTimeout(()=>{ask.disabled=false;},wait*1000);
        } else ask.disabled = false;
        return;
      }
      pendingMessage = undefined;
      bubble('user',current.message);
      waiting.textContent = chat ? 'Ожидаем ответ сотрудника…' : (stage ? 'Ожидаем ответ стенда…' : 'Готовим пример ответа…');
      update(result.body);
    } catch {
      if (current !== pendingMessage) return;
      ask.disabled = false;
      waiting.textContent = 'Ответ не получен. Повторите отправку без дубликата.';
      ask.textContent = 'Повторить отправку';
    } finally {
      if (current===pendingMessage || !pendingMessage) {
        chatSending=false;
        schedule();
      }
    }
  };
  telegram.onclick = async () => {
    if (transport) {
      if (!chat?.ask_channel || chat.linked || !chatting || !testBotConfigured || transferring
          || (chat.handoff_stage !== 'none' && (chat.handoff_stage !== 'issued' || !!outbound))) return;
      await handoff();
      return;
    }
    if (!chatting) {
      if (!mockLeadUrl || !canContinue(mockLeadUrl,'lead')) return;
      const preview = requests.bookingPreview(mockLeadUrl);
      if (!preview) return;
      continuation.textContent = ['Пример в Telegram · '+preview.lead_no,preview.service,preview.comment,
        'Это не запись. В бота ничего не отправлено.'].filter(Boolean).join('\n');
      continuation.focus();
      return;
    }
    const url = chat?.continue.telegram_url;
    if (!chat || !chat.ask_channel || chat.linked || !url || !canContinue(url,'chat',chat.chat_token)) return;
    const reply = mock.chat({chat_token:chat.chat_token,channel_choice:'telegram'});
    if (reply.body.ok && reply.body.channel_choice === 'telegram') {
      update(reply.body);
      continuation.textContent = 'Ожидаем тестовое подтверждение бота…';
      if (mock.simulateClaim(url)) {
        linkedUrl = url;
        telegram.disabled = true;
        el('#back-request').focus();
        schedule();
      }
    }
  };

  async function handoff(code?:string) {
    if (!transport || !chat || chat.linked || !chatting || transferring || chatSending) return;
    const snapshot = chatGeneration;
    transferring = true;
    clearTimeout(timer);
    pollRequest?.abort();
    channels();
    try {
      const res = await transport.handoff(chat.chat_token,code);
      if (snapshot!==chatGeneration) return;
      if (!res.body.ok) {
        continuation.textContent = code===undefined
          ? 'Ссылка пока недоступна. Попробуйте ещё раз через несколько секунд.'
          : 'Стенд не подтвердил переход. Проверьте полученный код.';
        return;
      }
      if (code===undefined) {
        outbound = stageTelegram(res.body.continue.telegram_url,testBot,'handoff') ?? '';
        if (!outbound || res.body.handoff_stage!=='issued') {
          outbound='';
          continuation.textContent = 'Ссылка на тестового бота не подтверждена. Внешний переход отключён.';
          return;
        }
      }
      update(res.body);
      if (code===undefined && chatting) {
        continuation.textContent = 'Откройте тестового бота и нажмите «Старт», чтобы получить код.';
        if (panel.open && !external.hidden) external.focus();
      } else if (!res.body.linked) {
        continuation.textContent = 'Переход пока не подтверждён.';
      } else if (chatting && panel.open) waiting.focus();
    } catch {
      if (snapshot===chatGeneration) continuation.textContent = 'Нет связи со стендом. Переход не подтверждён.';
    } finally {
      if (snapshot===chatGeneration) {
        transferring=false;
        channels();
        schedule();
      }
    }
  }
  handoffForm.onsubmit = (e) => {
    e.preventDefault();
    const code = handoffCode.value;
    handoffCode.value = '';
    if (chat?.handoff_stage==='pending' && /^[0-9]{6}$/.test(code)) void handoff(code);
  };

  return (next:Selection,openChat:boolean) => {
    if (next.id !== selected?.id || next.service !== selected?.service || next.symptom !== selected?.symptom) {
      selected = next;
      scenario.value = 'ok';
      visit.value = vehicle.value = '';
      resetRequest();
      resetChat();
    }
    selected = next;
    refreshBookingQuote();
    showChat(openChat);
    panel.showModal();
    el('.demo-body').scrollTop = 0;
    schedule();
  };
}
