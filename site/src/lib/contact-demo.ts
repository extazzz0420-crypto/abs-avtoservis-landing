import { canContinue, createMock, newId, savedLead, type Chat, type Lead, type Scenario, type Send } from './mock-api.ts';

type Selection = { id: string; symptom: string; service: string };
export function initDemo(trigger: HTMLButtonElement, selection: () => Selection) {
  const panel = document.querySelector<HTMLDialogElement>('#contact-demo')!;
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const consent = el<HTMLInputElement>('#consent');
  const scenario = el<HTMLSelectElement>('#scenario');
  const send = el<HTMLButtonElement>('#send-lead');
  const ask = el<HTMLButtonElement>('#ask');
  const telegram = el<HTMLButtonElement>('#telegram');
  const receipt = el('#receipt');
  const waiting = el('#waiting');
  const log = el('#conversation');
  const continuation = el('#continuation');
  const requests = createMock();
  let mock = createMock();
  let selected: Selection;
  let attempt: Lead | undefined;
  let leadUrl: string | null = null;
  let chat: Chat | undefined;
  let pendingMessage: Send | undefined;
  let after = 0;
  let timer: number | undefined;
  let cooldown: number | undefined;
  let chatting = false;
  let busy = false;

  function channels() {
    const chatUrl = chat?.continue.telegram_url;
    telegram.hidden = chatting ? !chat?.ask_channel || chat.linked || !canContinue(chatUrl,'chat',chat?.chat_token) : !canContinue(leadUrl,'lead');
    telegram.disabled = chatting && chat?.channel_choice === 'telegram';
    telegram.textContent = chatting ? 'Telegram · Продолжить чат' : 'Telegram · По запросу';
  }

  function resetRequest() {
    clearTimeout(cooldown);
    attempt = undefined;
    receipt.textContent = continuation.textContent = '';
    send.textContent = 'Отправить тестовый запрос';
    consent.disabled = false;
    consent.checked = false;
    send.disabled = true;
    el('#request-form').hidden = false;
    leadUrl = null;
    channels();
  }

  function update(data: Chat) {
    chat = data;
    for (const msg of data.messages) {
      if (msg.id <= after) continue;
      const line = document.createElement('p');
      line.textContent = msg.text;
      log.append(line);
      after = msg.id;
      waiting.textContent = data.operator ? 'На связи сотрудник · демонстрация' : '';
      ask.textContent = 'Позвать администратора';
      ask.disabled = false;
    }
    after = Math.max(after,data.last_id ?? 0);
    ask.hidden = data.operator || data.linked || data.channel_choice === 'telegram';
    if (data.linked) {
      continuation.textContent = '';
      waiting.textContent = 'Тестовая привязка подтверждена. История сохранена, ответ сотрудника поступил бы в Telegram.';
    }
    channels();
  }

  function schedule() {
    clearTimeout(timer);
    if (!chat || chat.linked || !panel.open || !chatting || document.visibilityState !== 'visible') return;
    timer = window.setTimeout(() => {
      if (!chat || !panel.open || !chatting || document.hidden) return;
      const reply = mock.updates({chat_token:chat.chat_token,after});
      if (reply.body.ok) update(reply.body);
      else if (reply.status === 404) {
        resetChat();
        waiting.textContent = 'Диалог уже закрыт. Можно начать новый.';
      }
      schedule();
    },5000);
  }

  function resetChat() {
    mock = createMock();
    clearTimeout(timer);
    chat = undefined;
    pendingMessage = undefined;
    el<HTMLInputElement>('#chat-loss').checked = false;
    el('#loss-option').hidden = false;
    after = 0;
    log.replaceChildren();
    waiting.textContent = '';
    ask.textContent = 'Спросить об услуге';
    ask.disabled = ask.hidden = false;
    channels();
  }
  function showChat(open: boolean) {
    chatting = open;
    el('#chat-view').hidden = !open;
    el('#request-view').hidden = open;
    continuation.textContent = '';
    channels();
    schedule();
  }

  trigger.hidden = false;
  trigger.onclick = () => {
    const next = selection();
    if (next.id !== selected?.id) {
      selected = next;
      el('.selected-work').textContent = selected.symptom+' → '+selected.service;
      scenario.value = 'ok';
      resetRequest();
      resetChat();
      showChat(false);
    }
    panel.showModal();
    schedule();
  };
  panel.addEventListener('close',schedule);
  document.addEventListener('visibilitychange',schedule);
  el('#open-chat').onclick = () => { showChat(true); (ask.hidden || ask.disabled ? el('#back-request') : ask).focus(); };
  el('#back-request').onclick = () => { showChat(false); el('#open-chat').focus(); };
  consent.onchange = () => { send.disabled = !consent.checked || busy; };
  scenario.onchange = resetRequest;
  send.onclick = async () => {
    if (!consent.checked || busy) return;
    busy = send.disabled = scenario.disabled = consent.disabled = true;
    attempt ??= {
      client_request_id:newId(),kind:'booking',phone:'+70000000000',service:selected.service,
      comment:selected.symptom,website:'',consent:{pd:true,text_version:'synthetic-demo'}
    };
    const current = attempt;
    receipt.textContent = 'Проверяем приём запроса…';
    await new Promise(resolve => setTimeout(resolve,350));
    if (current !== attempt) {
      busy = scenario.disabled = consent.disabled = false;
      send.disabled = !consent.checked;
      return;
    }
    let retry = 0;
    try {
      const reply = requests.lead(current, scenario.value as Scenario);
      const saved = savedLead(reply);
      if (saved) {
        el('#request-form').hidden = true;
        leadUrl = saved.messenger?.telegram_url ?? null;
        receipt.textContent = saved.status === 'duplicate'
          ? 'Тестовый запрос '+saved.lead_no+' уже получен. Повторный запрос не создан.'
          : 'Тестовый запрос '+saved.lead_no+' получен.';
        channels();
        receipt.focus();
      } else if (reply.status === 422) {
        receipt.textContent = 'Тестовый телефон не прошёл проверку. Выберите обычный сценарий и повторите.';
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
    const message = chat ? 'Позовите администратора' : selected.symptom+'. Подойдёт услуга «'+selected.service+'»?';
    pendingMessage ??= { message,client_message_id:newId(),consent_version:'synthetic-demo',
      ...(chat ? { chat_token: chat.chat_token } : {}) };
    const response = mock.chat(pendingMessage);
    el('#loss-option').hidden = true;
    const loss = el<HTMLInputElement>('#chat-loss');
    if (!response.body.ok || loss.checked) {
      loss.checked = false;
      waiting.textContent = 'Ответ не получен. Повторите отправку с тем же номером сообщения.';
      ask.textContent = 'Повторить отправку';
      return;
    }
    pendingMessage = undefined;
    const line = document.createElement('p');
    line.textContent = 'Вы — '+message;
    log.append(line);
    waiting.textContent = chat ? 'Ожидаем подключения сотрудника…' : 'Ожидаем ответ…';
    ask.disabled = true;
    update(response.body);
    schedule();
  };
  telegram.onclick = () => {
    if (!chatting) {
      if (canContinue(leadUrl,'lead')) continuation.textContent = 'Ссылка для сохранённого запроса проверена. В тестовом режиме Telegram не открывается.';
      return;
    }
    const url = chat?.continue.telegram_url;
    if (!chat || !chat.ask_channel || chat.linked || !url || !canContinue(url,'chat',chat.chat_token)) return;
    const reply = mock.chat({chat_token:chat.chat_token,channel_choice:'telegram'});
    if (reply.body.ok && reply.body.channel_choice === 'telegram') {
      update(reply.body);
      continuation.textContent = 'Telegram выбран. Ожидаем тестовое подтверждение бота без перехода во внешний сервис.';
      if (mock.simulateClaim(url)) {
        telegram.disabled = true;
        schedule();
      }
    }
  };
}
