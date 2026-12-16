type Context = { id:string; symptom:string; service:string; price?:string; serviceCode?:string };
type TriggerState = 'idle' | 'loading' | 'ready' | 'blocked';

// Mount the legacy booking controller only when a visitor asks to open it.
export function deferContact(trigger: HTMLButtonElement | null, readContext: () => Context) {
  if (!trigger) return;
  let state: TriggerState = 'idle';
  const open = async (event: MouseEvent) => {
    if (state !== 'idle') return;
    state = 'loading';
    trigger.setAttribute('aria-busy','true');
    try {
      const loaded = await import('./contact-demo.ts');
      loaded.initDemo(trigger,readContext);
      const handler=trigger.onclick;
      if (!handler || handler===open) {
        state = 'blocked';
        trigger.disabled = true;
        trigger.textContent = 'Онлайн-заявка недоступна на этом стенде';
        return;
      }
      state='ready';
      trigger.removeAttribute('title');
      handler.call(trigger,event);
    } catch {
      state='idle';
      trigger.title = 'Не открылось. Попробовать ещё раз';
    } finally {
      trigger.removeAttribute('aria-busy');
    }
  };
  trigger.onclick = open;
}
