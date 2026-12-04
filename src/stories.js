// Hand-picked stories. Text is written as functions of the facts computed at build time
// (src/storydata.js), so every number a story quotes is the number it draws.
import { formatNumber } from "./parse.js";

const pct = (v) => (v == null ? "–" : `${v > 0 ? "up" : "down"} ${Math.abs(Math.round(v))}%`);
const sgd = (v) => `S$${formatNumber(v)}`;
const yieldPct = (e) => `${(e.y * 100).toFixed(1)}%`;

export const STORIES = [
  {
    slug: "hdb-towns",
    title: "HDB towns, priced and rented",
    kicker: "Housing",
    teaser: "Every HDB town as a bubble: what a 4-room flat sells for against what it rents for, quarter by quarter.",
    entityLabel: "Town",
    narrative: (f) => f && [
      `Each bubble is an HDB town. Left to right is the median resale price of a 4-room flat; bottom to top is the median monthly rent for one.`,
      `Across towns, the typical (median) price went from ${sgd(f.medianPrice[0])} in ${f.from} to ${sgd(f.medianPrice[1])} in ${f.to} (${pct(f.priceChangePct)}), and the typical rent from ${sgd(f.medianRent[0])} to ${sgd(f.medianRent[1])} (${pct(f.rentChangePct)}).`,
    ],
    notice: (f) => f && [
      `The faint diagonal lines are gross rental yields (a year's rent ÷ price): towns above a line rent for more, relative to their price, than towns below it.`,
      f.yieldRange ? `In ${f.to}, gross yields ranged from ${yieldPct(f.yieldRange.low)} (${f.yieldRange.low.label}) to ${yieldPct(f.yieldRange.high)} (${f.yieldRange.high.label}).` : "",
      `Price and rent moving together does not mean one causes the other; both respond to many of the same things.`,
    ].filter(Boolean),
    caveats: [
      "Medians are HDB's own published figures per town and quarter; quarters where HDB shows no figure (“-” or “na”, usually too few transactions) are left blank, not estimated.",
      "All bubbles are the same size: these tables do not include transaction counts.",
      "Prices are for resale applications; rents are for approved renting-out-of-flat applications. Neither is adjusted for inflation.",
    ],
    sources: [
      { id: "d_b51323a474ba789fb4cc3db58a3116d4", name: "Median Resale Prices for Registered Applications by Town and Flat Type", agency: "Housing & Development Board" },
      { id: "d_23000a00c52996c55106084ed0339566", name: "Median Rent by Town and Flat Type", agency: "Housing & Development Board" },
    ],
  },
];

export const storyBySlug = (slug) => STORIES.find((s) => s.slug === slug);
