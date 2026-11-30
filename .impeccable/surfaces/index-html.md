---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["reading.html"]
---

## Surface

- **Scope:** `index.html` and `reading.html`; one shared light design system (tokens in `tokens.css`, shown on `styleguide.html`) for both pages.
- **Mode:** Experience for the home page. Reading uses the same system in a quieter, Read-leaning mood.
- **Audience and job:** Recruiters are the primary audience and need to assess internship readiness quickly; the lasting impression is "well-rounded". Other visitors should understand the owner's interests and student life.
- **Action and proof:** Résumé, email, and LinkedIn actions are visible in the first screen. Evidence is limited to existing experience, involvement, skills, profile, reading list, an owner-supplied headshot, and Open Library covers.
- **Constraints:** Keep factual content, links, navigation, résumé PDF, Reading entries, and working search/year filtering. Light copy edits only. Light only on the live site; dark tokens defined but unused. White/navy-black palette with Aggie maroon as the single accent. No template look, no costume theme, no decorative motif. Deliver the style guide for approval before rebuilding pages.

## Direction contract

**THESIS:** Lane Lines (rolled as Night Lane; owner switched it to light). The site is ruled like a competition pool: lane lines carry the structure, year markers sit in the left lane like painted depth markers (real years, not section numbers). It grows out of the owner's 1,400+ hours as a lifeguard, used as a system of rules and numbering, never as pictured water or tiles.

**OWN-WORLD:** Ground in the same hue as Aggie maroon (#fbf3f3), stepping one clear shade deeper per section to #dda6a6; warm near-black ink (#1a0f11); Aggie maroon (#500000) as the only accent, including a short cue dash beside the Texas A&M line. Thick navy-black lane lines with T-ends mark entry into a section; hairline rules divide rows. Display and numerals in a condensed signage face (painted depth markers); body in a hyperlegible sans. No radii beyond 2px, no pills, no cards-with-shadows, no gradients, no textures.

**RAISES:** One module governs everything: the lane width sets gutters, columns, gaps and rules (from Modular Identity). One reading measure of about 66 characters for all prose (from Copy-Shop Zine). Every number reads as a measurement: dates, hours, counts in tabular figures aligned to the rule (from Signal Bench). Live signal is scarce: only "currently reading" and the résumé action carry filled accent fields (from ANSI Nightboard). Depth by section: flat ground steps, never a gradient (from Multiplane Dawn). Charged emptiness: asymmetric placement leaves open water instead of card grids (from Ikebana Ma).

**STORY:** Name, discipline, the Texas A&M cue, the internship goal and the three actions land at once; a lane line runs from the lead straight into depth 01, the KMF Investments entry, so real work is in the first screen. Sections descend: Experience, About, Involvement, Skills, Contact. Reading is the same pool at its quietest: hairlines over thick lines, covers leading each row, "currently reading" the one lit lane.

**FIRST VIEWPORT:** Matches `.impeccable/mocks/decision/assigned.html`: nav with name wordmark; huge condensed uppercase name; meta line with the maroon cue; lead at measure; maroon primary résumé button plus outlined Email and LinkedIn; a navy-black lane line with a T-end; the first experience entry (year marker 2026 in the left lane) on the depth-1 field. Palette follows the light tokens, not the dark sketch. On phones the same order in one column; year markers move inline above the entry title.

**SIGNATURE INTERACTION:** Hovering or keyboard-focusing a row draws the maroon signal rule across its top from the left wall; the nav underlines the section currently in view as you scroll. Reduced motion: rules appear without travel.

**FORM:** Assigned direction from the roll, kind assigned; seed:96fa34de1b7ea10a. Code-led; the sketch is the composition contract.

**FINISH:** Unreviewed and undocumented is unfinished; the build ends with the finish review, its verdict, and DESIGN.md plus `.impeccable/design.json`.

## Unresolved

- Headshot file not yet supplied (`assets/headshot.jpg`); its slot must hold up empty.
