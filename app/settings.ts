/** The settings window: five short pages, and eyes that show whether the chosen microphone hears you. */
import qrcode from 'qrcode-generator';
import { mountAi } from './ai.ts';
import { createEyes } from './eyes.ts';
import { startMic } from './mic.ts';
import type { Mic } from './mic.ts';
import { keyNames } from './state.ts';
import type { Care, PhoneNow, SettingsBridge } from './state.ts';

const MODIFIERS: Record<string, string> = { Control: 'Control', Shift: 'Shift', Alt: 'Alt', Meta: 'Super' };
const PAGES = ['AI', 'Voice', 'Safety', 'Phone', 'General'] as const;
const CARES: [Care, string, string][] = [
  ['risky', 'Anything risky', 'Sending, paying, deleting, installing'],
  ['all', 'Every step', ''],
  ['none', 'Nothing', 'Dive also sends, pays and deletes without asking'],
  ['show', 'Only show me how', 'Dive points, and you do the clicking'],
];
/** Where the newest app for Android can be had. */
const APP = 'https://github.com/Celaris-dev1/ArgoDive/releases';
const toggle = (id: string, label: string, small = '') =>
  `<div class="row"><label for="${id}">${label}<small>${small}</small></label><input id="${id}" type="checkbox" role="switch"></div>`;

export async function mountSettings(host: HTMLElement, bridge: SettingsBridge, mac: boolean, openMic: typeof startMic = startMic) {
  const now = await bridge.load();
  host.innerHTML = `
    <main class="page settings">
      <nav><div class="face"></div>${PAGES.map((name) => `<button type="button">${name}</button>`).join('')}</nav>
      <section aria-label="AI"><h1>AI</h1><div class="choose"></div>
        <label class="over" for="s-notes">Always keep in mind</label><textarea id="s-notes" placeholder="I use Firefox. Sign letters as Ada."></textarea></section>
      <section aria-label="Voice"><h1>Voice</h1>
        <div class="row"><label for="s-mic">Microphone</label><select id="s-mic"><option value="">Automatic</option></select></div>
        ${toggle('s-send', 'Send when I stop talking')}
        ${toggle('s-stay', 'Keep listening while Dive works', 'For “stop” and corrections, without the keys')}
        ${toggle('s-speak', 'Read answers out loud')}
        ${toggle('s-voice', 'Better with accents and other languages', '490 MB')}</section>
      <section aria-label="Safety"><h1>Safety</h1>
        <fieldset><legend>Ask me before</legend>${CARES.map(([value, label, small]) => `<label><input type="radio" name="care" value="${value}"><span>${label}<small>${small}</small></span></label>`).join('')}</fieldset>
        <label class="over" for="s-hidden">Apps Dive never looks at</label><textarea id="s-hidden" spellcheck="false"></textarea></section>
      <section aria-label="Phone"><h1>Phone</h1>
        ${toggle('s-phone', 'Use Dive from your Android phone', 'On the same Wi-Fi as this computer')}
        <figure class="code"><div></div><figcaption></figcaption></figure>
        <button class="soft app" type="button">I need the app</button>
        <button class="soft forget" type="button">Disconnect my phone</button></section>
      <section aria-label="General"><h1>General</h1>
        <div class="row"><span id="s-key">Call Dive with</span><button class="record" type="button" aria-labelledby="s-key"></button></div>
        <p class="taken" role="alert"></p>
        ${toggle('s-learn', 'Do repeated tasks from memory', 'Turning this off forgets them')}
        ${toggle('s-login', 'Start with the computer')}</section>
    </main>`;
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector(selector) as T;
  const eyes = createEyes($('.face'));
  const [record, taken, choose] = [$<HTMLButtonElement>('.record'), $('.taken'), $<HTMLSelectElement>('#s-mic')];

  let mic: Mic | null = null;
  let page = '';
  const quiet = () => {
    mic?.stop();
    mic = null;
  };
  async function hear() {
    quiet();
    try {
      const opened = await openMic(() => {}, eyes.voice, choose.value);
      if (page !== 'Voice') return opened.stop();
      mic = opened;
      eyes.mood('listening');
    } catch {
      eyes.mood('failed');
    }
  }
  /** The microphone is only on while its page is open. */
  async function go(to: (typeof PAGES)[number]) {
    page = to;
    for (const button of host.querySelectorAll('nav button')) button.ariaCurrent = button.textContent === to ? 'page' : null;
    for (const section of host.querySelectorAll<HTMLElement>('section')) section.hidden = section.ariaLabel !== to;
    if (to !== 'Voice') {
      quiet();
      return eyes.mood(to === 'Safety' ? 'asking' : 'ready');
    }
    await hear();
    if (choose.options.length > 1) return;
    // Names are only given out once the microphone may be used.
    for (const device of await navigator.mediaDevices.enumerateDevices()) {
      if (device.kind === 'audioinput' && device.deviceId !== 'default' && device.label) choose.add(new Option(device.label, device.deviceId));
    }
    choose.value = now.microphone;
    if (!choose.value) choose.value = '';
  }
  for (const [i, button] of [...host.querySelectorAll('nav button')].entries()) button.addEventListener('click', () => void go(PAGES[i] ?? 'AI'));
  choose.addEventListener('change', () => {
    now.microphone = choose.value;
    void bridge.save({ microphone: choose.value });
    void hear();
  });

  mountAi($('.choose'), bridge.ai, now);
  for (const [id, name] of [['#s-send', 'autoSend'], ['#s-stay', 'stay'], ['#s-speak', 'speak'], ['#s-learn', 'learn'], ['#s-login', 'atLogin']] as const) {
    const box = $<HTMLInputElement>(id);
    box.checked = now[name];
    box.addEventListener('change', () => void bridge.save({ [name]: box.checked }));
  }
  for (const [id, name] of [['#s-notes', 'notes'], ['#s-hidden', 'hidden']] as const) {
    const box = $<HTMLTextAreaElement>(id);
    box.value = now[name];
    let typing: ReturnType<typeof setTimeout> | undefined;
    box.addEventListener('input', () => {
      clearTimeout(typing);
      typing = setTimeout(() => void bridge.save({ [name]: box.value }), 300);
    });
  }
  for (const radio of host.querySelectorAll<HTMLInputElement>('[name=care]')) {
    radio.checked = radio.value === now.care;
    radio.addEventListener('change', () => void bridge.save({ care: radio.value as Care }));
  }

  const [voice, size] = [$<HTMLInputElement>('#s-voice'), $('[for=s-voice] small')];
  voice.checked = now.voice === 'large';
  bridge.onLoading((part) => {
    size.textContent = part === undefined ? '490 MB' : `Downloading, ${Math.round(part * 100)}%`;
  });
  voice.addEventListener('change', async () => {
    voice.disabled = true;
    if (!(await bridge.save({ voice: voice.checked ? 'large' : 'small' }))) voice.checked = !voice.checked;
    voice.disabled = false;
  });

  const showKeys = () => {
    record.innerHTML = keyNames(now.shortcut, mac)
      .map((key) => `<kbd>${key}</kbd>`)
      .join('');
  };
  showKeys();
  let recording = false;
  record.addEventListener('click', () => {
    recording = true;
    taken.textContent = '';
    record.textContent = 'Press the keys';
  });
  record.addEventListener('blur', () => {
    recording = false;
    showKeys();
  });
  record.addEventListener('keydown', (event) => {
    if (!recording) return;
    event.preventDefault();
    if (event.key === 'Escape') return record.blur();
    if (event.key in MODIFIERS) return;
    const held = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && (mac ? 'Command' : 'Super')].filter(Boolean);
    const key = event.code === 'Space' ? 'Space' : event.code.replace(/^(Key|Digit)/, '');
    if (held.length === 0 || !/^([A-Z0-9]|Space|F\d{1,2})$/.test(key)) return;
    const shortcut = [...held, key].join('+');
    void bridge.save({ shortcut }).then((free) => {
      if (free) now.shortcut = shortcut;
      else taken.textContent = 'Another app uses those keys. Pick others.';
      record.blur();
    });
  });
  const code = $('.code');
  let line: PhoneNow = { code: '', connected: false };
  let app = false;
  function showLine() {
    code.hidden = !line.code || (line.connected && !app);
    $('.code div').innerHTML = code.hidden ? '' : square(app ? APP : line.code);
    $('.code figcaption').textContent = app ? 'Scan this with your camera, then install the app.' : 'Scan this in the Dive app.';
    $('.app').textContent = app ? 'I have the app' : 'I need the app';
    $('.app').hidden = !line.code || (line.connected && !app);
    $('.forget').hidden = !line.connected;
  }
  const phone = $<HTMLInputElement>('#s-phone');
  phone.checked = now.phone;
  phone.addEventListener('change', () => void bridge.save({ phone: phone.checked }));
  $('.app').addEventListener('click', () => {
    app = !app;
    showLine();
  });
  $('.forget').addEventListener('click', bridge.forgetPhones);
  bridge.onPhone((next) => {
    line = next;
    if (line.connected) app = false;
    showLine();
  });
  line = await bridge.phone();
  showLine();
  await go('AI');
}

/** A code for a camera, as one drawing that stays sharp at any size. */
function square(text: string): string {
  const code = qrcode(0, 'L');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  let path = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  return `<svg viewBox="-2 -2 ${size + 4} ${size + 4}" role="img" aria-label="Code for your phone" shape-rendering="crispEdges"><path d="${path}"/></svg>`;
}
