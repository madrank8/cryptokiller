/**
 * Links from articles to the live warnings at /alerts.
 *
 * One sentence per article, used by the server HTML (server/prerender.ts) and by the page (BlogPostPage.tsx), so both show the same text.
 * Never write the name of a reported site here: these articles are also shown in Germany and France, where /alerts is closed on purpose.
 */
const HUB = "/alerts/en";
const METHOD = "/alerts/en/method";

export interface AlertLink { before: string; anchor: string; after: string; href: string }

const L = (before: string, anchor: string, after: string, href = HUB): AlertLink => ({ before, anchor, after, href });

const LINKS: Record<string, AlertLink> = {
  "ai-crypto-trading-bot": L("Before you sign up anywhere, look for the name in our ", "live list of fake AI trading sites", ". New ones are added as we confirm them."),
  "ai-crypto-trading-bot-scam": L("We confirm new fake bots every day. See the ", "latest AI trading scam warnings", ", each with the evidence we found."),
  "ai-trading-bot-scams": L("Hundreds of supposed AI trading names run on the same few website templates. See the ", "names we have confirmed so far", "."),
  "celebrities-promoting-crypto-scams": L("Fake celebrity adverts usually lead to a new trading site with an invented name. Check it against our ", "newest scam site warnings", "."),
  "celebrity-crypto-ad-verification": L("If the advert led you to a trading site, search for its name in our ", "live scam site warnings", "."),
  "celebrity-crypto-scam": L("The trading site behind a celebrity advert often changes its name within weeks. Our ", "new scam alerts", " follow those names."),
  "crypto-scam-checker": L("Checking a trading site? You can also ", "search our live scam alerts", " by name or web address."),
  "crypto-scam-list": L("This list covers known scams. For names that appeared in the last few days, see our ", "live scam alerts", "."),
  "crypto-scam-red-flags": L("To see these red flags on real sites, open any of our ", "recent warnings", ". Each one shows what gave the site away."),
  "crypto-trading-scam": L("New fake trading sites appear every day. We publish the ones we confirm in our ", "live trading scam warnings", "."),
  "fake-crypto-website": L("We scan new web addresses every day for known scam templates. See ", "the fake trading sites we confirmed most recently", "."),
  "fake-trading-profits": L("Some sites use a calculator that shows the same gain whatever the market does. See ", "how we recognise these templates", ".", METHOD),
  "guaranteed-returns-crypto": L("Sites that promise fixed gains often share one template and one calculator. See the ", "names we have linked to it", "."),
  "how-to-check-if-a-crypto-trading-platform-is-legit": L("One more quick check: search for the platform in our ", "live scam warnings", ", by name or web address."),
  "how-to-spot-crypto-scams": L("For current examples, see the ", "scam sites we confirmed this week", "."),
  "list-of-fake-crypto-trading-websites": L("New fake sites appear faster than any list can be rewritten. The most recent ones are in our ", "live warnings of fake trading websites", "."),
  "list-of-fake-crypto-exchanges": L("Not every fake platform calls itself an exchange. Newly found trading sites are in our ", "live scam alerts", "."),
  "social-media-crypto-scams": L("If a post or advert sent you to a trading site, look it up in our ", "latest scam site alerts", " before you leave your phone number."),
};

export const alertLinkFor = (slug: string): AlertLink | null => (Object.prototype.hasOwnProperty.call(LINKS, slug) ? LINKS[slug] : null);
export const ALERT_LINK_HEADING = "Live scam alerts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Server HTML. The page shows the same heading, sentence and link. */
export function alertLinkHtml(slug: string): string {
  const l = alertLinkFor(slug);
  return l ? `<aside data-live-alerts aria-labelledby="live-alerts-heading"><h2 id="live-alerts-heading">${ALERT_LINK_HEADING}</h2><p>${esc(l.before)}<a href="${l.href}">${esc(l.anchor)}</a>${esc(l.after)}</p></aside>` : "";
}
