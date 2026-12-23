/** The settings window: five choices, and a face that shows whether the chosen microphone hears you. */
import { createEyes } from './eyes.ts';
import { startMic } from './mic.ts';
import type { Mic } from './mic.ts';
import { keyNames } from './state.ts';
import type { SettingsBridge } from './state.ts';

const MODIFIERS: Record<string, string> = { Control: 'Control', Shift: 'Shift', Alt: 'Alt', Meta: 'Super' };

export async function mountSettings(host: HTMLElement, bridge: SettingsBridge, mac: boolean, openMic: typeof startMic = startMic) {
  const now = await bridge.load();
  host.innerHTML = `
    <main class="settings">
      <div class="shell"><div class="face"></div></div>
      <div class="row"><span id="s-key">Call Dive with</span><button class="record" type="button" aria-labelledby="s-key"></button></div>
      <p class="taken" role="alert"></p>
      <div class="row"><label for="s-mic">Microphone</label><select id="s-mic"><option value="">Automatic</option></select></div>
      <div class="row"><label for="s-voice">Better hearing <small>490 MB</small></label><input id="s-voice" type="checkbox" role="switch"></div>
      <div class="row"><label for="s-send">Send when I stop talking</label><input id="s-send" type="checkbox" role="switch"></div>
      <div class="row"><label for="s-login">Start with the computer</label><input id="s-login" type="checkbox" role="switch"></div>
    </main>`;
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector(selector) as T;
  const eyes = createEyes($('.face'));
  const [record, taken, choose] = [$<HTMLButtonElement>('.record'), $('.taken'), $<HTMLSelectElement>('#s-mic')];
  const [send, login] = [$<HTMLInputElement>('#s-send'), $<HTMLInputElement>('#s-login')];

  const showKeys = () => {
    record.innerHTML = keyNames(now.shortcut, mac)
      .map((key) => `<kbd>${key}</kbd>`)
      .join('');
  };
  showKeys();
  send.checked = now.autoSend;
  login.checked = now.atLogin;
  send.addEventListener('change', () => void bridge.save({ autoSend: send.checked }));
  login.addEventListener('change', () => void bridge.save({ atLogin: login.checked }));

  const [voice, size] = [$<HTMLInputElement>('#s-voice'), $('small')];
  voice.checked = now.voice === 'large';
  bridge.onLoading((part) => {
    size.textContent = part === undefined ? '490 MB' : `${Math.round(part * 100)}%`;
  });
  voice.addEventListener('change', async () => {
    voice.disabled = true;
    if (!(await bridge.save({ voice: voice.checked ? 'large' : 'small' }))) voice.checked = !voice.checked;
    voice.disabled = false;
  });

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

  let mic: Mic | null = null;
  async function hear() {
    mic?.stop();
    mic = null;
    try {
      mic = await openMic(() => {}, eyes.voice, () => {}, choose.value);
      eyes.mood('listening');
    } catch {
      eyes.mood('failed');
    }
  }
  choose.addEventListener('change', () => {
    void bridge.save({ microphone: choose.value });
    void hear();
  });
  await hear();
  // Names are only given out once the microphone may be used.
  for (const device of await navigator.mediaDevices.enumerateDevices()) {
    if (device.kind === 'audioinput' && device.deviceId !== 'default' && device.label) choose.add(new Option(device.label, device.deviceId));
  }
  choose.value = now.microphone;
  if (!choose.value) choose.value = '';
}
