/**
 * Subscription pricing (pure functions - kai DB nathi).
 *
 * Rules:
 *  - Badha subscription 31 May (IST, 23:59:59.999) ae expire thay che. 1 Jun thi nu cycle.
 *  - Price = yearlyPrice x (baaki rahela mahina / 12). Purchase vali month pan ganay che.
 *      Jun=12, Jul=11, Aug=10, Sep=9, Oct=8, Nov=7, Dec=6, Jan=5, Feb=4, Mar=3, Apr=2, May=1
 *  - Paise ma integer; nearest paise ma round.
 *  - Tarikh/mahino India (IST, UTC+5:30) mujab.
 */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// IST ni date parts (y, m=1..12, d)
function istParts(date) {
  const x = new Date(date.getTime() + IST_OFFSET_MS);
  return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() };
}

// IST wall-clock -> real instant (UTC Date)
const istInstant = (y, m, d, h = 0, mi = 0, s = 0, ms = 0) => new Date(Date.UTC(y, m - 1, d, h, mi, s, ms) - IST_OFFSET_MS);

function monthsRemainingFor(month) {
  return month >= 6 ? 18 - month : 6 - month;
}

/**
 * quote(date, yearlyPricePaise) -> payable amount ane cycle
 */
function quote(date, yearlyPricePaise) {
  const { y, m } = istParts(date);
  const endYear = m >= 6 ? y + 1 : y;
  const monthsCharged = monthsRemainingFor(m);
  return {
    cycleStart: istInstant(endYear - 1, 6, 1, 0, 0, 0, 0),
    cycleEnd: istInstant(endYear, 5, 31, 23, 59, 59, 999),
    monthsCharged,
    isFullYear: monthsCharged === 12,
    yearlyPricePaise,
    amountPaise: Math.round((yearlyPricePaise * monthsCharged) / 12),
  };
}

// Admin ne batava: 12 mahina nu price table (Jun..May)
function schedule(yearlyPricePaise) {
  return [6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5].map((m) => {
    const monthsCharged = monthsRemainingFor(m);
    const amountPaise = Math.round((yearlyPricePaise * monthsCharged) / 12);
    return { month: MONTH_NAMES[m - 1], monthsCharged, amountPaise, amount: amountPaise / 100 };
  });
}

module.exports = { quote, schedule, istParts, istInstant, IST_OFFSET_MS };
