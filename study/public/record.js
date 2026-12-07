// What gets saved for one participant: only the fields in the study plan's privacy table.
// The four money figures are kept exactly as typed (from version 3). Exact age and the nine
// exact amounts are never part of the record.
// Pure functions, no DOM: also used by tests/study.test.js.

// Version 2 (7 Dec 2026): reworded questions and new options for questions 8, 8a and 13.
// Version 3 (7 Dec 2026): money figures saved exactly as typed, instead of as ranges.
export const RECORD_VERSION = 3;

/**
 * For each lender: whether an amount showed, its rank among the shown amounts (1 = largest, ties share a rank)
 * and its size against the largest, rounded to the nearest 5%.
 */
export function lenderSummary(cards) {
  const shown = cards.filter((c) => c.amount !== null).map((c) => c.amount);
  const max = shown.length ? Math.max(...shown) : 0;
  return [...cards].sort((a, b) => a.lender - b.lender).map((c) => {
    if (c.amount === null) return { lender: c.lender, shown: false, rank: null, share: null };
    return {
      lender: c.lender,
      shown: true,
      rank: 1 + shown.filter((a) => a > c.amount).length,
      share: max > 0 ? Math.round((c.amount / max) * 20) / 20 : null,
    };
  });
}

/**
 * numbers: the exact values typed on screen 3; cards: as returned by /api/results;
 * answers: { key: value } for every question answered.
 */
export function buildRecord({ numbers, cards, answers }) {
  return {
    version: RECORD_VERSION,
    answers: { ...answers },
    numbers: {
      income: numbers.income,
      emis: numbers.emis,
      other: numbers.other,
      wanted: numbers.wanted,
      years: numbers.years,
      rate: numbers.rate,
    },
    order: cards.map((c) => c.lender),
    lenders: lenderSummary(cards),
  };
}
