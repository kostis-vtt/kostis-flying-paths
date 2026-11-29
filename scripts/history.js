// Undo for the whole family.
//
// Foundry records every create/update/delete the current user makes on a placeable layer in that layer's own
// Ctrl+Z history. The family's actions (painting hints, placing particles, generating walls or patrols…) keep
// their own undo steps instead, recorded here with exactly how to reverse them. Their document operations pass
// {kfpNoHistory: true}, so nothing is undone twice.
//
// Ctrl+Z undoes the latest step while the Kostis's Flying Paths controls are active. On the other layers it undoes
// whichever came last: that layer's own latest edit or the family's latest step. The apps have Undo buttons too.

import {HUB_ID, NO_HISTORY} from "./const.js";

const patched = new WeakSet();

/**
 * Patch a method: through libWrapper when it is active (other modules' wrappers stay in their order), else by hand.
 * `fn(wrapped, ...args)` runs in place of the method, as `this`.
 */
function patchMethod(path, owner, name, fn) {
  if ( path && globalThis.libWrapper && game.modules?.get("lib-wrapper")?.active ) {
    try {
      libWrapper.register(HUB_ID, path, fn, "MIXED");
      return;
    } catch(err) {
      console.warn(`${HUB_ID} | could not wrap ${path} with libWrapper, patching it directly`, err);
    }
  }
  const original = owner[name];
  owner[name] = function(...args) {
    return fn.call(this, (...a) => original.apply(this, a), ...args);
  };
}

/** When each entry of a layer's own history was recorded (kept in step with layer.history). */
const TIMES = Symbol("kfpHistoryTimes");

/** Layers whose storeHistory calls super.storeHistory (RegionLayer) go through two guards: only the outer one counts. */
let depth = 0;

function guard(proto, path=null) {
  if ( !proto || patched.has(proto) || !Object.hasOwn(proto, "storeHistory") ) return;
  patchMethod(path, proto, "storeHistory", function(wrapped, type, data, options) {
    if ( options?.[NO_HISTORY] ) return;
    if ( depth ) return wrapped(type, data, options);
    const n0 = this.history?.length ?? 0;
    const before = this.history?.at(-1);
    let result;
    depth++;
    try {
      result = wrapped(type, data, options);
    } finally {
      depth--;
    }
    const after = this.history?.at(-1);
    if ( after && (after !== before) ) {
      const times = (this[TIMES] ??= []);
      times.length = Math.min(times.length, n0);            // entries undone since are gone
      if ( this.history.length === n0 ) times.shift();       // the oldest entry fell off the end
      times.push(Date.now());
    }
    return result;
  });
  patched.add(proto);
}

/** When the layer's latest own history entry was recorded (0 if it has none). */
function lastOwnTime(layer) {
  const n = layer.history?.length ?? 0;
  if ( !n ) return 0;
  const times = layer[TIMES] ?? [];
  // Entries from before the module loaded count as old
  return times.length >= n ? times[n - 1] : (times.at(-1) ?? 0);
}

/** Install the guard on every layer class that keeps its own storeHistory. */
let undoPatched = false;

export function guardHistory() {
  const layers = foundry.canvas.layers;
  guard(layers.PlaceablesLayer?.prototype, "foundry.canvas.layers.PlaceablesLayer.prototype.storeHistory");
  for ( const [key, cfg] of Object.entries(CONFIG.Canvas.layers) ) {
    let proto = cfg?.layerClass?.prototype;
    // (libWrapper needs a path: the configured class has one, the classes it extends are patched directly)
    let path = `CONFIG.Canvas.layers.${key}.layerClass.prototype.storeHistory`;
    while ( proto && (proto !== Object.prototype) ) {
      guard(proto, path);
      proto = Object.getPrototypeOf(proto);
      path = null;
    }
  }
  // Ctrl+Z on a placeables layer undoes whichever is newer: its own latest edit or the family's latest step
  const P = layers.PlaceablesLayer?.prototype;
  if ( P && !undoPatched ) {
    undoPatched = true;
    patchMethod("foundry.canvas.layers.PlaceablesLayer.prototype._onUndoKey", P, "_onUndoKey", function(wrapped, event) {
      const step = UndoStack.peek();
      if ( step && (step.time >= lastOwnTime(this)) ) {
        UndoStack.undo();
        return true;
      }
      return wrapped(event);
    });
    patchMethod("foundry.canvas.layers.PlaceablesLayer.prototype.undoHistory", P, "undoHistory", async function(wrapped, ...args) {
      const n = this.history?.length ?? 0;
      const result = await wrapped(...args);
      const times = this[TIMES];
      if ( times && (this.history.length < n) ) times.length = Math.min(times.length, this.history.length);
      return result;
    });
  }
}

/**
 * @typedef {object} UndoStep
 * @property {string} label          Shown to the user ("Paint floor hint")
 * @property {Function} undo         Reverses the action (may be async). Returning false means there was nothing left
 *                                   to reverse (already undone some other way): Ctrl+Z then undoes the next step
 * @property {string|null} sceneId   Steps only undo on the scene they were made on
 * @property {string} module         Which family member recorded it
 * @property {number} time
 */

export class UndoStack {
  /** @type {UndoStep[]} */
  static #steps = [];

  /** How many steps each scene keeps (the oldest of that scene goes first). */
  static LIMIT = 100;

  /** Steps pushed with the same `merge` key this close together become one (a quick series of brush clicks). */
  static MERGE_WINDOW = 1500;

  static #busy = false;

  /**
   * Record an undoable step.
   * @param {string} label
   * @param {Function} undo
   * @param {object} [options]
   * @param {string|null} [options.sceneId]   Defaults to the viewed scene
   * @param {string} [options.module]
   * @param {string} [options.merge]           Steps with this key pushed in quick succession become one step
   */
  static push(label, undo, {sceneId, module=HUB_ID, merge}={}) {
    if ( typeof undo !== "function" ) return;
    sceneId = sceneId === undefined ? (canvas?.scene?.id ?? null) : sceneId;
    const now = Date.now();
    const last = this.#steps.at(-1);
    if ( merge && last && (last.merge === merge) && (last.sceneId === sceneId) && ((now - last.time) <= this.MERGE_WINDOW) ) {
      // One step: undoing it reverses the newest first. Each part on its own (one that fails doesn't lose the rest);
      // the step had nothing left to undo only if none of its parts had
      const earlier = last.undo;
      last.undo = async () => {
        let any = false;
        let error = null;
        for ( const part of [undo, earlier] ) {
          try {
            if ( (await part()) !== false ) any = true;
          } catch(err) {
            error ??= err;
            any = true;
          }
        }
        if ( error ) throw error;
        return any ? undefined : false;
      };
      last.count = (last.count ?? 1) + 1;
      last.label = `${label} (×${last.count})`;
      last.time = now;
    }
    else this.#steps.push({label, undo, sceneId, module, merge, time: now});
    // Each scene keeps its own steps (a busy scene doesn't push another's out)
    const ofScene = this.#steps.filter(s => s.sceneId === sceneId);
    if ( ofScene.length > this.LIMIT ) this.#steps.splice(this.#steps.indexOf(ofScene[0]), 1);
    Hooks.callAll("kostisFlyingPaths.history", this.peek());
  }

  /** The step Ctrl+Z would undo right now (on the viewed scene). */
  static peek() {
    const scene = canvas?.scene?.id ?? null;
    for ( let i = this.#steps.length - 1; i >= 0; i-- ) {
      const s = this.#steps[i];
      if ( !s.sceneId || (s.sceneId === scene) ) return s;
    }
    return null;
  }

  static get size() {
    return this.#steps.length;
  }

  /** The steps that can be undone on the viewed scene, newest first. */
  static list() {
    const scene = canvas?.scene?.id ?? null;
    return this.#steps.filter(s => !s.sceneId || (s.sceneId === scene)).reverse();
  }

  /**
   * Undo back to a step: it and every newer step on the viewed scene, newest first. Resolves with how many were undone.
   * @param {UndoStep} step
   */
  static async undoTo(step) {
    const list = this.list();
    const n = list.indexOf(step);
    if ( n < 0 ) return 0;
    let done = 0;
    for ( let i = 0; i <= n; i++ ) {
      // (One step at a time: a step with nothing left to undo must not pass on to steps older than the one asked for)
      const undone = await this.undo({chain: false});
      if ( !undone ) break;
      done++;
      if ( undone === step ) break;
    }
    return done;
  }

  /**
   * Undo the latest step on the viewed scene. Resolves with it (or null). A step with nothing left to undo is passed
   * over for the one before it (unless `chain` is false).
   */
  static async undo({chain=true}={}) {
    if ( this.#busy ) return null;
    const step = this.peek();
    if ( !step ) return null;
    this.#steps.splice(this.#steps.lastIndexOf(step), 1);
    this.#busy = true;
    let result;
    try {
      result = await step.undo();
      if ( result !== false ) ui.notifications?.info(game.i18n.format("KFP.Info.Undone", {label: step.label}));
    } catch(err) {
      console.error(`${HUB_ID} | undo "${step.label}"`, err);
      ui.notifications?.warn(game.i18n.format("KFP.Warn.UndoFailed", {label: step.label}));
    } finally {
      this.#busy = false;
    }
    if ( (result === false) && chain ) return this.undo();
    Hooks.callAll("kostisFlyingPaths.history", this.peek());
    return step;
  }

  /** Forget a scene's steps (or everything). */
  static clear(sceneId) {
    this.#steps = sceneId ? this.#steps.filter(s => s.sceneId !== sceneId) : [];
    Hooks.callAll("kostisFlyingPaths.history", this.peek());
  }
}
