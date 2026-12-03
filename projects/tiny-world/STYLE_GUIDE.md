# Tiny World — Visual & Pacing Style Guide

A living creative-direction doc for **Tiny World** short-form videos. Every visual, camera, caption, and pacing upgrade should read this file first and update it as we learn what holds attention.

## 1. Frame & Layout (Phone Video, Not a Website)
- **Target canvas:** Full-bleed vertical `9:16` (`1080×1920`, CSS `540×960` @ 2× DPR).
- **Zero web chrome in video mode:** No card-inside-a-page borders, no header/footer metadata, no form controls. The world itself *is* the entire screen.
- **Mobile safe zones:** Keep primary visuals and captions clear of the top status bar (~120 px) and bottom platform UI / right-side action rail (~280 px bottom, ~120 px right in physical pixels).
- **One focal point at a time:** Avoid dashboard clutter. Use camera framing plus subtle dimming/spotlighting so the viewer's eye always knows the single thing to watch on each beat.
- **In media res on Frame 0:** Never open on an empty Day 0 screen. Start with live motion already happening (customers swarming, a shop flashing `SOLD OUT!`, or the chart diverging) paired with a crisp 4–6 word top visual hook (e.g., `BUSIEST SHOP = BROKE?`).

## 2. Camera, Angles & Shot Variety
Never hold one static wide shot for 20 seconds. Cut and zoom dynamically to match the story beat:
- **One-character → crowd zoom-out ("Primer trick"):** Explain mechanics through *one* zoomed-in customer first (e.g., hitting `SOLD OUT!` and diverting to a rival), then pull back to the wide street to show 100 customers doing it at once.
- **Wide / Establishing shot:** Full street view showing all three shops and the crowd walking simultaneously.
- **Medium shop shot:** Focus on a single shop (with the other two dimmed) when it sets a bold price, runs low on cups, or sells out.
- **Tight customer close-up:** Zoom in on one specific customer approaching a shop for expressive incidents (purchase, diversion, walk-away).
- **Data / Chart beat:** Spotlight/expand the live cash trajectory when a crossover or "busiest shop loses money" twist lands.
- **Cut rhythm:** Aim for a visual angle, zoom, or beat change every ~2–3 seconds so the frame never feels static.

## 3. Captions
- **One highlighted word at a time:** Display each spoken/active word solo (or a tight 2-word punch like `SOLD OUT`), large, bold, centered in the safe zone, with a subtle pop-in scale rather than a multi-line subtitle paragraph.
- **Semantic color-coding:** Match the shop's color when naming a shop; use green for profit/gains and red/amber for `BROKE`, `SOLD OUT`, or traps.
- **Legibility first:** Heavy dark outline/shadow or high-contrast backing so the word pops cleanly over any background color or camera zoom.

## 4. Character & World Expressiveness
- Characters should feel alive and readable at both wide and close-up angles (distinct silhouettes, expressive reactions on purchase/diversion/walk-away, crisp floating callouts like `+$6`, `SOLD OUT!`, `→`).
- When LLM agents are running the shops, surface their 1-sentence `thought` rationale as a short speech/thought bubble above the shop at key decision moments.

## 5. Audio, Micro-SFX & Ending Pacing
- **Event-driven micro-SFX:** Auto-trigger lightweight sound effects from `trace.json` events (soft pop on purchase, cash chime on profit, dull buzz on `SOLD OUT!`, subtle whoosh on camera cuts, ticking ramp on fast-forward days).
- **No outro dead air:** Never fade out or say "thanks for watching." Cut immediately after the final punch word or a 1-rule cliffhanger (*"What happens if we cap daily cups?"*).
- **Loopable ending:** When possible, phrase the final beat so it flows seamlessly back into the opening hook on rewatch.

## 6. Style Iteration Loop
Use this loop to continuously sharpen the channel's look and retention:
1. **Capture:** Render a short test clip (or contact sheet of key frames) with `node projects/tiny-world/render.mjs --max-seconds 6`.
2. **Critique:** Review on a phone-sized viewport — note what feels "website-y", flat, slow, or hard to read.
3. **Codify:** Add or refine concrete rules in this `STYLE_GUIDE.md` (and log what changed below).
4. **Build:** Delegate the next visual/camera/caption upgrade to coding agents with `STYLE_GUIDE.md` as required reading.
5. **Re-render & Compare:** Render again and keep what clearly improves watchability.

## Iteration Log
- **v0 (MVP baseline):** Playable Coffee Street sim + deterministic `1080×1920` MP4 exporter (`render.mjs`) with static wide view and multi-word caption bar.
- **v1 (Remotion + Three.js 3D Studio):** Full-bleed `1080×1920` phone-video layout in `projects/tiny-world/studio/`, 6 dynamic 3D camera shots (including *in media res* hook, single-customer `SOLD OUT!` diversion close-up, wide crowd sweep, and spotlighted cash chart payoff), and one-word-at-a-time semantic captions.
- **v2 (Honest Economics + Agent Thoughts):** Tuned `DAILY_RENT` to `$70` so the busiest shop (`$3`, 55 cups) sells out all 7 days yet loses `$105` while disciplined spillover (`$6`) profits `+$70`; added structured `{ price, cups, thought }` support in `simulation.mjs` + `generate.mjs`, data-driven hooks/captions in `director.ts`, glass thought bubbles in `OverlayHUD.tsx`, and tucked character eye depth in `World3D.tsx`.
- **Next up (v3):** Add TTS voiceover + event-driven micro-SFX from `trace.json`, or extract the reusable studio shell to prototype Episode 2 (e.g. Dating Apps or another game-theory sim).
