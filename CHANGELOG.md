# Changelog

The module got its own repository at version 1.2.0; the entries before it are summaries.

## 1.4.0

- Tool guides: while a map tool of the family is in use, a panel at the bottom of the screen says what each click,
  drag and right-click does, with buttons for everything the tool does (so the mouse alone will do). Tools describe
  it with `help`; it also becomes their hover card in the scene controls.
- History: a window listing every step that can be undone on the scene; click one to undo back to it (the clock
  button in the controls, `KFP.openHistory()`).
- Tools can follow the pointer (`canvas.move`), for previews under the cursor.

## 1.3.0

- Tools in the shared controls can react to double-clicks on the map (`doubleClick`).

## 1.2.0

- Selection memory: the family's windows act on the tokens you selected last, even after you clicked into a window.
- The shared undo history (Ctrl+Z) guards against runaway depth, and uploads are checked before they are used.
