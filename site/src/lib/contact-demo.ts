import { canContinue, createMock, newId, savedLead, type Chat, type Lead, type Scenario, type Send } from './mock-api.ts';

type Selection = { id:string; symptom:string; service:string; price?:string };
const dialogs = new WeakMap<HTMLDialogElement,ReturnType<typeof controller>>();

export function initDemo(trigger:HTMLButtonElement, selection:()=>Selection) {
  const panel = document.querySelector<HTMLDialogElement>('#contact-demo');
  if (!trigger || !panel) return;
  if (!dialogs.has(panel)) dialogs.set(panel,controller(panel));
  trigger.hidden = false;
  trigger.onclick = () => dialogs.get(panel)!(selection(),trigger.dataset.mode === 'chat');
}

function controller(panel:HTMLDialogElement) {
  const el = <T extends HTMLElement = HTMLElement>(selector:string) => panel.querySelector<T>(selector)!;
  const consent = el<HTMLInputElement>('#consent');
  const scenario = el<HTMLSelectElement>('#scenario');
  const visit = el<HTMLSelectElement>('#visit-time');
  const send = el<HTMLButtonElement>('#send-lead');
  const ask = el<HTMLButtonElement>('#ask');
  const telegram = el<HTMLButtonElement>('#telegram');
  const receipt = el('#receipt');
  const waiting = el('#waiting');
  const log = el('#conversation');
  const continuation = el('#continuation');
  const loss = el<HTMLInputElement>('#chat-loss');
  const requests = createMock();
  const qa = new URLSearchParams(location.search).get('qa') === '1';
  const names = { user:'Вы',bot:'AI-помощник · пример',staff:'Администратор · пример' };
  let mock = createMock();
  let selected: Selection;
  let attempt: Lead | undefined;
  let leadUrl: string | null = null;
  let linkedUrl: string | undefined;
  let chat: Chat | undefined;
  let pendingMessage: Send | undefined;
  let after = 0;
  let timer: number | undefined;
  let cooldown: number | undefined;
  let chatting = false;
  let busy = false;

  function channels() {
    const chatUrl = chat?.continue.telegram_url;
    telegram.hidden = chatting ? !chat?.ask_channel || chat.linked || !canContinue(chatUrl,'chat',chat.chat_token) : !canContinue(leadUrl,'lead');
    telegram.disabled = chatting && chat?.channel_choice === 'telegram';
    telegram.textContent = chatting ? 'Продолжить в Telegram · демо' : 'Показать запрос в Telegram · демо';
    el('.demo-tests').hidden = !qa || (chatting ? !!chat : !!leadUrl);
    el('#loss-option').hidden = !chatting;
    scenario.hidden = chatting;
  }
  function resetRequest() {
    clearTimeout(cooldown);
    attempt = undefined;
    busy = scenario.disabled = visit.disabled = consent.disabled = consent.checked = false;
    receipt.textContent = continuation.textContent = '';
    send.textContent = 'Отправить тестовый запрос';
    send.disabled = true;
    el('#request-form').hidden = false;
    leadUrl = null;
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
  function update(data:Chat) {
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
    ask.hidden = data.operator || data.linked || data.channel_choice === 'telegram';
    if (data.linked) renderTransfer();
    channels();
  }
  function schedule() {
    clearTimeout(timer);
    if (!chat || chat.linked || !panel.open || !chatting || document.hidden) return;
    // The local fixture has no external updates; poll only while waiting for a reply.
    if (!ask.disabled && !linkedUrl) return;
    timer = window.setTimeout(() => {
      if (!chat || !panel.open || !chatting || document.hidden) return;
      const reply = mock.updates({chat_token:chat.chat_token,after});
      if (reply.body.ok) update(reply.body);
      else if (reply.status === 404) {
        resetChat();
        waiting.textContent = 'Диалог закрыт. Можно начать новый.';
      }
      schedule();
    },650);
  }
  function resetChat() {
    mock = createMock(selected?.id);
    clearTimeout(timer);
    chat = linkedUrl = pendingMessage = undefined;
    loss.checked = false;
    after = 0;
    log.replaceChildren();
    waiting.textContent = '';
    ask.textContent = 'Спросить об услуге';
    ask.disabled = ask.hidden = false;
    channels();
  }
  function showChat(open:boolean) {
    chatting = open;
    el('#chat-view').hidden = !open;
    el('#request-view').hidden = open;
    el('#demo-heading').textContent = open ? 'Консультация' : 'Запрос на запись';
    continuation.textContent = '';
    if (open && chat?.linked) renderTransfer();
    if (open && !chat && !pendingMessage) {
      waiting.textContent = 'Пример вопроса: «'+question()+'»';
    }
    el('#back-request').textContent = leadUrl ? 'Вернуться к запросу' : 'Перейти к записи';
    el('#open-chat').textContent = chat ? 'Вернуться в чат' : (leadUrl ? 'Задать вопрос' : 'Сначала задать вопрос');
    channels();
    schedule();
  }
  function question() {
    if (location.pathname.startsWith('/services/')) {
      return 'Что нужно уточнить перед визитом? '+[selected.symptom,selected.service].filter(Boolean).join(' · ');
    }
    return selected.symptom && selected.symptom !== selected.service
      ? selected.symptom+'. Подойдёт услуга «'+selected.service+'»?'
      : 'Как подготовиться к визиту на услугу «'+selected.service+'»?';
  }
  panel.addEventListener('close',schedule);
  document.addEventListener('visibilitychange',schedule);
  el('#open-chat').onclick = () => { showChat(true); (ask.hidden || ask.disabled ? el('#back-request') : ask).focus(); };
  el('#back-request').onclick = () => { showChat(false); (leadUrl ? receipt : visit).focus(); };
  consent.onchange = () => { send.disabled = !consent.checked || busy; };
  scenario.onchange = resetRequest;
  send.onclick = async () => {
    if (!consent.checked || busy || send.disabled) return;
    busy = send.disabled = scenario.disabled = consent.disabled = visit.disabled = true;
    attempt ??= {
      client_request_id:newId(),kind:'booking',phone:'+70000000000',service:selected.service,
      comment:[selected.symptom,visit.value && 'Время: '+visit.value].filter(Boolean).join('. '),
      website:'',consent:{pd:true,text_version:'synthetic-demo'}
    };
    const current = attempt;
    receipt.textContent = 'Проверяем запрос…';
    await new Promise(resolve => setTimeout(resolve,350));
    if (current !== attempt) return;
    let retry = 0;
    try {
      const reply = requests.lead(current, scenario.value as Scenario);
      const saved = savedLead(reply);
      if (saved) {
        el('#request-form').hidden = true;
        leadUrl = saved.messenger?.telegram_url ?? null;
        receipt.textContent = saved.status === 'duplicate'
          ? 'Тестовый запрос '+saved.lead_no+' уже создан. Дубликата нет.'
          : 'Тестовый запрос '+saved.lead_no+' создан только в этом окне.';
        channels();
        if (panel.open && !chatting) receipt.focus();
      } else if (reply.status === 422) {
        receipt.textContent = 'Номер не прошёл проверку. Выберите обычный сценарий и повторите.';
      } else if (reply.status === 429 && !reply.body.ok) {
        retry = reply.body.retry_after ?? 5;
        receipt.textContent = 'Слишком много попыток. Повторите через '+retry+' с.';
      } else {
        receipt.textContent = reply.status === 502 ? 'Сервис недоступен. Приём не подтверждён.' : 'Нет номера запроса. Приём не подтверждён.';
      }
    } catch {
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
  ask.onclick = () => {
    if (ask.disabled || ask.hidden) return;
    const message = chat ? 'Позовите администратора' : question();
    pendingMessage ??= {message,client_message_id:newId(),consent_version:'synthetic-demo',
      ...(chat ? { chat_token: chat.chat_token } : {})};
    const response = mock.chat(pendingMessage);
    if (!response.body.ok || loss.checked) {
      loss.checked = false;
      waiting.textContent = 'Ответ не получен. Повторите отправку без дубликата.';
      ask.textContent = 'Повторить отправку';
      return;
    }
    pendingMessage = undefined;
    bubble('user',message);
    waiting.textContent = chat ? 'Подключаем администратора…' : 'Готовим пример ответа…';
    ask.disabled = true;
    update(response.body);
    schedule();
  };
  telegram.onclick = () => {
    if (!chatting) {
      if (!leadUrl || !canContinue(leadUrl,'lead')) return;
      const preview = requests.bookingPreview(leadUrl);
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

  return (next:Selection,openChat:boolean) => {
    if (next.id !== selected?.id || next.service !== selected?.service || next.symptom !== selected?.symptom) {
      selected = next;
      scenario.value = 'ok';
      visit.value = '';
      resetRequest();
      resetChat();
    }
    selected = next;
    el('#chosen-symptom').textContent = next.symptom !== next.service ? next.symptom : '';
    el('#chosen-service').textContent = next.service;
    el('#chosen-price').textContent = next.price ? 'Ориентир: '+next.price : '';
    showChat(openChat);
    panel.showModal();
    panel.scrollTop = 0;
    schedule();
  };
}
