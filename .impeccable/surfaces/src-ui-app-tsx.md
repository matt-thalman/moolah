---

version: 1
slug: "src-ui-app-tsx"
primary_target: "src/ui/App.tsx"
related_targets: ["src/ui/styles.css","src/ui/CashFlow.tsx"]
---

# Finance Tracker, all screens

**Mode:** Operate. **Scope:** every screen of the app, redesigned together in December 2026.

**Audience and job:** one owner, once a month, at a desk in a full window. They choose a month, see its net, then open whatever explains it.

**The request:** "a more modern and cleaner look". Asked what was wrong, the owner chose: too many boxes, the colors, and the menu and controls. Layout may change. Every feature stays. Geist stays, because the owner chose it.

**Constraints:** WCAG 2.2 AA, light and dark from the system, nothing loaded from other sites, native form controls. Comparing a month with earlier ones was cancelled by the owner, so don't add it.

## Direction contract

THESIS: The year is a timetable. One column per month, and you read down the one you want. It refuses the stack of bordered cards under a chart.

OWN-WORLD: A deep blue board across the top with white figures, pale blue and white bars, and one yellow marker that always means "this one". Below it, plain white or near-black blue ground. Square corners, no outlines, hairlines between rows, a firm rule under each list's name. Figures come first in lists, as times do.

STORY: The owner sees which month they're in, its net, and what made it up, then opens a row to see its transactions.

FIRST VIEWPORT: The board holds the menu, then twelve month columns, each with its name, net and two bars. The chosen column is yellow. Below: the month's name and its net at 2.75rem, then income and spending. Below that, spending on the left at seven twelfths and income on the right at five, starting where the smaller totals above it do.

FORM: Railway Timetable, first of seven on the ordered list, chosen by the owner on the decision page. seed:08f9ae4b8daaeca8

SIGNATURE: Choosing a month slides the yellow marker to it, in 200 ms, and the page below changes with it.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
