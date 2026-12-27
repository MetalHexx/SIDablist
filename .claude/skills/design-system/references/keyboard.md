# Keyboard and patterns

One entry per widget: the W3C ARIA Authoring Practices pattern it follows and the keys it answers.
Grown as each widget lands; add the entry in the same change as the component.

| Widget                            | Pattern                         | Keys                                                                                                                                                               |
| --------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Button, IconButton                | Button                          | Space and Enter activate (native). `pressed` makes it a toggle: `aria-pressed`. An icon-only button needs `label` for its name.                                    |
| Switch                            | Switch                          | Space and Enter toggle (native `<button role="switch">`, `aria-checked`). Named by `label` or `labelledby`.                                                        |
| TextField                         | Textbox (native `<input>`)      | Native editing. `invalid` sets `aria-invalid`. Named by a `Label` or `aria-label`.                                                                                 |
| Select                            | Native `<select>` (base-select) | Native: Space, Enter, Arrow keys, type-ahead, Escape. Named like a TextField.                                                                                      |
| ResizeGrip                        | Window Splitter                 | Focusable `separator` with `aria-valuenow                                                                                                                          | min | max`. Arrows along its axis step 10, Home and End go to `min`and`max`. Drag uses pointer capture. |
| Tooltip                           | Tooltip                         | Shows on focus at once and on hover after a delay; Escape, blur, pointer leave and press hide it. The trigger gets `aria-describedby`. The tip is never focusable. |
| Label, Icon, Badge, Lamp, Readout | none (static)                   | None. A `Lamp` carries its state as visually hidden text; an `Icon` is hidden unless it has a `label`.                                                             |
