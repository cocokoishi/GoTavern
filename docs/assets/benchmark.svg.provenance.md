# Performance chart provenance

The two themes display the same measurements. The 1200 × 675 canvas uses `benchmark.svg` for dark mode and `benchmark-light.svg` for light mode. The README table provides a readable alternative at narrow widths. Every row starts at zero. The chart uses milliseconds for time and decimal MB (1e6 B) for memory, with units stated on the row.

## Source

| Field | Value |
|---|---|
| run id | `51182500941` ([measurements](https://github.com/cocokoishi/GoTavern/actions/runs/51182500941)) |
| commit | `75506bc7cf3cfee6e8c72f1be5e5e68ca89336ee` |
| server | GoTavern Beta 2 for Linux amd64 and SillyTavern 1.19.1 |
| executable | `31e265fb49a1f1c069e267ae1e38e25ca7ea127057591563b662605985b3bbb8` |
| report | `656e1e0116b64559f96b24ccce4811a29e08ea7e2e632ab437d11d9c498b6b8b` |
| runner | `ubuntu26`, 4 vCPU, 16,463,368,192 B |
| cold starts and routes | 3 alternating rounds x 30 sequential requests per path |
| drift | 2 x 10-minute windows, one per subject, 30 s sampling (both completed) |

The [release check](https://github.com/cocokoishi/GoTavern/actions/runs/51217868511) verified the executable inside the public archive against the paired job. The [baseline](../../tests/perf/q22-baseline.json) contains the raw samples and verification record. See [test conditions](../performance.md) and the [update procedure](../perf-baseline.md).

The [rendered widths](../../scripts/check-paired-docs.sh) are 360, 720 and 1,200 CSS pixels. The 13 px minimum at native size applies to the source drawing. The headline and ratio checks measure their scaled sizes separately.

## Editing this figure

```sh
node tools/benchmark-svg.mjs --report tests/perf/q22-baseline.json --out docs/assets/benchmark.svg --out-light docs/assets/benchmark-light.svg
```

Do not edit either SVG. Change the artefact or the generator and regenerate, so the numbers in the picture remain a
restatement of a recording rather than a retyping of one. Two runs of the generator over the same inputs produce
identical bytes (the layout is a pure function of the artefact, the run id and the commit; there is no `Math.random`,
no `Date`, no locale-dependent formatting and no order-dependent counter). A single generator run writes BOTH variants;
there is no second code path that could make them disagree about the data.

The generator enforces these properties, each of which a hand edit would silently break:

- **one zero-based axis per metric**, with a rounded-up axis maximum printed at the axis end (and a midpoint tick for
  scale), so nothing is truncated and the axis top is not a data value;
- the raw value printed for both subjects in every row, **plus the ratio computed here** from those two values;
- **units on every number**: `ms` on every timing value and axis tick, `MB` on memory and its axis, `rounds`,
  `samples` and `requests` on the method notes, and `x` on the ratio (it is itself a multiplier);
- a **per-metric verdict word**: `faster` on the timing rows, `lighter` on memory, with the direction stated once
  ("lower is better in every row") and never re-encoded as colour;
- a minimum bar width that affects only the rectangle, never a printed number, the axis or the ratio — and it is
  stated in the figure's own footer rather than left for a reader to discover by measuring;
- `role="img"` with `<title>` and `<desc>`, and the `<desc>` carries the SAME per-metric verdict word a sighted
  reader sees, plus the unit rule and the source run/commit;
- **a type floor of 13 px at 1:1**: every text style is declared in one `TYPE_SCALE` table and the generator refuses
  to render a size below 13 px (the check also runs over the committed SVG in CI); alpha.20 raised the whole scale one
  step (row labels 20 px, values 18 px, notes 14 px) and a headless narrow-viewport check asserts that no text is
  clipped at 360/720/1200 CSS px and that the hero numbers render at >= 18 px at 720 px;
- **a colour-blind-safe subject pair**: blue against orange is the safest two-hue pair for deuteranopia and
  protanopia and the two also differ in lightness, so the drawing survives a greyscale print; colour is never the
  only encoding, because every bar carries a `NODE`/`GO` tag and a printed value and the `<desc>` names the subjects
  in words;
- an explicit opaque background, generic system font families only, and **no external reference** of any kind: no
  `@font-face`, image, script, or http(s) URL;
- **two variants from one palette table**, so the dark and light drawings differ only in colour.

## Contrast audit (measured, not asserted)

The generator computes WCAG 2.1 relative luminance and contrast ratios from the same palette constants it draws with,
prints the table on every run, and **refuses to render** if any pair is below its threshold (text 4.5:1, the two bar
fills 3:1 as large graphical objects). There are no panels and no text sits inside a bar, so every text pair has one
exact background and the table below is the whole of the figure's text surface. Hairline rules are decoration only,
carry no meaning, and are excluded; every meaning-bearing mark is also labelled in text.

| element | dark foreground on `#0d1117` | ratio | light foreground on `#ffffff` | ratio |
|---|---|---:|---|---:|
| headline, row labels, values | `#f0f6fc` | 17.39:1 | `#1f2328` | 15.80:1 |
| subtitle, legend labels, method notes | `#c9d1d9` | 12.26:1 | `#424a53` | 8.99:1 |
| kicker, axis ticks, footer, legend note | `#9aa4b0` | 7.49:1 | `#57606a` | 6.39:1 |
| derived ratios, verdict words, GoTavern values | `#6ee7f9` | 13.03:1 | `#0b5f7a` | 7.16:1 |
| pinned bar fill (graphical, min 3:1) | `#f0883e` | 7.48:1 | `#bc4c00` | 5.03:1 |
| GoTavern bar fill (graphical, min 3:1) | `#58a6ff` | 7.49:1 | `#0969da` | 5.19:1 |

Both variants are rendered headlessly by `tools/check-figure-a11y.mjs`, which asserts XML syntax, that every `<text>`
bounding box stays inside the 1200x675 viewBox at 1200/720/360 CSS px, that the drawing never overflows its container,
the 13 px type floor, that the hero numbers render at >= 18 px at 720 px, and that both `<desc>` elements restate every
recomputed value from the artifact. **The honest limit:** a 1200 px-wide 16:9 image embedded in a 360 px-wide phone
page is scaled to ~30%, so body text is not readable without opening the image (GitHub's mobile viewer shows it at
natural size and supports zoom); the README's alt text and the Performance section carry the same four numbers as
text, which is why the figure is an illustration and not the only copy of the data. The last headless run's artifact
is `docs/alpha20/perf/figure-checks.json`.

## Visual style (2026-11-03 redesign)

The previous figure was 1000 × 1180 portrait with 8.5–10.5 px type, a long way below the first screen. This revision
is a **16:9 technical panel** designed to be the one image of a README's first screen: a flat, high-contrast canvas
per GitHub theme, a headline that states the two verdicts ("Faster. Lighter."), four rows of paired bars with a shared
zero-based scale rule, values and derived ratios in fixed columns, subject tags in words as well as colour, and a
footer that names the artefact, the run, the commit and the unit rule. Nothing is decorative that does not carry
information: every rule separates something, the two fills mark the two subjects, and the only word that repeats is
the unit rule the figure exists to keep checkable.

**THE VERDICT WORD IS PER-METRIC, AND THAT IS A CORRECTNESS RULE.** The three timing rows say `faster`; the memory row
says `lighter`. A resident-set size is not fast or slow, so printing "faster" over the RSS bar would put an inaccurate
claim on a release surface. The headline covers all four by making two claims — "Faster. Lighter." — rather than
stretching one word over a metric it does not describe.
