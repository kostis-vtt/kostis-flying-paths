# Changelog

The module got its own repository at version 1.2.0; the entries before it are summaries.

## 1.4.1

- The guide: a searchable manual with a chapter for each module of the family (a chapter opens once its module is
  installed and enabled). Open it with the ? button in the Kostis's Flying Paths controls, the launcher, or the ? in
  any tool's guide (which opens that tool's own section). Search with the box at its top or Ctrl+F in it; the arrows
  (or Enter) step through every match. Members add their chapters with `KFP.manual.register`.

## 1.4.0

- Tool guides: while a map tool of the family is in use, a panel at the bottom of the screen says what each click,
  drag and right-click does, with buttons for everything the tool does (so the mouse alone will do). Tools describe
  it with `help`; it also becomes their hover card in the scene controls.
- History: a window listing every step that can be undone on the scene; click one to undo back to it (the clock
  button in the controls, `KFP.openHistory()`).
- Tools can follow the pointer (`canvas.move`), for previews under the cursor.
- Tools in a module's own scene controls can show the guide too (`KFP.guide.show(tool)`, `hide`, `toolclip`); it goes
  away by itself when the user leaves that tool.
- Each scene keeps its own 100 undo steps (a busy scene no longer pushes another's out), and quick series of brush
  clicks can be one step (`KFP.history.push(label, undo, {merge: key})`).
- A step whose undo finds nothing left to undo (it returns false: already undone another way) no longer uses up a
  Ctrl+Z: the step before it is undone instead.
- A quick second click on a tool without a double-click is a click (it was lost); quick right-clicks all count.
- Tools can set the selection the family uses (`KFP.selection.set(tokens)`), so a token can be picked with the mouse
  while these controls are in use.
- The guide sits above open windows, and its buttons show which is the main one, which are risky and which can't be
  used right now. The launcher and History windows stay dark in the light interface theme.
- The launcher gets out of the way when you open something from it, and only offers what you may open
  (`registerSubmodule({canOpen})`). It no longer fails when opened for the first time.
- Permissions: one page (Configure Settings, or the launcher) where the GM decides what players may do in the
  family's modules: for each thing, who may (a role and up, or only the GM), and yes or no for any player. Modules
  register what can be allowed (`KFP.permissions.register`) and check it (`KFP.can(user, id)`, and
  `KFP.permissions.assert` on the GM's side of a player's request).
- A request to the GM can wait longer for work that takes time (`KFP.relay.call(name, payload, {timeout})`).
- Where generated images are saved: this server, an S3 bucket or The Forge (world settings). Uploads check Foundry's
  upload permission instead of assuming every GM has it.
- Undo: quick brush clicks merged into one step are each undone on their own, and the step counts as "nothing left"
  only if none of them did anything. The patches to Foundry's undo go through libWrapper when it is active.

## 1.3.0

- Tools in the shared controls can react to double-clicks on the map (`doubleClick`).

## 1.2.0

- Selection memory: the family's windows act on the tokens you selected last, even after you clicked into a window.
- The shared undo history (Ctrl+Z) guards against runaway depth, and uploads are checked before they are used.
