# Congxin Fast Label Design System

Congxin Fast Label is a compact professional production tool. The visual reference is the clean, monochrome editor frame from the curated Figma DESIGN.md, adapted into an original industrial UI without brand assets or imitation.

## Product character

- Precise, quiet and operational.
- The label is always the visual focus; application chrome recedes.
- Dense enough for daily desktop work, but never cramped.
- Chinese-first copy with familiar printing terminology.

## Color tokens

```css
--ink: #171918;
--ink-muted: #626965;
--canvas: #ffffff;
--workspace: #ecefeb;
--surface: #f7f8f6;
--surface-raised: #ffffff;
--hairline: #dfe3df;
--hairline-strong: #c9ceca;
--accent: #1f7a5a;
--accent-hover: #176349;
--accent-soft: #dff2e9;
--danger: #b42318;
--danger-soft: #fee9e7;
--warning: #9a6700;
--selection: #0d6efd;
```

Do not use gradients. Shadows are reserved for floating menus, dialogs and the paper preview. Do not decorate admin pages with large color blocks.

## Typography

- UI: `Inter`, `Segoe UI`, `Microsoft YaHei`, sans-serif.
- Numeric dimensions and status metadata may use `JetBrains Mono`, `Consolas`, monospace.
- Base size: 14px; Chinese labels and explanatory text at least 13px; page titles 22–26px.
- Use weight 600 for hierarchy and 500 for controls. Avoid very bold headings.

## Geometry and spacing

- 4px spacing base; common gaps 8, 12, 16 and 24px.
- Toolbar height 52px; app header 56px.
- Inputs and compact buttons 34–38px high.
- Corners: 6px controls, 10px cards/dialogs, pill only for status chips.
- Minimum interactive target is 36px on desktop and 44px on narrow screens.

## Editor layout

- Top application header: product, primary navigation, user actions.
- Editor toolbar below header: document actions, object insertion, zoom and output.
- Left panel: layers/objects, about 220px.
- Center: neutral workspace with white paper and subtle shadow.
- Right panel: property inspector, about 280px.
- Panels collapse below 960px; editing remains usable with horizontal space constraints clearly communicated.

## Components

- Primary action: dark green fill, white label.
- Secondary action: white or transparent, 1px border.
- Dangerous action: red text or red fill only at final confirmation.
- Selected toolbar action: accent-soft background and accent text.
- Inputs have persistent labels; placeholder text never substitutes for a label.
- Dialogs have a clear title, short explanatory copy, body, then right-aligned actions.
- Empty states explain the next useful action.
- Toasts report saving, export and printing outcomes; errors remain visible until dismissed.

## Accessibility and interaction

- Every icon-only control requires an accessible name and tooltip.
- Visible focus ring: 2px accent with 2px offset.
- Color never carries status alone.
- Escape closes dialogs; Delete removes selected objects; Ctrl/Cmd+S saves; Ctrl/Cmd+Z/Y undo/redo.
- Destructive actions require confirmation.
- Respect reduced-motion preference; transitions stay below 180ms.

## Writing

- Use concise Chinese action labels: “保存”“另存为”“打印”.
- State what happened and how to recover: “模板已被其他用户更新，请重新载入或另存为”.
- Show physical units everywhere dimensions are edited.

## Quality gate

- No horizontal page overflow at 1280px.
- Editor is fully usable at 1440×900.
- Login and template library remain usable at 375px width.
- All mutations have loading, success and failure feedback.
- Disabled controls explain why through context or tooltip.
- Millimetre values and zoom never change document geometry unexpectedly.
