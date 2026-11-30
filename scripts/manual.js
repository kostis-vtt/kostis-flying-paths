// The guide: one window with a chapter for each member of the family, its sections read from the members' own
// manual pages (modules/<id>/manual/<language>/<file>.html, English when a language has none). A chapter opens once
// its module is installed and enabled; until then it says what the module does. Search (the box at the top, or
// Ctrl+F in the window) finds every section that mentions what you type, and Previous / Next step through the
// matches with the mouse.

import {FAMILY, HUB_ID} from "./const.js";

const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;

/**
 * @typedef {object} ManualChapter
 * @property {string} module          The module's id (one chapter per module)
 * @property {string} title           (a lang key or text)
 * @property {string} [icon]          Font Awesome classes
 * @property {number} [order]
 * @property {{id: string, title: string, file?: string, html?: string}[]} sections
 *   `file`: a page of the module's manual folder ("studio.html"); `html`: the text itself
 */

export class Manual {
  /** @type {Map<string, ManualChapter>} */
  static #chapters = new Map();

  /** Pages read so far (url → html). */
  static #pages = new Map();

  static register(chapter) {
    if ( !chapter?.module || !Array.isArray(chapter.sections) ) throw new Error("A guide chapter needs a module and sections");
    this.#chapters.set(chapter.module, {order: 100, icon: "fa-solid fa-book", ...chapter});
  }

  static get chapters() {
    return [...this.#chapters.values()].sort((a, b) => (a.order - b.order) || a.module.localeCompare(b.module));
  }

  static chapter(module) {
    return this.#chapters.get(module) ?? null;
  }

  /** Is the chapter's module installed and enabled? */
  static open(module) {
    return module === HUB_ID || !!game.modules?.get(module)?.active;
  }

  /** The members that have no chapter here (not installed, not enabled, or too old for the guide). */
  static locked() {
    return FAMILY.filter(f => !this.#chapters.has(f.id) || !this.open(f.id)).map(f => {
      const m = game.modules?.get(f.id);
      return {...f, installed: !!m, active: !!m?.active};
    });
  }

  /** The page of a section, in the user's language (English when there is none). */
  static async page(module, section) {
    if ( section.html ) return section.html;
    if ( !section.file ) return "";
    const lang = game.i18n?.lang || "en";
    for ( const l of [...new Set([lang, "en"])] ) {
      const url = `modules/${module}/manual/${l}/${section.file}`;
      if ( this.#pages.has(url) ) {
        const v = this.#pages.get(url);
        if ( v !== null ) return v;
        continue;
      }
      try {
        const res = await fetch(foundry.utils.getRoute?.(url) ?? `/${url}`);
        const html = res.ok ? await res.text() : null;
        this.#pages.set(url, html);
        if ( html !== null ) return html;
      } catch(err) {
        this.#pages.set(url, null);
      }
    }
    return `<p>${foundry.utils.escapeHTML(game.i18n.localize("KFP.Manual.Missing"))}</p>`;
  }

  /** Every open section's text (for search). */
  static async everything() {
    const out = [];
    for ( const c of this.chapters.filter(c => this.open(c.module)) ) {
      for ( const s of c.sections ) {
        const html = await this.page(c.module, s);
        out.push({module: c.module, chapter: c.title, section: s.id, title: s.title, html, text: plainText(html)});
      }
    }
    return out;
  }
}

/** The words of a page, without its markup. */
export function plainText(html) {
  return String(html ?? "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
}

/** Where a word or phrase is in a text (case and accents ignored): the start of each match. */
export function findAll(text, query) {
  const fold = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const t = fold(text);
  const q = fold(query.trim());
  if ( !q ) return [];
  const out = [];
  for ( let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length) ) out.push(i);
  return out;
}

/** A few words round a match, for the results list. */
export function snippet(text, at, length, reach=60) {
  const a = Math.max(0, at - reach);
  const b = Math.min(text.length, at + length + reach);
  return `${a > 0 ? "…" : ""}${text.slice(a, b)}${b < text.length ? "…" : ""}`;
}

/* -------------------------------------------- */
/*  The window                                  */
/* -------------------------------------------- */

export class ManualWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "kfp-manual",
    // (Always dark: the family's colours are made for it, whatever the interface theme)
    classes: ["themed", "theme-dark", "kfp-app", "kfp-manual"],
    window: {title: "KFP.Manual.Title", icon: "fa-solid fa-circle-question", resizable: true},
    position: {width: 900, height: 680},
    actions: {
      section: ManualWindow.#onSection,
      prev: ManualWindow.#onPrev,
      next: ManualWindow.#onNext,
      clear: ManualWindow.#onClear,
      result: ManualWindow.#onResult,
      neighbour: ManualWindow.#onNeighbour,
      manage: ManualWindow.#onManage
    }
  };

  static PARTS = {
    main: {template: `modules/${HUB_ID}/templates/manual.hbs`, scrollable: [".kfp-manual-toc", ".kfp-manual-page"]}
  };

  static #instance = null;

  /**
   * Open the guide (at a chapter's section, or with a search).
   * @param {object} [options]
   * @param {string} [options.module]
   * @param {string} [options.section]
   * @param {string} [options.search]
   */
  static open({module, section, search}={}) {
    this.#instance ??= new this();
    const app = this.#instance;
    if ( module ) app.#go(module, section ?? Manual.chapter(module)?.sections[0]?.id ?? null);
    if ( typeof search === "string" ) app.#query = search;
    app.render({force: true});
    return app;
  }

  /** The section shown: {module, section}. */
  #at = null;

  #query = "";

  /** Search results, and which match is lit. */
  #results = [];

  #hit = -1;

  #go(module, section) {
    if ( !Manual.chapter(module) || !Manual.open(module) ) return;
    this.#at = {module, section};
  }

  #first() {
    const c = Manual.chapters.find(ch => Manual.open(ch.module));
    return c ? {module: c.module, section: c.sections[0]?.id ?? null} : null;
  }

  /** @override */
  async _prepareContext(_options) {
    this.#at ??= this.#first();
    const at = this.#at;
    const L = k => game.i18n.localize(k);
    const chapters = Manual.chapters.filter(c => Manual.open(c.module)).map(c => ({
      module: c.module, title: L(c.title), icon: c.icon, current: c.module === at?.module,
      sections: c.sections.map(s => ({id: s.id, title: L(s.title), current: (c.module === at?.module) && (s.id === at?.section)}))
    }));
    const locked = Manual.locked().map(f => ({id: f.id, title: f.title, icon: f.icon, blurb: f.blurb,
      status: L(f.active ? "KFP.Manual.TooOld" : (f.installed ? "KFP.Manual.Disabled" : "KFP.Manual.NotInstalled"))}));
    // The section's page, and the ones before and after it (to read on)
    const flat = chapters.flatMap(c => c.sections.map(s => ({module: c.module, id: s.id, title: s.title, chapter: c.title})));
    const i = flat.findIndex(s => (s.module === at?.module) && (s.id === at?.section));
    const chapter = at ? Manual.chapter(at.module) : null;
    const section = chapter?.sections.find(s => s.id === at.section) ?? null;
    const html = section ? await Manual.page(at.module, section) : "";
    return {
      chapters, locked, isGM: !!game.user?.isGM, query: this.#query,
      results: this.#results.map((r, n) => ({...r, n, current: n === this.#hit})),
      searching: !!this.#query.trim(), count: this.#results.length,
      page: html, title: section ? L(section.title) : "", chapterTitle: chapter ? L(chapter.title) : "",
      prev: i > 0 ? flat[i - 1] : null, next: (i >= 0) && (i < flat.length - 1) ? flat[i + 1] : null
    };
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const input = this.element.querySelector("input[name=search]");
    if ( input && !this.#listening ) {
      this.#listening = true;
      const run = foundry.utils.debounce(() => this.#search(), 200);
      this.element.addEventListener("input", event => {
        if ( event.target?.name !== "search" ) return;
        this.#query = event.target.value;
        run();
      });
      // Ctrl+F (or Cmd+F) in the guide searches the guide; Enter goes to the next match
      this.element.addEventListener("keydown", event => {
        if ( (event.ctrlKey || event.metaKey) && (event.key?.toLowerCase() === "f") ) {
          event.preventDefault();
          event.stopPropagation();
          const box = this.element.querySelector("input[name=search]");
          box?.focus();
          box?.select();
        }
        else if ( (event.key === "Enter") && (event.target?.name === "search") ) {
          event.preventDefault();
          this.#step(event.shiftKey ? -1 : 1);
        }
      });
    }
    this.#light();
  }

  #listening = false;

  /** Find the query in every open section. */
  async #search() {
    const q = this.#query.trim();
    this.#results = [];
    this.#hit = -1;
    if ( q ) {
      for ( const s of await Manual.everything() ) {
        const at = findAll(s.text, q);
        if ( !at.length ) continue;
        this.#results.push({module: s.module, section: s.section, title: game.i18n.localize(s.title),
          chapter: game.i18n.localize(s.chapter), matches: at.length, snippet: snippet(s.text, at[0], q.length)});
      }
    }
    await this.render();
    // (Keep typing where you were)
    const box = this.element?.querySelector("input[name=search]");
    if ( box ) {
      box.focus();
      box.setSelectionRange?.(box.value.length, box.value.length);
    }
  }

  /** Light every match of the query on the page shown (and scroll to the current one). */
  #light() {
    const page = this.element?.querySelector(".kfp-manual-body");
    if ( !page ) return;
    const q = this.#query.trim();
    if ( !q ) return;
    const fold = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    const fq = fold(q);
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while ( walker.nextNode() ) nodes.push(walker.currentNode);
    for ( const node of nodes ) {
      const text = node.nodeValue;
      const folded = fold(text);
      if ( folded.length !== text.length ) continue;
      let i = folded.indexOf(fq);
      if ( i < 0 ) continue;
      const frag = document.createDocumentFragment();
      let last = 0;
      while ( i >= 0 ) {
        frag.append(text.slice(last, i));
        const mark = document.createElement("mark");
        mark.className = "kfp-manual-hit";
        mark.textContent = text.slice(i, i + fq.length);
        frag.append(mark);
        last = i + fq.length;
        i = folded.indexOf(fq, last);
      }
      frag.append(text.slice(last));
      node.replaceWith(frag);
    }
    const marks = page.querySelectorAll("mark.kfp-manual-hit");
    const k = Math.max(0, this.#markIndex) % (marks.length || 1);
    marks.forEach((m, n) => m.classList.toggle("current", n === k));
    marks[k]?.scrollIntoView?.({block: "center"});
  }

  /** The lit match on the page shown. */
  #markIndex = 0;

  /** Next or previous match: on this page first, then the next section that has one. */
  #step(d) {
    const marks = this.element?.querySelectorAll(".kfp-manual-body mark.kfp-manual-hit") ?? [];
    const k = this.#markIndex + d;
    if ( (k >= 0) && (k < marks.length) ) {
      this.#markIndex = k;
      marks.forEach((m, n) => m.classList.toggle("current", n === k));
      marks[k].scrollIntoView?.({block: "center"});
      return;
    }
    if ( !this.#results.length ) return;
    const here = this.#results.findIndex(r => (r.module === this.#at?.module) && (r.section === this.#at?.section));
    const n = ((here < 0 ? (d > 0 ? -1 : 0) : here) + d + this.#results.length) % this.#results.length;
    this.#open(n, d > 0 ? 0 : -1);
  }

  #open(n, mark=0) {
    const r = this.#results[n];
    if ( !r ) return;
    this.#hit = n;
    this.#at = {module: r.module, section: r.section};
    // (-1: the last match on that page)
    this.#markIndex = mark < 0 ? (r.matches - 1) : mark;
    this.render();
  }

  static #onSection(_event, target) {
    this.#go(target.dataset.module, target.dataset.section);
    this.#markIndex = 0;
    this.render();
  }

  static #onNeighbour(_event, target) {
    ManualWindow.#onSection.call(this, _event, target);
  }

  static #onResult(_event, target) {
    this.#open(Number(target.dataset.n));
  }

  static #onPrev() {
    this.#step(-1);
  }

  static #onNext() {
    this.#step(1);
  }

  static #onClear() {
    this.#query = "";
    this.#results = [];
    this.#hit = -1;
    this.render();
  }

  static #onManage() {
    new foundry.applications.sidebar.apps.ModuleManagement().render({force: true});
  }

  /** Links inside pages: <a data-manual="module-id#section-id"> opens that section. */
  _attachPartListeners(partId, element, options) {
    super._attachPartListeners?.(partId, element, options);
    element.addEventListener("click", event => {
      const a = event.target?.closest?.("a[data-manual]");
      if ( !a ) return;
      event.preventDefault();
      const [module, section] = a.dataset.manual.split("#");
      this.#go(module, section || Manual.chapter(module)?.sections[0]?.id);
      this.render();
    });
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    ManualWindow.#instance = null;
  }
}

/** For members: register a chapter (also in the API as KFP.manual.register). */
export const registerChapter = def => Manual.register(def);
