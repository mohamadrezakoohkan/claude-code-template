// Runs the script of the shop page in Node, so that "npm test" covers what the page does without a browser.
// It knows only the few parts of a browser page that the script uses, and nothing about how the page looks.

import { setTimeout as sleep } from 'node:timers/promises';
import { createContext, runInContext } from 'node:vm';

type Handler = (event: { target: PagePart; detail?: number; key?: string; preventDefault: () => void }) => void;

/** One element, or one piece of text, of the page. */
export class PagePart {
  nodeName: string;
  data = '';
  hidden = false;
  isScrolledTo = false;
  parent: PagePart | null = null;
  childNodes: PagePart[] = [];
  onclick?: Handler;
  onsubmit?: Handler;
  oninput?: Handler;
  onchange?: Handler;
  onkeydown?: Handler;
  private attributes = new Map<string, string>();
  private typedValue?: string;
  private isChecked?: boolean;
  private readonly page: PageDocument;

  constructor(page: PageDocument, nodeName: string) {
    this.page = page;
    this.nodeName = nodeName;
  }

  get id() { return this.getAttribute('id') ?? ''; }
  /** Where it is on the screen. There is no layout here, so a test that needs one says it, for any part with this id. */
  get place() { return this.page.places.get(this.id) ?? { top: 0, bottom: 0 }; }
  set place(place) { this.page.places.set(this.id, place); }
  get value() { return this.typedValue ?? this.getAttribute('value') ?? ''; }
  set value(value) { this.typedValue = value; }
  get checked() { return this.isChecked ?? this.hasAttribute('checked'); }
  set checked(checked) { this.isChecked = checked; }

  setAttribute(name: string, value: unknown) { this.attributes.set(name, String(value)); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string) { return this.attributes.has(name); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  getAttributeNames() { return [...this.attributes.keys()]; }

  get firstChild(): PagePart | null { return this.childNodes[0] ?? null; }
  get nextSibling(): PagePart | null { return this.parent!.childNodes[this.parent!.childNodes.indexOf(this) + 1] ?? null; }
  get isConnected(): boolean { return this === this.page.body || (this.parent?.isConnected ?? false); }

  append(...parts: (PagePart | string)[]) { for (const part of parts) this.insertBefore(part, null); }
  after(part: PagePart) { this.parent!.insertBefore(part, this.nextSibling); }
  insertBefore(part: PagePart | string, before: PagePart | null) {
    const child = typeof part === 'string' ? this.page.createText(part) : part;
    child.remove();
    child.parent = this;
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
  }
  remove() {
    this.parent?.childNodes.splice(this.parent.childNodes.indexOf(this), 1);
    this.parent = null;
    if (!this.page.activeElement.isConnected) this.page.activeElement = this.page.body;
  }

  get textContent(): string { return this.nodeName === '#text' ? this.data : this.childNodes.map((child) => child.textContent).join(' '); }
  set textContent(text) { this.childNodes = []; if (text) this.append(text); }

  find(isWanted: (part: PagePart) => boolean): PagePart | null {
    for (const child of this.childNodes) {
      const found = isWanted(child) ? child : child.find(isWanted);
      if (found) return found;
    }
    return null;
  }
  querySelector(tag: string) { return this.find((part) => part.nodeName === tag.toUpperCase()); }
  focus() { this.page.activeElement = this; }
  getBoundingClientRect() { return this.place; }
  scrollIntoView() { this.isScrolledTo = true; }
}

class PageDocument {
  body = new PagePart(this, 'BODY');
  activeElement = this.body;
  places = new Map<string, { top: number; bottom: number }>();
  /** The sizes that the script gives to the styles, by name. */
  sizes = new Map<string, string>();
  documentElement = { style: { setProperty: (name: string, size: string) => void this.sizes.set(name, size) } };
  createElement(tag: string) { return new PagePart(this, tag.toUpperCase()); }
  createElementNS(_namespace: string, tag: string) { return new PagePart(this, tag); }
  createText(text: string) { return Object.assign(new PagePart(this, '#text'), { data: text }); }
  getElementById(id: string) { return this.body.find((part) => part.id === id); }
  addEventListener() {}
}

type Remembered = { code?: string | null; earlierCodes?: string[] };

type Tab = { hear?: (event: { key: string }) => void };

/**
 * One browser, and what it keeps for all its tabs. A tab hears a moment later what another one changed. With
 * keepsNothing it is a browser that does not let a page keep anything.
 */
export class Browser {
  /** While this is true, the tabs do not hear yet what another one changed. */
  isLate = false;
  private readonly kept = new Map<string, string>();
  private readonly tabs = new Set<Tab>();
  private readonly keepsNothing: boolean;

  constructor(remembered: Remembered = {}, { keepsNothing = false } = {}) {
    this.keepsNothing = keepsNothing;
    this.kept.set('purchase', JSON.stringify(remembered));
  }

  openTab() {
    const tab: Tab = {};
    this.tabs.add(tab);
    const setItem = (name: string, text: string) => {
      if (this.keepsNothing) throw new Error('This browser keeps nothing');
      if (this.kept.get(name) === text) return;
      this.kept.set(name, text);
      setTimeout(() => {
        if (!this.isLate) for (const other of this.tabs) if (other !== tab) other.hear?.({ key: name });
      });
    };
    return {
      localStorage: { getItem: (name: string) => this.kept.get(name) ?? null, setItem },
      addEventListener: (_event: 'storage', hear: Tab['hear']) => void (tab.hear = hear),
    };
  }

  remembered(): any {
    return { code: null, earlierCodes: [], ...this.read('purchase') };
  }

  /** What the browser keeps of the account. */
  account(): any {
    return this.read('account');
  }

  /** Everything that it keeps, as one text. */
  text(): string {
    return [...this.kept.values()].join('\n');
  }

  private read(name: string) {
    return JSON.parse(this.kept.get(name) ?? 'null');
  }
}

export type CallTool = (server: string, tool: string, input: unknown) => Promise<unknown>;

/**
 * Opens the page, as if the browser remembered these codes, and waits until it shows something. In place of the codes it
 * takes a browser, which can have more tabs. The Claude app gives "hot" to a page that it reloads, with what the page
 * wanted to keep. Without waitsForShop the page is still loading, for a test that holds back the first answers.
 */
export async function openPage(html: string, callTool: CallTool, remembered: Remembered | Browser = {}, hot?: object, waitsForShop = true) {
  const document = new PageDocument();
  const [shell, script] = html.split('<script>') as [string, string];
  for (const [, tag, id] of shell.matchAll(/<(\w+)[^>]* id="([^"]+)"/g)) {
    const part = document.createElement(tag!);
    part.setAttribute('id', id);
    document.body.append(part);
  }

  const browser = remembered instanceof Browser ? remembered : new Browser(remembered);
  const { localStorage, addEventListener } = browser.openTab();
  let clockIsAhead = 0;
  const now = () => Date.now() + clockIsAhead;
  // The timers of the page that still run. letTimePass() ends the ones whose time has come on the clock of the page.
  const timers = new Map<NodeJS.Timeout, { work: () => void; endsAt: number }>();
  function startTimer(work: () => void, milliseconds: number) {
    const timer = setTimeout(() => endTimer(timer), milliseconds);
    timers.set(timer, { work, endsAt: now() + milliseconds });
    return timer;
  }
  function stopTimer(timer: NodeJS.Timeout) {
    clearTimeout(timer);
    timers.delete(timer);
  }
  function endTimer(timer: NodeJS.Timeout) {
    const { work } = timers.get(timer)!;
    stopTimer(timer);
    work();
  }
  let everySecond = () => {};
  const context = createContext({
    window: { claude: { use: async () => ({ callTool }), hot }, addEventListener },
    document,
    localStorage,
    Date: { now },
    setInterval: (work: () => void) => (everySecond = work),
    setTimeout: startTimer,
    clearTimeout: stopTimer,
    scrollTo: () => {},
    innerHeight: 800,
    navigator: { clipboard: { writeText: async () => {} } },
    console,
  });
  runInContext(script.split('</script>')[0]!, context, { filename: 'interface/index.html' });

  function part(id: string): PagePart {
    const found = document.getElementById(id);
    if (!found) throw new Error(`There is no ${id} on the page:\n${text()}`);
    return found;
  }

  /** Everything that can be read on the screen. */
  function text(): string {
    return ['terms-bar', 'shop-name', 'navigation', 'code-panel', 'main', 'cart-bar', 'terms-footer'].map(part).filter(({ hidden }) => !hidden).map(({ textContent }) => textContent).join('\n');
  }

  /** Presses a button at once, such as the second press of a double click. */
  function pressAtOnce(id: string): void {
    const button = part(id);
    const event = { target: button, preventDefault: () => {} };
    if (button.onclick) return button.onclick(event);
    let form = button.parent;
    while (form && !form.onsubmit) form = form.parent;
    form?.onsubmit?.(event);
  }

  /** Chooses an option at once, such as when the second tap of a double tap lands on it. An arrow key has detail 0. */
  function chooseAtOnce(id: string, detail = 1): void {
    const option = part(id);
    let isPrevented = false;
    const event = { target: option, detail, preventDefault: () => void (isPrevented = true) };
    option.onclick?.(event);
    option.parent?.onclick?.(event);
    if (isPrevented) return;
    option.checked = true;
    option.onchange?.(event);
  }

  async function settle(): Promise<void> {
    await sleep(0);
    const deadline = Date.now() + 5000;
    while (runInContext('state.busyButton !== null || isLoading()', context)) {
      if (Date.now() > deadline) throw new Error(`The page keeps waiting:\n${text()}`);
      await sleep(5);
    }
  }

  if (waitsForShop) await settle();
  return {
    document,
    part,
    text,
    has: (id: string) => document.getElementById(id) !== null,
    /** What the page knows, also when it is not on the screen. */
    state: () => JSON.parse(runInContext('JSON.stringify(state)', context)),
    remembered: () => browser.remembered(),
    browser,
    pressAtOnce,
    settle,
    /** Presses a button after looking at the page for a while, and waits until the page is done. */
    async press(id: string) {
      clockIsAhead += 1000;
      part(id).focus();
      pressAtOnce(id);
      await settle();
    },
    /** Presses Enter in a field after looking at the page for a while, and waits until the page is done. */
    async pressEnter(id: string) {
      clockIsAhead += 1000;
      part(id).onkeydown?.({ target: part(id), key: 'Enter', preventDefault: () => {} });
      await settle();
    },
    type(id: string, typed: string) {
      const field = part(id);
      field.focus();
      field.value = typed;
      field.oninput?.({ target: field, preventDefault: () => {} });
    },
    chooseAtOnce,
    /** Chooses an option after looking at the page for a while. */
    choose(id: string) {
      clockIsAhead += 1000;
      chooseAtOnce(id);
    },
    /** Lets time pass for the page, but not for the shop. */
    async letTimePass(seconds: number) {
      clockIsAhead += seconds * 1000;
      for (const [timer, { endsAt }] of timers) if (endsAt <= now()) endTimer(timer);
      everySecond();
      await settle();
    },
  };
}
