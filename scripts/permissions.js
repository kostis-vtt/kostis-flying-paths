// Who may do what. Each member of the family registers the things players can be allowed to do (place particles,
// save designs, draw animations…); the GM decides on one page (Configure Settings → Kostis's Flying Paths →
// Permissions, or the launcher): for each, which roles may do it, and, for any player, yes or no whatever their role.
// GMs may always do everything. Modules check with KFP.can(user, id); anything a player asks the GM to do is checked
// again on the GM's side (a player could send anything).

import {HUB_ID} from "./const.js";

export const PERMISSIONS_SETTING = "permissions";

/** Who may do something by default: a role and the ones above it (Foundry's user roles), or only GMs. */
export const LEVELS = {
  PLAYER: "KFP.Permissions.Level.Player",
  TRUSTED: "KFP.Permissions.Level.Trusted",
  ASSISTANT: "KFP.Permissions.Level.Assistant",
  GAMEMASTER: "KFP.Permissions.Level.GM"
};

/**
 * @typedef {object} Capability
 * @property {string} id              Unique (prefix it with the module's short name: "kpe.cast")
 * @property {string} module          The module that asks for it
 * @property {string} label           What it lets someone do ("Cast effects")
 * @property {string} [hint]
 * @property {string|(() => string)} [default="PLAYER"]   A LEVELS key (a function: worked out when asked, e.g. from
 *                                                        an older setting of the module)
 */

export class Permissions {
  /** @type {Map<string, Capability>} */
  static #caps = new Map();

  /** Register something players can be allowed to do. */
  static register(def) {
    if ( !def?.id || !def.label ) throw new Error("A permission needs an id and a label");
    this.#caps.set(def.id, {module: HUB_ID, default: "PLAYER", ...def});
  }

  /** Everything that can be allowed, by module. */
  static list() {
    return [...this.#caps.values()].sort((a, b) => a.module.localeCompare(b.module) || a.label.localeCompare(b.label));
  }

  static get(id) {
    return this.#caps.get(id) ?? null;
  }

  /** What the GM chose: {roles: {[id]: level}, users: {[userId]: {[id]: true|false}}}. */
  static stored() {
    let v = null;
    try {
      v = game.settings.get(HUB_ID, PERMISSIONS_SETTING);
    } catch(err) {
      v = null;
    }
    return {roles: {...(v?.roles ?? {})}, users: {...(v?.users ?? {})}};
  }

  /** Who may do it unless the GM chose otherwise (the module's own default). */
  static defaultOf(id) {
    const cap = this.#caps.get(id);
    const d = typeof cap?.default === "function" ? cap.default() : cap?.default;
    return d in LEVELS ? d : "GAMEMASTER";
  }

  /** Who may do it by default now (the GM's choice, else the module's). */
  static levelOf(id) {
    const chosen = this.stored().roles[id];
    return chosen in LEVELS ? chosen : this.defaultOf(id);
  }

  /** A player's own answer for it: true, false, or null (as their role says). */
  static choiceOf(user, id) {
    const v = this.stored().users[user?.id ?? user]?.[id];
    return (v === true) || (v === false) ? v : null;
  }

  /**
   * May this user do it? GMs may always; a player answer the GM gave wins; else their role decides. Unknown ids: only
   * GMs (a module asking about something it never registered gets the safe answer).
   * @param {User|string} user
   * @param {string} id
   */
  static can(user, id) {
    user = typeof user === "string" ? game.users?.get(user) : user;
    if ( !user ) return false;
    if ( user.isGM ) return true;
    if ( !this.#caps.has(id) ) return false;
    const own = this.choiceOf(user, id);
    if ( own !== null ) return own;
    const level = this.levelOf(id);
    if ( level === "GAMEMASTER" ) return false;
    const roles = CONST.USER_ROLES ?? {PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4};
    return (user.role ?? 0) >= (roles[level] ?? 99);
  }

  /** Throw (with a message the player sees) unless the user may do it. For the GM's side of a player's request. */
  static assert(user, id) {
    if ( this.can(user, id) ) return;
    const label = this.#caps.get(id)?.label ?? id;
    throw new Error(game.i18n.format("KFP.Permissions.Denied", {what: game.i18n.localize(label)}));
  }

  /** Save the GM's choices (GM only). */
  static async save(value) {
    const clean = {roles: {}, users: {}};
    for ( const [id, level] of Object.entries(value?.roles ?? {}) ) {
      if ( this.#caps.has(id) && (level in LEVELS) ) clean.roles[id] = level;
    }
    for ( const [userId, answers] of Object.entries(value?.users ?? {}) ) {
      if ( !game.users?.get(userId) ) continue;
      const mine = {};
      for ( const [id, v] of Object.entries(answers ?? {}) ) if ( this.#caps.has(id) && ((v === true) || (v === false)) ) mine[id] = v;
      if ( Object.keys(mine).length ) clean.users[userId] = mine;
    }
    await game.settings.set(HUB_ID, PERMISSIONS_SETTING, clean);
    return clean;
  }
}

/* -------------------------------------------- */
/*  The page                                    */
/* -------------------------------------------- */

const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;

/** The GM's Permissions page: for each thing, who may do it by default, and any player's own answer. */
export class PermissionsConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "kfp-permissions",
    // (Always dark: the family's colours are made for it, whatever the interface theme)
    classes: ["themed", "theme-dark", "kfp-app", "kfp-permissions"],
    window: {title: "KFP.Permissions.Title", icon: "fa-solid fa-user-shield", resizable: true},
    position: {width: 760, height: "auto"},
    actions: {
      save: PermissionsConfig.#onSave,
      reset: PermissionsConfig.#onReset
    }
  };

  static PARTS = {
    main: {template: `modules/${HUB_ID}/templates/permissions.hbs`, scrollable: [".kfp-perm-scroll"]}
  };

  static #instance = null;

  static open() {
    if ( !game.user.isGM ) return null;
    this.#instance ??= new this();
    this.#instance.render({force: true});
    return this.#instance;
  }

  /** Unsaved choices on the page ({roles, users}), or null. */
  #draft = null;

  /** @override */
  async _prepareContext(_options) {
    const stored = this.#draft ?? Permissions.stored();
    const players = (game.users?.filter?.(u => !u.isGM) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    const modules = new Map();
    for ( const cap of Permissions.list() ) {
      const title = game.modules?.get(cap.module)?.title ?? cap.module;
      if ( !modules.has(cap.module) ) modules.set(cap.module, {title, caps: []});
      const level = (stored.roles[cap.id] in LEVELS) ? stored.roles[cap.id] : Permissions.defaultOf(cap.id);
      modules.get(cap.module).caps.push({
        id: cap.id, label: cap.label, hint: cap.hint ?? "",
        levels: Object.entries(LEVELS).map(([value, label]) => ({value, label, selected: value === level})),
        users: players.map(u => {
          const v = stored.users[u.id]?.[cap.id];
          return {id: u.id, choice: v === true ? "yes" : (v === false ? "no" : "")};
        })
      });
    }
    return {modules: [...modules.values()], players: players.map(u => ({id: u.id, name: u.name})), dirty: !!this.#draft,
      empty: !modules.size};
  }

  /** @override */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.element.addEventListener("change", event => {
      if ( event.target?.tagName !== "SELECT" ) return;
      this.#draft = this.#read();
      this.render();
    });
  }

  /** What the page shows now. */
  #read() {
    const out = {roles: {}, users: {}};
    for ( const el of this.element.querySelectorAll("select[data-level]") ) out.roles[el.dataset.level] = el.value;
    for ( const el of this.element.querySelectorAll("select[data-user]") ) {
      if ( !el.value ) continue;
      (out.users[el.dataset.user] ??= {})[el.dataset.cap] = el.value === "yes";
    }
    return out;
  }

  static async #onSave() {
    await Permissions.save(this.#read());
    this.#draft = null;
    ui.notifications?.info("KFP.Permissions.Saved", {localize: true});
    this.render();
  }

  static async #onReset() {
    this.#draft = {roles: {}, users: {}};
    this.render();
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    PermissionsConfig.#instance = null;
  }
}

/** The settings menu entry that opens the page (it can't be a plain class: Foundry makes a new one each time). */
export class PermissionsMenu extends ApplicationV2 {
  render() {
    PermissionsConfig.open();
    return this;
  }
}
