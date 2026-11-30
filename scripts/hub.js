// Kostis's Flying Paths — the hub that ties the family together.
//
// Members register in the "kostisFlyingPaths.register" hook (fired once during setup):
//   Hooks.once("kostisFlyingPaths.register", kfp => {
//     kfp.registerSubmodule({id: "my-module", open: () => ...});
//     kfp.registerTool({name: "myTool", submodule: "my-module", title: "...", icon: "...", canvas: {click: (e, p) => ...}});
//   });

import {CONTROL_NAME, FAMILY, HUB_ID, HUB_TITLE, LAYER_NAME, NO_HISTORY} from "./const.js";
import {Registry} from "./registry.js";
import {Relay} from "./relay.js";
import {Storage} from "./storage.js";
import {UndoStack, guardHistory} from "./history.js";
import {KfpLayer} from "./layer.js";
import {ToolGuide} from "./guide.js";
import {HistoryPanel} from "./history-panel.js";
import {Launcher} from "./launcher.js";
import {Selection} from "./selection.js";
import {PERMISSIONS_SETTING, Permissions, PermissionsConfig, PermissionsMenu} from "./permissions.js";
import {Manual, ManualWindow} from "./manual.js";
import {Rng, hash32, hashId, mulberry32} from "./math/rng.js";
import {Perlin, Worley, fbm, ridged, warped} from "./math/noise.js";
import * as color from "./math/color.js";

const api = {
  id: HUB_ID,
  title: HUB_TITLE,
  family: FAMILY,
  /** Pass `{[api.NO_HISTORY]: true}` in document operation options to keep them out of Ctrl+Z. */
  NO_HISTORY,
  LAYER_NAME,
  CONTROL_NAME,
  registerSubmodule: def => Registry.registerSubmodule(def),
  registerTool: def => Registry.registerTool(def),
  unregisterTool: name => Registry.unregisterTool(name),
  /** The shared canvas layer (null before the canvas is ready). */
  get layer() {
    return canvas?.[LAYER_NAME] ?? null;
  },
  /** The History window: every undoable step on the scene; click one to undo back to it. */
  openHistory: () => HistoryPanel.open(),
  /**
   * The active map tool's guide (what each click does, with buttons). Tools call refresh() when what they can do
   * changes (a line started, a point picked).
   */
  guide: {
    refresh: () => ToolGuide.refresh(),
    /**
     * Show the guide of a tool that lives outside the family's controls (a module's own scene-control group). The
     * tool is {name, title, help, control, done?}: `control` and `name` are its scene-control group and tool, so
     * the guide goes away when the user leaves them; `done` is what the guide's Done button does.
     */
    show: tool => ToolGuide.show(tool),
    /** Hide the guide (only if it is this tool's, when one is given). */
    hide: tool => {
      if ( !tool || (ToolGuide.current === tool) ) ToolGuide.hide();
    },
    /** A tool's guide as a Foundry toolclip (the card shown when the tool is hovered in the scene controls). */
    toolclip: tool => ToolGuide.toolclip(tool)
  },
  /** Activate the shared layer with one of the registered tools. */
  activateTool(name) {
    if ( !canvas?.ready ) return;
    ui.controls.activate({control: CONTROL_NAME, tool: name});
  },
  openLauncher: () => Launcher.open(),
  relay: {
    register: (name, handler) => Relay.register(name, handler),
    call: (name, payload, options) => Relay.call(name, payload, options)
  },
  storage: Storage,
  /**
   * The tokens selected on the map. Foundry releases them when our controls are activated, so tools that act on
   * "the selected tokens" use this: the live selection, or the last one made on the token layer.
   * @example const caster = KFP.selection.tokens()[0];
   */
  selection: Selection,
  /**
   * The family's undo history (Ctrl+Z on the Kostis's Flying Paths controls).
   * @example KFP.history.push("Place 3 orbs", () => scene.deleteEmbeddedDocuments("Token", ids, {kfpNoHistory: true}))
   */
  history: {
    push: (label, undo, options) => UndoStack.push(label, undo, options),
    undo: () => UndoStack.undo(),
    peek: () => UndoStack.peek(),
    /** The steps that can be undone on the viewed scene, newest first. */
    list: () => UndoStack.list(),
    /** Undo back to a step (it and every newer one). */
    undoTo: step => UndoStack.undoTo(step),
    clear: sceneId => UndoStack.clear(sceneId)
  },
  /**
   * Who may do what: modules register what players can be allowed to do; the GM decides (Permissions page).
   * @example KFP.permissions.register({id: "my.thing", module: "my-module", label: "Do the thing", default: "PLAYER"})
   * @example if ( !KFP.can(game.user, "my.thing") ) return;   // and on the GM's side of a request: KFP.permissions.assert(user, "my.thing")
   */
  permissions: {
    register: def => Permissions.register(def),
    can: (user, id) => Permissions.can(user, id),
    assert: (user, id) => Permissions.assert(user, id),
    list: () => Permissions.list(),
    open: () => PermissionsConfig.open()
  },
  can: (user, id) => Permissions.can(user, id),
  /**
   * The guide: a chapter per member, searchable. Members register their chapter; open it at a section.
   * @example KFP.manual.register({module: "my-module", title: "My module", sections: [{id: "start", title: "Start", file: "start.html"}]})
   * @example KFP.manual.open({module: "my-module", section: "start"})
   */
  manual: {
    register: def => Manual.register(def),
    open: (options={}) => ManualWindow.open(options)
  },
  math: {Rng, hash32, hashId, mulberry32, Perlin, Worley, fbm, ridged, warped, color}
};

Hooks.once("init", () => {
  game.modules.get(HUB_ID).api = api;
  globalThis.KFP = api;

  game.settings.register(HUB_ID, "assetSource", {
    name: "KFP.Settings.AssetSource.Name",
    hint: "KFP.Settings.AssetSource.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {data: "KFP.Settings.AssetSource.Data", s3: "KFP.Settings.AssetSource.S3", forgevtt: "KFP.Settings.AssetSource.Forge"},
    default: "data"
  });
  game.settings.register(HUB_ID, "assetBucket", {
    name: "KFP.Settings.AssetBucket.Name",
    hint: "KFP.Settings.AssetBucket.Hint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });
  game.settings.register(HUB_ID, "assetFolder", {
    name: "KFP.Settings.AssetFolder.Name",
    hint: "KFP.Settings.AssetFolder.Hint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });

  game.settings.register(HUB_ID, PERMISSIONS_SETTING, {
    scope: "world", config: false, type: Object, default: {},
    // (What players may do changed: the tools they see follow)
    onChange: () => {
      ui.controls?.render?.({reset: true});
      Hooks.callAll("kostisFlyingPaths.permissions");
    }
  });
  game.settings.registerMenu(HUB_ID, "permissionsMenu", {
    name: "KFP.Permissions.Menu", label: "KFP.Permissions.MenuLabel", hint: "KFP.Permissions.MenuHint",
    icon: "fa-solid fa-user-shield", type: PermissionsMenu, restricted: true
  });

  game.keybindings.register(HUB_ID, "openLauncher", {
    name: "KFP.Keybindings.OpenLauncher",
    editable: [],
    onDown: () => {
      Launcher.open();
      return true;
    }
  });

  CONFIG.Canvas.layers[LAYER_NAME] = {layerClass: KfpLayer, group: "interface"};
  Relay.listen();
  foundry.applications.handlebars.loadTemplates([`modules/${HUB_ID}/templates/launcher.hbs`, `modules/${HUB_ID}/templates/permissions.hbs`,
    `modules/${HUB_ID}/templates/manual.hbs`]);
  // The hub's own chapter of the guide (members add theirs in kostisFlyingPaths.register)
  Manual.register({
    module: HUB_ID, title: "KFP.Manual.Hub.Title", icon: "fa-solid fa-feather-pointed", order: 0,
    sections: [
      {id: "start", title: "KFP.Manual.Hub.Start", file: "start.html"},
      {id: "controls", title: "KFP.Manual.Hub.Controls", file: "controls.html"},
      {id: "undo", title: "KFP.Manual.Hub.Undo", file: "undo.html"},
      {id: "permissions", title: "KFP.Manual.Hub.Permissions", file: "permissions.html"},
      {id: "launcher", title: "KFP.Manual.Hub.Launcher", file: "launcher.html"},
      {id: "settings", title: "KFP.Manual.Hub.Settings", file: "settings.html"},
      {id: "trouble", title: "KFP.Manual.Hub.Trouble", file: "trouble.html"}
    ]
  });
});

Hooks.once("setup", () => {
  guardHistory();
  Hooks.callAll("kostisFlyingPaths.register", api);
});

