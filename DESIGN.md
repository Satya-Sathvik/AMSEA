---
name: AMSEA
description: A dark, quiet workspace in which seven agents are the only thing that has colour.
colors:
  bg: "#09090b"
  bg-2: "#101014"
  card: "#141419"
  raised: "#1a1a21"
  line: "#27272f"
  line-2: "#3a3a45"
  text: "#fafafa"
  text-2: "#a1a1aa"
  text-3: "#8b8b96"
  violet: "#8b5cf6"
  violet-light: "#a78bfa"
  violet-action: "#7646ec"
  green: "#34d399"
  orange: "#fb923c"
  red: "#f87171"
  blue: "#60a5fa"
typography:
  display:
    fontFamily: "Geist, Segoe UI, system-ui, sans-serif"
    fontWeight: 600
    letterSpacing: "-0.04em"
  title:
    fontFamily: "Geist, Segoe UI, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 600
    letterSpacing: "-0.025em"
  body:
    fontFamily: "Geist, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    lineHeight: 1.6
  mono:
    fontFamily: "Geist Mono, Cascadia Code, Consolas, monospace"
    fontSize: "13px"
rounded:
  sm: "6px"
  md: "10px"
  lg: "14px"
  row: "8px"
  menu: "12px"
  tile: "16px"
components:
  button-primary:
    backgroundColor: "{colors.violet-action}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
  card:
    backgroundColor: "{colors.bg-2}"
    rounded: "{rounded.lg}"
---

# AMSEA design system

The tokens live in `static/assets/css/base.css`. That file is the source of truth; this one explains how to use it.

## Overview

The interface is near-black and still. Colour belongs to the agents: violet for Setup, green for Build, orange for Close. A person who has seen one build can read the mark, the pipeline, the timeline and the charts, because all of them use the same seven strokes, three colours and order.

The landing page persuades with the real thing: a replay of a recorded run. The workspace gives its room to the work and keeps controls small.

## Colors

- **Surfaces** step up from `bg` to `bg-2`, `card` and `raised`. A step means nesting or selection, never decoration. One-pixel `line` borders separate regions.
- **Phases:** `violet-light` Setup, `green` Build, `orange` Close. Inside a phase, set the class `setup`, `build` or `close` and use `var(--phase)`.
- **Status:** green passed, orange needs attention, red failed, blue information. Always pair it with an icon or a word.
- **`violet-action`** is for primary buttons only, because white text on `violet` is too weak.
- **`text-3`** is the darkest colour allowed for text. `#71717a` falls short of 4.5:1 on these surfaces.

## Typography

Geist for everything people read, Geist Mono for what machines wrote: code, file names, model names, times. Headings are set in sentence case, tight and semibold. Workspace titles are 26px; body text is 14px there and 15 to 18px on the landing page. Figures that change use tabular numerals.

Sizes in the workspace: 12 (labels), 13 (meta and tables), 14 (body), 15 (section names), 17 (lead text), 20 (page sections), 26 (titles). Half steps such as 13.5 occur in dense rows and in Geist Mono, which looks larger than Geist at the same size.

## Layout

- 8px rhythm. Reading columns stay below 78 characters.
- **Workspace:** sidebar 236px (60px folded, a drawer below 900px), top bar 52px, one scrolling area.
- **Live build:** agents, output and activity side by side from 1280px; two panes with tabs from 900px; four tabs below that.
- **Results:** own navigation of 224px, which becomes a scrolling tab row below 900px.
- Code, diagrams and tables scroll inside themselves. The page never scrolls sideways.
- Touch targets are at least 40px on small screens, and form text is 16px so phones do not zoom.

## Elevation & Depth

Flat. Only things that float above the page have a shadow: menus, dialogs and toasts, with `--shadow-pop`. No glass, no glow.

## Shapes

Radii grow with the element: 6px for tags, 8px for rows and small buttons, 10px for buttons and fields, 12px for menus, 14px for cards, 16px for the composer and the gallery tiles. The slanted stroke of the mark returns as the list bullet and in the origin markers. Fully round shapes are kept for status dots and agent nodes.

## Components

- **Mark** (`components/mark.js`): seven strokes, one per agent. Pass `states` and it shows the progress of a build at any size from 13px to the completion screen.
- **PipelineRail and PipelineMap** (`components/graph.js`): the agents with their real dependencies. Edges light up when work is handed over. The dashed orange loop appears only while tests send work back.
- **Step** (`builder/views/build.js`): one question to the model and its answer. Shows who wrote it, streams as fields or raw text, and says why an answer was not used.
- **Origin tag** (`builder/results/parts.js`): "Written by the model", "From the template" or "Measured", next to a section title.
- **Tag, segmented control, notice, empty state, toast, dialog**: in `base.css` and `components/ui.js`.
- **Icons** (`core/icons.js`): 24px grid, 1.75px line, no fill, no emoji.
- **Motion:** 160ms for controls, 240ms for small surfaces, 340ms for panels, one easing curve. Movement shows a change of state or a hand-off. With reduced motion everything appears in its final state.

## Do's and Don'ts

- Do show elapsed time and finished agents. Don't show a percentage; nothing measures it.
- Do name the reason and the next step in every error. Keep the technical message behind "Original message".
- Do label recorded, generated, templated and measured content.
- Don't use the phase colours for anything except phases and status.
- Don't add gradients, glass, neon, robots, sparkles or decorative statistics.
- Don't load anything from another server. Generated apps are the exception for their API docs page.
