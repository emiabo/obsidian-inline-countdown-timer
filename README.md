# Inline Countdown Timer

An Obsidian plugin for displaying live countdowns and elapsed time directly in notes.

This is a maintained fork of the community plugin that keeps the original tag syntax and fixes timers not rendering in Live Preview mode. It also provides Command Palette commands for inserting the two supported timer tags.

## Features

- Render countdowns and elapsed-time timers in Reading Mode.
- Render timers in Live Preview when **Live Preview Countdown** is enabled.
- Keep the original timer syntax, so existing notes continue to work.
- Insert countdown and count-up tags from the Command Palette.
- Render timers immediately, then update visible timers every second.
- Validate dates and times instead of silently rolling invalid values forward.
- Calculate years and months using real calendar boundaries.
- Treat date-only countdown deadlines as the end of the specified date.
- Optionally round up when days or a larger unit is the smallest displayed unit.
- Customize date parsing, displayed units, separators, suffixes, and expired text.

## Usage

The two timer expressions are:

```markdown
[!TIMELEFT, START: <date>]
[!TIMEPASSED, START: <date>]
```

`TIMELEFT` shows the time remaining until the start date. If the date has passed, it shows the configured expired text.

`TIMEPASSED` shows the time elapsed since the start date and continues increasing. If its date is still in the future, it shows the configured not-started text.

### Command Palette insertion

While editing a note, open the Command Palette with `Cmd/Ctrl+P` and choose one of:

- **Insert countdown block** — inserts `[!TIMELEFT, START: ]`.
- **Insert count-up block** — inserts `[!TIMEPASSED, START: ]`.

The cursor is placed before the closing bracket so the date can be entered immediately. The commands work in both Source mode and Live Preview.

## Date formats

Numeric dates follow the **Date Format** setting:

| Example | Format |
| --- | --- |
| `[!TIMELEFT, START: 16/07/2025]` | `DD/MM/YYYY` |
| `[!TIMELEFT, START: 07/16/2025]` | `MM/DD/YYYY` |

Written month names are also supported in either order, for example:

```markdown
[!TIMELEFT, START: 16 July 2025]
[!TIMEPASSED, START: January 16 2025]
```

Month names are case-insensitive. Dates must match one of the documented numeric or written-month formats. Invalid dates, such as `31/02/2026`, remain as raw tag text so they can be corrected.

## Time formats

An optional time can follow the date. Supported examples include:

```markdown
[!TIMEPASSED, START: 16 July 2025 4am]
[!TIMEPASSED, START: 16 July 2025 04:00]
[!TIMEPASSED, START: 16 July 2025 0400]
[!TIMEPASSED, START: 16 July 2025 4]
```

If no time is supplied, `TIMELEFT` uses 11:59 PM when **Date-only countdowns end at 11:59 PM** is enabled. This makes a date-only deadline include the whole specified day. `TIMEPASSED` still begins at midnight. Dates and times are interpreted in the local timezone.

Times are validated before rendering. Twelve-hour values must use `1` through `12`; twenty-four-hour values must use `0` through `23`; and minutes must use `00` through `59`.

## Settings

The plugin settings include:

- **Date Format** — choose `DD/MM/YYYY` or `MM/DD/YYYY` for numeric dates.
- **Date-only countdowns end at 11:59 PM** — treat a `TIMELEFT` date without a time as an end-of-day deadline.
- **Round up days** — when days, months, or years are the smallest visible unit, round that unit up if hidden time remains.
- **Show Years**, **Show Months**, **Show Days**, and **Show Hours** — control the larger units.
- **Show Minutes** and **Show Seconds** — control the smaller units.
- **Shortened Format** — display units such as `2h, 12m, 4s` instead of full names.
- **Units Separator** — choose the separator between displayed units.
- **Left suffix** — text appended to `TIMELEFT` output.
- **Passed suffix** — text appended to `TIMEPASSED` output.
- **Time Expired Text** — text shown after a countdown reaches zero.
- **Not Started Text** — text shown when a count-up date is still in the future.
- **Live Preview Countdown** — render timers in Live Preview. When the cursor touches a timer, its raw syntax is shown so it remains editable.

## Live Preview behavior

Reading Mode uses Obsidian's Markdown post-processor while leaving literal examples inside code and links unchanged. Live Preview uses a CodeMirror editor extension to replace valid timer tags with rendered timer widgets while leaving the source text editable.

The current vault configuration enables Live Preview rendering. If it is disabled in another vault, turn on **Live Preview Countdown** in the plugin settings.

## Project structure

- `main.js` — plugin runtime, timer parsing/rendering, settings, and commands.
- `manifest.json` — Obsidian plugin metadata.
- `LICENSE` — MIT license and original attribution.

There is no separate build step; Obsidian loads `main.js` directly. Obsidian stores vault-specific settings in an untracked `data.json` file.

## Attribution

This project is a fork of [Kazi Aidah Haque's Inline Countdown Timer](https://github.com/Kazi-Aidah/inline-countdown-timer). It retains the original project's MIT license, copyright notice, and author metadata.
