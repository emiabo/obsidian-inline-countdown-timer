# Inline Countdown Timer

An Obsidian plugin for displaying live countdowns and elapsed time directly in notes.

This is a maintained fork of the community plugin that keeps the original tag syntax and fixes timers not rendering in Live Preview mode. It also provides Command Palette commands for inserting the two supported timer tags.

## Features

- Render countdowns and elapsed-time timers in Reading Mode.
- Render timers in Live Preview when **Live Preview Countdown** is enabled.
- Keep the original timer syntax, so existing notes continue to work.
- Insert countdown, recurring countdown, and count-up tags from the Command Palette, with a date-format placeholder.
- Repeat countdowns weekly or monthly with `EVERY:`.
- List every timer in the vault in a sidebar view, and archive expired ones to plain dates.
- Optionally highlight timers in bold accent color.
- Render timers immediately, then update visible timers every second.
- Validate dates and times instead of silently rolling invalid values forward.
- Calculate years and months using real calendar boundaries.
- Treat date-only countdown deadlines as the end of the specified date.
- Optionally round up when days or a larger unit is the smallest displayed unit.
- Customize date parsing, displayed units, separators, suffixes, and expired text.

## Usage

The timer expressions are:

```markdown
[!TIMELEFT, START: <date>]
[!TIMELEFT, EVERY: <weekday or day of month> <optional time>]
[!TIMEPASSED, START: <date>]
```

`TIMELEFT` shows the time remaining until the start date. If the date has passed, it shows the configured expired text.

`TIMEPASSED` shows the time elapsed since the start date and continues increasing. If its date is still in the future, it shows the configured not-started text.

### Recurring countdowns

`EVERY:` counts down to the next occurrence and rolls over on its own, so it never expires:

```markdown
[!TIMELEFT, EVERY: Thu 2pm]     weekly; weekday names need at least three letters
[!TIMELEFT, EVERY: 22nd]        monthly; also accepts 22
[!TIMELEFT, EVERY: 31st 09:00]  falls on the last day in shorter months
```

Times follow the formats below. Without a time, the date-only rule applies. Only `TIMELEFT` supports `EVERY:`.

### Command Palette insertion

While editing a note, open the Command Palette with `Cmd/Ctrl+P` and choose one of:

- **Insert countdown block** — inserts `[!TIMELEFT, START: MM/DD/YYYY HH:MM]`, using the configured date format.
- **Insert recurring countdown block** — inserts `[!TIMELEFT, EVERY: Thu 14:00]`.
- **Insert count-up block** — inserts `[!TIMEPASSED, START: MM/DD/YYYY HH:MM]`.

The placeholder is selected so typing replaces it, and a notice shows the expected format and your local time zone. The commands work in both Source mode and Live Preview.

### Timer list

**Open timer list** (Command Palette or the timer ribbon icon) opens a sidebar view of every timer in the vault, grouped into Upcoming, Expired, and Counting up. Each timer is labeled by the text before it, its table row and column, its heading, or its note name. Click one to jump to it. **Archive** replaces an expired countdown with the date it counted down to, in italics, and **Archive all** does this for every expired countdown. Timers inside code are ignored.

## Date formats

Numeric dates follow the **Date Format** setting:

| Example | Format |
| --- | --- |
| `[!TIMELEFT, START: 16/07/2025]` | `DD/MM/YYYY` |
| `[!TIMELEFT, START: 07/16/2025]` | `MM/DD/YYYY` |
| `[!TIMELEFT, START: 2025/07/16]` | `YYYY/MM/DD` |
| `[!TIMELEFT, START: 2025-07-16]` | `YYYY-MM-DD` |

Year-first dates are unambiguous, so they parse under any Date Format setting. The setting also chooses the placeholder that the insert commands use.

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

If no time is supplied, `TIMELEFT` uses 11:59 PM when **Date-only countdowns end at 11:59 PM** is enabled. This makes a date-only deadline include the whole specified day. `TIMEPASSED` still begins at midnight. Dates and times are read in the **Time zone** setting, which defaults to the system time zone. Pin a zone to keep timers fixed while traveling.

Times are validated before rendering. Twelve-hour values must use `1` through `12`; twenty-four-hour values must use `0` through `23`; and minutes must use `00` through `59`.

## Settings

The plugin settings include:

- **Date Format** — choose `DD/MM/YYYY`, `MM/DD/YYYY`, `YYYY/MM/DD`, or `YYYY-MM-DD`.
- **Time zone** — the zone timer dates are read in: the system zone, or a fixed one.
- **Date-only countdowns end at 11:59 PM** — treat a `TIMELEFT` date without a time as an end-of-day deadline.
- **Round up days** — when days, months, or years are the smallest visible unit, round that unit up if hidden time remains.
- **Show Years**, **Show Months**, **Show Days**, and **Show Hours** — control the larger units.
- **Show Minutes** and **Show Seconds** — control the smaller units.
- **Shortened Format** — display units such as `2h, 12m, 4s` instead of full names.
- **Units Separator** — choose the separator between displayed units.
- **Highlight timers** — show timers in bold accent color, and expired ones faded.
- **Left suffix** — text appended to `TIMELEFT` output. Leave empty for none.
- **Passed suffix** — text appended to `TIMEPASSED` output. Leave empty for none.
- **Time Expired Text** — text shown after a countdown reaches zero.
- **Not Started Text** — text shown when a count-up date is still in the future.
- **Live Preview Countdown** — render timers in Live Preview. When the cursor touches a timer, its raw syntax is shown so it remains editable.

## Live Preview behavior

Reading Mode uses Obsidian's Markdown post-processor while leaving literal examples inside code and links unchanged. Live Preview uses a CodeMirror editor extension to replace valid timer tags with rendered timer widgets while leaving the source text editable.

The current vault configuration enables Live Preview rendering. If it is disabled in another vault, turn on **Live Preview Countdown** in the plugin settings.

## Project structure

- `main.js` — plugin runtime, timer parsing/rendering, timer list view, settings, and commands.
- `styles.css` — timer highlight and timer list styles.
- `manifest.json` — Obsidian plugin metadata.
- `LICENSE` — MIT license and original attribution.

There is no separate build step; Obsidian loads `main.js` directly. Obsidian stores vault-specific settings in an untracked `data.json` file.

## Attribution

This project is a fork of [Kazi Aidah Haque's Inline Countdown Timer](https://github.com/Kazi-Aidah/inline-countdown-timer). It retains the original project's MIT license, copyright notice, and author metadata.
