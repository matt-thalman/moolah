---
name: Moolah
description: A timetable of the year's months, with the chosen one opened up below it
colors:
  ground: "#ffffff"
  ground-dark: "#080d20"
  tint: "#eef1fb"
  tint-dark: "#141d40"
  tint-strong: "#dde3f7"
  tint-strong-dark: "#202b59"
  line: "#dfe3f1"
  line-dark: "#1c274f"
  text: "#0c1533"
  text-dark: "#f2f5ff"
  muted: "#56608a"
  muted-dark: "#9ba7d0"
  action: "#2a43b5"
  action-dark: "#9db4ff"
  primary: "#12205a"
  primary-dark: "#9db4ff"
  primary-hover: "#2a43b5"
  primary-hover-dark: "#c4d1ff"
  on-primary: "#ffffff"
  on-primary-dark: "#080d20"
  problem: "#b0281a"
  problem-dark: "#ffab9e"
  problem-tint: "#fdebe6"
  problem-tint-dark: "#3b1813"
  income: "#12205a"
  income-dark: "#8fb0ff"
  spending: "#4b62c9"
  spending-dark: "#7186e6"
  board: "#12205a"
  board-text: "#ffffff"
  board-tint: "#22317a"
  board-tint-strong: "#2d3e90"
  board-line: "#33448f"
  board-muted: "#b9c4ef"
  board-income: "#8fb0ff"
  board-spending: "#ffffff"
  mark: "#ffcf3f"
  on-mark: "#0c1533"
typography:
  headline:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "2.75rem"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.03em"
  headline-narrow:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(1.75rem, 9vw, 2.75rem)"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.03em"
  total:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.625rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  board-name:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 600
    lineHeight: 1.5
  month:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(0.6875rem, 26cqi, 1.1875rem)"
    fontWeight: 600
    lineHeight: 1.4
  title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.4
  subtitle:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.5
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  action:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.5
  board-share:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  month-net:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(0.75rem, 16cqi, 0.9375rem)"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  note:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
  key:
    fontFamily: "ui-monospace, Consolas, monospace"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.7
rounded:
  none: "0"
  dot: "50%"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "0.75rem"
  lg: "1rem"
  xl: "1.5rem"
  2xl: "2.5rem"
  3xl: "3rem"
  gutter: "4rem"
components:
  button:
    backgroundColor: "{colors.tint-strong}"
    textColor: "{colors.text}"
    typography: "{typography.action}"
    rounded: "{rounded.none}"
    padding: "0.5rem 1rem"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.action}"
    rounded: "{rounded.none}"
    padding: "0.5rem 1rem"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  button-link:
    backgroundColor: "transparent"
    textColor: "{colors.action}"
    typography: "{typography.body}"
    padding: "0"
  input:
    backgroundColor: "{colors.tint}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0.375rem 0.75rem"
    height: "2.5rem"
  input-hover:
    backgroundColor: "{colors.tint-strong}"
  board:
    backgroundColor: "{colors.board}"
    textColor: "{colors.board-text}"
    rounded: "{rounded.none}"
  nav-link:
    backgroundColor: "transparent"
    textColor: "{colors.board-muted}"
    typography: "{typography.body}"
    padding: "0.5rem 0"
  nav-link-current:
    textColor: "{colors.board-text}"
    typography: "{typography.action}"
  month-column:
    backgroundColor: "transparent"
    textColor: "{colors.board-text}"
    typography: "{typography.month}"
    padding: "0.75rem 0 1.25rem"
    height: "20rem"
  month-column-hover:
    backgroundColor: "{colors.board-tint}"
  month-column-chosen:
    backgroundColor: "{colors.mark}"
    textColor: "{colors.on-mark}"
  row:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    padding: "0.375rem 1.75rem 0.375rem 0"
  row-hover:
    backgroundColor: "{colors.tint}"
  badge:
    backgroundColor: "{colors.tint-strong}"
    textColor: "{colors.text}"
    typography: "{typography.note}"
    rounded: "{rounded.none}"
    padding: "0.125rem 0.5rem"
  notice:
    backgroundColor: "{colors.tint}"
    textColor: "{colors.text}"
    padding: "0.75rem 1rem"
  warning:
    backgroundColor: "{colors.problem-tint}"
    textColor: "{colors.text}"
    padding: "0.75rem 1rem"
  tooltip:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.muted}"
    typography: "{typography.note}"
    rounded: "{rounded.none}"
    padding: "0.375rem 0.75rem"
  result-bar:
    backgroundColor: "{colors.board}"
    textColor: "{colors.board-text}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0.875rem 1.25rem"
---

# Design System: Moolah

## Overview

**Creative North Star: "Railway Timetable"**

The year is a timetable. Each month is a column on a deep blue board across the top, and you read down the one you want. Below the board, the page opens up that month: its name, what came in and went out, and lists that put the amount first, the way a timetable puts the time first.

The look is flat and square. Below the board there are no cards, outlines or shadows. A firm line under each list's name and thin lines between its rows do all the dividing, and the room between lists does the rest. Yellow points at one thing: the one you're looking at.

Light and dark follow the system setting. The board looks the same in both, so only the page below it changes, from white to a blue that is almost black. One movement is designed: the yellow marker slides to the month you choose.

All styles are in `src/ui/styles.css`. Each color name below matches a custom property there, except `board-text`, `board-tint-strong`, `board-spending` and the names with `primary`, whose values are written in the rules that use them. The names for type and spacing only exist in this file.

**Key Characteristics:**

- A deep blue board with the menu and what the screen is about
- One yellow marker that always means "this one"
- A plain page below, with square corners, no boxes and plenty of room
- Amounts first in lists, last in tables
- One typeface, with digits that line up
- The same board in light and dark

## Colors

Almost everything is blue or a gray that leans blue, with one yellow and one red. A name ending in `-dark` is the dark theme's value of the same color. Names starting with `board`, `mark` and `on-mark` have one value for both themes.

### Primary

- **Deep Blue** (`board`): the board, and the bar that reports a result. `primary` is the same blue in light, for main buttons.
- **Link Blue** (`action`): links, arrows, sort headings, checked boxes and the focus outline. On the board, these are white. In dark it becomes a pale blue, which also fills main buttons.

### Secondary

- **Yellow** (`mark`): the line under the current menu item, the chosen month's column, the marked day on the net worth line, selected text, and the cow's muzzle in the logo. Words on it use `on-mark`.

### Tertiary

- **Income** (`income`, `board-income`): pale blue on the board, deep blue on a white page and on the yellow column, and pale blue on a dark page. On Investments, where the board has only one kind of bar, the same pale blue just shows size.
- **Spending** (`spending`, `board-spending`): white on the board, and a medium blue on the page and on the yellow column. The net worth line is white too, and has nothing to do with spending.
- **Red** (`problem`): words saying that something failed or needs fixing, and the line under a field that isn't valid. `problem-tint` fills warnings, whose words stay in the normal text color.

### Neutral

- **Page** (`ground`): white, or almost black.
- **Pale Blue-Gray** (`tint`): fields, notices, the recovery key, and a row under the pointer. `board-tint` does this on the board, for fields and the month under the pointer.
- **Stronger Blue-Gray** (`tint-strong`): ordinary buttons, badges, and a field under the pointer. `board-tint-strong` does this on the board.
- **Text** (`text`, `board-text`): headings, amounts, names, and the firm line under a list's name.
- **Gray-Blue** (`muted`, `board-muted`): explanations, names of totals, dates, accounts, chart labels, hints in empty fields, and the line under a field.
- **Thin Line** (`line`, `board-line`): between rows and behind the net worth line. It's faint, at about 1.3:1 on the page, so nothing may depend on seeing it.

### Named Rules

**The This One Rule.** Yellow only ever means "this one". It never warns, decorates, or marks a button. If two things on a screen are yellow, they must answer different questions, like which screen and which month. The one exception is the cow's muzzle in the logo, which is part of the brand and never moves.

**The Left and Right Rule.** Income is always the left bar and spending the right one, because color can't be the only signal. The key names them in the same order. On the yellow column both change color to stay readable, but never swap places.

**The Same Board Rule.** The board sets its own values for the shared color properties, so anything placed on it uses the same styles as the page. Use those properties for new things on it, not special colors.

**The Readable Rule.** All words have at least 4.5:1 contrast with what is behind them, in both themes. Bars and the lines under fields have at least 3:1. Disabled controls are the exception.

## Typography

**Body Font:** Geist (with system-ui, sans-serif)
**Mono Font:** ui-monospace (with Consolas, monospace), for the recovery key only

**Character:** Geist is clean and plain, and its large semibold numbers carry each screen. Size and weight make the order clear, so there is no second typeface.

The owner chose Geist, so it stays. The app serves the file itself, in weights from 400 to 700. It covers Western European letters, and the system font fills in the rest. The styles ask for 400 and 600.

### Hierarchy

- **Headline** (600, 2.75rem, 1.1): the screen's title, and beside it the one amount the screen is about, at the same size. Beside totals, both shrink to fit once the window is narrower than about 76rem. At 48rem and below, they go down to 1.75rem (`headline-narrow`).
- **Total** (600, 1.625rem, 1.2): the smaller amounts beside the main one, and the amounts on the Investments board. A long amount is shown smaller, so that it stays in its column.
- **Board name** (600, 1.1875rem): the types on the Investments board, with their share beside them at 0.9375rem (`board-share`).
- **Month** (600, 1.1875rem) and **month net** (400, 0.9375rem): the top of each column. Both shrink with the column, to 0.6875rem and 0.75rem.
- **Title** (600, 1.125rem, 1.4): the name of a list or section.
- **Subtitle** (600, 1rem): a group inside a list, such as Cash or Loans.
- **Body** (400, 1rem, 1.5): everything else. Explanations stay under 44rem wide.
- **Action** (600, 1rem): buttons and the current menu item. Amounts that lead a list have this weight too.
- **Label** (400, 0.875rem): names of fields, the chart key, years, headings of small tables, footnotes, and the detail beside or under a name.
- **Note** (400, 0.8125rem): badges, tooltips and the labels on the net worth chart.
- **Key** (400, 1rem, 1.7, monospace): the recovery key, which has to be copied exactly.

### Named Rules

**The Lined Up Digits Rule.** Digits have equal widths everywhere, and amounts never wrap. Geist has to be asked for this with `font-variant-numeric: tabular-nums`, which is set on `body`. Don't move it next to `font` on the root, because the CSS build puts `font` last and resets it.

**The Plain Words Rule.** Headings, labels and buttons use sentence case and plain, familiar words. Nothing is set in capitals.

## Layout

The design case is a full desktop window. The board, and any notice right below it, reach both edges of the window. What's on them lines up with the page below, in one column of up to 96rem with at least 4rem on each side.

A screen starts with the board. Under the menu, it holds what the screen is about: the months, the net worth line, the types of investments, or the search and filters. Accounts, Settings, Review transfers and other simple screens have only the menu.

Below it comes the title. On Cash flow, Net worth, Investments and Transactions, totals sit beside it in a grid of 12 columns with 1.5rem between them. The title takes four, the main amount three, and the smaller totals the last five. Their names, amounts and remarks line up across the row.

Lists come next, side by side. On Cash flow and Net worth, the first takes seven of the same 12 columns and the second five. Settings is one group to a row, like a timetable: the group's name in a 14rem column on the left and what it holds in a 36rem column on the right, with a thin line between rows. Below 48rem the name goes above.

The room between things shows what belongs together:

- **2.25rem to 3rem** between the parts of a screen, and between lists above each other.
- **1rem** between items in a section. A list right after its name starts at the line.
- **0.75rem** between buttons or filters.
- **0.25rem** between a label and its field.

Short messages and first steps stay under 36rem wide.

Narrower windows, and wide ones that are zoomed in, keep everything working:

- **80rem and below:** the sides drop to 3rem, and the menu closes up a little.
- **66rem and below:** the menu moves to its own row under the logo.
- **60rem and below:** the sides drop to 1.5rem, the 12 columns end, and the lists go below each other. Each transaction becomes a small block with its amount at the top right.
- **48rem and below:** the sides drop to 1rem and the months get shorter, and some details of a holding move under its name.

Charts and lists follow their own width instead. A month that gets too narrow drops its net first, then its name, except at the start of a quarter and for the chosen month. A list of 34rem or less moves the detail under the name and drops its bars. A table that is too wide scrolls by itself, so the page never scrolls sideways.

### Named Rules

**The Shared Columns Rule.** The title and totals use the same 12 columns as the lists below them, so the smaller totals start exactly where the second list does. A new screen with totals uses this grid too.

## Elevation & Depth

The page is flat. Color and lines do the work: a deep blue board, pale fills for things you can use, and lines in three strengths. The only shadows belong to things that float over the page and go away.

### Shadow Vocabulary

- **Tooltip** (`box-shadow: 0 4px 16px rgb(0 0 0 / 30%)`): the exact figures for a month or a day, above the chart.
- **Result bar** (`box-shadow: 0 6px 24px rgb(0 0 0 / 35%)`): the bar near the bottom of the window that says what a change did.

### Named Rules

**The Floating Only Rule.** A shadow means that something floats and will go away. Buttons, fields, rows and the board never have one, not even under the pointer.

## Shapes

Everything is square: the board, buttons, fields, badges, bars, tooltips and the result bar. The exceptions are the dot on the net worth line and the browser's own checkboxes.

Lines have three strengths. A firm line of 2px in the text color goes under a list's name and under the headings of Transactions. A 1px line in gray-blue goes under the name of a group inside a list. A thin 1px line goes under every row. Fields have a 2px line at the bottom instead of an outline.

One arrow is used everywhere: an open corner with two 2px sides. It points right for going somewhere. It points down for something closed, or sorted from the newest or largest, and up for the opposite. It's drawn in CSS, without an icon set. A field with choices has the same arrow pointing down, drawn with gradients because it can't hold content of its own.

### Named Rules

**The One Firm Line Rule.** Each list has one firm line, under its name, and thin lines between its rows. Don't add a box, a filled heading or stripes.

## Components

Controls are the browser's own, with plain styling, so nothing has to be learned again after a month away. Everything that can have the focus shows the same outline: 2px of link blue, or white on the board, 2px away from the edge. The net worth chart has it 4px away.

### Buttons

- **Shape:** square, at least 2.5rem high, without an outline.
- **Main:** deep blue with white words, or pale blue with almost black words in dark. It's the one step that moves things forward, so a form has only one.
- **Ordinary:** stronger blue-gray with normal text. Equal choices, such as "Yes, one transfer" and "No, unrelated", both look like this.
- **Text link:** underlined link blue, for a small action inside a row or sentence, such as Undo, Unlink or Remove.
- **Hover:** the fill changes a little over 150ms. A text link stays as it is.
- **Disabled:** half as strong, with a "not allowed" pointer.
- **Asking first:** before a large loss, such as disconnecting a bank or removing an import, the button is replaced by a question that says what will be lost, with ordinary buttons for yes and no. There is no red button.

### Badges

A small square label in stronger blue-gray. It says that something isn't final, such as Pending, or explains a row, such as Refund. At the right of the menu, it says that the data isn't real.

### Inputs / Fields

- **Style:** a pale fill with a 2px line below, 2.5rem high. The label is always visible, above the field or beside it.
- **Hover:** the fill gets stronger.
- **Error:** the line turns red, and the browser's own message says what to enter.
- **Category in Transactions:** no fill or line until it's pointed at or has the focus, so a long list stays quiet. The arrow stays visible.
- **Checkbox:** the browser's own, at 1.125rem, in link blue.

### Navigation

Plain words in a row on the board, beside the logo. They are gray-blue, and turn white with a faint line below under the pointer. The current one is white and semibold, with a 3px yellow line. Each word keeps room for its semibold form, so the menu never moves. A screen that isn't in the menu marks the item it belongs to.

### The Months

The app's signature. Each month is a button as tall as the chart (20rem, or 15rem in narrow windows), with its name, its net and two bars. The month under the pointer gets a slightly lighter blue. The chosen one is yellow from top to bottom, with dark words.

Choosing a month slides the yellow column to it in 200ms, starting fast and slowing down (`cubic-bezier(0.16, 1, 0.3, 1)`), while the page below changes at once. When the system asks for less motion, nothing slides or fades.

### Net Worth Line

A white line, 3px wide, over thin gridlines. It's dotted where values are partly estimated, and breaks where an account starts or stops being counted. A day that stands alone is a white dot. A yellow line and dot mark today until another day is chosen with the pointer or the arrow keys.

### Tooltips

A white box with a shadow above the chart, in both themes, so it never covers a bar or the line. It gives exact figures by pointer and by keyboard, the pointer can move onto it, and Escape hides it. The same numbers are also in a table that opens below.

### Totals

A name in gray-blue with its amount below. If the amount opens something, the name ends with an arrow, and the amount turns link blue under the pointer. A remark can go below, such as the change since a date.

Only money is shown this way. How many things a list holds is a gray-blue line under the title, such as "28 transactions", beside the link back if there is one.

### Lists

Each row starts with its amount in a column of 7rem, then the name, then a detail or a bar that compares it with the largest in the list. The amount is semibold, except under a group, whose own line is semibold instead. A row that opens something ends with an arrow. Under the pointer it gets a pale fill, and its name turns link blue and underlined.

### Tables

For several figures per row, and for transactions. The words come first, and the amounts are at the right, under a heading. Thin lines go between rows. In Transactions, the headings stay at the top while the list scrolls, and each one sorts by its column. The one in use is in the text color with an arrow, and the others are link blue.

### Messages

- **Notice:** a pale bar with its action beside the words. Right below the board, it reaches both edges of the window. It says that something would improve the numbers.
- **Warning:** the same bar in pale red. It says what happened and what to do.
- **Empty:** one sentence in gray-blue where the list would be.
- **Result bar:** a piece of the board that floats near the bottom of the window, up to 60rem wide. It says what a change did, with Undo, and can ask whether to do the same from now on. It never covers what has the focus.

## Do's and Don'ts

### Do:

- **Do** use the color properties in `src/ui/styles.css`, and give any new color a light and a dark value.
- **Do** put what the screen is about on the board, and what explains it below.
- **Do** put the amount first in a list and last in a table.
- **Do** start the smaller totals where the second list starts.
- **Do** keep income on the left and spending on the right, with a key that names them.
- **Do** use the one arrow, and turn it to show a direction.
- **Do** keep one main button per form, and make the others ordinary.
- **Do** mark doubt where it affects a number: a dotted line, a badge, or a remark beside the total.
- **Do** give the exact figures in every chart by keyboard as well as pointer, and as text.
- **Do** write in plain, familiar words.

### Don't:

- **Don't** use yellow for anything but "this one", apart from the cow's muzzle in the logo.
- **Don't** put cards, outlines or rounded corners on the page.
- **Don't** put a shadow on anything that doesn't float.
- **Don't** show spending or negative amounts in red. Red means that something needs fixing.
- **Don't** let color be the only thing that tells two bars apart.
- **Don't** replace Geist, or add a second typeface for words.
- **Don't** add movement besides the marker and the quiet change of a button's fill.
- **Don't** load fonts, images or scripts from another site. The app's security policy blocks them.
- **Don't** add a comparison of a month with earlier ones. The owner cancelled that feature.
