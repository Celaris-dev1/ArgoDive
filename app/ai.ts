/** Choosing whose AI thinks: with a code, with a key, or on this computer. Used in the introduction and in the settings. */
import type { AiBridge, AiNow, Service } from './state.ts';

type Offer = Service & { models: string[] };
type Way = 'argo' | 'own' | 'local';

/** `deepseek-ai/DeepSeek-V4.1-Flash-1017` as people say it. */
const short = (model: string) => model.split('/').at(-1) ?? model;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** `chosen` hears whether there is an AI that works. */
export function mountAi(host: HTMLElement, bridge: AiBridge, now: AiNow, chosen: (works: boolean) => void = () => {}) {
  host.classList.add('ai');
  host.innerHTML = `
    <div class="way" data-way="argo">
      <label><input type="radio" name="way" value="argo"><span><b>Argo</b><small>Ready to use, with an invite code</small></span></label>
      <form class="more">
        <div class="pair"><input class="field" id="code" autocomplete="off" spellcheck="false" placeholder="DIVE-XXXX-XXXX-XXXX" aria-label="Invite code"><button class="soft" type="submit">Use it</button></div>
        <p class="wrong" role="alert"></p><button class="link code" type="button">I need a code</button>
      </form>
    </div>
    <div class="way" data-way="own">
      <label><input type="radio" name="way" value="own"><span><b>My own key</b><small>OpenAI, Google, OpenRouter, River and others</small></span></label>
      <form class="more">
        <input class="field key" type="password" autocomplete="off" spellcheck="false" placeholder="Paste your key" aria-label="Key">
        <div class="pair where" hidden><input class="field address" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1" aria-label="Address of the service"><button class="soft" type="submit">Look</button></div>
        <select class="model" aria-label="Model" hidden></select>
        <p class="wrong" role="alert"></p>
      </form>
    </div>
    <div class="way" data-way="local" hidden>
      <label><input type="radio" name="way" value="local"><span><b>On this computer</b><small></small></span></label>
      <form class="more"><select class="model" aria-label="Model"></select><p class="wrong" role="alert"></p></form>
    </div>`;
  const way = (name: Way) => host.querySelector(`[data-way=${name}]`) as HTMLElement;
  const at = <T extends HTMLElement>(name: Way, selector: string) => way(name).querySelector(selector) as T;
  const tell = (name: Way, words: string, good = false) => {
    const line = at(name, '.wrong');
    line.textContent = words;
    line.classList.toggle('good', good);
  };
  const open = (name: Way) => {
    for (const each of host.querySelectorAll<HTMLElement>('.way')) each.classList.toggle('on', each.dataset.way === name);
    at<HTMLInputElement>(name, '[type=radio]').checked = true;
  };
  /** Answers that come back after something else was picked are left alone. */
  let turn = 0;

  // With a code
  const code = at<HTMLInputElement>('argo', '#code');
  async function letIn(typed: string) {
    const mine = ++turn;
    tell('argo', 'Checking', true);
    const answer = await bridge.letIn(typed);
    if (mine !== turn) return;
    if (answer === 'good') {
      now.invited = true;
      way('argo').classList.add('in');
    }
    tell('argo', { good: 'Ready.', bad: "That code didn't work.", offline: "Argo can't be reached. Check your internet." }[answer], answer === 'good');
    chosen(answer === 'good');
  }
  at('argo', 'form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (code.value.trim()) void letIn(code.value);
    else code.focus();
  });
  at('argo', '.code').addEventListener('click', () => bridge.getCode());

  // With a key, or on this computer: the same question to a different place
  const offers: Partial<Record<Way, Offer>> = {};
  const key = at<HTMLInputElement>('own', '.key');
  async function use(name: 'own' | 'local', model: string) {
    const offer = offers[name];
    if (!offer) return;
    const mine = ++turn;
    tell(name, `Trying ${short(model)}`, true);
    const answer = await bridge.use({ name: offer.name, baseUrl: offer.baseUrl }, name === 'own' ? key.value : '', model);
    if (mine !== turn) return;
    if ('wrong' in answer) tell(name, answer.wrong);
    else tell(name, `Ready. ${offer.name} answers in ${seconds(answer.ms)}.`, true);
    chosen(!('wrong' in answer));
  }
  function list(name: 'own' | 'local', offer: Offer, picked = offer.models[0]) {
    offers[name] = offer;
    const models = at<HTMLSelectElement>(name, '.model');
    models.replaceChildren(...offer.models.map((model) => new Option(short(model), model)));
    if (picked) models.value = picked;
    models.hidden = false;
  }
  for (const name of ['own', 'local'] as const) {
    at<HTMLSelectElement>(name, '.model').addEventListener('change', (event) => void use(name, (event.target as HTMLSelectElement).value));
  }
  const [where, address] = [at('own', '.where'), at<HTMLInputElement>('own', '.address')];
  async function find() {
    const mine = ++turn;
    tell('own', 'Looking', true);
    const answer = await bridge.find(key.value, where.hidden ? '' : address.value);
    if (mine !== turn) return;
    if ('needs' in answer) {
      where.hidden = false;
      address.focus();
      return tell('own', 'Which service is this key for? Its address is in its documentation.', true);
    }
    if ('wrong' in answer) return tell('own', answer.wrong);
    list('own', answer);
    void use('own', answer.models[0] as string);
  }
  let typing: ReturnType<typeof setTimeout> | undefined;
  key.addEventListener('input', () => {
    clearTimeout(typing);
    where.hidden = true;
    if (key.value.trim().length > 7) typing = setTimeout(() => void find(), 400);
  });
  at('own', 'form').addEventListener('submit', (event) => {
    event.preventDefault();
    clearTimeout(typing);
    void find();
  });

  for (const radio of host.querySelectorAll<HTMLInputElement>('[type=radio]')) {
    radio.addEventListener('change', () => {
      const name = radio.value as Way;
      open(name);
      const offer = offers[name];
      if (name === 'argo' && now.invited) void letIn('');
      else if (name !== 'argo' && offer) void use(name, at<HTMLSelectElement>(name, '.model').value);
      else (name === 'argo' ? code : key).focus();
    });
  }

  // How things are now
  if (now.invited) way('argo').classList.add('in');
  const { ai } = now;
  if (ai.from === 'argo') {
    open('argo');
    tell('argo', 'Ready.', true);
  }
  const here = bridge.local().then((found) => {
    const offer = found.find(({ baseUrl }) => ai.from === 'own' && baseUrl === ai.baseUrl) ?? found[0];
    if (!offer) return;
    way('local').hidden = false;
    at('local', 'small').textContent = `${offer.name}. Nothing leaves this computer`;
    list('local', offer);
    return offer;
  });
  if (ai.from === 'own') {
    void here.then((offer) => {
      const name = offer?.baseUrl === ai.baseUrl ? 'local' : 'own';
      open(name);
      list(name, { ...ai, models: [...new Set([ai.model, ...(offers[name]?.models ?? [])])] }, ai.model);
      tell(name, name === 'local' ? 'Ready.' : `Ready, with ${ai.name}.`, true);
      if (name === 'local') return;
      key.placeholder = 'Paste another key';
      // The rest of its models, for the list.
      void bridge.find('', ai.baseUrl).then((answer) => 'models' in answer && list('own', { ...answer, name: ai.name }, ai.model));
    });
  }
  chosen(ai.from !== 'none');
}
