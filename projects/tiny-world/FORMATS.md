# Tiny World Studio — Multi-Format Style & Production Guides

Our Remotion + Three.js/Canvas + procedural audio stack supports **three distinct short-form formats**. Every format shares the same `1080×1920 @ 30fps` vertical pipeline (`build-episode.mjs`), mobile safe zones, `−14 LUFS` audio mastering, and pre-final QA discipline — with tailored creative rules below.

---

## Format 1: Tiny World Simulations (Character-Driven)
- **Premise:** Everyday game theory, career/economic tradeoffs, and LLM-agent mini-worlds (e.g., Coffee Street, Startup Equity vs. Big Tech).
- **Style guide:** Follow `projects/tiny-world/STYLE_GUIDE.md` (3D ink outlines, selective DOF, costumes/transformations, comedy gags, 60s conversational pacing, 3-stem audio).

---

## Format 2: Visual Explainers & 3D Cutaways (CS / Math / SWE / Medical & Mechanical)
- **Premise:** Easy-to-digest visual breakdowns of technical or physical mechanisms — e.g., CS/SWE concepts (hash collisions, B-trees, Raft consensus, load balancers, Big-O scaling), math/probability paradoxes, or Zack D. Films–style 3D physical cutaways (e.g., wisdom tooth surgery, root canals, mechanical locks).
- **Visual & animation craft:**
  - **One mechanism per short:** Never explain a whole textbook chapter. Pick *one* "aha!" mechanism and show it step-by-step visually.
  - **Clean neutral/studio staging:** High-contrast studio lighting with subtle dark-or-clean gradient backdrop so the diagram/anatomy pops immediately.
  - **Cutaways & x-ray focus:** Use Three.js `clippingPlanes` (cross-section slices) or semi-transparent outer shells to reveal internal structure (e.g., tooth enamel → dentin → pulp/nerve, or memory heap → stack frames).
  - **Minimalist callout pointers:** Short 1–3 word leader-line labels (`30–36 px`, crisp dark pill backing) that appear only while the narrator explains that part, staggered with spring overshoot and fading out cleanly when done.
  - **Stepwise visual buildup:** Introduce Step 1 → animate cause & effect → highlight the failure/fix → zoom out to show the whole system working.
- **Stack note (When to pull `.glb` assets):**
  - **CS / Math / SWE:** 100% procedural Three.js / SVG / Canvas2D (nodes, packets, arrays, graphs, animated pointers).
  - **Organic 3D (teeth, anatomy, real-world machinery):** Load free CC0 `.glb` models (e.g., NIH 3D Print Exchange, Sketchfab CC0, or simple Blender sculpts) directly into `@react-three/fiber` (`useGLTF`) and animate camera orbits, cross-section planes, and tool motion in Three.js.
- **Pacing & audio:** ~50–65 s, calm authoritative voice (~3.1–3.3 wps), tactile foley micro-SFX (clicks, slides, subtle drills/snaps, clean chimes), subtle ducked ambient bed (`-12 LU` below voice).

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
