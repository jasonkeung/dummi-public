# Tiny World Studio — Multi-Format Style & Production Guides

Our Remotion + Three.js/Canvas + procedural audio stack supports **three distinct short-form formats**. Every format shares the same `1080×1920 @ 30fps` vertical pipeline (`build-episode.mjs`), mobile safe zones, `−14 LUFS` audio mastering, and pre-final QA discipline — with tailored creative rules below.

---

## Format 1: Tiny World Simulations (Character-Driven)
- **Premise:** Everyday game theory, career/economic tradeoffs, and LLM-agent mini-worlds (e.g., Coffee Street, Startup Equity vs. Big Tech).
- **Style guide:** Follow `projects/tiny-world/STYLE_GUIDE.md` (3D ink outlines, selective DOF, costumes/transformations, comedy gags, 60s conversational pacing, 3-stem audio).

---

## Format 2: Visual Explainers & 3D Cutaways (CS / Math / SWE / Medical & Mechanical)
- **Premise:** Easy-to-digest visual breakdowns of technical or physical mechanisms — e.g., CS/SWE concepts (hash collisions, B-trees, Raft consensus, load balancers, Big-O scaling), math/probability paradoxes (Pigeonhole Principle, Bayes, Birthday Paradox), or Zack D. Films–style 3D physical cutaways (e.g., wisdom tooth surgery, root canals, mechanical locks).
- **2D Explainer Craft (3Blue1Brown / Reducible / Kurzgesagt hybrid — pure SVG/Canvas in Remotion):**
  - **60 / 30 / 10 color discipline + one glow per frame:** Deep matte dark canvas (`#0e1118`, 60%), clean secondary surfaces (30%), high-contrast semantic accents (10%). Put glow (`drop-shadow`/`boxShadow`) on **at most ONE hero element per frame** so the eye knows instantly where to look.
  - **Strict semantic color binding:** Lock variable colors across the entire video (e.g., **Blue `#5b9bff`** = containers/holes, **Amber `#ff9f43`** = items/pigeons/inputs, **Red `#ff5c5c`** = forced collision/error, **Mint `#52e58c`** = proven rule). Numbers and words in text share the exact color of the shapes they represent.
  - **Intuition first, rule last + Transform, don't replace:** Open with an arresting paradox hook (never a dry definition). Progressively disclose complexity one piece at a time and smoothly morph or scale-through between isomorphic examples so the viewer feels they are the exact same mechanism.
  - **SVG focus primitives:** Use **`Indicate`** (brief scale/color flash), **`Circumscribe`** (animated `stroke-dashoffset` outline ring drawing around the focal collision), and **`FlashAround`** (staggered radial spark rays on "Aha!" reveals), plus **`tabular-nums` animated spring counters** with soft mechanical ticks.
  - **2D depth without 3D:** Use **3-layer 2D parallax** (`0.3×` faint background grid, `0.6×` midground stage, `1.0×` hero focal vectors) and **whip-pan (`blur(8px)` over 6f)** or **scale-through** transitions.
  - **Rhythm contrast (`Fast-fast-SLOW` / `Hit → Hold → Build`):** Snappy spring hit → brief `15–20 frame` readable hold (with subtle `1.5%` idle breathing) so the proof sinks in → next beat. Fire SFX **2–3 frames before** visual hits.
  - **Vertical `9:16` golden layout:** Context pill/hook in top safe zone → primary 2D visualization in the center 60% → color-bound rule/counter + one-word captions in the lower-middle safe zone.
- **3D Cutaways & Stack Note (When to use 3D / `.glb`):**
  - **CS / Math / SWE:** Prefer **pure 2D SVG/Canvas in Remotion** (5–10× faster renders, crisp typography, Manim-grade precision).
  - **Organic 3D (teeth surgery, anatomy, physical machinery):** Load free CC0 `.glb` models (NIH 3D, Sketchfab CC0, or simple Blender sculpts) into `@react-three/fiber` (`useGLTF`), animate Three.js `clippingPlanes` cross-sections + tool paths, and pair with 1–3 word leader-line callouts (`30–36 px`).
- **Pacing & 3-stem audio:** ~55–65 s, calm authoritative narration (~3.1–3.4 wps), section-driven procedural music bed ducked `-3 dB` on speech spans (with a brief musical dropout right before the climax twist), tactile foley clicks/chimes, mastered to `−14 LUFS`.

---

## Format 3: Satisfying Geometric Physics & Meme Loops (Viral Retention)
- **Premise:** Pure deterministic 2D Canvas or 3D physics toys governed by a single instantly legible rule that builds **anticipated satisfaction** (e.g., *"Ball speeds up 5% every bounce"*, *"Every bounce spawns a new ball"*, *"Ball grows until it breaks the ring"*, *"Escaping rotating concentric rings"*).
- **Visual & animation craft:**
  - **1-line top rule (readable in < 0.5 s):** Large bold centered text at top safe zone (`44–54 px`, crisp contrast) — no narration needed (or optional 2-second hook line).
  - **Dark high-contrast canvas:** Deep dark background (`#0b0d14`) with glowing neon/pastel rings, crisp geometric trails/ribbons, and a live rule counter (`BOUNCES: 47`, `BALLS: 128`, `SIZE: 84%`).
  - **Tactile collision "juice" (frame-by-frame detail):**
    - Every wall/ring impact triggers: **1–2 frame hit-stop or micro-screen-shake**, **ring impact flash/ripple**, **volume-preserving squash on the ball**, and **radial particle sparks**!
    - Maintain continuous escalating momentum so the viewer *cannot* scroll away before the climax (ring shatter, screen fill, escape, or chaotic explosion).
  - **Climax + seamless loop:** Build a clear visual crescendo in the final 5–10 seconds (shatter burst, rainbow overdrive, or chaotic swarm), hold the payoff for ~1 s, then cut cleanly back to Frame 0.
- **Frame-locked musical & meme audio (critical for retention!):**
  - **Deterministic musical bounce synth:** Every simulated collision timestamp triggers an exact sample-accurate synthesized note (ascending pentatonic/major scale, arpeggio, or MIDI melody — e.g., marimba, piano pluck, synth bell) mixed directly in Node/Python + FFmpeg so audio-visual sync is **sub-millisecond tight**!
  - **Pluggable user-supplied trending meme slots (`projects/tiny-world/assets/memes/`):**
    - Support dropping in user-provided **meme PNGs/stickers** (rendered on the ball face, inside the ring, or popping on collision) and **trending SFX/audio clips** (`.wav`/`.mp3` triggered on bounce, ring-break, or climax) via CLI props (`--ball-image`, `--hit-sfx`, `--break-sfx`).
    - Trending picks come from the creator; the engine guarantees crisp masking, circular avatar cropping, velocity rotation, and `-14 LUFS` mastering.
- **Speed advantage:** Pure 2D Canvas / lightweight Three.js physics renders **5–10× faster** than full 3D post-FX scenes (~30–90 seconds for a 30–60 s full `1080×1920` MP4) at `$0` variable cost.
