/**
 * "Today" for specs that seed bills dated today. The app counts today on the device's local day; the shop is in
 * IST. The nightly E2E run starts around 00:00 UTC (05:30 IST), so a bill seeded "10 minutes ago" in a UTC browser
 * fell on yesterday and Today showed 0 bills. Specs that need today pin the browser to the shop's zone
 * (`test.use({ timezoneId: SHOP_TZ })`), take one `shopNow()` for the seed, and freeze the page's clock at that
 * instant (`pinShopClock`), so the seed and the page agree on today and no midnight passes during the test.
 * E2E_NOW (an ISO time) replays a run at another time of day, e.g. E2E_NOW=2026-12-20T00:10:00Z.
 */
const SHOP_TZ = 'Asia/Kolkata';
const SHOP_OFFSET = 330 * 60000; // IST has no daylight saving
const DAY = 86400000;

const realNow = () => (process.env.E2E_NOW ? Date.parse(process.env.E2E_NOW) : Date.now());

/** Midnight (ms) of the shop's day holding `t`. */
const shopDayStart = (t) => Math.floor((t + SHOP_OFFSET) / DAY) * DAY - SHOP_OFFSET;

/** Now, moved to at least `marginMin` minutes into the shop's day, so items seeded up to that long before it are today. */
const shopNow = (marginMin = 60, t = realNow()) => Math.max(t, shopDayStart(t) + marginMin * 60000);

/** Freezes Date in the page at `now` (timers still run); call before the page opens the app. */
const pinShopClock = (page, now) => page.clock.setFixedTime(now);

module.exports = { SHOP_TZ, shopDayStart, shopNow, pinShopClock };
