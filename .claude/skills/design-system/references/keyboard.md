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

## Molecules

| Widget           | Pattern                                | Keys                                                                                                                                                                         |
| ---------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SegmentedControl | Radio Group                            | A `radiogroup` of `role="radio"` buttons with a roving tabindex: one tab stop (the checked option, or the first). Arrows move focus and select, wrapping; Home and End jump. |
| FormRow          | none (label wiring)                    | The `Label` targets `for`; the `control` snippet receives `aria-describedby` for the description.                                                                            |
| OutputLight      | Button                                 | Space and Enter activate (native). The Lamp's hidden text names the output and its warning.                                                                                  |
| PanelHeader      | Button (fold)                          | Space and Enter fold. The button's name states the action: `Fold <title>` or `Unfold <title>`.                                                                               |
| PanelFoldedBar   | Button                                 | The whole bar is one button: a click anywhere, Space or Enter opens. Named `Open <title>`.                                                                                   |
| NavItem          | Button                                 | Space and Enter activate (native). The current item carries `aria-current="page"`.                                                                                           |
| ListRow          | Button beside controls, in a list item | The select button carries `aria-current="true"` when selected; `focusable` sets its tabindex so the list can rove focus. Controls are siblings of it.                        |
| StatRow          | none (static)                          | None. A warning tone adds a Lamp whose hidden text says so.                                                                                                                  |
| StepIndicator    | none (ordered list)                    | None. The step in progress carries `aria-current="step"`.                                                                                                                    |

### Why ListRow is not an ARIA option

A listbox option's children are presentational, so a switch (or any control) inside one fails axe's
`nested-interactive` rule, and the story tests run the accessibility check as an error. A row that
needs its own control keeps the selection target (a button) and the control as siblings inside the
`<li>`. The list moves focus between the select buttons itself (`buttonRef`, `focusable`).
