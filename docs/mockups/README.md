# Slice 2 directions: make exploring fun (mockups, not for merge)

These are static mockups that use the site's real stylesheet, with charts drawn from the synthetic test fixtures. Each page is badged "Mockup · synthetic test data", and none of the numbers are real. Every direction is local only: no accounts, no analytics, nothing sent anywhere.

## A. Poke the chart (a playful home that leads with one big live chart)
`fun-a-poke-the-chart/1280.png`, `fun-a-poke-the-chart/390.png` (see its README)

The home page opens on one large live chart instead of the Story of the week card.

- **Scrubbing:** drag the big timeline knob, or anywhere on the track, and the chart follows with the calm motion from Slice 1.
- **Tap a mark** to pin it and get a detail card with a comparison computed from the data ("1.1× its 2009 Q1 price"). Tap another to compare the two.
- **Quick chips:** "Biggest jump", "Highest rent", "Your town ▾" (a picker).
- **Shuffle** swaps in another story's chart, using the same interaction.
- On phones the detail card sits under the chart, so it never covers the marks.

It combines three ideas from the list: the big live chart, richer tap detail with "×" comparisons, and a tactile scrubbable timeline.

## B. Guess first (draw your guess, then reveal)
`fun-b-guess-first/1280-reveal.png`, `fun-b-guess-first/390-drawing.png` (see its README)

On a story, the chart stops at a moment and asks: "Your turn: where did it go after Jan 2014?"

- **Drawing:** the reader draws their guess with a finger or the mouse across the shaded future. "Reveal" unlocks once there's a line.
- **The reveal** animates the real line over the guess, with a result line computed from the data ("it was S$44,182, 5.6× Jan 2014; you were 63% low") and a link to the next story's guess.
- **Skipping:** "Skip: just show me" is always there. Guesses stay on the device.
- **Scope:** it works for line stories first (COE, throughput, income). Bar races could ask "who's #1 in 2023?".

## C. Compare two moments, plus a discovery thread
`fun-c-compare-two-moments/1280.png`, `fun-c-compare-two-moments/390.png` (see its README)

- **Compare:** the timeline gets two knobs, A and B. Drag them to compare any two periods. Bars show B solid with A as a dashed outline, labelled "3K → 301K 103×".
- **Swap/Reset:** these controls let the reader flip or clear the two periods. Tapping a bar shows its full line between A and B. The note says small A values make large ratios.
- **Discovery thread:** "You've explored 5 of 12 stories ●●●●●○○○○○○○ · Next: Sixty years of prices →". It's kept in this browser only and is a convenience, not tracking.

## Notes for choosing
- A changes the home page the most and is the most immediate "fun on arrival".
- B is the most playful and memorable, but it needs per-story prompts written from facts.
- C is the most useful for exploring deeply, and it's the cheapest to build on the existing charts.
- They combine well: for example, A on the home page plus the discovery thread from C.
