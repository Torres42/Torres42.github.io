---
name: Torres42
description: A scan-first personal portfolio and reading journal for internship recruiters.
colors:
  primary: "#500000"
  primary-hover: "#6b1b24"
  ground: "#fbf3f3"
  depth-1: "#f5e2e2"
  depth-2: "#eecfcf"
  depth-3: "#e6bbbb"
  depth-4: "#dda6a6"
  surface: "#ffffff"
  text: "#1a0f0f"
  text-muted: "#4f3636"
  rule: "#e8caca"
typography:
  display:
    fontFamily: "Big Shoulders Display, Arial Narrow, Roboto Condensed, sans-serif"
    fontSize: "clamp(3.75rem, 11vw, 8rem)"
    fontWeight: 800
    lineHeight: 0.86
  body:
    fontFamily: "Atkinson Hyperlegible Next, Segoe UI, system-ui, sans-serif"
    fontSize: "1.0625rem"
    lineHeight: 1.6
rounded:
  control: "2px"
spacing:
  lane: "clamp(1.25rem, 6.5vw, 6rem)"
  content-max: "72rem"
  measure: "66ch"
  space-1: "0.25rem"
  space-2: "0.5rem"
  space-3: "0.75rem"
  space-4: "1rem"
  space-5: "1.5rem"
  space-6: "2rem"
  space-7: "3rem"
  space-8: "4rem"
  space-9: "6rem"
  space-10: "8rem"
components:
  primary-action:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    height: "3rem"
    padding: "0 1.5rem"
---

# Design System: Torres42

## Overview

**Creative North Star: "Lane Lines."** A restrained, light visual system that helps recruiters scan professional experience quickly while still feeling personal and human. A consistent lane organizes content; real dates and years act as markers. The metaphor stays structural rather than becoming literal pool imagery.

The portfolio leads with clear hierarchy and concise facts. The Reading page shares the same system in a quieter register. Maroon is reserved for meaningful actions and interaction signals, while open space and flat tonal steps provide the rhythm.

**Key characteristics:** scan-first, grounded, precise, warm, and uncluttered.

## Colors

Pale maroon-tinted grounds, warm near-black ink, and one deliberate Aggie maroon accent define the live light theme.

- **Primary:** The sole accent for key actions, links, focus, and the Reading page's currently-reading feature.
- **Grounds:** Flat tonal steps distinguish sections without gradients or texture.
- **Neutrals:** Near-black carries primary text; muted ink supports metadata; white is reserved for controls and the currently-reading panel; pale rules separate rows.
- Dark tokens exist in the implementation but are not active on live pages.

## Typography

**Display Font:** Big Shoulders Display, with narrow sans-serif fallbacks.

**Body Font:** Atkinson Hyperlegible Next, with system sans-serif fallbacks.

**Character:** Condensed display type gives names, section headings, and year markers a signage-like clarity. The body face prioritizes comfortable, legible reading.

### Hierarchy

- **Display:** Large, tightly led uppercase name.
- **Section and page headings:** Condensed uppercase display face.
- **Entry titles:** Bold body face; supporting organization and metadata remain muted.
- **Body:** Comfortable line spacing and a shared measure of about 66 characters.
- **Labels:** Small, restrained uppercase labels; numbers use tabular figures.

## Layout

The lane is the shared spatial unit: it sets responsive side gutters and aligns columns, markers, and rules. Content rows cap at 72rem; the spacing rhythm follows the token scale from 0.25rem to 8rem. Experience entries place real year markers in a left column on wide screens and above the content on phones. Reading rows align cover, title/details, and finish date; the date label sits above the right-hand dates. Navigation stays visible and scrolls horizontally on narrow screens.

## Elevation & Depth

Surfaces are flat at rest; there are no shadows. Depth comes from stepped section grounds, a strong lane rule with a T-end, and fine row dividers. Hover and keyboard focus use a restrained maroon signal rule rather than lifting a card.

## Shapes

The system is square-edged. Controls use the only small radius; content remains open rows rather than rounded cards, pills, or shadowed containers.

## Components

- **Actions:** A filled maroon primary action carries the strongest emphasis; secondary actions remain outlined. Hover and focus stay visible and keyboard-accessible.
- **Navigation:** A quiet sticky wordmark and text links; the active section receives a short underline signal. On phones, links remain in one horizontally scrollable row.
- **Experience rows:** Year marker, title, supporting facts, and fine dividers form a consistent scan path. Hover or focus reveals the signal rule.
- **Reading feature and list:** The currently-reading item is the single bright panel. Finished books use simple cover-led rows, linked titles, metadata, and a right-aligned finish date.
- **Filters:** Search and year controls use clear labels, white surfaces, visible borders, and a strong focus outline.

## Do's and Don'ts

### Do:

- Keep the live palette light and use maroon sparingly for meaningful emphasis.
- Preserve the shared lane, real date markers, flat section steps, and accessible focus states.
- Keep copy factual, direct, and human; let professional work and genuine interests sit side by side.
- Respect reduced-motion preferences.

### Don't:

- Add another accent color, gradients, textures, decorative pool imagery, or a theme toggle.
- Turn rows into rounded card grids or use pill badges and shadow-heavy surfaces.
- Invent product content or change factual copy as part of visual-system work.
