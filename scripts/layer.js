// The shared "Kostis's Flying Paths" canvas layer: one scene-control group whose tools are contributed by the
// family's modules. Canvas input is routed to whichever registered tool is active (clicks, drags, and the pointer's
// moves for tools that follow it), each module gets its own overlay container to draw previews into, and the active
// tool's guide (what each click does, with buttons for everything) shows at the bottom of the screen.

import {CONTROL_NAME, HUB_TITLE, LAYER_NAME} from "./const.js";
import {Registry} from "./registry.js";
import {UndoStack} from "./history.js";
import {ToolGuide} from "./guide.js";

export class KfpLayer extends foundry.canvas.layers.InteractionLayer {

  /** @inheritDoc */
  static get layerOptions() {
    return Object.assign(super.layerOptions, {name: LAYER_NAME, zIndex: 660});
  }

  /** @override */
  static prepareSceneControls() {
    const tools = {
      kfpSelect: {
        name: "kfpSelect", order: 0, title: "KFP.Tools.Select", icon: "fa-solid fa-arrow-pointer"
      }
    };
    for ( const t of Registry.sortedTools() ) {
      if ( t.visible && !t.visible() ) continue;
      const tool = {name: t.name, order: t.order, title: t.title, icon: t.icon};
      // The card Foundry shows when the tool is hovered: the tool's own, or its guide's text
      const toolclip = t.toolclip ?? ToolGuide.toolclip(t);
      if ( toolclip ) tool.toolclip = toolclip;
      if ( t.button ) {
        tool.button = true;
        tool.onChange = (event, active) => t.onChange?.(event, active);
      } else if ( t.toggle ) {
        tool.toggle = true;
        tool.active = !!t.active?.();
        tool.onChange = (event, active) => t.onChange?.(event, active);
      }
      tools[t.name] = tool;
    }
    tools.kfpManual = {
      name: "kfpManual", order: 998, title: "KFP.Tools.Manual", icon: "fa-solid fa-circle-question", button: true,
      toolclip: {heading: "KFP.Tools.Manual", items: [{paragraph: "KFP.Manual.SearchHint"}]},
      onChange: () => game.modules.get("kostis-flying-paths").api.manual.open()
    };
    tools.kfpHistory = {
      name: "kfpHistory", order: 999, title: "KFP.Tools.History", icon: "fa-solid fa-clock-rotate-left", button: true,
      toolclip: {heading: "KFP.Tools.History", items: [{paragraph: "KFP.Toolclip.History"}]},
      onChange: () => game.modules.get("kostis-flying-paths").api.openHistory()
    };
    tools.kfpLauncher = {
      name: "kfpLauncher", order: 1000, title: "KFP.Tools.Launcher", icon: "fa-solid fa-feather-pointed", button: true,
      onChange: () => game.modules.get("kostis-flying-paths").api.openLauncher()
    };
    const anyForPlayers = Registry.sortedTools().some(t => !t.button && (!t.visible || t.visible()));
    return {
      name: CONTROL_NAME,
      order: 21,
      title: HUB_TITLE,
      layer: LAYER_NAME,
      icon: "fa-solid fa-feather-pointed",
      visible: game.user.isGM || anyForPlayers,
      activeTool: "kfpSelect",
      onChange: (_event, active) => {
        if ( active ) canvas[LAYER_NAME]?.activate();
      },
      onToolChange: (event, tool, active) => canvas[LAYER_NAME]?.#onToolChange(event, tool.name, active),
      tools
    };
  }

  /* -------------------------------------------- */

  /** @type {Map<string, PIXI.Container>} */
  #overlays = new Map();

  /** Overlay container for one module's previews (created on demand, drawn above the map). */
  overlay(id) {
    let c = this.#overlays.get(id);
    if ( !c || c.destroyed ) {
      c = this.addChild(new PIXI.Container());
      c.eventMode = "none";
      this.#overlays.set(id, c);
    }
    return c;
  }

  /** The registered tool that is currently active on this layer, if any. */
  get tool() {
    if ( !this.active ) return null;
    return Registry.tools.get(game.activeTool) ?? null;
  }

  /** @inheritDoc */
  async _draw(options) {
    await super._draw(options);
    this.#overlays.clear();
  }

  /** @inheritDoc */
  async _tearDown(options) {
    this.#overlays.clear();
    return super._tearDown(options);
  }

  /**
   * The registered tool whose canvas handlers are switched on. Entering the controls reaches us twice (the layer
   * activates, then SceneControls reports the tool change), and so does leaving: each tool hears it once.
   * @type {string|null}
   */
  #current = null;

  #switchTo(name, event) {
    if ( name === this.#current ) return;
    if ( this.#current ) Registry.tools.get(this.#current)?.canvas?.deactivate?.(event);
    this.#current = Registry.tools.get(name)?.canvas ? name : null;
    if ( this.#current ) Registry.tools.get(name).canvas.activate?.(event);
    ToolGuide.show(this.#current ? Registry.tools.get(this.#current) : null);
  }

  /** A drag is under way (the tool hears dragMove: not move as well). */
  #dragging = false;

  /** The pointer moved over the canvas: tools that follow it (a preview under the cursor) hear where it is. */
  #onPointerMove = event => {
    const fn = this.tool?.canvas?.move;
    if ( !fn || this.#dragging || !canvas.ready ) return;
    const p = canvas.canvasCoordinatesFromClient?.({x: event.clientX, y: event.clientY});
    if ( p ) fn(event, {x: p.x, y: p.y});
  };

  /** @inheritDoc */
  _activate() {
    super._activate?.();
    canvas.app?.view?.addEventListener?.("pointermove", this.#onPointerMove);
    this.#switchTo(game.activeTool);
  }

  /** @inheritDoc */
  _deactivate() {
    super._deactivate?.();
    canvas.app?.view?.removeEventListener?.("pointermove", this.#onPointerMove);
    this.#switchTo(null);
  }

  #onToolChange(event, name, active) {
    if ( active ) {
      if ( this.active ) this.#switchTo(name, event);
    } else if ( name === this.#current ) this.#switchTo(null, event);
  }

  /* -------------------------------------------- */
  /*  Input routing                               */
  /* -------------------------------------------- */

  #point(event) {
    const o = event.interactionData?.origin ?? canvas.mousePosition;
    return {x: o.x, y: o.y};
  }

  #route(handler, event, point) {
    const fn = this.tool?.canvas?.[handler];
    if ( !fn ) return false;
    fn(event, point ?? this.#point(event));
    return true;
  }

  /** Ctrl+Z: undo the family's latest step. */
  _onUndoKey(event) {
    if ( !UndoStack.peek() ) return false;
    UndoStack.undo();
    return true;
  }

  /** @override */
  _onClickLeft(event) {
    if ( !this.#route("click", event) ) super._onClickLeft?.(event);
  }

  /** @override */
  _onClickLeft2(event) {
    // (Two quick clicks: a tool without a double-click hears the second one as a click)
    if ( !this.#route("doubleClick", event) && !this.#route("click", event) ) super._onClickLeft2?.(event);
  }

  /** @override */
  _onClickRight(event) {
    if ( !this.#route("rightClick", event) ) super._onClickRight?.(event);
  }

  /** @override */
  _onClickRight2(event) {
    if ( !this.#route("rightClick", event) ) super._onClickRight2?.(event);
  }

  /** @override */
  _canDragLeftStart(user, event) {
    return !!this.tool?.canvas?.dragStart;
  }

  /** @override */
  _onDragLeftStart(event) {
    this.#dragging = this.#route("dragStart", event);
  }

  /** @override */
  _onDragLeftMove(event) {
    const d = event.interactionData?.destination ?? canvas.mousePosition;
    this.#route("dragMove", event, {x: d.x, y: d.y});
  }

  /** @override */
  _onDragLeftDrop(event) {
    this.#dragging = false;
    const d = event.interactionData?.destination ?? canvas.mousePosition;
    this.#route("dragDrop", event, {x: d.x, y: d.y});
  }

  /** @override */
  _onDragLeftCancel(event) {
    this.#dragging = false;
    this.#route("dragCancel", event);
  }
}
