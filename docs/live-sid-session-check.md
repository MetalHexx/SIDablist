# Session View against its blueprint

A comparison of Session View's stories with the wireframe they were designed from,
`SESSION-GRID-DECKS`, in its four states: `#fresh`, `#mix`, `#long` and `#no-device`. Sizes are
measured by a tool, the rest is read from its pictures. Nothing here runs in CI and nothing is
compared by pixel. Repeat it when a change moves the top bar's tempo and transport, the grid, its
headers and clips, the deck foot, or a kit component those draw.

## How to run it

```
node apps/storybook/tooling/compare-blueprint.mjs --mockup <the wireframe's .html file>
  [--out .dev-app/screenshots/session] [--only fresh|mix|long|no-device]
```

It needs the packages the stories import built (`pnpm --filter "@live-sid/storybook^..." build`) and
Playwright's Chromium. It starts a Storybook of its own on a free port and stops it when done.

For each state it opens the wireframe at 1920 by 1102, cut to its app below its own 22 px strip, and
the story of the same name at 1920 by 1080, both with reduced motion. In the story it gives the grid
the keyboard, as the wireframe draws its ring, and scrolls to the rows the wireframe shows. It writes
each whole and, set together with the wireframe first, the top bar, the grid's two halves, the feet
and the Library's top edge: halves side by side, wide strips one above the other. It then prints
where each part is in both, counts the whole rows with the Library open and folded and the tracks of
starting width that fit, and exits 1 while a part is more than 1 px off in a way its `ACCEPTED` list
does not explain.

The pictures are under `.dev-app/screenshots/session/`, which is not committed. Read them after
every run: the tool judges sizes only.

## Verdicts

"Matches" is within 1 px. A difference is the story's figure less the wireframe's, in pixels. Of the
row column only `x` and `width` are compared.

### `#fresh`

| Part                              | Verdict                                                        |
| --------------------------------- | -------------------------------------------------------------- |
| top bar                           | Matches                                                        |
| app mark                          | Matches                                                        |
| tempo field                       | Matches                                                        |
| Master                            | Matches                                                        |
| Auto                              | Matches                                                        |
| launch wait                       | Matches                                                        |
| Play                              | Matches                                                        |
| Stop                              | Matches                                                        |
| deck 1 header                     | Matches                                                        |
| deck 1 add track                  | Matches                                                        |
| deck 2 header                     | Matches                                                        |
| track 1 header                    | Matches                                                        |
| track 1 fold                      | Matches                                                        |
| track 2 header                    | Matches                                                        |
| deck 2 first header               | Matches                                                        |
| last track header                 | Matches                                                        |
| track 1 first slot                | Matches                                                        |
| track 1 second slot               | Matches                                                        |
| track 2 first slot                | Matches                                                        |
| deck 2 first slot                 | Matches                                                        |
| playing clip                      | Not in this state                                              |
| playing clip play                 | Not in this state                                              |
| playing clip name                 | Not in this state                                              |
| playing clip back                 | Not in this state                                              |
| playing clip bar                  | Not in this state                                              |
| playing clip mark                 | Not in this state                                              |
| waiting clip                      | Not in this state                                              |
| folded strip                      | Not in this state                                              |
| folded strip name                 | Not in this state                                              |
| deck 1 foot                       | Differs (y +8, height -8): 22 px foot controls                 |
| deck 2 foot                       | Differs (y +8, height -8): 22 px foot controls                 |
| foot names                        | Differs (y +8): 22 px foot controls                            |
| foot back                         | Differs (y +8, width -2, height -2): 22 px foot controls       |
| foot play                         | Differs (x -2, y +8, width -2, height -2): 22 px foot controls |
| foot stop                         | Differs (x -4, y +8, width -2, height -2): 22 px foot controls |
| foot ring                         | Differs (x -6, y +7): 22 px foot controls                      |
| foot time                         | Not in this state                                              |
| foot lap                          | Not in this state                                              |
| foot mute                         | Differs (y +6, width -2, height -2): 22 px foot controls       |
| foot Sync                         | Differs (x -2, y +6, height -2): 22 px foot controls           |
| foot Master                       | Differs (y +6, height -2): 22 px foot controls                 |
| foot tempo                        | Differs (y +3): 22 px foot controls                            |
| foot half                         | Differs (y +4, height -2): 22 px foot controls                 |
| foot double                       | Differs (y +4, height -2): 22 px foot controls                 |
| foot device                       | Differs (y +2, height -2): 22 px foot controls                 |
| row column                        | Matches                                                        |
| row launch                        | Matches                                                        |
| stop all                          | Differs (y +8, height -2): 22 px foot controls                 |
| add deck                          | Matches                                                        |
| Library                           | Differs (width +24): app's panels (no Developer bar)           |
| Library header                    | Differs (width +24): app's panels (no Developer bar)           |
| whole rows, Library open          | Matches: 11                                                    |
| whole rows, Library folded        | Matches: 17                                                    |
| tracks of starting width that fit | Matches: 8                                                     |

### `#mix`

| Part                              | Verdict                                                        |
| --------------------------------- | -------------------------------------------------------------- |
| top bar                           | Matches                                                        |
| app mark                          | Matches                                                        |
| tempo field                       | Matches                                                        |
| Master                            | Differs (width +1.3): kit's fonts, one width pressed or not    |
| Auto                              | Matches                                                        |
| launch wait                       | Matches                                                        |
| Play                              | Matches                                                        |
| Stop                              | Matches                                                        |
| deck 1 header                     | Matches                                                        |
| deck 1 add track                  | Matches                                                        |
| deck 2 header                     | Matches                                                        |
| track 1 header                    | Matches                                                        |
| track 1 fold                      | Matches                                                        |
| track 2 header                    | Matches                                                        |
| deck 2 first header               | Matches                                                        |
| last track header                 | Matches                                                        |
| track 1 first slot                | Matches                                                        |
| track 1 second slot               | Matches                                                        |
| track 2 first slot                | Matches                                                        |
| deck 2 first slot                 | Matches                                                        |
| playing clip                      | Matches                                                        |
| playing clip play                 | Matches                                                        |
| playing clip name                 | Matches                                                        |
| playing clip back                 | Matches                                                        |
| playing clip bar                  | Matches                                                        |
| playing clip mark                 | Matches                                                        |
| waiting clip                      | Matches                                                        |
| folded strip                      | Not in this state                                              |
| folded strip name                 | Not in this state                                              |
| deck 1 foot                       | Differs (y +8, height -8): 22 px foot controls                 |
| deck 2 foot                       | Differs (y +8, height -8): 22 px foot controls                 |
| foot names                        | Differs (y +8): 22 px foot controls                            |
| foot back                         | Differs (y +8, width -2, height -2): 22 px foot controls       |
| foot play                         | Differs (x -2, y +8, width -2, height -2): 22 px foot controls |
| foot stop                         | Differs (x -4, y +8, width -2, height -2): 22 px foot controls |
| foot ring                         | Differs (x -6, y +7): 22 px foot controls                      |
| foot time                         | Differs (y +7.4): 22 px foot controls                          |
| foot lap                          | Differs (y +7.4): 22 px foot controls                          |
| foot mute                         | Differs (y +6, width -2, height -2): 22 px foot controls       |
| foot Sync                         | Differs (x -2, y +6, height -2): 22 px foot controls           |
| foot Master                       | Differs (y +6, height -2): 22 px foot controls                 |
| foot tempo                        | Differs (y +3): 22 px foot controls                            |
| foot half                         | Differs (y +4, height -2): 22 px foot controls                 |
| foot double                       | Differs (y +4, height -2): 22 px foot controls                 |
| foot device                       | Differs (y +2, height -2): 22 px foot controls                 |
| row column                        | Matches                                                        |
| row launch                        | Matches                                                        |
| stop all                          | Differs (y +8, height -2): 22 px foot controls                 |
| add deck                          | Matches                                                        |
| Library                           | Differs (width +24): app's panels (no Developer bar)           |
| Library header                    | Differs (width +24): app's panels (no Developer bar)           |
| whole rows, Library open          | Matches: 11                                                    |
| whole rows, Library folded        | Matches: 17                                                    |
| tracks of starting width that fit | Matches: 8                                                     |

### `#long`

| Part                              | Verdict                                                        |
| --------------------------------- | -------------------------------------------------------------- |
| top bar                           | Matches                                                        |
| app mark                          | Matches                                                        |
| tempo field                       | Matches                                                        |
| Master                            | Differs (width +1.3): kit's fonts, one width pressed or not    |
| Auto                              | Matches                                                        |
| launch wait                       | Matches                                                        |
| Play                              | Matches                                                        |
| Stop                              | Matches                                                        |
| deck 1 header                     | Matches                                                        |
| deck 1 add track                  | Matches                                                        |
| deck 2 header                     | Matches                                                        |
| track 1 header                    | Matches                                                        |
| track 1 fold                      | Matches                                                        |
| track 2 header                    | Matches                                                        |
| deck 2 first header               | Matches                                                        |
| last track header                 | Matches                                                        |
| track 1 first slot                | Matches                                                        |
| track 1 second slot               | Matches                                                        |
| track 2 first slot                | Matches                                                        |
| deck 2 first slot                 | Matches                                                        |
| playing clip                      | Matches                                                        |
| playing clip play                 | Matches                                                        |
| playing clip name                 | Matches                                                        |
| playing clip back                 | Matches                                                        |
| playing clip bar                  | Matches                                                        |
| playing clip mark                 | Matches                                                        |
| waiting clip                      | Not in this state                                              |
| folded strip                      | Differs (height +8): 22 px foot controls                       |
| folded strip name                 | Differs (width +1.3): kit's fonts                              |
| deck 1 foot                       | Differs (y +8, height -8): 22 px foot controls                 |
| deck 2 foot                       | Differs (y +8, height -8): 22 px foot controls                 |
| foot names                        | Differs (y +8): 22 px foot controls                            |
| foot back                         | Differs (y +8, width -2, height -2): 22 px foot controls       |
| foot play                         | Differs (x -2, y +8, width -2, height -2): 22 px foot controls |
| foot stop                         | Differs (x -4, y +8, width -2, height -2): 22 px foot controls |
| foot ring                         | Differs (x -6, y +7): 22 px foot controls                      |
| foot time                         | Differs (y +7.4): 22 px foot controls                          |
| foot lap                          | Differs (y +7.4): 22 px foot controls                          |
| foot mute                         | Differs (y +6, width -2, height -2): 22 px foot controls       |
| foot Sync                         | Differs (x -2, y +6, height -2): 22 px foot controls           |
| foot Master                       | Differs (y +6, height -2): 22 px foot controls                 |
| foot tempo                        | Differs (y +3): 22 px foot controls                            |
| foot half                         | Differs (y +4, height -2): 22 px foot controls                 |
| foot double                       | Differs (y +4, height -2): 22 px foot controls                 |
| foot device                       | Differs (y +2, height -2): 22 px foot controls                 |
| row column                        | Matches                                                        |
| row launch                        | Matches                                                        |
| stop all                          | Differs (y +8, height -2): 22 px foot controls                 |
| add deck                          | Matches                                                        |
| Library                           | Differs (width +24): app's panels (no Developer bar)           |
| Library header                    | Differs (width +24): app's panels (no Developer bar)           |
| whole rows, Library open          | Matches: 11                                                    |
| whole rows, Library folded        | Matches: 17                                                    |
| tracks of starting width that fit | Matches: 8                                                     |

### `#no-device`

| Part                              | Verdict                                                        |
| --------------------------------- | -------------------------------------------------------------- |
| top bar                           | Matches                                                        |
| app mark                          | Matches                                                        |
| tempo field                       | Matches                                                        |
| Master                            | Differs (width +1.3): kit's fonts, one width pressed or not    |
| Auto                              | Matches                                                        |
| launch wait                       | Matches                                                        |
| Play                              | Matches                                                        |
| Stop                              | Matches                                                        |
| deck 1 header                     | Matches                                                        |
| deck 1 add track                  | Matches                                                        |
| deck 2 header                     | Matches                                                        |
| track 1 header                    | Matches                                                        |
| track 1 fold                      | Matches                                                        |
| track 2 header                    | Matches                                                        |
| deck 2 first header               | Matches                                                        |
| last track header                 | Matches                                                        |
| track 1 first slot                | Matches                                                        |
| track 1 second slot               | Matches                                                        |
| track 2 first slot                | Matches                                                        |
| deck 2 first slot                 | Matches                                                        |
| playing clip                      | Matches                                                        |
| playing clip play                 | Matches                                                        |
| playing clip name                 | Matches                                                        |
| playing clip back                 | Matches                                                        |
| playing clip bar                  | Matches                                                        |
| playing clip mark                 | Matches                                                        |
| waiting clip                      | Not in this state                                              |
| folded strip                      | Not in this state                                              |
| folded strip name                 | Not in this state                                              |
| deck 1 foot                       | Differs (y +8, height -8): 22 px foot controls                 |
| deck 2 foot                       | Differs (y +8, height -8): 22 px foot controls                 |
| foot names                        | Differs (y +8): 22 px foot controls                            |
| foot back                         | Differs (y +8, width -2, height -2): 22 px foot controls       |
| foot play                         | Differs (x -2, y +8, width -2, height -2): 22 px foot controls |
| foot stop                         | Differs (x -4, y +8, width -2, height -2): 22 px foot controls |
| foot ring                         | Differs (x -6, y +7): 22 px foot controls                      |
| foot time                         | Differs (y +7.4): 22 px foot controls                          |
| foot lap                          | Differs (y +7.4): 22 px foot controls                          |
| foot mute                         | Differs (y +6, width -2, height -2): 22 px foot controls       |
| foot Sync                         | Differs (x -2, y +6, height -2): 22 px foot controls           |
| foot Master                       | Differs (y +6, height -2): 22 px foot controls                 |
| foot tempo                        | Differs (y +3): 22 px foot controls                            |
| foot half                         | Differs (y +4, height -2): 22 px foot controls                 |
| foot double                       | Differs (y +4, height -2): 22 px foot controls                 |
| foot device                       | Differs (y +2, height -2): 22 px foot controls                 |
| row column                        | Matches                                                        |
| row launch                        | Matches                                                        |
| stop all                          | Differs (y +8, height -2): 22 px foot controls                 |
| add deck                          | Matches                                                        |
| Library                           | Differs (width +24): app's panels (no Developer bar)           |
| Library header                    | Differs (width +24): app's panels (no Developer bar)           |
| whole rows, Library open          | Matches: 11                                                    |
| whole rows, Library folded        | Matches: 17                                                    |
| tracks of starting width that fit | Matches: 8                                                     |

## What was put right

- **Top bar.** The app mark's size and place; the widths and spacing of the tempo field, Master, Auto,
  the launch wait, Play and Stop; 12 px play and stop marks; Stop's mark as quiet as its neighbors'.
- **Headers.** Add track and Fold at the wireframe's sizes, with smaller marks; a rule between
  neighboring track headers.
- **Clips.** The play button takes the whole start of the clip; Back to start and the bar moved to
  their places; the repeat mark 10 px high; larger "no beat" and "about to stop" marks.
- **Row launch.** The mark at the start of the button, and a number in the regular weight.
- **Row column.** The panel's color with a rule each side. Stop all moved from the head to the foot,
  level with the decks' transport. Add deck fills its column. Between and beside the headers and the
  feet is the view's color.
- **Rows.** One row more than fits whole, so the slots run under the foot instead of stopping short
  of it.
- **Deck foot.** The padding and the gaps; the device list 22 px high (it was 24 and stood out of its
  line); the `BPM` unit as a caption; 12 px transport marks.
- **Kit.** The device list, and with it every dropdown in the app, opens from a chevron in place of
  the browser's triangle.

## Left as they are

- **22 px controls in the foot** for 24, so the foot is 8 px shorter and its lines sit lower and a
  little closer to the start.
- **The kit's look:** its radii, fonts (wider `SYNC`, `MASTER` and `AUTO`), tooltips and theme colors
  (pressed controls nearer white, slightly different grays); a disabled control faded; a thin inner
  line inside the selection ring.
- **The kit's icons,** which differ a little in weight and size (the wave, play, pause, the speaker,
  the stop outline). The repeat mark stands in a cut of the progress bar. The warning sign of a
  missing device is in the theme's `missing` color, where the wireframe draws it white.
- **Motion:** the flash is one step weaker than the wireframe's. Both are compared with motion
  reduced.
- **Selection:** the active cell is brighter than the other selected ones, and the ring is gray while
  the grid does not have the keyboard.
- **No window buttons** in the story; the operating system draws them.
- **The app's own shell:** the view switch, output light and Settings at the end of the top bar; its
  own panels, so there is no Developer bar outside Developer mode and the grid and Library are 24 px
  wider.
- **The Library's data** and its table are the app's.
- **Where a long set opens.** The app brings the selected row just into view; the wireframe opens
  further down. The tool scrolls the story to the wireframe's rows.
- **Figures in the stories:** their scripted playback reports each tune's own tempo and offers both
  half and double time. The feet therefore read other tempos and times than the wireframe's synced
  ones, and `½` and `2×` are enabled where the wireframe has one of them off. Data of the stories,
  not design.
