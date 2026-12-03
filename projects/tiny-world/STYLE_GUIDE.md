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

## 6. Production Craft Playbook (Stack, Look, Motion & Script)
Distilled craft principles for making **Tiny World** shorts feel like crisp animated cinema instead of flat 3D demos:

### Stack Boundaries (When to Use What)
- **Three.js + `@react-three/fiber`:** 3D world, camera, lighting, procedural Canvas2D textures, optional free CC0 `.glb` props (e.g. Kenney kits), and animated characters (either low-poly 3D or 2D Canvas-drawn cartoon cards lit by scene light + casting ground shadows).
- **`@react-three/postprocessing` (inside Three.js):** Screen-space **black ink outlines**, **selective Depth of Field (lens blur)**, HDR-only bloom, and neutral tone mapping.
- **Remotion + React/HTML/SVG:** Frame-accurate timeline orchestration, 2D screen-space HUD (one-word captions, thought bubbles, live trajectory charts), audio mixing, and final MP4 export (`1080×1920`, or 2K `1440×2560` via `--scale 1.3333`).
- **Blender:** Skip by default. Only reach for Blender if a hero prop or character truly needs custom sculpted geometry that procedural Three.js + Canvas2D textures can't express — and even then, export `.glb` and render inside Three.js.

### Visual Polish (Killing the "Flat / Pastel" Look)
- **Black ink outlines on 3D geometry:** `~3 px` near-black (`#0b0a0c`) screen-space outlines on silhouettes, depth jumps, and normal creases (skip flat wall/floor joins and the horizon). Run ink in its **own pass BEFORE blur** so DOF never wipes out lines; put self-outlined 2D cards on a `NOINK` layer.
- **Selective Depth of Field (Blur):** Apply soft background blur (`~10–16 px` circle of confusion at 1080p) **only on close-ups and medium shots** (~1/3 of screen time), focused on the subject's eyes. Keep wide/establishing shots sharp.
- **Lighting & Color Contrast:** Pair warm key light with **cool / violet-blue shadows** (never muddy grey/brown). Shift lighting across story acts (e.g., bright morning setup → golden hour or dusk tension on the climax). Keep painted shop signs unlit/emissive so side lighting never turns text grey.
- **Procedural Canvas2D Textures:** Paint subtle brick, wood, stone, and roof seams onto Canvas2D textures rather than relying on flat solid-color boxes.
- **No film grain:** Keep grain off — it bloats MP4 size ~4× and turns to compression mush on TikTok/Shorts.

### Mobile-First Charts & Data Legibility
- **Arm's-length phone test:** Every chart label, number, and callout must be instantly readable on a 6-inch phone screen while scrolling — target **`32–38 px`** for primary series labels and **`24–28 px`** for delta pills/badges on `1080×1920`. Avoid `< 22 px` micro-text anywhere on screen.
- **Zero chart junk:** Drop Y-axis tick numbers (`$10.6k`, `$9.6k`) and dense horizontal grids. Keep only:
  1. One crisp dashed **baseline** (e.g. `$10K START`, `24 px`, anchored cleanly away from the curves).
  2. **Thick, high-contrast curves** (`8–10 px` stroke) with tight Y-domain scaling so divergence fills the card height instead of hugging a flat middle strip.
  3. **Simplified direct end-labels:** Just **Name + Net Delta** (e.g. `GPT  -$139`, `Peach  +$70`) — omit redundant raw balances like `$9,861` when the delta already tells the story.
- **Thought bubbles & pills:** Keep headers `>= 22–24 px`, thought-bubble quotes `>= 34 px` (max 2 short lines), and high-contrast dark espresso glass backing.

### Camera & Motion Craft
- **No dead holds (≥ 4 frames):** Even during holds, add a subtle creeping push-in (`0.15–0.35%/frame`, bumping to `~0.6%/frame` on punch words).
- **Smooth glides + snappy impacts:** Use `18–40 frame` ease-out glides for spatial transitions and save hard cuts for major location/act jumps. Use `4–5°` dutch tilts or `7-frame` decaying flip-kicks on sharp impact beats (e.g., `SOLD OUT!`, sudden betrayal, crash).
- **Foreground framing:** Place recognizable foreground props (lamp post edge, awning corner) in ~1/3 of shots for instant parallax depth — never closer than ~2 m to the lens where they turn into unreadable cut-off blobs.
- **Lead the audio:** Land visual reactions **0–3 frames before** the spoken word so sync feels snappy.

### Scriptwriting & Audio-First Pacing
- **Pacing target:** Steady, brisk narration at **~3.5–4.0 words/sec** (median ~3.7 wps), starting on **frame 1–4** with almost no dead air (<1 s of gaps >0.25 s across the whole short).
- **Audio-first workflow:** Write script → generate voiceover → extract word timestamps (`words.json`) → lock camera moves, reactions, captions, and SFX cues directly to `words.json`.
- **Tiny World beat structure:**
  1. **Paradox hook (Sentence 1, 10–16 words):** State the surprising simulation result as fact, zero setup.
  2. **Concrete setup (1–2 lines, present tense):** Numbers, prices, immediate stakes.
  3. **Escalation (3–4 beats):** Each beat raises tension (e.g., undercut → price war → truce → final-day betrayal). Never narrate what the viewer already sees on screen.
  4. **Mechanism pivot ("Wait — why?" / "You see..."):** Explain the *one* game-theory or math mechanism using a quick everyday analogy.
  5. **Ironic payoff:** Cut cleanly on the final word (or a 1-rule cliffhanger).
- **Audio mix & QA:** Target `-14 LUFS`, keep SFX/music bed ~`-6 dB` under voice, and check renders for black/white/frozen frames before posting.

## 7. Style Iteration Loop
Use this loop to continuously sharpen the channel's look and retention:
1. **Capture:** Render a short test clip or keyframe contact sheet (`TMPDIR=/tmp npx remotion still ...`).
2. **Critique:** Review on a phone-sized viewport — note what feels "website-y", flat, slow, or hard to read.
3. **Codify:** Add or refine concrete rules in this `STYLE_GUIDE.md` (and log what changed below).
4. **Build:** Delegate the next visual/camera/caption upgrade to DeepSeek Flash Latest with `STYLE_GUIDE.md` as required reading.
5. **Re-render & Compare:** Render again and keep what clearly improves watchability.

## Iteration Log
- **v0 (MVP baseline):** Playable Coffee Street sim + deterministic `1080×1920` MP4 exporter (`render.mjs`) with static wide view and multi-word caption bar.
- **v1 (Remotion + Three.js 3D Studio):** Full-bleed `1080×1920` phone-video layout in `projects/tiny-world/studio/`, 6 dynamic 3D camera shots (including *in media res* hook, single-customer `SOLD OUT!` diversion close-up, wide crowd sweep, and spotlighted cash chart payoff), and one-word-at-a-time semantic captions.
- **v2 (Honest Economics + Agent Thoughts + Audio/LLM Trace):** Tuned `DAILY_RENT` to `$70`, added structured `{ price, cups, thought }` support, ran a real 7-day Claude 5.5 vs. GPT-6.2 Sol vs. Gemini 3.8 Flash trace (`trace-llm.json`), added procedural micro-SFX + `edge-tts` voiceover, and codified the Production Craft Playbook above.
- **Next up (v3):** Apply the highest-impact look/pacing upgrades from Section 6 (screen-space black ink outlines + selective DOF blur + creeping push-ins / audio-first `words.json` timing) or build Episode 2 on this upgraded visual foundation.
