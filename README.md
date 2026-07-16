# Ten Billion Years — *you are made of stars*

An interactive, scroll-driven cosmic short film with generative sound. You scroll
through ten billion years of a single star: a cold molecular cloud, its
gravitational collapse, the galaxy it lives in, first light, the long burn, the
red-giant swelling, the fuel running out, and the supernova that scatters its
atoms — resolving, at the end, into the word **you**, formed from drifting
stardust.

The whole piece is one self-contained `public/index.html`: a WebGL scene
(Three.js) driven entirely by a single smoothed scroll value, over a fully
procedural Web Audio score. No bundler, no asset files, no tracking.

---

## Run it locally

**Option A — just open it.** Double-click `public/index.html` (or drag it into a
browser). It runs from `file://` because the only external resources are the
Three.js modules and fonts, loaded over HTTPS from a CDN.

**Option B — serve it** (nicer for dev):

```bash
npm start            # serves public/ at http://localhost:3000
# or any static server:
python3 -m http.server 8000 --directory public
```

### Requirements
- A modern browser with **WebGL** (recent Chrome, Firefox, Safari, or Edge).
- An **internet connection on first load** — Three.js and the fonts come from a
  CDN. If the CDN can't be reached the page shows a clear message instead of a
  blank screen.
- Sound is **procedural** and starts when you press **Begin** (browsers require a
  user gesture before audio can play). Headphones recommended.

---

## Deploy to Vercel

The repo is preconfigured (`vercel.json`) as a static site whose web root is
`public/`. There is nothing else to set up.

**A — Vercel CLI** (deploys from this folder):

```bash
npm i -g vercel     # once
vercel              # preview deploy (follow the prompts)
vercel --prod       # production deploy
# shortcut: npm run deploy   (runs `vercel deploy --prod`)
```

**B — Git import** (recommended for continuous deploys):

1. Push this project to a GitHub / GitLab / Bitbucket repo.
2. In the Vercel dashboard → **Add New… → Project** → import that repo.
3. Leave every field on its default and click **Deploy**. Vercel reads
   `vercel.json`, so the Framework Preset, Build Command, and Output Directory
   are already correct.

**C — One-click** (replace the URL with your repo):

```
https://vercel.com/new/clone?repository-url=https://github.com/YOUR_USER/ten-billion-years
```

### What `vercel.json` does
- **Install**: skipped (`installCommand` is a no-op) — the project has zero npm
  dependencies, so there is nothing to install. This also keeps builds fast and
  removes the dependency-install step as a point of failure.
- **Build**: runs `bash build.sh`, which regenerates `public/index.html` from
  `src/` + `build/` and validates the engine with `node --check` (uses only bash
  + coreutils + node, so it runs anywhere). **Output**: `public/`, so only the
  page itself is served — the source tree is never exposed.
- **Headers**: a Content-Security-Policy scoped to exactly what the page uses
  (self + `cdn.jsdelivr.net` for scripts, Google Fonts for styles/fonts,
  `data:` for the inline favicon and film-grain), plus `X-Content-Type-Options`,
  `Referrer-Policy`, a locked-down `Permissions-Policy`, and revalidating cache
  control. The CSP has been verified to load the CDN, the fonts, the import map,
  and the inline module without a single violation.

> **Zero-build option.** `public/index.html` is committed, so if you'd rather
> Vercel skip the build entirely and just serve the committed file, set
> `"buildCommand": ""` in `vercel.json`. (Then run `npm run build` yourself after
> editing `src/`.)

---

## Controls

| Action | What it does |
| --- | --- |
| **Scroll** | Moves through time. The whole film is scrubbable — scroll **up** to run time backwards. |
| **Move the mouse** | Parallax: the camera and cosmos lean with the pointer. |
| **Begin** (button / **Enter**) | Starts the journey and unlocks the soundtrack. |
| **M** or the ♪ button | Mute / unmute. |

---

## The journey

Each phase is timed against scroll progress `p ∈ [0, 1]`. The on-screen era label
and the running "years" counter track the same value (ending at exactly
`10,000,000,000 years`).

1. **Before the beginning** — a field of distant stars.
2. **The molecular cloud** — a vast, cold, drifting cloud of particles.
3. **Gravitational collapse** — the cloud falls inward to a dense core.
4. **A galaxy, turning** — the camera pulls back to reveal a five-armed spiral.
5. **Ignition · first light** — the core detonates into a plasma star (a brief
   white flash marks the moment fusion begins).
6. **Main sequence → red giant** — the star burns, then swells vast and red.
7. **The fuel runs out** — the surface flickers; the drone turns dissonant.
8. **Supernova** — a blinding flash, a screen-shake, a sub-bass detonation, and
   an expanding shell of debris.
9. **You** — the debris drifts, gathers, and settles into the word *you*.

---

## How it's built

Everything visible is a **fixed overlay**; a tall `#scroll` spacer creates the
timeline, and one smoothed scroll value drives every layer, so motion is
deterministic and fully reversible.

- **Rendering** — Three.js `WebGLRenderer` + `EffectComposer` with
  `UnrealBloomPass` for the glow. Particle systems (starfield, nebula, galaxy,
  supernova shell, stardust) all share one point-sprite shader that supports a
  `position → target` morph, idle drift, twinkle, and size attenuation. The star
  is a plasma sphere (fBm noise) with a billboarded glow halo.
- **Audio** — a procedural Web Audio graph: five sine "voices" tuned to a stack
  of fifths/octaves that transpose and warm as the star ignites, go dissonant
  (detune + tremolo) as the fuel fails, detonate on the supernova (sub-drop +
  filtered-noise blast + a bright ringing cluster), and resolve for *you*. A
  convolution reverb and a limiter sit on the master bus.
- **Resilience** — a boot watchdog surfaces a friendly message if the CDN fails;
  a WebGL capability probe degrades gracefully; a lightweight FPS check eases the
  pixel ratio / bloom once if the first couple of seconds run slow.
- **Accessibility** — real (screen-readable) narrative text, keyboard controls,
  visible focus rings, and `prefers-reduced-motion` support (screen-shake off,
  flashes softened, rotation slowed, particle counts reduced).

### Project structure

```
.
├── public/
│   └── index.html     # the complete, runnable web root (built artifact, committed)
├── src/
│   └── app.mjs        # the engine — identical to the module embedded in the page
├── build/
│   ├── head.html      # <head>, inline CSS, markup, opening <script type="module">
│   └── tail.html      # closing tags
├── build.sh           # cat build/head.html src/app.mjs build/tail.html > public/index.html
├── vercel.json        # static deploy config + security/caching headers
├── .vercelignore
├── package.json
├── LICENSE
└── README.md
```

`public/index.html` is committed so the piece runs with zero setup. If you edit
`src/app.mjs` or the `build/` fragments, regenerate it:

```bash
npm run build       # or: bash build.sh
```

`build.sh` re-checks that the module embedded in the page stays syntactically
valid and byte-identical to `src/app.mjs`.

---

## Known limitations

- **Needs the CDN on first load.** By design there are no bundled dependencies, so
  the very first load requires reaching the Three.js/fonts CDN (afterwards the
  browser cache serves it). This is also why the CSP allowlists `cdn.jsdelivr.net`
  and Google Fonts.
- **The final word is sized on load.** The *you* word is fit to the viewport when
  the page opens; rotating a phone from portrait to landscape mid-scroll won't
  re-fit it until reload.
- **Software-WebGL machines** (no GPU) will run, but bloom is the heavy pass;
  the adaptive step keeps it responsive rather than pretty.

---

## License

MIT — see [`LICENSE`](./LICENSE).

Three.js is © its authors, under the MIT License, loaded from CDN.
