# Tiny World — Visual & Pacing Style Guide

A living creative-direction doc for **Tiny World** short-form videos. Every visual, camera, caption, and pacing upgrade should read this file first and update it as we learn what holds attention.

## 1. Frame & Layout (Phone Video, Not a Website)
- **Target canvas:** Full-bleed vertical `9:16` (`1080×1920`, CSS `540×960` @ 2× DPR).
- **Zero web chrome in video mode:** No card-inside-a-page borders, no header/footer metadata, no form controls. The world itself *is* the entire screen.
- **Mobile safe zones:** Keep primary visuals and captions clear of the top status bar (~120 px) and bottom platform UI / right-side action rail (~280 px bottom, ~120 px right in physical pixels).
- **Hierarchy:** Big hook/moment first, animated world dominates the frame, live trajectory chart sits cleanly integrated (or cuts in full-screen at payoff beats) rather than looking like a dashboard widget.

## 2. Camera, Angles & Shot Variety
Never hold one static wide shot for 20 seconds. Cut and zoom dynamically to match the story beat:
- **Wide / Establishing shot:** Full street view showing all three shops and the crowd walking simultaneously.
- **Medium shop shot:** Focus on a single shop (e.g., when a shop sets a bold price, runs low on cups, or sells out).
- **Tight customer close-up:** Zoom in on one specific customer approaching a shop — especially for expressive incidents (happy purchase, hitting `SOLD OUT!` and diverting to a rival, or walking away).
- **Data / Chart beat:** Pull attention to the live cash trajectory when a crossover or "busiest shop loses money" twist lands.
- **Cut rhythm:** Aim for a visual angle or framing change every ~2–4 seconds so the frame never feels static.

## 3. Captions
- **One highlighted word at a time:** Display each spoken/active word solo (bold, high-contrast, centered in the safe zone, punchy pop-in) rather than a multi-line subtitle paragraph.
- **Legibility first:** Thick outline/shadow or high-contrast backing so the word pops cleanly over any background color or camera zoom.

## 4. Character & World Expressiveness
- Characters should feel alive and readable at both wide and close-up angles (distinct silhouettes, expressive reactions on purchase/diversion/walk-away, crisp floating callouts like `+$6`, `SOLD OUT!`, `→`).
- When LLM agents are running the shops, surface their 1-sentence `thought` rationale as a short speech/thought bubble above the shop at key decision moments.

## 5. Style Iteration Loop
Use this loop to continuously sharpen the channel's look and retention:
1. **Capture:** Render a short test clip (or contact sheet of key frames) with `node projects/tiny-world/render.mjs --max-seconds 6`.
2. **Critique:** Review on a phone-sized viewport — note what feels "website-y", flat, slow, or hard to read.
3. **Codify:** Add or refine concrete rules in this `STYLE_GUIDE.md` (and log what changed below).
4. **Build:** Delegate the next visual/camera/caption upgrade to coding agents with `STYLE_GUIDE.md` as required reading.
5. **Re-render & Compare:** Render again and keep what clearly improves watchability.

## Iteration Log
- **v0 (MVP baseline):** Playable Coffee Street sim + deterministic `1080×1920` MP4 exporter (`render.mjs`) with static wide view and multi-word caption bar.
- **Next up (v1):** Full-bleed phone-video layout (remove web card chrome), dynamic camera system (wide street / medium shop / close-up customer shots), and one-word-at-a-time punch captions.
