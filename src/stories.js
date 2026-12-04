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
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const STORIES = [
  {
    slug: "hdb-towns",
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
    sources: [
      { id: "d_b51323a474ba789fb4cc3db58a3116d4", name: "Median Resale Prices for Registered Applications by Town and Flat Type", agency: "Housing & Development Board" },
      { id: "d_23000a00c52996c55106084ed0339566", name: "Median Rent by Town and Flat Type", agency: "Housing & Development Board" },
    ],
  },
  {
    slug: "visitors-recovery",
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
    sources: [],
  },
  {
    slug: "ageing",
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
    sources: [],
  },
  {
    slug: "climate",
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
    sources: [],
  },
];

export const storyBySlug = (slug) => STORIES.find((s) => s.slug === slug);
