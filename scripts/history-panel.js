// The History window: every step the family can undo on this scene, newest first. Click a step to undo back to it
// (that step and every newer one), or Undo to take back the latest. The same steps Ctrl+Z goes through.

import {FAMILY, HUB_TITLE} from "./const.js";
import {UndoStack} from "./history.js";

const {ApplicationV2} = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** "2 min ago" */
function ago(time) {
  const s = Math.max(0, Math.round((Date.now() - time) / 1000));
  if ( s < 60 ) return "just now";
  const m = Math.round(s / 60);
  if ( m < 60 ) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

export class HistoryPanel extends ApplicationV2 {
  static #instance = null;

  static DEFAULT_OPTIONS = {
    id: "kfp-history",
    // (Always dark: the family's colours are made for it, whatever the interface theme)
    classes: ["themed", "theme-dark", "kfp-app", "kfp-history"],
    window: {title: `${HUB_TITLE}: History`, icon: "fa-solid fa-clock-rotate-left", resizable: true},
    position: {width: 380, height: 460},
    actions: {
      undoLatest: HistoryPanel.#onUndo,
      undoTo: HistoryPanel.#onUndoTo
    }
  };

  static open() {
    this.#instance ??= new this();
    this.#instance.render({force: true});
    return this.#instance;
  }

  static get instance() {
    return this.#instance;
  }

  /** The steps as shown (their order is the order of the buttons). */
  #steps = [];

  /** @override */
  async _renderHTML() {
    this.#steps = UndoStack.list();
    const moduleTitle = id => FAMILY.find(f => f.id === id)?.title ?? game.modules.get(id)?.title ?? id;
    const rows = this.#steps.map((s, i) => `<li>
      <button type="button" class="kfp-history-row${i === 0 ? " latest" : ""}" data-action="undoTo" data-step="${i}"
        data-tooltip="${i === 0 ? "Undo this step" : `Undo this step and the ${i} newer one${i === 1 ? "" : "s"} above it`}">
        <span class="kfp-history-label">${esc(s.label)}</span>
        <span class="kfp-muted">${esc(moduleTitle(s.module))} · ${ago(s.time)}</span>
      </button></li>`).join("");
    const html = document.createElement("div");
    html.className = "kfp-history-root";
    html.innerHTML = `<p class="kfp-hint">Everything the Kostis's Flying Paths modules did on this scene that can be undone, newest
        first. Click a step to undo back to it: that step and every newer one go. Ctrl+Z (or Undo below) takes back the latest.</p>
      ${rows ? `<ol class="kfp-history-list">${rows}</ol>` : `<p class="kfp-hint kfp-history-empty">Nothing to undo on this scene.</p>`}
      <footer><button type="button" class="kfp-btn kfp-primary" data-action="undoLatest" ${rows ? "" : "disabled"}>
        <i class="fa-solid fa-rotate-left" inert></i> Undo the latest</button></footer>`;
    return html;
  }

  /** @override */
  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    HistoryPanel.#instance = null;
  }

  static async #onUndo() {
    await UndoStack.undo();
    this.render();
  }

  static async #onUndoTo(_event, target) {
    const step = this.#steps[Number(target.dataset.step)];
    if ( step ) await UndoStack.undoTo(step);
    this.render();
  }
}

// The list follows the history (and the viewed scene)
Hooks.on("kostisFlyingPaths.history", () => HistoryPanel.instance?.render());
Hooks.on("canvasReady", () => HistoryPanel.instance?.render());
