// Hand-maintained featured datasets for the home page shelves.
// Every id was checked against its data.gov.sg dataset page (https://data.gov.sg/datasets/<id>/view).
// Prefer small aggregate tables: a card must chart the WHOLE dataset from one request,
// otherwise it is hidden (see insights.summarize). The build precomputes cards from FULL pages,
// so bigger tables are fine there. `caption` is a hint; "auto" picks a safe one.
// `prefer` (optional) names the measure/series a card should show when a table stacks several,
// e.g. live-births rather than fertility rates; it is matched against the row labels.
// `unit` (optional) is shown after values when the labels don't carry one (e.g. "% of GDP").
export const TOPICS = [
  { key: "housing", label: "Housing", blurb: "Prices, rents and the resale market" },
  { key: "climate", label: "Climate", blurb: "Rain, heat and sunshine at Changi" },
  { key: "transport", label: "Transport", blurb: "How Singapore gets around" },
  { key: "people", label: "People", blurb: "Births and families" },
  { key: "economy", label: "Economy", blurb: "Visitors, jobs and public finances" },
];

export const FEATURED = [
  { id: "d_14f63e595975691e7c24a27ae4c07c79", topic: "housing", title: "HDB resale price index", caption: "change" },
  { id: "d_b51323a474ba789fb4cc3db58a3116d4", topic: "housing", title: "Median resale prices by town", caption: "auto", prefer: /\b4.?(room|rm)\b/i, unit: "S$" },
  { id: "d_23000a00c52996c55106084ed0339566", topic: "housing", title: "Median rent by town", caption: "auto", prefer: /\b4.?(room|rm)\b/i, unit: "S$" },

  { id: "d_b16d06b83473fdfcc92ed9d37b66ba58", topic: "climate", title: "Monthly rainfall at Changi", caption: "peak" },
  { id: "d_134857f63c76d227b6fa045f31ce59c1", topic: "climate", title: "Rain days per month", caption: "peak" },
  { id: "d_1744ca68dc7ed37221b17c441042405e", topic: "climate", title: "Temperature, sunshine and rain (monthly)", caption: "auto", prefer: /temperature/i },
  { id: "d_19c6ce4509e0bddde2062298aa8ce9ab", topic: "climate", title: "Temperature, sunshine and rain (annual)", caption: "auto", prefer: /temperature/i },

  { id: "d_75248cf2fbf340de6a746dc91ec9223c", topic: "transport", title: "Average daily public transport ridership", caption: "auto" },
  { id: "d_ba615ec4cc5d9f5b7800ad82057f36f1", topic: "transport", title: "Public transport operation and ridership", caption: "auto", prefer: /ridership/i },

  { id: "d_e39eeaeadb571c0d0725ef1eec48d166", topic: "people", title: "Births and fertility rates", caption: "auto", prefer: /live-?births/i },
  { id: "d_6150f21b0892b3fdde546d2a1af2af82", topic: "people", title: "Live-births by birth order (annual)", caption: "auto" },
  { id: "d_a737f5428666702086c29c8e462cef57", topic: "people", title: "Live-births by birth order (quarterly)", caption: "auto" },

  { id: "d_87d4a928fbaf172af7cdd8d4254218aa", topic: "economy", title: "International visitor arrivals", caption: "low" },
  { id: "d_d51bb6d1c330bf86d65de412a1daf86a", topic: "economy", title: "Visitor arrivals by air, by residence", caption: "auto" },
  { id: "d_b0da22a41f952764376a2b7b5b0f2533", topic: "economy", title: "Unemployment rate (quarterly)", caption: "peak" },
  { id: "d_9c0e02a3653b6b73cd3b7b6ec4263f71", topic: "economy", title: "Government fiscal position (% of GDP)", caption: "latest", prefer: /overall fiscal/i, unit: "% of GDP" },
];
