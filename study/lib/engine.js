// The study's calculation engine. SERVER ONLY: it runs inside the Vercel function, never in the browser.
// One person's details go into all nine calculators, using the website's tested rules (rules.js,
// copied from site/rules.js) and the same input mapping as the website's Compare page (site/people.js).
// Results are returned under the neutral names "Lender 1" to "Lender 9", with neutral wording only.
import * as R from './rules.js';
import { LENDER_RULES } from './lenders.js';

const rs = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const pct = (x) => `${Math.round(x * 1000) / 10}%`;
const orList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`);
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------------------
// What the study's own form accepts (screen 3). Anything else is refused with a plain message.
// ---------------------------------------------------------------------------
export const FORM = Object.freeze({
  age: { min: 18, max: 99, integer: true, label: 'Age' },
  income: { min: 0, max: 100000000, integer: true, label: 'Monthly income' },
  emis: { min: 0, max: 100000000, integer: true, label: 'Monthly EMIs you already pay' },
  other: { min: 0, max: 100000000, integer: true, label: 'Other monthly expenses' },
  wanted: { min: 1, max: 100000000, integer: true, label: 'Loan amount you want' },
  years: { min: 1, max: 10, integer: true, label: 'Tenure in years' },
  rate: { min: 1, max: 40, integer: false, label: 'Yearly interest rate' },
});
export const EMPLOYMENT = Object.freeze(['salaried', 'self']);

/** Checks the form values. Returns { values, errors }; errors is a list of plain sentences. */
export function validate(body) {
  const errors = [];
  const values = {};
  if (!body || typeof body !== 'object') return { values, errors: ['No values were sent.'] };
  for (const [key, f] of Object.entries(FORM)) {
    const v = body[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) { errors.push(`${f.label} is missing.`); continue; }
    if (f.integer && !Number.isInteger(v)) { errors.push(`${f.label} must be a whole number.`); continue; }
    if (v < f.min || v > f.max) { errors.push(`${f.label} must be between ${f.min} and ${f.max}.`); continue; }
    values[key] = f.integer ? v : Math.round(v * 100) / 100;
  }
  values.employment = EMPLOYMENT.includes(body.employment) ? body.employment : 'salaried';
  return { values, errors };
}

// ---------------------------------------------------------------------------
// Neutral wording shared by all lenders
// ---------------------------------------------------------------------------
const outside = (what, min, max) => `This lender’s calculator only accepts ${what} from ${rs(min)} to ${rs(max)}, so it shows no amount.`;
const moved = (what, to, unit) => `Your ${what} was changed to ${unit(to)}, the nearest this lender’s calculator allows.`;
const yearsUnit = (n) => plural(n, 'year');
const monthsUnit = (n) => plural(n, 'month');
const pctUnit = (n) => `${n}%`;
const incomeRange = (lim) => `Monthly income ${rs(lim.min)} to ${rs(lim.max)}.`;
const NO_RATE = 'No interest rate or repayment period is used.';

const amount = (n) => ({ shown: 'amount', amount: n, reason: null });
const none = (reason) => ({ shown: 'none', amount: null, reason });

/** Clamp a chosen value into a calculator's range, noting the change. */
function fit(value, min, max, what, unit, adjusted) {
  const to = Math.min(max, Math.max(min, value));
  if (to !== value) adjusted.push(moved(what, to, unit));
  return to;
}

/** First money field outside its range, as a neutral reason; or null. */
function firstOutside(checks) {
  for (const [what, value, lim] of checks) if (value < lim.min || value > lim.max) return outside(what, lim.min, lim.max);
  return null;
}

// ---------------------------------------------------------------------------
// The nine calculators. Each returns { shown, amount, reason, rate, adjusted, explain }.
// explain has the same four fields for every lender, one sentence each, shown on the reveal screen:
//   rate (interest rate and period), amount (how it works it out), limits, ignores.
// rate: { kind: 'yours', pct } | { kind: 'fixed', pct } | { kind: 'none' }
// ---------------------------------------------------------------------------
const CALCULATORS = {
  bajaj_finserv(x) {
    const A = R.BAJAJ_ASSUMPTIONS;
    const L = R.BAJAJ_LIMITS;
    const exp = x.emis + x.other;
    const out = firstOutside([['monthly income', x.income, L.monthlyIncome], ['EMIs plus other expenses', exp, L.monthlyExpense]]);
    return {
      ...(out ? none(out) : amount(R.bajaj(x.income, exp))),
      rate: { kind: 'fixed', pct: A.ratePct },
      adjusted: [],
      explain: {
        rate: `${A.ratePct}% a year over ${yearsUnit(A.months / 12)}, whatever you chose.`,
        amount: `What a monthly instalment of ${pct(A.shareOfIncome)} of your income, minus your EMIs and expenses, repays.`,
        limits: `${incomeRange(L.monthlyIncome)} At most ${A.incomeMultipleCap} × your income.`,
        ignores: 'Your credit score, and the rate and period you chose.',
      },
    };
  },

  paisabazaar(x) {
    const A = R.PAISABAZAAR_ASSUMPTIONS;
    const PL = R.PAISABAZAAR_LIMITS;
    const typed = { age: x.age, desiredAmount: x.wanted, ratePct: x.rate, tenureYears: x.years, monthlyIncome: x.income, existingEmi: x.emis };
    const { values: s, changes } = R.snapPaisabazaarInputs(typed);
    const WHAT = { age: ['age', yearsUnit], desiredAmount: ['loan amount', rs], ratePct: ['interest rate', pctUnit], tenureYears: ['tenure', yearsUnit], monthlyIncome: ['monthly income', rs], existingEmi: ['monthly EMIs', rs] };
    const adjusted = changes.map((c) => moved(WHAT[c.field][0], c.to, WHAT[c.field][1]));
    const r = R.paisabazaar(s.age, s.desiredAmount, s.ratePct, s.tenureYears, s.monthlyIncome, s.existingEmi);
    const REASON = {
      [R.NOT_ELIGIBLE.AGE_BELOW_MINIMUM]: `Your age is below this lender’s minimum of ${A.minAge}.`,
      [R.NOT_ELIGIBLE.AGE_ABOVE_MAXIMUM]: `Your age is above this lender’s maximum of ${A.maxAgeAtEnd}.`,
      [R.NOT_ELIGIBLE.AGE_AT_MATURITY]: `The loan would have to end by age ${A.maxAgeAtEnd}, which leaves no time to repay.`,
      [R.NOT_ELIGIBLE.DEBTS_TOO_HIGH]: 'Your existing EMIs are too high for your income.',
    };
    if (r.eligible && r.years < s.tenureYears) adjusted.push(`It used ${yearsUnit(r.years)} instead of the ${yearsUnit(s.tenureYears)} you chose.`);
    return {
      ...(r.eligible ? amount(r.amount) : none(REASON[r.reason])),
      rate: { kind: 'yours', pct: s.ratePct },
      adjusted,
      explain: {
        rate: `Your rate (kept within ${PL.ratePct.min}% to ${PL.ratePct.max}%) over your period, but at most ${yearsUnit(A.maxTenureYears)} and ending by age ${A.maxAgeAtEnd}.`,
        amount: `What a monthly instalment of ${pct(A.shareOfIncome)} of your income, minus your EMIs, repays.`,
        limits: `Ages ${A.minAge} to ${A.maxAgeAtEnd}; income counted within ${rs(PL.monthlyIncome.min)} to ${rs(PL.monthlyIncome.max)}. At most ${A.incomeMultipleCap} × your income, or the amount you want.`,
        ignores: 'Your credit score and your other expenses.',
      },
    };
  },

  kotak(x) {
    const K = R.KOTAK;
    const out = firstOutside([['monthly income', x.income, K.limits.monthlyIncome], ['monthly EMIs', x.emis, K.limits.existingEmi]]);
    return {
      ...(out ? none(out) : amount(R.kotak(x.income, x.emis).amount)),
      rate: { kind: 'none' },
      adjusted: [],
      explain: {
        rate: NO_RATE,
        amount: `${K.incomeMultiple} × your monthly income minus your EMIs, with no instalment worked out.`,
        limits: `${incomeRange(K.limits.monthlyIncome)} No upper limit on the amount.`,
        ignores: 'Your credit score, your other expenses, and the rate and period you chose.',
      },
    };
  },

  idfc_first(x) {
    const I = R.IDFC;
    const adjusted = [];
    const tenureMonths = fit(x.years * 12, I.limits.tenureMonths.min, I.limits.tenureMonths.max, 'tenure', monthsUnit, adjusted);
    const out = firstOutside([['monthly income', x.income, I.limits.money], ['monthly EMIs', x.emis, I.limits.money], ['other monthly expenses', x.other, I.limits.money]]);
    const r = R.idfcFirst({ monthlyIncome: x.income, otherIncome: 0, rent: 0, sipInvestments: 0, utilitiesOtherExpenses: x.other, existingEmi: x.emis, tenureMonths });
    return {
      ...(out ? none(out) : amount(r.amount)),
      rate: { kind: 'fixed', pct: I.ratePct },
      adjusted,
      explain: {
        rate: `${I.ratePct}% a year, whatever you chose, over your period (kept within ${I.limits.tenureMonths.min} to ${I.limits.tenureMonths.max} months).`,
        amount: `What a monthly instalment of ${pct(I.share)} of your income after expenses and EMIs, minus your EMIs again, repays.`,
        limits: `Any monthly income up to ${rs(I.limits.money.max)}. At most ${rs(I.cap)}.`,
        ignores: 'Your credit score and the rate you chose.',
      },
    };
  },

  smfg(x) {
    const S = R.SMFG;
    const self = x.employment === 'self';
    const adjusted = [];
    const ratePct = fit(x.rate, S.limits.ratePct.min, S.limits.ratePct.max, 'interest rate', pctUnit, adjusted);
    const tLim = self ? S.limits.selfTenureMonths : S.limits.tenureMonths;
    const tenureMonths = fit(x.years * 12, tLim.min, tLim.max, 'tenure', monthsUnit, adjusted);
    const profit = x.income * 12;
    const out = self
      ? firstOutside([['yearly profit (12 × monthly income)', profit, { min: 0, max: 100000000 }], ['monthly EMIs', x.emis, S.limits.existingEmi]])
      : firstOutside([['monthly income', x.income, S.limits.monthlyIncome], ['monthly EMIs', x.emis, S.limits.existingEmi]]);
    let result;
    if (out) result = none(out);
    else {
      const r = self ? R.smfgSelfEmployed(profit, x.emis, ratePct, tenureMonths) : R.smfg(x.income, x.emis, ratePct, tenureMonths);
      result = r.shown === 'amount' ? amount(r.amount) : none(`Your EMIs are at or above your ${self ? 'monthly profit' : 'income'}.`);
    }
    return {
      ...result,
      rate: { kind: 'yours', pct: ratePct },
      adjusted,
      explain: {
        rate: `Your rate (kept within ${S.limits.ratePct.min}% to ${S.limits.ratePct.max}%) over your period (kept within ${tLim.min} to ${tLim.max} months).`,
        amount: `What a monthly instalment of ${pct(self ? S.selfEmployedShare : S.salariedShare)} of your income after EMIs repays.`,
        limits: `${self ? 'Any yearly profit (12 × your monthly income).' : incomeRange(S.limits.monthlyIncome)} No upper limit on the amount.`,
        ignores: 'Your credit score and your other expenses.',
      },
    };
  },

  axis(x) {
    const X = R.AXIS;
    const exp = x.emis + x.other;
    const out = firstOutside([['monthly income', x.income, X.limits.monthlyIncome], ['EMIs plus other expenses', exp, X.limits.monthlyExpense]]);
    return {
      ...(out ? none(out) : amount(R.axis(x.income, exp).amount)),
      rate: { kind: 'none' },
      adjusted: [],
      explain: {
        rate: NO_RATE,
        amount: `${X.highMultiple} × your income if your EMIs and expenses are up to about ${pct(X.band1)} of it, ${X.lowMultiple} × if up to about ${pct(X.band2)}, otherwise nothing.`,
        limits: `${incomeRange(X.limits.monthlyIncome)} At most ${rs(X.cap)}.`,
        ignores: 'Your credit score, and the rate and period you chose.',
      },
    };
  },

  fibe(x) {
    const F = R.FIBE;
    const exp = x.emis + x.other;
    const out = firstOutside([['monthly income', x.income, F.limits.monthlyIncome], ['EMIs plus other expenses', exp, F.limits.monthlyExpense]]);
    let result;
    if (out) result = none(out);
    else {
      const r = R.fibe(x.income, exp);
      result = r.shown === 'amount' ? amount(r.amount) : none('Your EMIs and other expenses are above your income.');
    }
    const tierMonths = F.tiers.map((t) => t.months);
    return {
      ...result,
      rate: { kind: 'fixed', pct: F.ratePct },
      adjusted: [],
      explain: {
        rate: `${F.ratePct}% a year over ${Math.min(...tierMonths)} to ${Math.max(...tierMonths)} months set by your income, whatever you chose.`,
        amount: `What a monthly instalment of ${pct(F.emiShare)} of your income, or ${pct(F.affordShare)} of it minus EMIs and expenses if smaller, repays; with no room, ${F.fallbackMultiple} × your income.`,
        limits: `${incomeRange(F.limits.monthlyIncome)} At most ${rs(F.cap)}.`,
        ignores: 'Your credit score, and the rate and period you chose.',
      },
    };
  },

  poonawalla(x) {
    const P = R.POONAWALLA;
    const adjusted = [];
    const tenureMonths = fit(x.years * 12, P.limits.tenureMonths.min, P.limits.tenureMonths.max, 'tenure', monthsUnit, adjusted);
    const out = firstOutside([['monthly income', x.income, P.limits.monthlyIncome], ['monthly EMIs', x.emis, P.limits.existingEmi]]);
    let result;
    if (out) result = none(out);
    else {
      const r = R.poonawalla(x.income, x.emis, tenureMonths);
      result = r.shown === 'amount' ? amount(r.amount) : none(`The amount would be below about ${rs(P.minShown)}, so it shows none.`);
    }
    return {
      ...result,
      rate: { kind: 'fixed', pct: P.ratePct },
      adjusted,
      explain: {
        rate: `${P.ratePct}% a year, whatever you chose, over your period (kept within ${P.limits.tenureMonths.min} to ${P.limits.tenureMonths.max} months).`,
        amount: `What a monthly instalment of ${orList(P.bands.map((b) => pct(b.share)))} of your income (rising with income), minus your EMIs, repays.`,
        limits: `${incomeRange(P.limits.monthlyIncome)} At most ${rs(P.cap)}; nothing shown below about ${rs(P.minShown)}.`,
        ignores: 'Your credit score, your other expenses and the rate you chose.',
      },
    };
  },

  aditya_birla(x) {
    const B = R.BIRLA;
    const adjusted = [];
    const tenureYears = fit(x.years, B.limits.tenureYears.min, B.limits.tenureYears.max, 'tenure', yearsUnit, adjusted);
    const ratePct = fit(x.rate, B.limits.ratePct.min, B.limits.ratePct.max, 'interest rate', pctUnit, adjusted);
    const exp = x.emis + x.other;
    const out = firstOutside([['monthly income', x.income, B.limits.monthlyIncome], ['EMIs plus other expenses', exp, B.limits.monthlyExpense]]);
    let result;
    if (out) result = none(out);
    else {
      const r = R.adityaBirla({ emiAffordable: B.limits.emiAffordable.min, monthlyIncome: x.income, variableIncome: 0, monthlyExpense: exp, tenureYears, ratePct });
      if (r.shown === 'amount') result = amount(r.amount);
      else if (r.shown === 'message') result = none(`The amount would be below about ${rs(B.minShown)}, so it shows none.`);
      else result = none('Your EMIs and other expenses leave too little of your income.');
    }
    const k = Object.values(B.multipliers);
    return {
      ...result,
      rate: { kind: 'yours', pct: ratePct },
      adjusted,
      explain: {
        rate: `Your rate (kept within ${B.limits.ratePct.min}% to ${B.limits.ratePct.max}%) over your period (kept within ${B.limits.tenureYears.min} to ${yearsUnit(B.limits.tenureYears.max)}).`,
        amount: `The smaller of ${k[0]} to ${k[k.length - 1]} × your income after EMIs and expenses, or what ${pct(B.bands[0].share)} to ${pct(B.bands[B.bands.length - 1].share)} of your income, minus them, repays.`,
        limits: `${incomeRange(B.limits.monthlyIncome)} At most ${rs(B.cap)}; nothing shown below about ${rs(B.minShown)}.`,
        ignores: 'Your credit score.',
      },
    };
  },
};

/** Results for all nine lenders, in lender order 1 to 9. x must have passed validate(). */
export function computeAll(x) {
  return Object.entries(LENDER_RULES).map(([n, ruleId]) => {
    const r = CALCULATORS[ruleId](x);
    return { lender: Number(n), ...r };
  });
}

/** Fisher–Yates shuffle with a supplied random-integer function (crypto.randomInt on the server). */
export function shuffled(list, randomInt) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
