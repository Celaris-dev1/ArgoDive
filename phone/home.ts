/** The app itself: one side is the computer, the other is this phone. */
import jsqr from 'jsqr';
import { mountAi } from '../app/ai.ts';
import { mountBar } from '../app/bar.ts';
import { createEyes } from '../app/eyes.ts';
import { REST, SETTINGS } from '../app/state.ts';
import type { BarBridge, BarState, Care } from '../app/state.ts';
import { fromCode } from '../src/link.ts';
import { keeper } from './kept.ts';
import { native, on, tell } from './native.ts';
import { carry, connect, together } from './remote.ts';
import type { Computer, Here } from './remote.ts';
import { ears, mouth } from './speech.ts';
import { lookForNewer, update } from './update.ts';
import type { Newer } from './update.ts';

const RECENT = 20;
/** Between looks through the camera. */
const LOOK_MS = 120;
/** Enough of the picture to read a code from, and quick to go through. */
const SIDE = 640;
const toggle = (id: string, label: string) => `<div class="row"><label for="${id}">${label}</label><input id="${id}" type="checkbox" role="switch"></div>`;

export async function mountHome(host: HTMLElement) {
  host.innerHTML = `
    <main class="page home" data-side="computer" data-link="none">
      <nav role="tablist"><button role="tab" type="button" data-to="computer">Computer</button><button role="tab" type="button" data-to="phone">This phone</button></nav>
      <div class="new" hidden><span role="status"></span><button class="soft" type="button">Update</button></div>
      <section class="computer">
        <div class="meet"><div class="face"></div><h1>Use your computer from here</h1><p>On the computer, open Dive's settings, then Phone.</p><button class="strong scan" type="button">Scan the code</button><p class="wrong" role="alert"></p></div>
        <div class="camera" hidden><video playsinline muted></video><button class="soft unscan" type="button">Cancel</button></div>
        <div class="there"><header><i></i><b class="name"></b><button class="link leave" type="button">Disconnect</button></header><p class="lost">Looking for it. Both need to be on the same Wi-Fi.</p><button class="view" type="button" aria-label="Look again"><img alt="" hidden></button></div>
      </section>
      <section class="phone" hidden>
        <h1>Dive on this phone</h1>
        <div class="choose"></div>
        ${toggle('p-use', 'Let Dive use this phone')}
        <p class="greyed" hidden>Is it greyed out? Open the app's page, tap ⋮ and allow restricted settings. <button class="link page-of" type="button">Open it</button></p>
        <div class="more"><div class="row"><label for="p-care">Ask me before</label><select id="p-care"><option value="risky">Anything risky</option><option value="all">Every step</option><option value="none">Nothing</option></select></div><p class="bold" hidden>Dive also sends, pays and deletes without asking.</p>${toggle('p-speak', 'Read answers out loud')}</div>
        <p class="ready">Tap the eyes at the edge of the screen, in any app, and say what you want.</p>
      </section>
    </main>
    <div class="over"></div>`;
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector(selector) as T;
  const home = $('.home');
  createEyes($('.face')).mood('ready');
  carry();
  const { kept, save, mind } = await keeper();

  // The two sides
  const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role=tab]')];
  function go(side: string) {
    home.dataset.side = side;
    for (const tab of tabs) tab.ariaSelected = String(tab.dataset.to === side);
    $('.computer').hidden = side !== 'computer';
    $('.phone').hidden = side !== 'phone';
  }
  for (const tab of tabs) tab.addEventListener('click', () => go(tab.dataset.to ?? ''));

  // The computer
  let computer: Computer | undefined;
  let there: BarState = REST;
  let here: Here = { mic: false, words: '', aside: false, recent: [] };
  let show: (state: BarState) => void = () => {};
  let over: () => void = () => {};
  let tune = () => {};
  const set = (change: Partial<Here>) => {
    here = { ...here, ...change };
    show(together(there, here));
  };
  const link = (state: 'none' | 'far' | 'near') => (home.dataset.link = state);
  function follow(code: string): boolean {
    const invitation = fromCode(code);
    if (!invitation) return false;
    computer?.close();
    there = REST;
    $<HTMLImageElement>('.view img').hidden = true;
    $('.name').textContent = kept.name;
    link('far');
    computer = connect(invitation, {
      near(on) {
        link(on ? 'near' : 'far');
        if (on) computer?.send({ type: 'look' });
        else set({ mic: false, words: '' });
      },
      message(message) {
        if (message.type === 'hello') {
          $('.name').textContent = message.name;
          if (message.name !== kept.name) void save({ name: message.name });
        }
        if (message.type === 'picture') {
          const view = $<HTMLImageElement>('.view img');
          view.src = `data:${message.mimeType};base64,${message.data}`;
          view.hidden = false;
        }
        if (message.type !== 'state') return;
        const before = there.mode;
        there = message.state;
        // Something new is said, so what was put away before does not matter any more.
        set(before === there.mode ? {} : { aside: false });
        if (before !== there.mode && there.mode === 'done') computer?.send({ type: 'look' });
      },
    });
    return true;
  }
  const hearing = ears({ words: (words) => here.mic && set({ words }), over: () => over(), deaf: (deaf) => set({ mic: false, words: '', deaf }) });
  const bridge: BarBridge = {
    onState: (listener) => (show = listener),
    onSettings: (listener) => (tune = () => listener({ ...SETTINGS, speak: kept.speak })),
    onOver: (listener) => (over = listener),
    onLook() {},
    onSpot() {},
    open: () => set({ mic: true, words: '', deaf: undefined, aside: true }),
    submit(typed) {
      const text = typed || here.words;
      computer?.send({ type: 'submit', text });
      set({ mic: false, words: '', aside: false, recent: [...here.recent.filter((each) => each !== text), text].slice(-RECENT) });
    },
    confirm: (yes) => computer?.send({ type: 'confirm', yes, about: there.text }),
    mic: (on) => set({ mic: on, words: '', deaf: undefined }),
    deaf: (deaf) => set({ mic: false, words: '', deaf }),
    allowMic: () => tell('allow', { what: 'mic' }),
    typing: () => (here = { ...here, mic: false, words: '' }),
    again: () => computer?.send({ type: 'again' }),
    chooseAi() {},
    stop: () => computer?.send({ type: 'stop' }),
    close: () => set({ mic: false, words: '', aside: there.mode !== 'working' }),
    reading() {},
    drag() {},
    sound() {},
    area() {},
  };
  mountBar($('.over'), { bridge, mic: hearing.open, voice: mouth(), eyes: () => (here.mic ? bridge.close() : bridge.open()) });
  tune();
  set({});
  $('.view').addEventListener('click', () => computer?.send({ type: 'look' }));
  $('.leave').addEventListener('click', () => {
    computer?.close();
    computer = undefined;
    link('none');
    void save({ computer: '' });
  });

  // The code
  let watching: MediaStream | undefined;
  const wrong = (words: string) => ($('.wrong').textContent = words);
  function unscan() {
    for (const track of watching?.getTracks() ?? []) track.stop();
    watching = undefined;
    $('.camera').hidden = true;
  }
  async function scan() {
    wrong('');
    if (!(await native<boolean>('allow', { what: 'camera' }))) return wrong('Dive needs the camera to read the code.');
    const video = $<HTMLVideoElement>('video');
    try {
      watching = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = watching;
      $('.camera').hidden = false;
      await video.play();
    } catch {
      unscan();
      return wrong('The camera did not start.');
    }
    const canvas = document.createElement('canvas');
    const paper = canvas.getContext('2d', { willReadFrequently: true });
    while (watching && paper) {
      const { videoWidth: w, videoHeight: h } = video;
      if (w > 0) {
        const part = Math.min(1, SIDE / Math.max(w, h));
        canvas.width = w * part;
        canvas.height = h * part;
        paper.drawImage(video, 0, 0, canvas.width, canvas.height);
        const { data, width, height } = paper.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsqr(data, width, height, { inversionAttempts: 'dontInvert' })?.data;
        if (code && follow(code)) {
          unscan();
          return void save({ computer: code });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    }
  }
  $('.scan').addEventListener('click', () => void scan());
  $('.unscan').addEventListener('click', unscan);

  // This phone
  mountAi($('.choose'), mind.bridge, { ai: kept.ai, invited: kept.invite !== '' });
  const use = $<HTMLInputElement>('#p-use');
  let asked = false;
  async function look() {
    use.checked = await native<boolean>('used');
    home.classList.toggle('used', use.checked);
    $('.greyed').hidden = use.checked || !asked;
    computer?.again();
  }
  use.addEventListener('change', () => {
    // Only the person can turn this on or off, on Android's own page.
    use.checked = !use.checked;
    asked = true;
    // Talking is how it is used, so that is asked for on the way.
    void native('allow', { what: 'mic' }).then(() => tell('allow', { what: 'use' }));
  });
  $('.page-of').addEventListener('click', () => tell('allow', { what: 'app' }));
  const [care, speak] = [$<HTMLSelectElement>('#p-care'), $<HTMLInputElement>('#p-speak')];
  const warn = () => ($('.bold').hidden = care.value !== 'none');
  care.value = kept.care;
  warn();
  speak.checked = kept.speak;
  care.addEventListener('change', () => {
    warn();
    void save({ care: care.value as Care });
  });
  speak.addEventListener('change', () => {
    void save({ speak: speak.checked });
    tune();
  });
  // A new version. Once the person has let Dive install one, the next ones come by themselves.
  let found: Newer | undefined;
  let updating = false;
  const news = (words: string, busy = false) => {
    $('.new').hidden = false;
    $('.new span').textContent = words;
    $('.new button').hidden = busy;
  };
  const bring = async () => {
    if (!found) return;
    news(`Getting version ${found.version}`, true);
    updating = true;
    await update(found, true).catch((error: Error) => {
      updating = false;
      const blocked = error.message === 'blocked';
      news(blocked ? 'Allow Dive to install its updates' : "The update didn't arrive");
      if (blocked) tell('allow', { what: 'install' });
    });
  };
  $('.new button').addEventListener('click', () => void bring());
  on('unchanged', () => {
    updating = false;
    news('The update was not installed');
  });
  const lookForNews = async () => {
    if (updating) return;
    found = await lookForNewer().catch(() => undefined);
    if (found) news(`Version ${found.version} is out`);
  };

  on('back', () => (watching ? unscan() : tell('leave')));
  on('shown', () => {
    void look();
    void lookForNews();
  });
  void lookForNews();
  await look();
  go(kept.computer || !use.checked ? 'computer' : 'phone');
  if (kept.computer) follow(kept.computer);
}
