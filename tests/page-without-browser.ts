// Runs the script of the shop page in Node, so that "npm test" covers what the page does without a browser.
// It knows only the few parts of a browser page that the script uses, and nothing about how the page looks.

import { setTimeout as sleep } from 'node:timers/promises';
import { createContext, runInContext } from 'node:vm';

type Handler = (event: { target: PagePart; detail?: number; preventDefault: () => void }) => void;

/** One element, or one piece of text, of the page. */
class PagePart {
  nodeName: string;
  data = '';
  hidden = false;
  parent: PagePart | null = null;
  childNodes: PagePart[] = [];
  onclick?: Handler;
  onsubmit?: Handler;
  oninput?: Handler;
  onchange?: Handler;
  private attributes = new Map<string, string>();
  private typedValue?: string;
  private isChecked?: boolean;
  private readonly page: PageDocument;

  constructor(page: PageDocument, nodeName: string) {
    this.page = page;
    this.nodeName = nodeName;
  }

  get id() { return this.getAttribute('id') ?? ''; }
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
  scrollIntoView() {}
}

class PageDocument {
  body = new PagePart(this, 'BODY');
  activeElement = this.body;
  createElement(tag: string) { return new PagePart(this, tag.toUpperCase()); }
  createElementNS(_namespace: string, tag: string) { return new PagePart(this, tag); }
  createText(text: string) { return Object.assign(new PagePart(this, '#text'), { data: text }); }
  getElementById(id: string) { return this.body.find((part) => part.id === id); }
  addEventListener() {}
}

export type CallTool = (server: string, tool: string, input: unknown) => Promise<unknown>;

/**
 * Opens the page, as if the browser remembered these codes, and waits until it shows something. The Claude app gives
 * "hot" to a page that it reloads, with what the page wanted to keep.
 */
export async function openPage(html: string, callTool: CallTool, remembered: Record<string, string | null> = {}, hot?: object) {
  const document = new PageDocument();
  const [shell, script] = html.split('<script>') as [string, string];
  for (const [, tag, id] of shell.matchAll(/<(\w+)[^>]* id="([^"]+)"/g)) {
    const part = document.createElement(tag!);
    part.setAttribute('id', id);
    document.body.append(part);
  }

  const storage = new Map([['purchase', JSON.stringify(remembered)]]);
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
    window: { claude: { use: async () => ({ callTool }), hot } },
    document,
    localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
    Date: { now },
    setInterval: (work: () => void) => (everySecond = work),
    setTimeout: startTimer,
    clearTimeout: stopTimer,
    scrollTo: () => {},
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

  await settle();
  return {
    document,
    part,
    text,
    has: (id: string) => document.getElementById(id) !== null,
    /** What the page knows, also when it is not on the screen. */
    state: () => JSON.parse(runInContext('JSON.stringify(state)', context)),
    remembered: () => JSON.parse(storage.get('purchase')!),
    pressAtOnce,
    settle,
    /** Presses a button after looking at the page for a while, and waits until the page is done. */
    async press(id: string) {
      clockIsAhead += 1000;
      part(id).focus();
      pressAtOnce(id);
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
