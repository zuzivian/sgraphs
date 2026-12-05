// Hand-picked stories. Text is written as functions of the facts computed at build time
// (src/storydata.js), so every number a story quotes is the number it draws.
// narrative/notice/caveats receive (facts, data); sources listed here are merged with any the
// build adds (datasets found by title in the catalogue snapshot).
import { formatNumber } from "./parse.js";

const pct = (v) => (v == null ? "–" : `${v > 0 ? "up" : "down"} ${Math.abs(Math.round(v))}%`);
const sgd = (v) => `S$${formatNumber(v)}`;
const yieldPct = (e) => `${(e.y * 100).toFixed(1)}%`;
const list = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);
const big = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2).replace(/\.?0+$/, "")} million` : formatNumber(Math.round(v)));
/** "the United States", "the Netherlands"; other names as they are. */
const the = (name) => (/^(united |netherlands|philippines|czech republic|republic of|korea, republic|russian federation|dominican republic|bahamas|maldives|gambia|united arab)/i.test(name) ? `the ${name}` : name);
const ORDINAL = (n) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const STORIES = [
  {
    slug: "hdb-towns",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f && [
      { at: f.from, text: `Across the ${f.townsBoth} towns with figures in both ${f.from} and ${f.to}, the middle town's 4-room flat had a median resale price of ${sgd(f.medianPrice[0])} and a median rent of ${sgd(f.medianRent[0])} a month.` },
      { at: f.to, text: `The middle town's median price was ${sgd(f.medianPrice[1])} (${pct(f.priceChangePct)} on ${f.from}) and its median rent ${sgd(f.medianRent[1])} (${pct(f.rentChangePct)}).${f.yieldRange ? ` Gross yields ranged from ${yieldPct(f.yieldRange.low)} in ${f.yieldRange.low.label} to ${yieldPct(f.yieldRange.high)} in ${f.yieldRange.high.label}.` : ""}` },
    ],
    topic: "housing",
    title: "HDB towns, priced and rented",
    kicker: "Housing",
    teaser: "Every HDB town as a bubble: what a 4-room flat sells for against what it rents for, quarter by quarter.",
    entityLabel: "Town",
    narrative: (f, d) => f && [
      `Each bubble is an HDB town. Left to right is the median resale price of a 4-room flat; bottom to top is the median monthly rent for one.${d?.size?.constant === false ? " Bubble area is how many 4-room flats in the town were resold that quarter." : ""}`,
      `Across the ${f.townsBoth} towns shown in both ${f.from} and ${f.to}, the middle town's median price went from ${sgd(f.medianPrice[0])} to ${sgd(f.medianPrice[1])} (${pct(f.priceChangePct)}), and its median rent from ${sgd(f.medianRent[0])} to ${sgd(f.medianRent[1])} (${pct(f.rentChangePct)}). These are medians of whichever flats changed hands or were rented each quarter, so older and newer, smaller and larger flats are mixed in different proportions: a rough guide, not a like-for-like price change.`,
    ],
    notice: (f) => f && [
      `The faint diagonal lines are gross rental yields (a year's rent ÷ price): towns above a line rent for more, relative to their price, than towns below it.`,
      f.yieldRange ? `In ${f.to}, gross yields ranged from ${yieldPct(f.yieldRange.low)} (${f.yieldRange.low.label}) to ${yieldPct(f.yieldRange.high)} (${f.yieldRange.high.label}).` : "",
      `Price and rent moving together does not mean one causes the other; both respond to many of the same things.`,
    ].filter(Boolean),
    caveats: (f, d) => [
      "Medians are HDB's own published figures per town and quarter; quarters where HDB shows no figure (“-” or “na”, usually too few transactions) are left blank, not estimated.",
      d?.size?.constant === false
        ? `Bubble area is the count of 4-room resale transactions in HDB's resale-flat-prices tables: by registration date from March 2012, by approval date before that.${d.size.mixed?.length ? ` ${list(d.size.mixed)} mix${d.size.mixed.length > 1 ? "" : "es"} the two.` : ""} A dashed ring means no count for that town and quarter.`
        : "All bubbles are the same size: transaction counts for every quarter weren't available to this build.",
      "Prices are for resale applications; rents are for approved renting-out-of-flat applications. Neither is adjusted for inflation.",
      d?.groups ? "Colour is the town's URA planning region (Master Plan 2019). Two HDB towns aren't single planning areas and are mapped by hand: Kallang/Whampoa (Kallang planning area, Central) and Central Area (several Central planning areas)." : "",
    ].filter(Boolean),
    spotlight: (f, d) => {
      // The quarter with the biggest one-quarter rise in the median (across towns) 4-room price.
      const mid = d.periods.map((_, i) => { const xs = d.entities.map((e) => e.values[i]?.[0]).filter((v) => v != null).sort((a, b) => a - b); return xs.length >= 10 ? xs[Math.floor(xs.length / 2)] : null; });
      let best = null;
      for (let i = 1; i < mid.length; i++) if (mid[i] != null && mid[i - 1] != null) { const r = (mid[i] / mid[i - 1] - 1) * 100; if (!best || r > best.r) best = { i, r }; }
      return best && best.r > 0 ? { at: d.periods[best.i], hook: `${d.periods[best.i]}: the middle town's 4-room resale price jumped ${best.r.toFixed(1)}% in a single quarter, the biggest one-quarter rise since ${d.periods[0]}.` } : null;
    },
    sources: [
      { id: "d_b51323a474ba789fb4cc3db58a3116d4", name: "Median Resale Prices for Registered Applications by Town and Flat Type", agency: "Housing & Development Board" },
      { id: "d_23000a00c52996c55106084ed0339566", name: "Median Rent by Town and Flat Type", agency: "Housing & Development Board" },
    ],
  },
  {
    slug: "visitors-recovery",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f && [
      f.apr2020?.apr2019 ? { at: "Apr 2019", text: `${big(f.apr2020.apr2019)} visitor arrivals in the month.` } : null,
      f.firstBack?.[0] ? { at: f.firstBack[0].at, text: `${f.firstBack[0].label} was the first of the ${f.countriesTracked} large markets back to ${Math.round(f.threshold * 100)}% of its 2019 level for the same month.` } : null,
      f.lastBack?.length ? { at: f.lastBack.at(-1).at, text: `${f.lastBack.at(-1).label} was the last of them to get back to ${Math.round(f.threshold * 100)}%.` } : null,
      f.latest?.pctOf2019 != null ? { at: f.latest.month, text: `Arrivals were ${Math.round(f.latest.pctOf2019)}% of the same month in 2019.` } : null,
    ],
    topic: "tourism",
    title: "Who came back first",
    kicker: "Tourism",
    teaser: "Visitors by country of residence, month by month: the April 2020 collapse, and the order in which they returned.",
    entityLabel: "Country", entityPlural: "countries",
    narrative: (f) => f && [
      `Each bar is a country or territory of residence: how many of its residents arrived in Singapore that month. Regions and totals are left out of the ranking, so no visitor is counted twice.`,
      f.apr2020 ? `In April 2020 arrivals fell to ${big(f.apr2020.arrivals)}${f.apr2020.pct != null ? `, ${f.apr2020.pct < 1 ? "under 1" : Math.round(f.apr2020.pct)}% of April 2019's ${big(f.apr2020.apr2019)}` : ""}.` : "",
      f.latest?.pctOf2019 != null ? `In ${f.latest.month}, arrivals were ${Math.round(f.latest.pctOf2019)}% of the same month in 2019.` : "",
    ].filter(Boolean),
    notice: (f) => f && [
      `Switch to “% of 2019” to compare each market with its own 2019 level for the same month, which takes out the usual seasonal swings.`,
      f.firstBack?.length ? `Of the ${f.countriesTracked} markets that sent at least ${formatNumber(f.minBase)} visitors in 2019, the first back to ${Math.round(f.threshold * 100)}% of their 2019 level were ${list(f.firstBack.map((x) => `${x.label} (${x.at})`))}.` : "",
      f.lastBack?.length ? `The last to get there: ${list(f.lastBack.map((x) => `${x.label} (${x.at})`))}.` : "",
      f.notYet?.length ? `Not yet back to ${Math.round(f.threshold * 100)}% in any month: ${list(f.notYet)}.` : "",
      `The order reflects border rules, flights and demand at both ends; the data shows when each market returned, not why.`,
    ].filter(Boolean),
    caveats: () => [
      "These are arrivals, not people: someone who visits twice is counted twice.",
      "Lunar New Year falls in January in some years and February in others, so those two months can swing for reasons that have nothing to do with recovery.",
      "Markets that sent fewer than 100,000 visitors in 2019 are left out of the “% of 2019” view, because small bases swing wildly.",
    ],
    spotlight: (f) => f?.apr2020 && { at: "Apr 2020", hook: `April 2020: visitor arrivals fell to ${big(f.apr2020.arrivals)}${f.apr2020.pct != null ? `, ${f.apr2020.pct < 1 ? "under 1" : Math.round(f.apr2020.pct)}% of April 2019` : ""}.` },
    sources: [],
  },
  {
    slug: "ageing",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f, d) => {
      if (!f) return [];
      // The first year in between in which 65+ reached 10% of residents (computed from the bands).
      const over65 = (r) => { const b = r.M.map((m, k) => m + r.F[k]), t = b.reduce((a, x) => a + x, 0); return t ? (b.slice(13).reduce((a, x) => a + x, 0) / t) * 100 : null; };
      const i10 = d?.values?.findIndex((r) => over65(r) >= 10) ?? -1;
      return [
        { at: f.first.year, text: `${f.first.over65.toFixed(1)}% of residents were 65 or over and ${f.first.under15.toFixed(1)}% were under 15. The widest band was ${f.first.widest}.` },
        i10 > 0 && i10 < d.periods.length - 1 ? { at: d.periods[i10], text: `The first year in which residents aged 65 and over made up at least 10% of residents (${over65(d.values[i10]).toFixed(1)}%).` } : null,
        { at: f.last.year, text: `${f.crossover ? `${f.last.over65.toFixed(1)}% were 65 or over and ` : ""}${f.last.under15.toFixed(1)}% were under 15; the median age was about ${f.last.median.toFixed(0)}, up from about ${f.first.median.toFixed(0)}. The widest band was ${f.last.widest}.` },
      ];
    },
    topic: "population",
    title: "Singapore is getting older",
    kicker: "Population",
    teaser: "Residents by age and sex, year by year: watch the pyramid turn into a column.",
    entityLabel: "Age band",
    narrative: (f) => f && [
      `Each bar is a 5-year age band of Singapore residents, men to the left and women to the right. The thin outline is ${f.first.year}, for comparison.`,
      `From ${f.first.year} to ${f.last.year}, the share of residents aged 65 and over went from ${f.first.over65.toFixed(1)}% to ${f.last.over65.toFixed(1)}%, and the share under 15 from ${f.first.under15.toFixed(1)}% to ${f.last.under15.toFixed(1)}%. The median age rose from about ${f.first.median.toFixed(0)} to about ${f.last.median.toFixed(0)}.`,
    ],
    notice: (f) => f && [
      `The widest band was ${f.first.widest} in ${f.first.year} and ${f.last.widest} in ${f.last.year}: the same generations, older.`,
      f.crossover ? `${f.crossover} was the first year with more residents aged 65+ than under 15.` : `In every year shown, residents under 15 still outnumber those aged 65+.`,
    ],
    caveats: () => [
      "Residents are citizens and permanent residents; non-residents (such as work-pass holders) are not in these figures.",
      "The median age here is estimated from 5-year bands, so it is approximate.",
      "85 and over is one band throughout, because earlier years don't split it further.",
    ],
    spotlight: (f) => f && (f.crossover
      ? { at: String(f.crossover), hook: `${f.crossover}: for the first time, more residents were 65 or over than under 15.` }
      : { at: f.last.year, hook: `${f.last.year}: ${f.last.over65.toFixed(1)}% of residents were 65 or over, up from ${f.first.over65.toFixed(1)}% in ${f.first.year}.` }),
    sources: [],
  },
  {
    slug: "climate",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f && [
      f.decades ? { at: String(f.decades.first[1]), text: `The years ${f.decades.first[0]}–${f.decades.first[1]} averaged ${f.decades.first[2].toFixed(1)} °C.` } : null,
      f.coolestYear ? { at: String(f.coolestYear.year), text: `${f.coolestYear.year} was the coolest full year in the series, averaging ${f.coolestYear.temp.toFixed(1)} °C.` } : null,
      f.wettestMonth ? { at: String(f.wettestMonth.year), text: `${MONTHS[f.wettestMonth.month]} ${f.wettestMonth.year} was the wettest month, with ${formatNumber(Math.round(f.wettestMonth.mm))} mm of rain.` } : null,
      f.warmestYear ? { at: String(f.warmestYear.year), text: `${f.warmestYear.year} was the warmest full year, averaging ${f.warmestYear.temp.toFixed(1)} °C.${f.decades ? ` The years ${f.decades.last[0]}–${f.decades.last[1]} averaged ${f.decades.last[2].toFixed(1)} °C.` : ""}` } : null,
    ],
    topic: "environment",
    title: "Four decades of weather, month by month",
    kicker: "Climate",
    teaser: "Every month since the 1980s as a coloured square: temperature against its usual level, and rainfall.",
    entityLabel: "Month",
    narrative: (f) => f && [
      `Each row is a year and each square a month. On the left, red months were warmer and blue months cooler than that calendar month's 1991–2020 average; on the right, darker means more rain.`,
      f.decades ? `The ${f.decades.first[0]}–${f.decades.first[1]} years averaged ${f.decades.first[2].toFixed(1)} °C; ${f.decades.last[0]}–${f.decades.last[1]} averaged ${f.decades.last[2].toFixed(1)} °C. The warmest full year was ${f.warmestYear.year} (${f.warmestYear.temp.toFixed(1)} °C), the coolest ${f.coolestYear.year} (${f.coolestYear.temp.toFixed(1)} °C).` : "",
    ].filter(Boolean),
    notice: (f) => f && [
      f.hottestAnom ? `The month furthest above its usual level was ${MONTHS[f.hottestAnom.month]} ${f.hottestAnom.year}, ${f.hottestAnom.c.toFixed(1)} °C above its 1991–2020 average.` : "",
      f.wettestMonth ? `The wettest month was ${MONTHS[f.wettestMonth.month]} ${f.wettestMonth.year} (${formatNumber(Math.round(f.wettestMonth.mm))} mm); the driest ${MONTHS[f.driestMonth.month]} ${f.driestMonth.year} (${formatNumber(Math.round(f.driestMonth.mm))} mm).` : "",
      `Temperature and rainfall sit side by side on separate scales, never one axis. A wet month next to a cool one is a pattern to look at, not proof that one causes the other.`,
    ].filter(Boolean),
    caveats: () => [
      "Monthly figures from one climate station, not an island-wide average.",
      "The latest year is shown only as far as it has data; it is left out of the warmest/coolest and wettest/driest year rankings.",
    ],
    spotlight: (f) => f?.hottestAnom && { at: String(f.hottestAnom.year), hook: `${MONTHS[f.hottestAnom.month]} ${f.hottestAnom.year} ran ${f.hottestAnom.c.toFixed(1)} °C above its 1991–2020 average, more than any other month in the series.` },
    sources: [],
  },
  {
    slug: "coe",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => {
      const a = f?.cats.find((c) => c.label === "Cat A"), b = f?.cats.find((c) => c.label === "Cat B");
      if (!a) return [];
      return [
        { at: a.firstAt, text: `A Cat A certificate averaged S$${formatNumber(a.first)}${b ? `, Cat B S$${formatNumber(b.first)}` : ""}.` },
        { at: a.lowAt, text: `Cat A's lowest month: S$${formatNumber(a.low)}.` },
        b && b.peakAt !== a.peakAt ? { at: b.peakAt, text: `Cat B's highest month: S$${formatNumber(b.peak)}.` } : null,
        { at: a.lastAt, text: `Cat A averaged S$${formatNumber(a.last)}${b ? ` and Cat B S$${formatNumber(b.last)}` : ""}, the latest month shown.` },
      ];
    },
    topic: "transport",
    title: "The price of a car licence",
    kicker: "Transport",
    teaser: "Monthly COE premiums by category, with the quota of certificates underneath.",
    entityLabel: "Category",
    entityPlural: "categories",
    narrative: (f) => f && [
      `Each line is a Certificate of Entitlement category: what buyers paid, in Singapore dollars, for the right to own a vehicle for ten years. Each month's value is the average of that month's bidding exercises.`,
      ...f.cats.filter((c) => c.label === "Cat A" || c.label === "Cat B").map((c) => `${c.label} went from S$${formatNumber(c.first)} in ${c.firstAt} to S$${formatNumber(c.last)} in ${c.lastAt}; its highest month was ${c.peakAt} (S$${formatNumber(c.peak)}), its lowest ${c.lowAt} (S$${formatNumber(c.low)}).`),
    ],
    notice: (f) => f && [
      f.quota ? `The lower panel is the quota: how many certificates were offered each month, from ${formatNumber(f.quota.min)} to ${formatNumber(f.quota.max)}. It has its own axis.` : "",
      `Fewer certificates and higher premiums often go together, but car prices, demand and the economy move premiums too; the chart doesn't separate those effects.`,
    ].filter(Boolean),
    caveats: (f) => [
      f ? `The source table starts in ${f.from}, so earlier years aren't shown.` : "",
      "Category rules have changed over the years (for example, the engine power limits for Cat A), so a category is not exactly the same vehicles across the whole period.",
      "Cat C is goods vehicles and buses, Cat D motorcycles, Cat E open to any vehicle except motorcycles.",
      "Premiums are not adjusted for inflation.",
    ].filter(Boolean),
    spotlight: (f) => { const a = f?.cats.find((c) => c.label === "Cat A"); return a && { at: a.peakAt, hook: `${a.peakAt}: a Cat A certificate averaged S$${formatNumber(a.peak)}, its highest month since ${f.from}.` }; },
    sources: [],
  },
  {
    slug: "throughput",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f && [
      f.port.trough ? { at: f.port.trough.at, text: `The port's lowest month in 2020–22: ${Math.round(f.port.trough.pctOf2019)}% of its 2019 monthly average.` } : null,
      f.port.peak ? { at: f.port.peak.at, text: `The port's busiest month on record.` } : null,
      f.air.peak ? { at: f.air.peak.at, text: `Changi's busiest month on record.` } : null,
      f.air.latest?.pctOf2019 != null ? { at: f.air.latest.at, text: `Passengers were at ${Math.round(f.air.latest.pctOf2019)}% of the 2019 monthly average, containers at ${Math.round(f.port.latest.pctOf2019)}%.` } : null,
    ],
    topic: "transport",
    title: "Ships and planes through the pandemic",
    kicker: "Trade & travel",
    teaser: "Containers through the port and passengers through Changi, month by month since 2000.",
    entityLabel: "Measure",
    narrative: (f) => f && [
      `Two monthly counts, each on its own axis: containers handled by the Port of Singapore, and passengers through Changi Airport.`,
      f.air.trough ? `Changi's lowest month in 2020–22 was ${f.air.trough.at}, at ${Math.round(f.air.trough.pctOf2019)}% of its 2019 monthly average; the port's lowest month in those years was ${f.port.trough.at}, at ${Math.round(f.port.trough.pctOf2019)}% of its own.` : "",
      f.air.latest.pctOf2019 != null ? `By ${f.air.latest.at}, passengers were at ${Math.round(f.air.latest.pctOf2019)}% of the 2019 monthly average, and containers at ${Math.round(f.port.latest.pctOf2019)}%.` : "",
    ].filter(Boolean),
    notice: (f) => f && [
      `The panels have separate scales: compare their shapes, not their heights.`,
      `Both busiest months on record: containers in ${f.port.peak.at}, passengers in ${f.air.peak.at}.`,
      `Seeing the two side by side shows when each fell and recovered; it doesn't show why, or that one affected the other.`,
    ],
    caveats: (f) => [
      f?.units.portInferred ? "The container table doesn't state its unit; its monthly values (a few thousand) only make sense as thousands of TEU, since Singapore handles tens of millions of TEU a year, so the axis is labelled '000 TEU." : f?.units.portStated ? `Container throughput unit as published: ${f.units.portStated}.` : "",
      "Container throughput is counted in twenty-foot equivalent units and includes transhipment (boxes moved from ship to ship), so it reflects regional trade, not only Singapore's own.",
      "Passenger counts are as published for Changi Airport (arrivals, departures and transit).",
    ].filter(Boolean),
    spotlight: (f) => f?.air.trough && { at: f.air.trough.at, hook: `${f.air.trough.at}: Changi handled ${Math.round(f.air.trough.pctOf2019) < 1 ? "under 1" : Math.round(f.air.trough.pctOf2019)}% of its 2019 monthly average passengers, its lowest month of the pandemic.` },
    sources: [],
  },
  {
    slug: "women-at-work",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f && [
      { at: f.first, text: `${f.overall.women[0] != null ? `Overall, ${f.overall.women[0].toFixed(1)}% of women and ${f.overall.men[0].toFixed(1)}% of men were in the labour force.` : ""}${f.band2529 ? ` At ages 25–29: women ${f.band2529[0].women.toFixed(1)}%, men ${f.band2529[0].men.toFixed(1)}%.` : ""}`.trim() },
      { at: f.last, text: `${f.overall.women[1] != null ? `Overall: women ${f.overall.women[1].toFixed(1)}%, men ${f.overall.men[1].toFixed(1)}%.` : ""}${f.band2529 ? ` At ages 25–29: women ${f.band2529[1].women.toFixed(1)}%, men ${f.band2529[1].men.toFixed(1)}%.` : ""}`.trim() },
    ],
    topic: "labour",
    title: "Women at work, by age",
    kicker: "Jobs",
    teaser: "The share of men and women in each age band who are working or looking for work, year by year.",
    entityLabel: "Age band",
    narrative: (f) => f && [
      `Each bar is the share of residents in an age band who are in the labour force (working, or looking for work): men to the left, women to the right. The thin outline is ${f.first}.`,
      f.overall.women[0] != null ? `Overall, women's participation went from ${f.overall.women[0].toFixed(1)}% in ${f.first} to ${f.overall.women[1].toFixed(1)}% in ${f.last}; men's from ${f.overall.men[0].toFixed(1)}% to ${f.overall.men[1].toFixed(1)}%.` : "",
    ].filter(Boolean),
    notice: (f) => f && [
      `The biggest rise for women was at ages ${f.biggestRise.band}: up ${f.biggestRise.women.toFixed(1)} percentage points between ${f.first} and ${f.last}.`,
      f.band2529 ? `At ages 25–29: women ${f.band2529[0].women.toFixed(1)}% and men ${f.band2529[0].men.toFixed(1)}% in ${f.first}; women ${f.band2529[1].women.toFixed(1)}% and men ${f.band2529[1].men.toFixed(1)}% in ${f.last}.` : "",
    ].filter(Boolean),
    caveats: (f) => [
      f?.missingYears?.length ? `No figures for ${f.missingYears.join(", ")}: the slider is spaced by real years and marks the gap, and the chart jumps across it rather than drawing a change.` : "",
      "The labour force includes people who are unemployed but looking for work, not only those with a job.",
      "Residents only (citizens and permanent residents).",
      "Survey methods have changed over the years, so small differences between distant years should be read with care.",
    ].filter(Boolean),
    spotlight: (f) => f && { at: f.last, hook: `${f.last}: among women aged ${f.biggestRise.band}, labour-force participation was ${f.biggestRise.women.toFixed(1)} percentage points higher than in ${f.first}, the biggest rise of any age band.` },
    sources: [],
  },
  {
    slug: "household-income",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f && [
      { at: f.from, text: `The 1st decile averaged S$${formatNumber(Math.round(f.deciles[0].first))} a month and the 10th S$${formatNumber(Math.round(f.deciles[9].first))}: ${f.ratio10to1[0].toFixed(1)} times as much.` },
      { at: f.to, text: `The 1st decile averaged S$${formatNumber(Math.round(f.deciles[0].last))} and the 10th S$${formatNumber(Math.round(f.deciles[9].last))}: ${f.ratio10to1[1].toFixed(1)} times as much.${f.measure.real ? "" : " Nominal dollars, not adjusted for inflation."}` },
    ],
    topic: "labour",
    title: "Household income, decile by decile",
    kicker: "Income",
    teaser: "Ten slices of Singapore's working households, from the lowest-earning tenth to the highest, year by year, with inequality on its own scale.",
    entityLabel: "Decile",
    narrative: (f) => f && [
      `Households are ranked by income and split into ten equal groups (deciles): the 1st is the lowest-earning tenth, the 10th the highest. Each line is one decile's average monthly household income${f.measure.fromWork ? " from work" : ""}${f.measure.perMember ? " per household member" : ""}, ${f.measure.real ? `adjusted for inflation${f.measure.base ? ` (S$ at ${f.measure.base} prices)` : ""}` : "in nominal dollars (not adjusted for inflation)"}. ${f.drawn.length} of the 10 deciles are drawn; the rest lie between them.`,
      `From ${f.from} to ${f.to}, the 1st decile went from S$${formatNumber(Math.round(f.deciles[0].first))} to S$${formatNumber(Math.round(f.deciles[0].last))} (${pct(f.deciles[0].growthPct)}), the 5th from S$${formatNumber(Math.round(f.deciles[4].first))} to S$${formatNumber(Math.round(f.deciles[4].last))} (${pct(f.deciles[4].growthPct)}), and the 10th from S$${formatNumber(Math.round(f.deciles[9].first))} to S$${formatNumber(Math.round(f.deciles[9].last))} (${pct(f.deciles[9].growthPct)}).`,
    ],
    notice: (f) => f && [
      `The 10th decile's average was ${f.ratio10to1[0].toFixed(1)} times the 1st decile's in ${f.from}, and ${f.ratio10to1[1].toFixed(1)} times in ${f.to}.`,
      `Fastest growth over the whole period: the ${ORDINAL(f.fastest.d)} decile (${pct(f.fastest.growthPct)}); slowest: the ${ORDINAL(f.slowest.d)} (${pct(f.slowest.growthPct)}).`,
      f.gini ? `The lower panel is the Gini coefficient (0 if every household earned the same, 1 if one household earned everything), on its own axis, which does not start at zero. ${f.gini.series.map((g) => `${g.id === "after" ? "After government transfers and taxes" : "From work, before transfers and taxes"}: ${g.first.v.toFixed(3)} in ${g.first.at}, ${g.last.v.toFixed(3)} in ${g.last.at}, highest ${g.peak.v.toFixed(3)} in ${g.peak.at}`).join("; ")}.` : "",
      `Incomes and the Gini sit on separate panels and scales; seeing them move together doesn't show what drove either.`,
    ].filter(Boolean),
    caveats: (f) => f && [
      f.measure.real ? `Real terms: adjusted for inflation as published${f.measure.base ? `, in ${f.measure.base} dollars` : ""}.` : `Nominal: these are current dollars, not adjusted for inflation, so part of every rise is price increases. ${f.realChangeTables ? "The inflation-adjusted decile tables in the catalogue give year-on-year changes, not levels, so they can't be drawn on this axis." : "No inflation-adjusted decile table was found in the catalogue for this build."}`,
      f.measure.perMember ? "Income is per household member (household income divided by the number of members), so larger households don't look richer just for being larger." : "Income is for the whole household, not per person: a household with more earners can rank higher without anyone earning more.",
      f.gini && f.gini.perMember !== f.measure.perMember ? `The Gini is computed on income ${f.gini.perMember ? "per household member" : "per household"}, which is not quite the measure drawn above it.` : "",
      f.measure.cpf ? `Income ${f.measure.cpf} employer CPF contributions.` : "",
      "Resident employed households only: households where no one works, such as many retiree households, are not in these figures.",
      "Deciles are re-ranked every year, so the 1st decile in one year is not the same households as in another.",
      f.missingYears.length ? `No figures for ${f.missingYears.join(", ")}: the lines break there rather than bridging the gap.` : "",
    ].filter(Boolean),
    sources: [],
    spotlight: (f) => {
      const g = f?.gini?.series.find((x) => x.id === "after") || f?.gini?.series[0];
      if (g) return { at: g.peak.at, hook: `${g.peak.at}: the Gini coefficient${g.id === "after" ? " (after transfers and taxes)" : ""} peaked at ${g.peak.v.toFixed(3)}; by ${g.last.at} it was ${g.last.v.toFixed(3)}.` };
      return f && { at: f.to, hook: `${f.to}: the highest-earning tenth of households averaged ${f.ratio10to1[1].toFixed(1)} times the lowest tenth's income.` };
    },
  },
  {
    slug: "trade-partners",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f && [
      f.leaders.first ? { at: f.leaders.first.at, text: `The biggest partner by total goods trade was ${the(f.leaders.first.label)}.` } : null,
      ...f.leaders.changes.slice(0, -1).slice(-2).map((c) => ({ at: c.at, text: `${the(c.to)} overtook ${the(c.from)} as the biggest partner in goods.` })),
      { at: f.to, text: `The biggest partners were ${list(f.top5.slice(0, 3).map((x) => the(x.label)))}. Singapore exported more than it imported with ${f.surplusWith} of the ${f.partners} partners shown.` },
    ],
    topic: "economy",
    title: "Who Singapore trades with",
    kicker: "Trade",
    teaser: "Every major trading partner as a bubble: what Singapore sells it against what it buys from it, year by year since the 1970s.",
    entityLabel: "Partner",
    narrative: (f) => f && [
      `Each bubble is a trading partner. Left to right is the value of goods Singapore exported to it in the year; bottom to top, the value it imported from it. Bubble area is the two added together. Both axes are on a log scale, so equal distances mean equal multiples.`,
      f.leaders.first && f.leaders.last ? `The biggest partner by total goods trade was ${the(f.leaders.first.label)} in ${f.leaders.first.at} and ${the(f.leaders.last.label)} in ${f.leaders.last.at}.${f.leaders.changes.length ? ` The top spot changed hands ${f.leaders.changes.length === 1 ? "once" : `${f.leaders.changes.length} times`}: ${list(f.leaders.changes.map((c) => `${the(c.to)} overtook ${the(c.from)} in ${c.at}`))}.` : ""}` : "",
    ].filter(Boolean),
    notice: (f) => f && [
      `The diagonal line is balanced trade: partners below it buy more from Singapore than they sell to it. In ${f.to}, Singapore exported more than it imported with ${f.surplusWith} of the ${f.partners} partners shown.`,
      f.risers.length ? `Biggest gain in share of the trade shown, ${f.from} to ${f.to}: ${list(f.risers.filter((r) => r.d > 0).map((r) => `${r.label} (${r.a.toFixed(1)}% to ${r.b.toFixed(1)}%)`))}.` : "",
      f.fallers.length ? `Biggest fall: ${list(f.fallers.filter((r) => r.d < 0).map((r) => `${r.label} (${r.a.toFixed(1)}% to ${r.b.toFixed(1)}%)`))}.` : "",
      `Exports and imports are drawn against each other, not as cause and effect: a partner's position reflects supply chains, prices and re-exports.`,
    ].filter(Boolean),
    caveats: (f) => f && [
      `Nominal Singapore dollars, not adjusted for inflation or exchange rates.${f.unitInferred ? " The table doesn't state its unit; its totals only make sense in thousands of dollars, so they are scaled to billions on that basis." : ""}`,
      "Merchandise (goods) only; services trade is not included. Exports include re-exports, goods that pass through Singapore.",
      `The ${f.partners} largest partners in ${f.to} are drawn${f.dropped ? `; ${f.dropped} smaller ones are left out` : ""}. Regions and totals in the table are used only for colour, never drawn as bubbles.`,
      "Country names and borders follow the table, which lists some partners differently in different decades.",
    ],
    sources: [],
    spotlight: (f) => {
      const c = f?.leaders.changes.at(-1);
      return c ? { at: c.at, hook: `${c.at}: ${the(c.to)} overtook ${the(c.from)} as Singapore's biggest trading partner in goods.` }
        : f && { at: f.to, hook: `${f.to}: ${the(f.top5[0].label)} was Singapore's biggest trading partner in goods.` };
    },
  },
  {
    slug: "industries",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f && [
      { at: f.from, text: `${f.top.first} was the largest industry.${f.unitKnown ? ` GDP at current prices: S$${f.gdp.first < 10 ? f.gdp.first.toFixed(1) : formatNumber(Math.round(f.gdp.first))} billion.` : ""}` },
      { at: f.to, text: `${f.top.last} was the largest industry.${f.risers[0] ? ` ${f.risers[0].label} was ${f.risers[0].b.toFixed(1)}% of GDP, against ${f.risers[0].a.toFixed(1)}% in ${f.risers[0].at}.` : ""}${f.unitKnown ? ` GDP at current prices: S$${formatNumber(Math.round(f.gdp.last))} billion.` : ""}` },
    ],
    topic: "economy",
    title: "What Singapore makes",
    kicker: "Economy",
    teaser: "The economy industry by industry, year by year: how factories, ports, banks and shops traded places.",
    entityLabel: "Industry",
    entityPlural: "industries",
    narrative: (f) => f && [
      `Each bar is an industry's value added in the year: what it produced minus what it used up. Switch to "% of GDP" to see each industry's share of the whole economy, which takes out the growth of everything.`,
      `${f.top.first} was the largest industry in ${f.from}; ${f.top.last} in ${f.to}.${f.unitKnown ? ` GDP at current prices went from S$${f.gdp.first < 10 ? f.gdp.first.toFixed(1) : formatNumber(Math.round(f.gdp.first))} billion to S$${formatNumber(Math.round(f.gdp.last))} billion.` : ""}`,
    ],
    notice: (f) => f && [
      f.risers.length ? `Biggest gains in share of GDP: ${list(f.risers.map((r) => `${r.label} (${r.a.toFixed(1)}% in ${r.at} to ${r.b.toFixed(1)}%)`))}.` : "",
      f.fallers.length ? `Biggest falls: ${list(f.fallers.map((r) => `${r.label} (${r.a.toFixed(1)}% in ${r.at} to ${r.b.toFixed(1)}%)`))}.` : "",
      f.jump ? `The sharpest one-year shift was ${f.jump.label} in ${f.jump.at}: ${f.jump.d > 0 ? "up" : "down"} ${Math.abs(f.jump.d).toFixed(1)} percentage points of GDP.` : "",
      `A falling share doesn't mean an industry shrank; the others may simply have grown faster. Compare with the value view.`,
    ].filter(Boolean),
    caveats: (f) => f && [
      `Current prices: nominal, not adjusted for inflation.${f.unitInferred ? " The table doesn't state its unit; its GDP total only makes sense in millions of dollars, so it is scaled on that basis." : ""}`,
      "Shares are of GDP at current market prices, which also includes taxes on products, so industry shares add up to a little under 100%.",
      "Industry definitions follow Singapore's standard industrial classification and have been revised over the years; the table maps older years onto the current classification.",
      f.nestRatio != null && f.nestRatio > 1.05 ? "Some rows in the table may be sub-industries of others, so the bars can overlap." : "",
    ].filter(Boolean),
    sources: [],
    spotlight: (f) => f?.jump && { at: f.jump.at, hook: `${f.jump.at}: ${f.jump.label}'s share of the economy ${f.jump.d > 0 ? "jumped" : "fell"} ${Math.abs(f.jump.d).toFixed(1)} points in a single year.` },
  },
  {
    slug: "area-ageing",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f && [
      f.national[0] != null ? { at: f.from, text: `Across the areas shown, ${f.national[0].toFixed(1)}% of residents were 65 or over. The oldest area was ${f.oldest.first}.` } : null,
      f.national[1] != null ? { at: f.to, text: `Across the areas shown, ${f.national[1].toFixed(1)}% of residents were 65 or over. The youngest area was ${f.youngest.label} (${f.youngest.v.toFixed(1)}% aged 65+).` } : null,
    ],
    topic: "population",
    title: "Where Singapore is ageing",
    kicker: "Neighbourhoods",
    teaser: "Every planning area as a bubble: how many of its residents are 65 or over, and how many are children, year by year.",
    entityLabel: "Planning area",
    narrative: (f) => f && [
      `Each bubble is a URA planning area. Left to right is the share of its residents aged 65 and over; bottom to top, the share under 15. Bubble area is how many residents live there.`,
      f.snapshots ? `The figures come from ${f.snapshots.length === 2 ? "two census years" : `${f.snapshots.length} census and survey years`} (${list(f.snapshots)}); the animation moves between them, so it shows where areas ended up, not every year in between.` : "",
      f.national[0] != null ? `Across the areas shown, residents aged 65+ went from ${f.national[0].toFixed(1)}% in ${f.from} to ${f.national[1].toFixed(1)}% in ${f.to}.` : "",
      f.oldest.last ? `The oldest area in ${f.to} was ${f.oldest.last.label} (${f.oldest.last.v.toFixed(1)}% aged 65+); the youngest, ${f.youngest.label} (${f.youngest.v.toFixed(1)}%).` : "",
    ].filter(Boolean),
    notice: (f) => f && [
      `The diagonal line marks as many residents aged 65+ as under 15: areas to the right of it have more older residents than children.${f.crossover ? ` ${f.crossover === f.from ? `Already in ${f.from}` : `From ${f.crossover}`}, most areas were on that side.` : ""}`,
      f.fastest.length ? `Fastest ageing, ${f.from} to ${f.to}: ${list(f.fastest.map((x) => `${x.label} (${x.a.toFixed(1)}% to ${x.b.toFixed(1)}%)`))}.` : "",
      `New towns start young because families move in together, then age with them; an area's share can change because people move, not only because they get older.`,
    ].filter(Boolean),
    caveats: (f) => f && [
      "Residents only (citizens and permanent residents), by where they live.",
      "Areas with fewer than 1,000 residents in a year are left out that year, because their shares swing on a handful of people.",
      "Colour is the area's URA planning region (Master Plan 2019).",
    ],
    sources: [],
    spotlight: (f) => f?.oldest.last && { at: f.to, hook: `${f.to}: in ${f.oldest.last.label}, ${f.oldest.last.v.toFixed(1)}% of residents were 65 or over.` },
  },
  {
    slug: "prices",
    // Walk-through moments: facts computed from the data (values, dates), neutral wording.
    moments: (f) => f?.all && [
      f.all.low.v < 0 ? { at: f.all.low.at, text: `Overall prices fell ${Math.abs(f.all.low.v).toFixed(1)}% on the year before.` } : null,
      { at: f.to, text: `The overall index stood at ${f.all.last.toFixed(1)} (${f.base || "base year"} = 100), against ${f.all.first.toFixed(1)} in ${f.from}.` },
    ],
    topic: "economy",
    title: "Sixty years of prices",
    kicker: "Prices",
    teaser: "How fast prices rose, category by category, every year since the 1960s: food, housing, transport, education and more.",
    entityLabel: "Category",
    entityPlural: "categories",
    narrative: (f) => f && [
      `Each bar is a category of the consumer price index: how much its prices changed from the year before. Switch to "Index" to see the price level itself, where ${f.base || "the base year"} = 100.`,
      f.all ? `Overall, prices rose ${f.all.peak.v.toFixed(1)}% in ${f.all.peak.at}, the most in any year shown${f.all.low.v < 0 ? `, and fell ${Math.abs(f.all.low.v).toFixed(1)}% in ${f.all.low.at}` : ""}.` : "",
    ].filter(Boolean),
    notice: (f) => f && [
      f.growth.fastest.length ? `Fastest average rise since the first year with data: ${list(f.growth.fastest.map((g) => `${g.label} (${g.cagr.toFixed(1)}% a year since ${g.at})`))}. Slowest: ${list(f.growth.slowest.map((g) => `${g.label} (${g.cagr.toFixed(1)}% a year)`))}.` : "",
      `Bars to the left of the zero line are categories whose prices fell that year.`,
      `An index measures the price of the same basket over time; it doesn't say whether households spend more, only that the same things cost more.`,
    ].filter(Boolean),
    caveats: (f) => f && [
      "The basket and its weights are updated every few years; the published index links them, so very old and very recent years compare slightly different baskets.",
      "Categories are the CPI's top-level divisions only; sub-items are left out so nothing is counted twice.",
      "Annual averages of the monthly index.",
    ],
    sources: [],
    spotlight: (f) => f?.all && { at: f.all.peak.at, hook: `${f.all.peak.at}: consumer prices rose ${f.all.peak.v.toFixed(1)}% in a single year, the most since ${f.from}.` },
  },
];

export const storyBySlug = (slug) => STORIES.find((s) => s.slug === slug);

/** ISO 8601 week number and week-year of a date (in UTC). Pure. */
export function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day); // the Thursday of this week decides its year
  const y0 = Date.UTC(d.getUTCFullYear(), 0, 1);
  return { year: d.getUTCFullYear(), week: Math.ceil(((d - y0) / 86400000 + 1) / 7) };
}
/**
 * Story of the week: rotates through STORIES by ISO week number. Deterministic. `ok(story)` says
 * whether a story can be shown (its data is in this build); if the week's story can't, the next
 * one in the rotation is used, so the slot never opens a story with no data. null if none can.
 */
export function storyOfWeek(date = new Date(), stories = STORIES, ok = () => true) {
  const { year, week } = isoWeek(date);
  for (let k = 0; k < stories.length; k++) {
    const story = stories[(week - 1 + k) % stories.length];
    if (ok(story)) return { story, week, year, skipped: k };
  }
  return null;
}
/** Where a story opens when spotlighted, and its one-line hook; null if its data can't say. */
export function spotlightFor(story, data) {
  let sp = null;
  try { sp = story.spotlight?.(data?.facts, data) || null; } catch { sp = null; }
  if (!sp || !data?.periods?.includes(sp.at)) return null;
  return { ...sp, index: data.periods.indexOf(sp.at) };
}

/**
 * A story's walk-through: its own moments plus its spotlight, each pinned to a period in the data
 * (unknown periods dropped), in time order, at most one per period (texts at the same period are
 * joined; a spotlight hook loses its leading "<period>: "). [] if fewer than two survive. Pure.
 */
export function momentsFor(story, data) {
  if (!data?.periods?.length) return [];
  let own = [];
  try { own = (story.moments?.(data.facts, data) || []).filter((m) => m && m.text); } catch { own = []; }
  const sp = spotlightFor(story, data);
  const hook = sp && (sp.hook.startsWith(`${sp.at}: `) ? sp.hook.slice(sp.at.length + 2) : sp.hook);
  const all = [...own.map((m) => ({ at: String(m.at), text: m.text })), ...(sp ? [{ at: sp.at, text: hook.charAt(0).toUpperCase() + hook.slice(1), spotlight: true }] : [])];
  const byIndex = new Map();
  for (const m of all) {
    const index = data.periods.indexOf(m.at);
    if (index < 0) continue;
    const prev = byIndex.get(index);
    if (!prev) byIndex.set(index, { ...m, index });
    else if (m.spotlight) byIndex.set(index, { ...prev, text: `${m.text} ${prev.text}`, spotlight: true });
    else byIndex.set(index, { ...prev, text: `${prev.text} ${m.text}` });
  }
  const out = [...byIndex.values()].sort((a, b) => a.index - b.index);
  return out.length >= 2 ? out : [];
}
