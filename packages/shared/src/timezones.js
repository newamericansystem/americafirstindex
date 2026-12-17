const ET = 'America/New_York';
const CT = 'America/Chicago';
const MT = 'America/Denver';
const PT = 'America/Los_Angeles';

/**
 * One IANA zone per state, territory, and DC. States spanning zones use the zone where most residents live
 * (e.g. TX → Chicago, FL → New_York, KY → New_York, TN → Chicago).
 */
export const STATE_TIMEZONE = Object.freeze({
  AL: CT, AK: 'America/Anchorage', AZ: 'America/Phoenix', AR: CT, CA: PT, CO: MT, CT: ET, DE: ET, DC: ET,
  FL: ET, GA: ET, HI: 'Pacific/Honolulu', ID: 'America/Boise', IL: CT, IN: 'America/Indiana/Indianapolis',
  IA: CT, KS: CT, KY: ET, LA: CT, ME: ET, MD: ET, MA: ET, MI: 'America/Detroit', MN: CT, MS: CT, MO: CT,
  MT: MT, NE: CT, NV: PT, NH: ET, NJ: ET, NM: MT, NY: ET, NC: ET, ND: CT, OH: ET, OK: CT, OR: PT, PA: ET,
  RI: ET, SC: ET, SD: CT, TN: CT, TX: CT, UT: MT, VT: ET, VA: ET, WA: PT, WV: ET, WI: CT, WY: MT,
  PR: 'America/Puerto_Rico', VI: 'America/St_Thomas', GU: 'Pacific/Guam', MP: 'Pacific/Saipan', AS: 'Pacific/Pago_Pago',
});

/** The state's zone, or null for an unknown or missing state. */
export function stateTimezone(state) {
  return (state && STATE_TIMEZONE[String(state).toUpperCase()]) || null;
}
