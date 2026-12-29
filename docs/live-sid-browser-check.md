# The Browser against its mockups

A recorded, manual comparison of the running app with the three wireframes of the Browser work
(`BROWSER`, `SETTINGS-LIBRARY` and `DEVELOPER-PLAYER`). Nothing here runs in CI and nothing is
compared by pixel. Repeat it when a change moves the Browser, the Library settings page or the
Developer panel.

## How the states were reached

A development instance of its own (its own `LIVE_SID_USER_DATA`, `LIVE_SID_FAKE_MIDI` and debugging
port), seeded with one device named `TeensyROM 1` with one 6581, Developer mode on, the Browser 600 px
high and the Developer panel 288 px wide, as the wireframes draw them. The page was held at 1440 by 900.
Sources were added with `__liveSidDev.addFolder`: HVSC #86, and a folder of 212 altered copies that was
then renamed away to make it offline. The window controls are drawn by the OS and are not in a page
screenshot.

Screenshots are under `.dev-app/screenshots/p07/`, which is not committed.

## States

| Wireframe state                                          | Screenshot                   | Verdict                         |
| -------------------------------------------------------- | ---------------------------- | ------------------------------- |
| Browser: reading, Covers > Depeche Mode, subtune 2       | `browser-1-reading.png`      | Matches                         |
| Browser: Chip > 4 SIDs or more, dimmed, with its tooltip | `browser-2-dimmed.png`       | Matches                         |
| Browser: Browse folded away                              | `browser-3-folded.png`       | Matches                         |
| Browser: first launch                                    | `browser-4-first-launch.png` | Matches                         |
| Settings > Library: Sources                              | `settings-1-sources.png`     | Matches                         |
| Settings > Library: Browse by                            | `settings-2-browse-by.png`   | Matches                         |
| Settings > Library: Columns                              | `settings-3-columns.png`     | Matches                         |
| Developer panel: playing the selected subtune            | `developer-player.png`       | Matches, but for Inject (below) |

"Matches" means apart from the differences listed under "Left as they are".

## Deviations fixed

- **Panels.** The Browse panel inside the Browser took the Browser's edge rules: a second scrollbar,
  an extra rule above its header and its resize grip on the wrong side.
- **Tooltips.** Every tooltip opened in the window's top-left corner, and a row's tooltip was dropped
  each time the table's data was refreshed. A row's tooltip now sits under its start.
- **Table.** Header on the panel's colour; a chevron for the sorted column; a rule under each row; a
  tint and a shallower indent for subtune rows; ordinals aligned; fainter dimmed rows; the small
  playing dot; room for `Length` and `Subtunes` with the Developer panel open; `—` for an unknown chip
  or clock.
- **Tree.** Inset, rounded rows; smaller icons; no icon on the nodes under a grouping, the songs under
  Covers apart; the `Offline` tag as a muted pill.
- **Breadcrumb and reading status.** The breadcrumb's height and padding, its last step no longer
  bold; the full-width progress bar; figures in the interface font, tabular.
- **First launch.** The plus on `Add a folder`; the larger, lighter folder glyph and title.
- **Sources.** The note first and a small `Add folder` at the end; `Offline` before the tune count;
  the full-width progress bar; a muted folder glyph.
- **Browse by and Columns.** Ruled switch rows with their hints beside the label, in two columns.
- **Developer panel.** Padding around the panel; ruled Timing and Stress rows aligned with their
  headings; the small status lamp and button icons.

## Left as they are

- **The window's own chrome is the shell's, which the Browser work did not change:** the top bar (view
  names, their place, the OUT light), the view's name, a panel header's fold button sitting at the
  panel's docked edge (the wireframes put the Browser's and Browse's at the far end) with a rule under
  each header, the settings dialog's colour, size and navigation without icons, and the outlined
  segmented control.
- **Panel sizes.** The defaults stay a 320 px Browser and a 264 px Developer panel; both are dragged
  and remembered.
- **Inject is disabled while a library tune plays,** where the wireframe draws it enabled. Playback
  injects a late frame into Test only, so enabling it needs playback work, not a change of look.
- **Timing figures** keep the panel's two decimals and unsigned drift.
- **Data, not design:** every node shows its count of tunes, so groupings the wireframe leaves bare
  have one; songs under an artist are in name order; the figures are HVSC's.
- **The rule between the tree's blocks** is a full row high, because the tree draws rows of one height.
