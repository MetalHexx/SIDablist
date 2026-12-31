# The Browser against its mockups

A recorded, manual comparison of the running app with the wireframes of the Browser work
(`BROWSER`, `SETTINGS-LIBRARY`, `DEVELOPER-PLAYER` and `SEARCH`). Nothing here runs in CI and nothing
is compared by pixel. Repeat it when a change moves the Browser, its search, the Library settings page
or the Developer panel.

## How the states were reached

A development instance of its own (its own `LIVE_SID_USER_DATA`, `LIVE_SID_FAKE_MIDI` and debugging
port), seeded with one device named `TeensyROM 1` with one 6581, Developer mode on, the Browser 600 px
high and the Developer panel 288 px wide, as the wireframes draw them. The page was held at 1440 by 900.
Sources were added with `__liveSidDev.addFolder`: HVSC #86, and a folder of 212 altered copies that was
then renamed away to make it offline. The window controls are drawn by the OS and are not in a page
screenshot.

Screenshots are under `.dev-app/screenshots/p07/`, which is not committed.

## States

| Wireframe state                                          | Screenshot                   | Verdict |
| -------------------------------------------------------- | ---------------------------- | ------- |
| Browser: reading, Covers > Depeche Mode, subtune 2       | `browser-1-reading.png`      | Matches |
| Browser: Chip > 4 SIDs or more, dimmed, with its tooltip | `browser-2-dimmed.png`       | Matches |
| Browser: Browse folded away                              | `browser-3-folded.png`       | Matches |
| Browser: first launch                                    | `browser-4-first-launch.png` | Matches |
| Settings > Library: Sources                              | `settings-1-sources.png`     | Matches |
| Settings > Library: Browse by                            | `settings-2-browse-by.png`   | Matches |
| Settings > Library: Columns                              | `settings-3-columns.png`     | Matches |
| Developer panel: playing the selected subtune            | `developer-player.png`       | Matches |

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

- **Panel headers.** The fold button ends every header, as the wireframes draw the Browser's and
  Browse's, whichever edge the panel is docked to.
- **Top bar.** The app mark at the start (not on macOS, where the traffic lights are); the view switch
  at the end, before the output light and Settings; the views named `Session`, `Arrangement` and
  `DJ`, which is also the name each view shows; the output light with its `OUT` caption and a
  tinted warning state (a `warning-tint` token in both themes).
- **Segmented control.** A tray in the muted colour with the chosen option raised on its own tint and
  edge, as the wireframes' tabs are, in place of the outlined group.
- **Settings dialog.** The page's colour, up to 900 by 600 px and within 94% by 90% of the window,
  and an icon for each page in its navigation (`NavItem` takes an optional `icon`).
- **Inject.** Playback injects a late frame into a library tune as it does into Test, so the button is
  enabled while either plays.

The screenshots were retaken for Settings > Library > Sources, the Browser with a tune selected and
playing, and the Developer panel's player. The other states differ from those in their content only,
which this pass did not touch.

## Left as they are

- **The window's own controls** (minimize, maximize, close) are drawn by the operating system.
- **Panel sizes.** The defaults stay a 320 px Browser and a 264 px Developer panel; both are dragged
  and remembered.
- **Timing figures** keep the panel's two decimals and unsigned drift.
- **Data, not design:** every node shows its count of tunes, so groupings the wireframe leaves bare
  have one; songs under an artist are in name order; the figures are HVSC's.
- **The rule between the tree's blocks** is a full row high, because the tree draws rows of one height.

## Search

The five states of the search wireframe, at 1440 by 900 with the Library 600 px high, on a copy of an
installed library of 61,722 tunes plus a folder of one. Screenshots are under
`.dev-app/screenshots/search/`, which is not committed.

| Wireframe state                                   | Screenshot     | Verdict |
| ------------------------------------------------- | -------------- | ------- |
| Not searching, beside a folder being read         | `search-1.png` | Matches |
| Typing `commando`: counts, best match, no sorting | `search-2.png` | Matches |
| Narrowed by Covers > Rob Hubbard, All held on top | `search-3.png` | Matches |
| `monty depeche`: no tune has every word           | `search-4.png` | Matches |
| Nothing matches                                   | `search-5.png` | Matches |

Nothing was changed for them. Left as they are:

- **The shortcut reads `Ctrl+F`,** as the app writes every key, where the wireframe has `Ctrl F`.
- **The focused box has the design system's focus ring,** as every field does, outside the one border
  the wireframe draws.
- **The Key and Length icons differ:** the wireframe draws Key as a clock and Length as a slanted
  ruler; the app draws a key and a flat ruler.
- **The rule under `SOURCES` sits beside the heading,** where the wireframe puts it on the row below.
- **An unknown chip or clock is blank,** not the wireframe's dash: decided after the first comparison
  above.
- **Chip's children are in the app's order,** with `2 SIDs` last.
- **Data, not design:** lengths differ by a second, matches with the same title can swap places (the
  two "Bionic Commando" tunes by Tim Follin, 1988, and Kent Patfield, 2020, are in opposite order), and
  the fixture's folder is listed, at 0 while searching.
