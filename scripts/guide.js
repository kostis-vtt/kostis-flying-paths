// The tool guide: a small panel at the bottom of the screen while one of the family's map tools is in use. It says
// what every click, drag and right-click does, and has buttons for everything the tool can do, so each tool can be
// used with the mouse alone (keys are only shortcuts). Tools describe it in their `help` (see registry.js).

import {CONTROL_NAME, HUB_ID} from "./const.js";

const STORE = "kostis-guide-folded";
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

function folded() {
  try {
    return globalThis.localStorage?.getItem(STORE) === "1";
  } catch(err) {
    return false;
  }
}

function setFolded(value) {
  try {
    globalThis.localStorage?.setItem(STORE, value ? "1" : "0");
  } catch(err) {
    // (No storage: it just opens unfolded next time)
  }
}

export class ToolGuide {
  /** The tool whose guide is shown. */
  static #tool = null;

  /** @type {HTMLElement|null} */
  static #el = null;

  /** What each button and checkbox does, while shown (index → function). */
  static #handlers = [];

  /** The guide of a tool: its help, worked out now (it may depend on what the tool is doing). */
  static helpOf(tool) {
    const h = typeof tool?.help === "function" ? tool.help() : tool?.help;
    return h && typeof h === "object" ? h : null;
  }

  /** The tool whose guide is shown (null: none). */
  static get current() {
    return this.#tool;
  }

  /**
   * Show a tool's guide (null: hide it). A tool of another scene-control group (another module's own controls) names
   * its group in `control`: the guide goes away by itself when the user leaves that group or tool.
   */
  static show(tool) {
    this.#tool = tool ?? null;
    if ( tool?.control ) this.#followControls();
    this.refresh();
  }

  static hide() {
    this.show(null);
  }

  static #following = false;

  /** Foundry redraws the scene controls whenever the group or tool changes: a guide of a tool no longer in use goes. */
  static #followControls() {
    if ( this.#following ) return;
    this.#following = true;
    Hooks.on("renderSceneControls", () => {
      const t = this.#tool;
      if ( !t?.control ) return;
      if ( (ui.controls?.control?.name !== t.control) || (ui.controls?.tool?.name !== t.name) ) this.hide();
    });
  }

  /** Draw the guide again (a tool calls this when what it can do changes, e.g. a line is being drawn). */
  static refresh() {
    const help = this.helpOf(this.#tool);
    if ( !help || !globalThis.document?.body ) {
      this.#el?.remove();
      this.#el = null;
      return;
    }
    if ( !this.#el ) {
      this.#el = document.createElement("section");
      this.#el.id = "kfp-guide";
      // (kfp-app: the family's button styles)
      this.#el.className = "kfp-guide kfp-app themed theme-dark";
      this.#el.addEventListener("click", event => this.#onClick(event));
      this.#el.addEventListener("change", event => this.#onChange(event));
      document.body.append(this.#el);
    }
    this.#handlers = [];
    const handler = fn => {
      this.#handlers.push(fn);
      return this.#handlers.length - 1;
    };
    const isFolded = folded();
    const lines = (help.lines ?? []).map(l => `<li><strong>${esc(l.how)}</strong><span>${esc(l.what)}</span></li>`).join("");
    const actions = (help.actions ?? []).filter(a => a && (a.visible !== false)).map(a => `<button type="button"
      class="kfp-btn kfp-small${a.primary ? " kfp-primary" : ""}${a.danger ? " kfp-danger" : ""}" data-guide="${handler(a.run)}"
      ${a.disabled ? "disabled" : ""} ${a.hint ? `data-tooltip="${esc(a.hint)}"` : ""}>${a.icon ? `<i class="${esc(a.icon)}" inert></i> ` : ""}${esc(a.label)}</button>`).join("");
    const options = (help.options ?? []).filter(Boolean).map(o => `<label class="kfp-guide-option" ${o.hint ? `data-tooltip="${esc(o.hint)}"` : ""}>
      <input type="checkbox" data-guide="${handler(o.onChange)}" ${o.checked ? "checked" : ""}> ${esc(o.label)}</label>`).join("");
    this.#el.classList.toggle("folded", isFolded);
    this.#el.innerHTML = `<header>
        ${help.icon ? `<i class="${esc(help.icon)}" inert></i>` : ""}<strong>${esc(help.title ?? this.#tool?.title ?? "")}</strong>
        ${help.status ? `<span class="kfp-guide-status">${esc(help.status)}</span>` : ""}
        <span class="kfp-guide-spacer"></span>
        <button type="button" class="kfp-icon-btn" data-guide-manual data-tooltip="${esc(game.i18n?.localize?.("KFP.Manual.ThisTool") ?? "How this tool works (the guide)")}" aria-label="?"><i class="fa-solid fa-circle-question" inert></i></button>
        <button type="button" class="kfp-icon-btn" data-guide-fold data-tooltip="${isFolded ? "Show the instructions" : "Fold the instructions away"}">
          <i class="fa-solid ${isFolded ? "fa-chevron-up" : "fa-chevron-down"}" inert></i></button>
        <button type="button" class="kfp-btn kfp-small" data-guide-done data-tooltip="Put this tool away (the selection tool)">
          <i class="fa-solid fa-check" inert></i> Done</button>
      </header>
      <div class="kfp-guide-body">
        ${help.intro ? `<p>${esc(help.intro)}</p>` : ""}
        ${lines ? `<ul>${lines}</ul>` : ""}
      </div>
      ${actions || options ? `<footer>${actions}${options}</footer>` : ""}`;
  }

  static #onClick(event) {
    const el = event.target.closest("button");
    if ( !el || el.disabled ) return;
    if ( el.hasAttribute("data-guide-fold") ) {
      setFolded(!folded());
      return this.refresh();
    }
    if ( el.hasAttribute("data-guide-manual") ) {
      // (The tool's own section of the guide, else its module's chapter)
      const tool = this.#tool;
      const at = tool?.manual ?? {module: tool?.submodule ?? null};
      game.modules.get(HUB_ID)?.api?.manual?.open(at.module ? at : {});
      return;
    }
    if ( el.hasAttribute("data-guide-done") ) {
      const tool = this.#tool;
      if ( typeof tool?.done === "function" ) tool.done();
      else if ( tool?.control && (tool.control !== CONTROL_NAME) ) {
        // (Another module's tool: back to Foundry's token selection)
        this.hide();
        ui.controls?.activate?.({control: "tokens", tool: "select"});
      }
      else game.modules.get(HUB_ID)?.api?.activateTool("kfpSelect");
      return;
    }
    const fn = this.#handlers[Number(el.dataset.guide)];
    if ( typeof fn === "function" ) Promise.resolve(fn()).catch(err => console.error(`${HUB_ID} | tool guide`, err)).finally(() => this.refresh());
  }

  static #onChange(event) {
    const el = event.target;
    if ( el?.type !== "checkbox" ) return;
    const fn = this.#handlers[Number(el.dataset.guide)];
    if ( typeof fn === "function" ) Promise.resolve(fn(el.checked)).catch(err => console.error(`${HUB_ID} | tool guide`, err)).finally(() => this.refresh());
  }

  /** The guide's text as a toolclip (the card Foundry shows when you hover a tool in the scene controls). */
  static toolclip(tool) {
    const help = this.helpOf(tool);
    if ( !help?.lines?.length && !help?.intro ) return undefined;
    const items = (help.lines ?? []).map(l => ({heading: l.how, content: esc(l.what)}));
    if ( help.intro ) items.unshift({paragraph: esc(help.intro)});
    return {heading: tool.title, items};
  }
}
