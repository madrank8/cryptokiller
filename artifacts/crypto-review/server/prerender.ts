// build-cache-bust: 2026-05-19T11:40Z
import { eq, and, desc, sql, asc, count, ne } from "drizzle-orm";
import { CAPTURED_ADS_TITLE, capturedAdsSummary, lastRecordedUtc, weeklyCreativesSummary, WEEKLY_CREATIVES_NOTE } from "../src/lib/adEvidencePresentation.js";
import {
  db,
  reviewsTable,
  blogPostsTable,
  platformsTable,
  reviewStatsTable,
  redFlagsTable,
  faqItemsTable,
  keyFindingsTable,
  funnelStagesTable,
  platformAggregatesTable,
  reviewTranslationsTable,
} from "@workspace/db";
import {
  LOCALE_HREFLANG as TRANSLATION_LOCALE_HREFLANG,
  LOCALE_LANGUAGE_LABEL_EN,
  TRANSLATION_METHOD_LABEL,
  formatLocaleDate,
  STALE_TRANSLATION_THRESHOLD_MS,
} from "@workspace/i18n";
import {
  HOMEPAGE_LATEST_REVIEW_LINKS,
  INVESTIGATIONS_ITEMS_PER_PAGE,
  RELATED_INVESTIGATIONS_LIMIT,
} from "@workspace/site-content";
import {
  EDITORIAL_REVIEWER,
  PUBLIC_TEAM,
  TEAM_PREVIEW,
  WRITER_PERSONAS,
  editorialReviewerFor,
  type WriterPersona,
} from "../src/lib/writerPersonas.js";
import { substituteStatTokens, substituteStatTokensInReview, type ReviewStats } from "../src/lib/statTokens.js";
import { stripMarkdownLinks, stripMarkdownLinksDeep } from "../src/lib/markdownLinks.js";
import { alertLinkHtml } from "../src/lib/alertLinks.js";
import {
  organizationSameAs,
  organizationNode,
  websiteNode,
  legalEntityNode,
  personNode,
  personRef,
  teamItemListNode,
} from "../src/lib/schemaBuilder.js";
import {
  resolveAbout,
  resolveMentions,
  buildCitations,
  buildClaimReviews,
  buildBlogClaims,
  buildItemList,
  buildHowTo,
  buildDataset,
  buildQuotations,
  buildSpeakable,
  publisherLogoImage,
  heroImageNode,
} from "../src/lib/blogSchemaEnrichment.js";
import { resolveReviewTier, type TierInfo } from "../src/lib/reviewTier.js";
import { buildItemReviewedJsonLdNode } from "../src/lib/reviewItemReviewedSchema.js";
import {
  substitutePlatformStatTokensDeep,
  type PlatformAggregatesForTokens,
} from "../src/lib/platformStatTokens.js";
import { sanitizeRichHtml } from "./html-sanitizer.js";
import { getRecentAdsForBrand } from "./supabase-recent-ads.js";
import { buildAdEvidenceGraph } from "../src/lib/adEvidenceSchema.js";
import { renderRelatedInvestigationsHtml } from "./discovery-links.js";

// Fetch the combined platform-aggregate snapshot used to substitute
// {{platform_stat:KEY}} tokens on blog renders. Vercel-synced fields come
// from the platform_aggregates row keyed source='vercel-sync'; the
// total_brands_reviewed value is computed live from Replit's reviews count
// (canonical, never cached). Mirrors getPlatformAggregates in
// artifacts/api-server/src/lib/platform-aggregates.ts — kept in sync by
// shape, not by import (the two render paths run in different node entry
// points and we'd rather duplicate ~25 lines than create a workspace
// helper for two callsites).
//
// On failure: returns null. The renderer then skips substitution and the
// raw `{{platform_stat:KEY}}` tokens remain in the prerendered HTML —
// visible-but-recoverable rather than a 5xx response.
async function fetchPlatformAggregatesForRender(): Promise<PlatformAggregatesForTokens | null> {
  try {
    const [vRows, replitCountRows] = await Promise.all([
      db
        .select()
        .from(platformAggregatesTable)
        .where(eq(platformAggregatesTable.source, "vercel-sync"))
        .limit(1),
      db
        .select({ n: count() })
        .from(reviewsTable)
        .where(eq(reviewsTable.status, "published")),
    ]);
    const vRow = vRows[0];
    const totalReviewed = replitCountRows[0]?.n;
    return {
      totalBrandsTracked: vRow?.totalBrandsTracked ?? null,
      totalCreativesAnalyzed: vRow?.totalCreativesAnalyzed ?? null,
      totalBrandsWithCelebrityAbuse: vRow?.totalBrandsWithCelebrityAbuse ?? null,
      totalBrandsReviewed: typeof totalReviewed === "number" ? totalReviewed : null,
      avgScamScore: vRow?.avgScamScore ?? null,
      topVelocityTrend: vRow?.topVelocityTrend ?? null,
      topScamBrandName: vRow?.topScamBrandName ?? null,
      topScamBrandScore: vRow?.topScamBrandScore ?? null,
    };
  } catch (err) {
    console.error("[prerender] fetchPlatformAggregatesForRender failed:", err);
    return null;
  }
}

const BASE = "https://cryptokiller.org";
const DEFAULT_OG_IMAGE = `${BASE}/opengraph.jpg`;
const ORG_ID = `${BASE}/#organization`;
const WEBSITE_ID = `${BASE}/#website`;
const LEGAL_ENTITY_ID = `${BASE}/#legal-entity`;

// Review tier resolution lives in src/lib/reviewTier.ts (shared with client
// JSON-LD). Keep thresholds in lockstep with Vercel lib/threat-score.js.

// Title headline label. For confirmed/high tiers we ship "Scam Review"
// (the aggressive variant Google has been indexing for high-score brands);
// for elevated/watchlist/low we ship "Investigation" which matches the
// hedged investigative voice PR4 on the Vercel side enforces in the body.
function reviewHeadlineLabel(tier: TierInfo): string {
  return tier.frameAsScam ? "Scam Review" : "Investigation";
}

// Tier → star-rating polarity. Mirrors lib/review-schema.js resolveReviewRating
// on the Vercel side. Confirmed/high → 1 star, elevated → 2.
// watchlist + low return null — we do NOT ship a star rating on hedged
// investigative reviews because Google's Rich Results renders reviewRating
// as actual stars in SERPs. A 3/5-star ★★★ display reads as "OK product,
// maybe try it" — exactly the wrong message for a watchlist scam review.
// Better: ship the Review with no aggregate rating; Google still indexes
// it as a review-style article without surfacing misleading stars.
//
// 2026-04-28: changed watchlist from `{ value: 3, ... }` to null after
// the WhatsApp Bot audit found ★★★ stars rendering on a 26/100 watchlist
// page next to "Do not deposit any money." Affitto Casa (3/100, low tier)
// already correctly omitted; this brings watchlist into alignment.
function reviewRatingForTier(tier: TierInfo): { value: number; explanation: string } | null {
  switch (tier.tier) {
    case "confirmed": return { value: 1, explanation: "Confirmed scam. Avoid all contact." };
    case "high":      return { value: 1, explanation: "Very high risk. Evidence of fraudulent activity." };
    case "elevated":  return { value: 2, explanation: "Multiple serious red flags. Exercise extreme caution." };
    case "watchlist": return null;
    case "low":       return null;
  }
}

// Whitelist of schema.org @types accepted for itemReviewed. Anything outside
// this set falls back to "Thing". Mirrors lib/review-schema.js on the Vercel
// side. Brand.entity_type isn't persisted on the Replit side yet, so for now
// the review prerender uses the default "Thing" when the writer hasn't
// included one on the row — this is better than the previous hardcoded
// "Service" + "Crypto trading platform" description which misrepresented
// every non-crypto scam.
const VALID_ENTITY_TYPES = new Set([
  "Product",
  "Service",
  "SoftwareApplication",
  "MobileApplication",
  "FinancialProduct",
  "InvestmentFund",
  "RealEstateAgent",
  "LocalBusiness",
  "Organization",
  "WebSite",
  "Thing",
]);

function resolveItemReviewedType(entityType: unknown): string {
  if (typeof entityType === "string" && VALID_ENTITY_TYPES.has(entityType)) {
    return entityType;
  }
  return "Thing";
}

export interface RenderResult {
  status: number;
  title: string;
  description: string;
  canonical: string;
  ogType: string;
  ogImage: string;
  robots?: string;
  // Optional persona-specific value for the <meta name="author"> tag.
  // When omitted, the SSR template falls back to the corporate default
  // baked into index.html. Set on review and blog-post pages so the
  // first-byte HTML matches the persona that authored the page (e.g.
  // "P. Nair — cryptokiller.org") instead of "CryptoKiller Research Team".
  // Must mirror what usePageMeta sets client-side after hydration so
  // crawlers that don't execute JS see the same value as those that do.
  author?: string;
  bodyHtml: string;
  jsonLd?: Record<string, unknown>;
  lastModified?: string;
  prevPage?: string;
  nextPage?: string;
  // When set, the server should issue a redirect to this URL instead of
  // rendering HTML. `status` carries the redirect code (301).
  redirectTo?: string;
  // Phase 5 — SEO localization. `htmlLang` overrides the `<html lang>` attr
  // (default `en` in index.html). `alternates` emits one
  // `<link rel="alternate" hreflang>` per entry plus an `x-default`. When
  // `noTranslate` is true we emit `<meta name="googlebot" content="notranslate">`
  // — used on the EN master review page when ≥1 translation exists so
  // Google's Translated Results doesn't ship a machine translation that
  // competes with our editorial one.
  htmlLang?: string;
  alternates?: Array<{ hreflang: string; href: string }>;
  noTranslate?: boolean;
  // Open Graph locale. OG locale format uses underscores (`en_US`, `it_IT`,
  // `pt_BR`). `ogLocale` sets `og:locale`; `ogLocaleAlternates` emits one
  // `og:locale:alternate` per sibling locale in a translated cluster.
  ogLocale?: string;
  ogLocaleAlternates?: string[];
  // Recent-ads snapshot for the rendered review page. When set, the server
  // embeds it as <script type="application/json" id="ssr-recent-ads"
  // data-slug="..."> so the hydrated client reuses the EXACT snapshot the SSR
  // HTML and JSON-LD were built from (single authoritative snapshot per page
  // render — no drift between the visible grid / SSR JSON-LD and the
  // post-hydration CSR JSON-LD, whose API fetch has an independent cache).
  recentAdsSnapshot?: { slug: string; ads: unknown[] };
}

function esc(s: string | null | undefined): string {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function truncate(s: string, max: number): string {
  const plain = s.replace(/\s+/g, " ").trim();
  if (plain.length <= max) return plain;
  return plain.slice(0, max - 1).trimEnd() + "…";
}

function clean(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

// `organizationSameAs`, `organizationNode`, `websiteNode`, `legalEntityNode`,
// `personNode` are imported from `../src/lib/schemaBuilder.js` so SSR and CSR
// emit identical entity-graph nodes. Previously these were duplicated locally
// here AND in schemaBuilder.ts with subtly different shapes (different Person
// @id format, missing potentialAction, missing knowsAbout/contactPoint on
// Organization, etc.) — that's the SSR-vs-CSR drift class the 2026-05-03
// audit hunter flagged. Single source of truth lives in schemaBuilder.ts now.

function breadcrumbList(items: { label: string; href: string }[]): Record<string, unknown> {
  // @id anchors the BreadcrumbList to its terminal page for entity graph
  // cross-referencing. Skip when items is empty or the terminal href is
  // missing — an undefined @id is worse than absence.
  const terminal = items.length ? items[items.length - 1].href : undefined;
  return {
    "@type": "BreadcrumbList",
    ...(terminal ? { "@id": `${terminal}#breadcrumbs` } : {}),
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.label,
      item: it.href,
    })),
  };
}

/**
 * Resolve authorPersonaId from the review row into a Person reference plus
 * the full Person node to append to the @graph. Always returns both — the
 * reference goes on the Review node's `author` field, the full node goes as
 * a sibling in the top-level @graph.
 *
 * Falls back to the 'webb' persona when the row doesn't have a valid
 * persona id (older reviews pre-migration). Never emits an Organization
 * author — organizational authorship on YMYL content suppresses rich
 * results.
 */
function resolveAuthorPersona(personaId: string | null | undefined): {
  ref: Record<string, unknown>;
  node: Record<string, unknown>;
} {
  const id = typeof personaId === "string" && WRITER_PERSONAS[personaId]
    ? personaId
    : "webb";
  const persona = WRITER_PERSONAS[id];
  const node = personNode(persona);
  const ref = personRef(persona);
  return { ref, node };
}

function siteHeaderHtml(): string {
  return `<header role="banner"><nav aria-label="Primary"><a href="/">CryptoKiller</a> · <a href="/investigations">Investigations</a> · <a href="/blog">Blog</a> · <a href="/methodology">Methodology</a> · <a href="/recovery">Recovery</a> · <a href="/report">Report a Scam</a> · <a href="/about">About</a></nav></header>`;
}

function siteFooterHtml(): string {
  return `<footer role="contentinfo"><p>CryptoKiller is operated by DEX Algo Technologies Pte Ltd. (Singapore). <a href="/alerts/en">New scam alerts</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="mailto:office@cryptokiller.org">Editorial corrections</a></p></footer>`;
}

// Google "Preferred Source" badge (https://developers.google.com/search/docs/appearance/preferred-sources).
// Deeplink is domain-only — cryptokiller.org is domain-eligible. Self-hosted
// official light-theme badge asset; rendered at the end of every review/blog
// article. Mirrors the CSR component src/components/PreferredSourceButton.tsx.
function preferredSourceHtml(): string {
  return `<div style="display:flex;flex-direction:column;align-items:center;gap:8px;margin:32px 0"><a href="https://google.com/preferences/source?q=cryptokiller.org" target="_blank" rel="noopener" aria-label="Add CryptoKiller as a preferred source on Google"><img src="/google-preferred-source.png" alt="Add CryptoKiller as a preferred source on Google" height="48" style="height:48px;width:auto;display:block;border:0" loading="lazy"></a><p style="font-size:12px;color:#64748b;text-align:center;max-width:20rem;margin:0">Prioritize CryptoKiller&#39;s scam investigations in your Google results.</p></div>`;
}

/**
 * Crawlable analyst directory for the SSR home + about pages. Mirrors the
 * client ResearchTeam.tsx / AboutPage.tsx "Investigation Team" sections,
 * sourced from the same WRITER_PERSONAS registry. Emits one internal link
 * per analyst to /author/:slug so crawlers and AI bots see the author hub
 * (E-E-A-T + internal linking) in the pre-hydration HTML, not only in the
 * JS-rendered client tree. Plain anchors (no rel="author") — these list the
 * team, they are not the author of the listing page.
 */
function analystDirectoryHtml(
  personas: WriterPersona[] = PUBLIC_TEAM,
  headingId = "team-heading",
  heading = "Our team",
): string {
  const categories = Array.from(
    new Set(personas.map((persona) => persona.teamCategory ?? "Analysts & Writers")),
  );
  const groups = categories
    .map((category) => {
      const items = personas
        .filter((persona) => (persona.teamCategory ?? "Analysts & Writers") === category)
        .map((persona) => {
          const links = [
            persona.linkedin
              ? `<a href="${esc(persona.linkedin)}" target="_blank" rel="noopener noreferrer">LinkedIn</a>`
              : "",
            persona.dexProfileUrl
              ? `<a href="${esc(persona.dexProfileUrl)}" target="_blank" rel="noopener noreferrer">DEX source profile</a>`
              : "",
          ].filter(Boolean).join(" · ");
          const image = persona.image
            ? `<img src="${esc(persona.image)}" alt="${esc(persona.name)} headshot" width="120" height="120" loading="lazy">`
            : "";
          return `<li>${image}<h4><a href="/author/${persona.slug}">${esc(persona.name)}</a></h4><p><strong>${esc(persona.role)}</strong></p><p>${esc(persona.credentials)}</p><p>${esc(persona.bio)}</p>${links ? `<p>${links}</p>` : ""}</li>`;
        })
        .join("");
      return `<section><h3>${esc(category)}</h3><ul>${items}</ul></section>`;
    })
    .join("");
  return `<section aria-labelledby="${headingId}"><h2 id="${headingId}">${esc(heading)}</h2><p>CryptoKiller is operated by DEX Algo Technologies. Biographical and credential claims in these profiles are summarized from the linked public DEX team sources.</p>${groups}</section>`;
}

interface StaticSection {
  heading: string;
  paragraphs: string[];
  list?: string[];
  /** Trusted, server-authored markup for sections that need links or media. */
  html?: string;
}

interface StaticFaq {
  question: string;
  answer: string;
}

interface StaticPageInput {
  path: string;
  title: string;
  description: string;
  h1: string;
  intro: string;
  sections?: StaticSection[];
  faq?: StaticFaq[];
  ogType?: string;
  jsonLd?: Record<string, unknown>;
  /** When true, inject the crawlable analyst directory before the FAQ. */
  analystDirectory?: boolean;
  additionalGraphNodes?: Record<string, unknown>[];
}

function renderStaticPage(p: StaticPageInput): RenderResult {
  const canonical = `${BASE}${p.path === "/" ? "/" : p.path.replace(/\/+$/, "")}`;

  const sectionsHtml = (p.sections ?? [])
    .map((s) => {
      const paras = s.paragraphs.map((para) => `<p>${esc(para)}</p>`).join("");
      const list = s.list && s.list.length
        ? `<ul>${s.list.map((li) => `<li>${esc(li)}</li>`).join("")}</ul>`
        : "";
      return `<section><h2>${esc(s.heading)}</h2>${s.html ?? ""}${paras}${list}</section>`;
    })
    .join("");

  const faqHtml = p.faq && p.faq.length
    ? `<section aria-labelledby="faq-heading"><h2 id="faq-heading">Frequently Asked Questions</h2>${p.faq
        .map(
          (f) =>
            `<div><h3>${esc(f.question)}</h3><p>${esc(f.answer)}</p></div>`,
        )
        .join("")}</section>`
    : "";

  const bodyHtml = `${siteHeaderHtml()}<main>
<nav aria-label="Breadcrumb"><a href="/">Home</a> · ${esc(p.h1)}</nav>
<article>
<h1>${esc(p.h1)}</h1>
<p>${esc(p.intro)}</p>
${sectionsHtml}
${p.analystDirectory ? analystDirectoryHtml() : ""}
${faqHtml}
<p><a href="/">Back to home</a> · <a href="/investigations">Browse investigations</a> · <a href="/blog">Read the blog</a></p>
</article>
</main>${siteFooterHtml()}`;

  const baseGraph: Record<string, unknown>[] = [
    legalEntityNode(),
    organizationNode(),
    websiteNode(),
    breadcrumbList([
      { label: "Home", href: `${BASE}/` },
      { label: p.h1, href: canonical },
    ]),
    {
      "@type": "WebPage",
      "@id": `${canonical}#webpage`,
      url: canonical,
      name: p.title,
      description: p.description,
      isPartOf: { "@id": WEBSITE_ID },
      inLanguage: "en",
    },
    ...(p.analystDirectory
      ? [
          teamItemListNode(PUBLIC_TEAM, canonical, "CryptoKiller and DEX Algo Technologies team"),
          ...PUBLIC_TEAM.map(personNode),
        ]
      : []),
    ...(p.additionalGraphNodes ?? []),
  ];

  if (p.faq && p.faq.length) {
    baseGraph.push({
      "@type": "FAQPage",
      "@id": `${canonical}#faq`,
      inLanguage: "en",
      mainEntity: p.faq.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    });
  }

  return {
    status: 200,
    title: p.title,
    description: p.description,
    canonical,
    ogType: p.ogType ?? "website",
    ogImage: DEFAULT_OG_IMAGE,
    bodyHtml,
    jsonLd: p.jsonLd ?? {
      "@context": "https://schema.org",
      "@graph": baseGraph,
    },
  };
}

// Shared select fragment + per-row substitution for list surfaces (home,
// investigations, author hub). The upstream CMS now emits `{{stat:KEY}}`
// tokens in ALL prose fields — including `verdict`, which these list pages
// render — so every list row must resolve tokens against ITS OWN joined
// review_stats before the verdict reaches HTML. Rows without tokens pass
// through unchanged (substituteStatTokens short-circuits).
const LIST_ROW_STATS_COLUMNS = {
  adCreatives: reviewStatsTable.adCreatives,
  countriesTargeted: reviewStatsTable.countriesTargeted,
  daysActive: reviewStatsTable.daysActive,
  celebritiesAbused: reviewStatsTable.celebritiesAbused,
  weeklyVelocity: reviewStatsTable.weeklyVelocity,
  firstDetected: reviewStatsTable.firstDetected,
  lastActive: reviewStatsTable.lastActive,
} as const;

type ListRowStats = {
  adCreatives?: number | null;
  countriesTargeted?: number | null;
  daysActive?: number | null;
  celebritiesAbused?: number | null;
  weeklyVelocity?: number | null;
  firstDetected?: string | null;
  lastActive?: string | null;
};

function substituteListRowText(text: string | null | undefined, r: ListRowStats): string {
  const stats: ReviewStats = {
    adCreatives: r.adCreatives ?? null,
    countriesTargeted: r.countriesTargeted ?? null,
    daysActive: r.daysActive ?? null,
    celebritiesAbused: r.celebritiesAbused ?? null,
    weeklyVelocity: r.weeklyVelocity ?? null,
    firstDetected: r.firstDetected ?? null,
    lastActive: r.lastActive ?? null,
  };
  return stripMarkdownLinks(substituteStatTokens(text, stats));
}

// Launch press coverage (July 2026 press-release distribution report).
// Mirrors the AsSeenOn marquee in src/components/AsSeenOn.tsx — keep in sync.
const PRESS_PR_SLUG = "cryptokiller-launches-real-time-global-database-to-expose-crypto-trading-fraud";
const PRESS_COVERAGE: ReadonlyArray<{ name: string; href: string }> = [
  { name: "KWWL", href: `https://kwwl.marketminute.com/article/marketersmedia-2026-7-21-${PRESS_PR_SLUG}` },
  { name: "The Daily Dispatcher", href: `https://dailydispatcher.com/news/${PRESS_PR_SLUG}/556941` },
  { name: "KTTC", href: `https://kttc.marketminute.com/article/marketersmedia-2026-7-21-${PRESS_PR_SLUG}` },
  { name: "NY Headline", href: `https://nyheadline.com/press/${PRESS_PR_SLUG}/162560` },
  { name: "WGEM", href: `https://wgem.marketminute.com/article/marketersmedia-2026-7-21-${PRESS_PR_SLUG}` },
  { name: "The Headline", href: `https://intheheadline.com/news/${PRESS_PR_SLUG}/556941` },
  { name: "KTIV", href: `https://ktiv.marketminute.com/article/marketersmedia-2026-7-21-${PRESS_PR_SLUG}` },
  { name: "Market Sanctum", href: `https://marketsanctum.com/news/${PRESS_PR_SLUG}/556941` },
  { name: "KXLT Fox 47", href: `https://kxlt.marketminute.com/article/marketersmedia-2026-7-21-${PRESS_PR_SLUG}` },
  { name: "Fort Wayne's NBC", href: `https://fwnbc.marketminute.com/article/marketersmedia-2026-7-21-${PRESS_PR_SLUG}` },
];

async function renderHome(): Promise<RenderResult> {
  const [{ count: reviewCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reviewsTable)
    .where(eq(reviewsTable.status, "published"));

  const recent = await db
    .select({
      slug: reviewsTable.slug,
      threatScore: reviewsTable.threatScore,
      verdict: reviewsTable.verdict,
      platformName: platformsTable.name,
      investigationDate: reviewsTable.investigationDate,
      updatedAt: reviewsTable.updatedAt,
      ...LIST_ROW_STATS_COLUMNS,
    })
    .from(reviewsTable)
    .innerJoin(platformsTable, eq(reviewsTable.platformId, platformsTable.id))
    .leftJoin(reviewStatsTable, eq(reviewStatsTable.reviewId, reviewsTable.id))
    .where(eq(reviewsTable.status, "published"))
    .orderBy(
      desc(reviewsTable.investigationDate),
      asc(reviewsTable.slug),
    )
    .limit(HOMEPAGE_LATEST_REVIEW_LINKS);

  // Match the interactive featured cards' score ordering, including tie breaks
  // inherited from the published review list. Keep latest-discovery links intact.
  const featured = await db
    .select({
      slug: reviewsTable.slug,
      platformName: platformsTable.name,
      threatScore: reviewsTable.threatScore,
      updatedAt: reviewsTable.updatedAt,
    })
    .from(reviewsTable)
    .innerJoin(platformsTable, eq(reviewsTable.platformId, platformsTable.id))
    .where(eq(reviewsTable.status, "published"))
    .orderBy(desc(reviewsTable.threatScore), asc(reviewsTable.investigationDate), asc(reviewsTable.slug))
    .limit(8);
  const featuredList = featured.map((r) =>
    `<li><a href="/review/${esc(r.slug)}">${esc(r.platformName)}</a> — Investigation · Threat ${r.threatScore}/100</li>`,
  ).join("");

  const latestRenderedUpdate = [...recent, ...featured].reduce<Date | undefined>((latest, review) => {
    const updatedAt = new Date(review.updatedAt);
    return !latest || updatedAt > latest ? updatedAt : latest;
  }, undefined);
  const lastModified = latestRenderedUpdate?.toUTCString();

  const title = "CryptoKiller — Crypto Scam Checker & Investigations";
  const description =
    "Check any crypto platform before investing. CryptoKiller tracks 22,000+ scam brands — pig butchering, rug pulls, phishing — with evidence and threat scores.";

  const recentList = recent
    .map(
      (r) =>
        `<li><a href="/review/${esc(r.slug)}">${esc(r.platformName)}</a> — Threat ${r.threatScore}/100. ${esc(truncate(substituteListRowText(r.verdict, r) || "Investigation", 140))}</li>`,
    )
    .join("");

  const bodyHtml = `${siteHeaderHtml()}<main>
<h1>Don't Get Scammed — Check Any Crypto Platform Before You Invest</h1>
<p>CryptoKiller is an independent crypto scam intelligence platform. We currently track <strong>${reviewCount.toLocaleString()} published investigations</strong> across pig butchering, rug pulls, phishing, fake exchanges, AI trading bot scams, and deepfake celebrity endorsement schemes.</p>
<h2>How CryptoKiller works</h2>
<p>Each investigation combines real-time ad surveillance, blockchain forensics, and OSINT to produce an evidence-based threat score from 0 to 100. Every score is auditable and links to the underlying ad creatives, registration patterns, and red flags.</p>
<section aria-labelledby="featured-investigations-heading"><h2 id="featured-investigations-heading">Featured Investigations</h2><p>Investigations ranked by published threat score</p><ul>${featuredList}</ul></section>
<section data-latest-investigations><h2>Recently published investigations</h2>
<ul>${recentList}</ul></section>
<h2>As seen on</h2>
<p>CryptoKiller's launch of its real-time global scam database was covered by ${PRESS_COVERAGE.map((p) => `<a href="${esc(p.href)}" rel="nofollow noopener noreferrer" target="_blank">${esc(p.name)}</a>`).join(", ")}.</p>
${analystDirectoryHtml(TEAM_PREVIEW, "team-heading", "Meet the team")}
<p><a href="/investigations">Browse all investigations</a> · <a href="/methodology">Read our methodology</a> · <a href="/report">Report a scam</a></p>
<section aria-label="Featured on tinyshelf">
<a href="https://www.tinyshelf.co/?ref=cryptokiller.org" title="Featured on tinyshelf">
  <img src="https://www.tinyshelf.co/badge/tinyshelf-badge-dark-f4d1216a.svg"
       alt="Featured on tinyshelf" width="216" height="64"/>
</a>
</section>
</main>${siteFooterHtml()}`;

  return {
    status: 200,
    title,
    description,
    canonical: `${BASE}/`,
    ogType: "website",
    ogImage: DEFAULT_OG_IMAGE,
    bodyHtml,
    lastModified,
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        legalEntityNode(),
        organizationNode(),
        {
          ...websiteNode(),
          potentialAction: {
            "@type": "SearchAction",
            target: { "@type": "EntryPoint", urlTemplate: `${BASE}/investigations?q={search_term_string}` },
            "query-input": "required name=search_term_string",
          },
        },
        {
          "@type": "WebPage",
          "@id": `${BASE}/#webpage`,
          url: `${BASE}/`,
          name: title,
          description,
          isPartOf: { "@id": WEBSITE_ID },
          inLanguage: "en",
        },
        teamItemListNode(TEAM_PREVIEW, `${BASE}/`, "Featured CryptoKiller team members"),
        ...TEAM_PREVIEW.map(personNode),
      ],
    },
  };
}

async function renderInvestigationsList(query: URLSearchParams): Promise<RenderResult> {
  const rawPage = query.get("page");
  const parsedNum = rawPage !== null ? Number(rawPage) : NaN;
  // Malformed or zero/negative page param → 301 to /investigations
  if (rawPage !== null && (Number.isNaN(parsedNum) || !Number.isFinite(parsedNum) || parsedNum < 1 || !Number.isInteger(parsedNum))) {
    return {
      status: 301,
      redirectTo: `${BASE}/investigations`,
      title: "",
      description: "",
      canonical: `${BASE}/investigations`,
      ogType: "website",
      ogImage: DEFAULT_OG_IMAGE,
      bodyHtml: "",
    };
  }

  // Explicit ?page=1 → 301 to /investigations (canonical form)
  if (rawPage !== null && parsedNum === 1) {
    return {
      status: 301,
      redirectTo: `${BASE}/investigations`,
      title: "",
      description: "",
      canonical: `${BASE}/investigations`,
      ogType: "website",
      ogImage: DEFAULT_OG_IMAGE,
      bodyHtml: "",
    };
  }

  const pageNum = rawPage === null ? 1 : parsedNum;

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reviewsTable)
    .where(eq(reviewsTable.status, "published"));

  const totalPages = Math.max(
    1,
    Math.ceil(count / INVESTIGATIONS_ITEMS_PER_PAGE),
  );

  // Out-of-range page → 301 to the last valid page
  if (pageNum > totalPages) {
    const target = totalPages > 1 ? `${BASE}/investigations?page=${totalPages}` : `${BASE}/investigations`;
    return {
      status: 301,
      redirectTo: target,
      title: "",
      description: "",
      canonical: target,
      ogType: "website",
      ogImage: DEFAULT_OG_IMAGE,
      bodyHtml: "",
    };
  }

  const rows = await db
    .select({
      slug: reviewsTable.slug,
      threatScore: reviewsTable.threatScore,
      verdict: reviewsTable.verdict,
      platformName: platformsTable.name,
      updatedAt: reviewsTable.updatedAt,
      ...LIST_ROW_STATS_COLUMNS,
    })
    .from(reviewsTable)
    .innerJoin(platformsTable, eq(reviewsTable.platformId, platformsTable.id))
    .leftJoin(reviewStatsTable, eq(reviewStatsTable.reviewId, reviewsTable.id))
    .where(eq(reviewsTable.status, "published"))
    .orderBy(
      desc(reviewsTable.threatScore),
      asc(reviewsTable.investigationDate),
      asc(reviewsTable.slug),
    )
    .limit(INVESTIGATIONS_ITEMS_PER_PAGE)
    .offset((pageNum - 1) * INVESTIGATIONS_ITEMS_PER_PAGE);

  const title =
    pageNum > 1
      ? `Crypto Scam Investigations — Page ${pageNum} | CryptoKiller`
      : "Crypto Scam Investigations — 22,000+ Platforms | CryptoKiller";
  const description =
    "Browse all active crypto scam investigations. Filter by threat level, sort by threat score, and search 22,000+ tracked platforms with evidence-based reviews.";

  const canonical = pageNum > 1 ? `${BASE}/investigations?page=${pageNum}` : `${BASE}/investigations`;

  const lastModified = rows[0]?.updatedAt ? new Date(rows[0].updatedAt).toUTCString() : undefined;

  const itemsHtml = rows
    .map(
      (r) =>
        `<li><h3><a href="/review/${esc(r.slug)}">${esc(r.platformName)} Scam Review</a></h3><p>Threat score ${r.threatScore}/100. ${esc(truncate(substituteListRowText(r.verdict, r) || "Confirmed scam", 200))}</p></li>`,
    )
    .join("");

  const prevPage = pageNum > 1 ? `${BASE}/investigations${pageNum - 1 > 1 ? `?page=${pageNum - 1}` : ""}` : undefined;
  const nextPage = pageNum < totalPages ? `${BASE}/investigations?page=${pageNum + 1}` : undefined;

  const bodyHtml = `${siteHeaderHtml()}<main>
<h1>Crypto Scam Investigations</h1>
<p>${count.toLocaleString()} published investigations. Showing page ${pageNum} of ${totalPages}.</p>
<ol start="${(pageNum - 1) * INVESTIGATIONS_ITEMS_PER_PAGE + 1}">${itemsHtml}</ol>
<nav aria-label="Pagination">${prevPage ? `<a rel="prev" href="${esc(prevPage)}">Previous</a> · ` : ""}${nextPage ? `<a rel="next" href="${esc(nextPage)}">Next</a>` : ""}</nav>
</main>${siteFooterHtml()}`;

  return {
    status: 200,
    title,
    description,
    canonical,
    ogType: "website",
    ogImage: DEFAULT_OG_IMAGE,
    bodyHtml,
    lastModified,
    prevPage,
    nextPage,
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        legalEntityNode(),
        organizationNode(),
        websiteNode(),
        breadcrumbList([
          { label: "Home", href: `${BASE}/` },
          { label: "Investigations", href: `${BASE}/investigations` },
        ]),
        {
          "@type": "CollectionPage",
          "@id": `${canonical}#webpage`,
          url: canonical,
          name: title,
          description,
          isPartOf: { "@id": WEBSITE_ID },
          inLanguage: "en",
        },
      ],
    },
  };
}

async function renderBlogList(): Promise<RenderResult> {
  // Fetch the post list and platform aggregates in parallel — token
  // substitution is applied to titles / headlines / summaries below so
  // {{platform_stat:KEY}} references in those fields render with current
  // values.
  const [rawRows, platformAggregates] = await Promise.all([
    db
      .select({
        slug: blogPostsTable.slug,
        title: blogPostsTable.title,
        headline: blogPostsTable.headline,
        summary: blogPostsTable.summary,
        metaDescription: blogPostsTable.metaDescription,
        updatedAt: blogPostsTable.updatedAt,
        authorPersonaId: blogPostsTable.authorPersonaId,
        publishedAt: blogPostsTable.publishedAt,
      })
      .from(blogPostsTable)
      .where(eq(blogPostsTable.status, "published"))
      .orderBy(desc(blogPostsTable.updatedAt), asc(blogPostsTable.slug)),
    fetchPlatformAggregatesForRender(),
  ]);
  const rows = stripMarkdownLinksDeep(
    substitutePlatformStatTokensDeep(rawRows, platformAggregates),
  );

  const title = "Blog — Crypto Safety Insights & Guides | CryptoKiller";
  const description =
    "Expert guides, analysis, and insights on crypto scams, fraud prevention, and digital asset safety from the CryptoKiller research team.";

  const lastModified = rows[0]?.updatedAt ? new Date(rows[0].updatedAt).toUTCString() : undefined;

  const itemsHtml = rows
    .map((b) => {
      const persona = b.authorPersonaId ? WRITER_PERSONAS[b.authorPersonaId] : undefined;
      const bylineHtml = persona
        ? `<p class="byline">By <a href="/author/${esc(persona.slug)}" rel="author">${esc(persona.name)}</a>, ${esc(persona.role)}</p>`
        : "";
      return `<li><h3><a href="/blog/${esc(b.slug)}">${esc(b.headline || b.title)}</a></h3>${bylineHtml}<p>${esc(truncate(b.metaDescription || b.summary || "", 220))}</p></li>`;
    })
    .join("");

  const bodyHtml = `${siteHeaderHtml()}<main>
<h1>CryptoKiller Blog — Crypto Safety Insights & Guides</h1>
<p>${description}</p>
<ul>${itemsHtml}</ul>
</main>${siteFooterHtml()}`;

  const pageNode: Record<string, unknown> = {
    "@type": "CollectionPage",
    "@id": `${BASE}/blog#webpage`,
    url: `${BASE}/blog`,
    name: title,
    description,
    isPartOf: { "@id": WEBSITE_ID },
    inLanguage: "en",
  };

  if (rows.length > 0) {
    pageNode.mainEntity = {
      "@type": "ItemList",
      numberOfItems: rows.length,
      itemListElement: rows.slice(0, 10).map((b, i) => ({
        "@type": "ListItem",
        position: i + 1,
        url: `${BASE}/blog/${b.slug}`,
        name: b.headline || b.title,
      })),
    };
  }

  return {
    status: 200,
    title,
    description,
    canonical: `${BASE}/blog`,
    ogType: "website",
    ogImage: DEFAULT_OG_IMAGE,
    bodyHtml,
    lastModified,
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        legalEntityNode(),
        organizationNode(),
        websiteNode(),
        breadcrumbList([
          { label: "Home", href: `${BASE}/` },
          { label: "Blog", href: `${BASE}/blog` },
        ]),
        pageNode,
      ],
    },
  };
}

/** First 10 chars of an ISO date for Dataset.temporalCoverage intervals. */
function toDatasetIsoDay(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === "string" && v.trim()) return v.trim().slice(0, 10);
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  return null;
}

/**
 * Writer/sync-persisted `reviews.dataset` JSON can drift from `review_stats`
 * after re-syncs. Reconcile Dataset name, description, and temporalCoverage at
 * SSR time so JSON-LD matches live sidebar / full_article stats.
 */
function datasetJsonAlignedWithReviewStats(
  dataset: unknown,
  params: {
    platformName: string;
    adCreatives: number | null | undefined;
    countriesTargeted: number | null | undefined;
    daysActive: number | null | undefined;
    firstDetected: string | null | undefined;
    lastActive: string | null | undefined;
  },
): unknown {
  if (!dataset || typeof dataset !== "object") return dataset;
  const d = { ...(dataset as Record<string, unknown>) };
  const name = params.platformName.trim() || "this platform";
  d.name = `CryptoKiller ${name} Scam Intelligence Dataset`;
  const ads = Number(params.adCreatives ?? 0) || 0;
  const countries = Number(params.countriesTargeted ?? 0) || 0;
  const days = Number(params.daysActive ?? 0) || 0;
  if (ads > 0 || countries > 0 || days > 0) {
    d.description =
      `CryptoKiller surveillance dataset for ${name}: ${ads} ad creatives across ${countries} countries over ${days} days.`;
  }
  const start = toDatasetIsoDay(params.firstDetected);
  const end = toDatasetIsoDay(params.lastActive);
  if (start && end) {
    d.temporalCoverage = `${start}/${end}`;
  } else if (start) {
    d.temporalCoverage = start;
  }
  return d;
}

// Locale allowlist for translation rendering. Must stay in lockstep with
// the sync handler (api-server/src/routes/sync.ts), the API endpoint
// (api-server/src/routes/reviews.ts), and the SPA router (src/App.tsx +
// src/pages/ReviewPage.tsx). Values are BCP-47 canonical case — the URL
// matcher below lowercases the segment and normalises pt-br → pt-BR.
const TRANSLATION_LOCALE_CANONICAL: Record<string, string> = {
  it: "it",
  es: "es",
  de: "de",
  fr: "fr",
  "pt-br": "pt-BR",
};

// BCP-47 (DB canonical case, the value stored in review_translations.locale)
// → URL segment (always lowercase). Inverse of TRANSLATION_LOCALE_CANONICAL.
const TRANSLATION_LOCALE_URL_SEGMENT: Record<string, string> = {
  it: "it",
  es: "es",
  de: "de",
  fr: "fr",
  "pt-BR": "pt-br",
};

// BCP-47 → `<html lang>` long form. Per Phase 5 cheat sheet: the URL/hreflang
// value is bare (`it`, `es`, `de`, `fr`) but `<html lang>` carries the
// regional variant (`it-IT`, `es-ES`, `de-DE`, `fr-FR`). pt-BR is the same
// in both contexts because it's already a regional form.
const TRANSLATION_LOCALE_HTML_LANG: Record<string, string> = {
  it: "it-IT",
  es: "es-ES",
  de: "de-DE",
  fr: "fr-FR",
  "pt-BR": "pt-BR",
};

// BCP-47 → hreflang attribute value. Per the brief's cheat sheet:
// `en` (NOT en-US) for the master, bare `it`/`es`/`de`/`fr` for European
// locales, canonical `pt-BR` for Brazilian Portuguese. Google rejects
// `es-419` and treats `en-US` as a US-only target when we don't want that.
// TRANSLATION_LOCALE_HREFLANG, LOCALE_LANGUAGE_LABEL_EN,
// TRANSLATION_METHOD_LABEL — see @workspace/i18n (imported at top).

// Build the full set of hreflang alternates for a review (master + every
// published translation + x-default → master). Identical set is emitted
// on the EN master AND every locale page — bidirectional reciprocity is
// required or Google silently ignores the whole hreflang cluster.
function buildReviewAlternates(args: {
  masterSlug: string;
  siblings: Array<{ locale: string; slug: string }>;
}): Array<{ hreflang: string; href: string }> {
  const masterUrl = `${BASE}/review/${args.masterSlug}`;
  const out: Array<{ hreflang: string; href: string }> = [
    { hreflang: "en", href: masterUrl },
  ];
  for (const t of args.siblings) {
    const seg = TRANSLATION_LOCALE_URL_SEGMENT[t.locale];
    const hl = TRANSLATION_LOCALE_HREFLANG[t.locale];
    if (!seg || !hl) continue;
    out.push({ hreflang: hl, href: `${BASE}/${seg}/review/${t.slug}` });
  }
  out.push({ hreflang: "x-default", href: masterUrl });
  return out;
}

async function renderReview(
  slug: string,
  opts?: { locale?: string },
): Promise<RenderResult> {
  // When `opts.locale` is set, `slug` is the **per-locale** translation
  // slug (e.g. `quantum-ai-it`), NOT the master slug. We resolve the
  // translation row first by (locale, per-locale slug); that gives us
  // the master `review_id` which we then use to load the structural row
  // below. Looking up the master by the URL slug here would be wrong on
  // two axes:
  //   (a) The per-locale slug usually doesn't exist as a master slug,
  //       so the master fetch would 404 even though the translation
  //       exists.
  //   (b) If it accidentally did exist as a master slug (slug collision
  //       across the two tables), we'd render the wrong review with
  //       translated overlay on top — silent content corruption.
  // The translation row is also captured here so the overlay block
  // further down doesn't need to re-fetch it.
  let translationRow:
    | typeof reviewTranslationsTable.$inferSelect
    | null = null;
  let masterSlug = slug;
  if (opts?.locale) {
    const [tx] = await db
      .select()
      .from(reviewTranslationsTable)
      .where(
        and(
          eq(reviewTranslationsTable.locale, opts.locale),
          eq(reviewTranslationsTable.slug, slug),
          eq(reviewTranslationsTable.status, "published"),
        ),
      )
      .limit(1);
    if (!tx) {
      const urlLocale = opts.locale.toLowerCase();
      return renderNotFound(`/${urlLocale}/review/${slug}`);
    }
    translationRow = tx;
    const [masterRef] = await db
      .select({ slug: reviewsTable.slug })
      .from(reviewsTable)
      .where(eq(reviewsTable.id, tx.reviewId))
      .limit(1);
    if (!masterRef) {
      // Orphan translation — master deleted between syncs. Should be
      // impossible under normal sync (translations are wiped when the
      // master is re-synced) but defend against it.
      const urlLocale = opts.locale.toLowerCase();
      return renderNotFound(`/${urlLocale}/review/${slug}`);
    }
    masterSlug = masterRef.slug;
  }

  // `row` and the child-table arrays are reassigned below to substituted
  // copies after stat-token replacement; declared `let` for that reason.
  // eslint-disable-next-line prefer-const
  let [row] = await db
    .select({
      id: reviewsTable.id,
      slug: reviewsTable.slug,
      status: reviewsTable.status,
      threatScore: reviewsTable.threatScore,
      verdict: reviewsTable.verdict,
      summary: reviewsTable.summary,
      heroDescription: reviewsTable.heroDescription,
      warningCallout: reviewsTable.warningCallout,
      methodologyText: reviewsTable.methodologyText,
      disclaimerText: reviewsTable.disclaimerText,
      metaDescription: reviewsTable.metaDescription,
      wordCount: reviewsTable.wordCount,
      readingMinutes: reviewsTable.readingMinutes,
      author: reviewsTable.author,
      investigationDate: reviewsTable.investigationDate,
      updatedAt: reviewsTable.updatedAt,
      // Rich-content columns (migration 0002). Select them alongside the
      // existing scalar review fields so the SSR can render hero image,
      // inline images, sources, protection steps, "not for you", and
      // expertise-depth sections without extra round-trips.
      heroImageUrl: reviewsTable.heroImageUrl,
      heroImageAlt: reviewsTable.heroImageAlt,
      heroImageCredit: reviewsTable.heroImageCredit,
      headline: reviewsTable.headline,
      contentImages: reviewsTable.contentImages,
      visualMeta: reviewsTable.visualMeta,
      protectionSteps: reviewsTable.protectionSteps,
      sources: reviewsTable.sources,
      notForYou: reviewsTable.notForYou,
      expertiseDepth: reviewsTable.expertiseDepth,
      fullArticle: reviewsTable.fullArticle,
      // Tier metadata (migration 0003). Drives the <title>, <h1>, schema
      // itemReviewed/reviewRating polarity, and the severity chip.
      threatTier: reviewsTable.threatTier,
      threatLabel: reviewsTable.threatLabel,
      threatBadge: reviewsTable.threatBadge,
      frameAsScam: reviewsTable.frameAsScam,
      // Schema enrichment (migration 0003). Feeds the ClaimReview, HowTo,
      // ItemList, Dataset, Quotation, and Speakable nodes via the builders
      // in lib/blogSchemaEnrichment.ts — same surface as renderBlogPost
      // already uses for blog posts.
      authorPersonaId: reviewsTable.authorPersonaId,
      alternativeHeadline: reviewsTable.alternativeHeadline,
      targetKeyword: reviewsTable.targetKeyword,
      aboutSlugs: reviewsTable.aboutSlugs,
      mentionSlugs: reviewsTable.mentionSlugs,
      speakableSelectors: reviewsTable.speakableSelectors,
      citations: reviewsTable.citations,
      dataset: reviewsTable.dataset,
      itemReviewed: reviewsTable.itemReviewed,
      itemList: reviewsTable.itemList,
      howTo: reviewsTable.howTo,
      quotes: reviewsTable.quotes,
      claims: reviewsTable.claims,
      adEvidence: reviewsTable.adEvidence,
      // ai_disclosure (migration 0009, 2026-07-05 Vercel pipeline audit handoff).
      aiDisclosure: reviewsTable.aiDisclosure,
      platformName: platformsTable.name,
      adCreatives: reviewStatsTable.adCreatives,
      countriesTargeted: reviewStatsTable.countriesTargeted,
      daysActive: reviewStatsTable.daysActive,
      celebritiesAbused: reviewStatsTable.celebritiesAbused,
      weeklyVelocity: reviewStatsTable.weeklyVelocity,
      firstDetected: reviewStatsTable.firstDetected,
      lastActive: reviewStatsTable.lastActive,
      celebrityNames: reviewStatsTable.celebrityNames,
    })
    .from(reviewsTable)
    .innerJoin(platformsTable, eq(reviewsTable.platformId, platformsTable.id))
    .leftJoin(reviewStatsTable, eq(reviewStatsTable.reviewId, reviewsTable.id))
    .where(eq(reviewsTable.slug, masterSlug))
    .limit(1);

  if (!row || row.status !== "published") {
    // 404 URL string differs per dispatch so logs stay accurate.
    const urlLocale = opts?.locale?.toLowerCase();
    const notFoundPath = urlLocale ? `/${urlLocale}/review/${slug}` : `/review/${slug}`;
    return renderNotFound(notFoundPath);
  }

  // ── Fetch all narrative child tables in parallel. Each is an ordered
  //    list keyed by review_id. Prior to this change none of these were
  //    rendered into the server HTML, so Google saw ~10% of the actual
  //    investigation content.
  // eslint-disable-next-line prefer-const
  let [redFlags, faqItems, keyFindings, funnelStages, recentAds, relatedReviews] = await Promise.all([
    db
      .select({
        emoji: redFlagsTable.emoji,
        title: redFlagsTable.title,
        description: redFlagsTable.description,
      })
      .from(redFlagsTable)
      .where(eq(redFlagsTable.reviewId, row.id))
      .orderBy(asc(redFlagsTable.orderIndex)),
    db
      .select({
        question: faqItemsTable.question,
        answer: faqItemsTable.answer,
      })
      .from(faqItemsTable)
      .where(eq(faqItemsTable.reviewId, row.id))
      .orderBy(asc(faqItemsTable.orderIndex)),
    db
      .select({ content: keyFindingsTable.content })
      .from(keyFindingsTable)
      .where(eq(keyFindingsTable.reviewId, row.id))
      .orderBy(asc(keyFindingsTable.orderIndex)),
    db
      .select({
        stageNumber: funnelStagesTable.stageNumber,
        title: funnelStagesTable.title,
        description: funnelStagesTable.description,
        statValue: funnelStagesTable.statValue,
        statLabel: funnelStagesTable.statLabel,
        bullets: funnelStagesTable.bullets,
      })
      .from(funnelStagesTable)
      .where(eq(funnelStagesTable.reviewId, row.id))
      .orderBy(asc(funnelStagesTable.stageNumber)),
    // recentAds — live-derived from Supabase by brand name match. Up to 4
    // CryptoKiller ad creatives in the trailing 7d (all-time fallback if empty).
    // Rendered SSR so the evidence text (named celebrities, ad copy in
    // original language, landing URL) is in the HTML Google and AI
    // Overviews crawl. Empty array → section omitted.
    getRecentAdsForBrand(row.platformName),
    // Keep the first-byte related-review graph in lockstep with
    // GET /reviews/:slug/related: published peers, highest threat first,
    // deterministic date/slug tie-breakers, and the shared six-link cap.
    db
      .select({
        slug: reviewsTable.slug,
        platformName: platformsTable.name,
        threatScore: reviewsTable.threatScore,
        verdict: reviewsTable.verdict,
        ...LIST_ROW_STATS_COLUMNS,
      })
      .from(reviewsTable)
      .innerJoin(platformsTable, eq(reviewsTable.platformId, platformsTable.id))
      .leftJoin(reviewStatsTable, eq(reviewStatsTable.reviewId, reviewsTable.id))
      .where(
        and(
          eq(reviewsTable.status, "published"),
          ne(reviewsTable.id, row.id),
        ),
      )
      .orderBy(
        desc(reviewsTable.threatScore),
        asc(reviewsTable.investigationDate),
        asc(reviewsTable.slug),
      )
      .limit(RELATED_INVESTIGATIONS_LIMIT),
  ]);

  // ── Defensive funnel_stages dedup ─────────────────────────────────────
  // The sync route DELETE-then-INSERTs funnel_stages on every sync, so in
  // theory the table can never hold duplicate stage_number rows. In practice
  // the WhatsApp Bot review (2026-04-28) shipped with stage 4 rendered 3×:
  // either a previous sync wrote bad parseFunnelStages output and a later
  // sync failed mid-transaction, or upstream tooling wrote rows directly.
  // Whatever the history, the renderer should never emit a duplicate stage.
  // Collapse by stage_number, taking the FIRST row per stage (DB ORDER BY
  // makes that deterministic), and prefer rows with non-empty descriptions
  // when ties happen. This is a belt-and-braces guard — Vercel-side
  // parseFunnelStages also got robustness improvements in the same drop.
  const _funnelStagesByNumber = new Map<number, typeof funnelStages[number]>();
  for (const fs of funnelStages) {
    const n = Number(fs.stageNumber) || 0;
    if (n < 1) continue;
    const existing = _funnelStagesByNumber.get(n);
    if (!existing) {
      _funnelStagesByNumber.set(n, fs);
    } else {
      // Tie-break: prefer the row with non-empty description over an empty
      // one (handles legacy "header-only" duplicates where one row has
      // content and another is a stub).
      const existingHasDesc = String(existing.description || "").trim().length > 0;
      const fsHasDesc = String(fs.description || "").trim().length > 0;
      if (!existingHasDesc && fsHasDesc) _funnelStagesByNumber.set(n, fs);
    }
  }
  let dedupedFunnelStages = [..._funnelStagesByNumber.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, fs]) => fs);

  // ── Translation overlay ============================================
  // Apply translated text fields onto `row` + the child arrays. The
  // translation row itself was already fetched at the top of this
  // function (so we could resolve the master slug from review_id) — we
  // just use it here. Overlay runs BEFORE stat-token substitution so
  // `{{stat:KEY}}` tokens embedded in translated prose get substituted on
  // the same pass as English. Master structural fields (threatScore,
  // dates, hero image, stats, geo, persona, schema enrichment) are left
  // untouched — only user-visible text swaps.
  //
  // hreflang link tags, canonical URL, <html lang>, and JSON-LD
  // inLanguage/workTranslation/translationOfWork are NOT updated in this
  // phase — they remain pointed at the EN master. Phase 5 adds the SEO
  // localisation pass.
  if (translationRow) {
    row = {
      ...row,
      summary: translationRow.summary ?? row.summary,
      verdict: translationRow.verdict ?? row.verdict,
      // Translations don't carry a separate heroDescription column — the
      // translated `summary` doubles as the hero subtitle. Mirrors the
      // CSR mapping in src/pages/ReviewPage.tsx::buildTranslatedReview.
      heroDescription: translationRow.summary ?? row.heroDescription,
      metaDescription: translationRow.metaDescription ?? row.metaDescription,
      methodologyText: translationRow.methodology ?? row.methodologyText,
      disclaimerText: translationRow.disclaimer ?? row.disclaimerText,
      protectionSteps: translationRow.protectionSteps ?? row.protectionSteps,
      notForYou: translationRow.notForYou ?? row.notForYou,
      expertiseDepth: translationRow.expertiseDepth ?? row.expertiseDepth,
      fullArticle: translationRow.fullArticle ?? row.fullArticle,
      alternativeHeadline: translationRow.alternativeHeadline ?? row.alternativeHeadline,
    };

    // Translator-supplied JSON arrays override master structured rows
    // when populated. Items may use either {flag, detail} or
    // {title, description} keys — the OpenAPI contract allows both.
    if (Array.isArray(translationRow.redFlags) && translationRow.redFlags.length > 0) {
      redFlags = translationRow.redFlags.map((r) => {
        const item = r as Record<string, unknown>;
        return {
          emoji: typeof item.emoji === "string" ? item.emoji : "⚠️",
          title: typeof item.title === "string"
            ? item.title
            : (typeof item.flag === "string" ? item.flag : ""),
          description: typeof item.description === "string"
            ? item.description
            : (typeof item.detail === "string" ? item.detail : ""),
        };
      });
    }
    if (Array.isArray(translationRow.faq) && translationRow.faq.length > 0) {
      faqItems = translationRow.faq.map((f) => {
        const item = f as Record<string, unknown>;
        return {
          question: typeof item.question === "string" ? item.question : "",
          answer: typeof item.answer === "string" ? item.answer : "",
        };
      });
    }
    if (Array.isArray(translationRow.keyTakeaways) && translationRow.keyTakeaways.length > 0) {
      keyFindings = translationRow.keyTakeaways.map((s) => ({ content: String(s) }));
    }
  }

  // ── Stat-token substitution =========================================
  // Producer side (Vercel writer pipeline) is being migrated to emit
  // `{{stat:KEY}}` tokens in prose so live `review_stats` values can be
  // swapped in at render time, eliminating the schema-vs-body number
  // drift documented on the 2026-05-03 audit. Backwards compatible —
  // prose without tokens passes through unchanged. Helper contract:
  // ../src/lib/statTokens.ts.
  {
    // Use the recursive deep walker for the row itself — same helper that
    // ReviewPage.tsx uses (cryptokiller#21). The previous hand-walk missed
    // `row.fullArticle` (the long-form HTML body); verified empirically on
    // /review/equiloompro 2026-05-03: structured fields substituted cleanly
    // (summary, redFlags, methodologyText) but ~40 {{stat:KEY}} tokens
    // leaked through fullArticle. The deep walker was supposed to close
    // this for both render paths but only the CSR path got migrated;
    // this closes the SSR parallel.
    //
    // Any new prose-bearing field added to the row in the future gets
    // walked automatically — no further helper update required.
    row = substituteStatTokensInReview(row);

    // Strip markdown link syntax `[text](url)` from prose. The Vercel
    // writer emits markdown links by default (Claude's natural format) but
    // the renderer doesn't convert markdown to HTML — leaving raw bracket-
    // paren syntax visible on the page. See lib/markdownLinks.ts for the
    // YMYL-safety rationale (we drop the URL rather than emit clickable
    // <a> tags around scam URLs being cited as evidence).
    row = stripMarkdownLinksDeep(row);

    // Child tables (redFlags, faqItems, etc.) come from separate Drizzle
    // queries — they don't carry the stats fields, so they can't be passed
    // to substituteStatTokensInReview directly. Hand-roll the equivalent
    // walk using the row's stats, applied via substituteStatTokens to each
    // string field.
    const tokenStats: ReviewStats = {
      adCreatives: row.adCreatives ?? null,
      countriesTargeted: row.countriesTargeted ?? null,
      daysActive: row.daysActive ?? null,
      celebritiesAbused: row.celebritiesAbused ?? null,
      weeklyVelocity: row.weeklyVelocity ?? null,
      firstDetected: row.firstDetected ? String(row.firstDetected) : null,
      lastActive: row.lastActive ? String(row.lastActive) : null,
    };
    // Compose stat-token substitution with markdown-link stripping for
    // every string field — same pattern as the row-level pass above, just
    // applied per child-table-array because the helpers are deep-walkers
    // designed for whole-object inputs and these arrays carry their own
    // shape (no stats columns).
    const sub = (s: string | null | undefined) =>
      stripMarkdownLinks(substituteStatTokens(s, tokenStats));
    redFlags = redFlags.map((r) => ({
      ...r,
      title: sub(r.title),
      description: sub(r.description),
    }));
    faqItems = faqItems.map((f) => ({
      ...f,
      question: sub(f.question),
      answer: sub(f.answer),
    }));
    keyFindings = keyFindings.map((k) => ({
      ...k,
      content: sub(k.content),
    }));
    dedupedFunnelStages = dedupedFunnelStages.map((s) => ({
      ...s,
      title: sub(s.title),
      description: sub(s.description),
      statValue: sub(s.statValue),
      statLabel: sub(s.statLabel),
      bullets: Array.isArray(s.bullets) ? s.bullets.map((b) => sub(b)) : s.bullets,
    }));
  }

  const platformName = row.platformName || slug;

  // Resolve tier from stored metadata (preferred) or compute from score.
  // This is what fixes the Affitto Casa "Threat Score 0/100" + "CONFIRMED
  // SCAM" bugs — the row now carries tier info from Vercel sync-shape, and
  // even when it doesn't we compute a score-based tier locally rather than
  // defaulting to confirmed/scam/0.
  const tier = resolveReviewTier({
    threatScore: row.threatScore,
    threatTier: row.threatTier,
    threatLabel: row.threatLabel,
    threatBadge: row.threatBadge,
    frameAsScam: row.frameAsScam,
  });
  const headlineLabel = reviewHeadlineLabel(tier);

  // Resolve the persona once so it can drive both the visible byline (IIFE
  // at line ~1249 below) and the SSR <meta name="author"> tag (RenderResult
  // `author` field at the function's return). Same resolution rule as the
  // CSR side in src/pages/ReviewPage.tsx (line ~563): persona id → registry
  // entry, fall back to undefined when the id is missing or unknown.
  const reviewPersona = row.authorPersonaId ? WRITER_PERSONAS[row.authorPersonaId] : undefined;
  const reviewEditorialReviewer = editorialReviewerFor(reviewPersona);

  // <title> — tier-aware. Only include the score when it's non-zero;
  // shipping "Threat Score 0/100" on a review that lost its score during
  // sync is worse than omitting it. Score > 0 is the floor; below that
  // the writer's alternative_headline (if present) takes the slot.
  //
  // 2026-04-28: smart truncation. Pre-fix used `truncate(text, 55)` which
  // appends an ellipsis at exactly char 55 — even mid-word ("...Tra…").
  // The WhatsApp Bot review shipped with `WhatsApp Bot Under Investigation:
  // 232 Ad Creatives Tra… | CryptoKiller` because the alternative_headline
  // was 84 chars and got chopped at "Tracked". Replaced with word-boundary
  // truncation (port of pickTitleBase from renderBlogPost): if both the
  // base + " | CryptoKiller" suffix fit ≤70 chars, append the suffix;
  // otherwise drop the suffix and let the base run alone. Truncation
  // (when needed) snaps to last whitespace before char 55.
  const scoreSuffix = row.threatScore && row.threatScore > 0 ? ` — Threat Score ${row.threatScore}/100` : "";
  const REVIEW_BRAND_SUFFIX = " | CryptoKiller";
  function pickReviewTitleBase(): string {
    const altHeadline = String(row.alternativeHeadline || "").trim();
    if (altHeadline) {
      // Try the full alternative headline first — it's the writer's
      // prose-edited 1-line summary and almost always fits within 55-70 chars.
      if (altHeadline.length <= 55) return altHeadline;
      // Too long — truncate at last word boundary before char 55. Strip
      // any trailing connector punctuation (commas, em-dashes) so the title
      // doesn't end mid-clause. NEVER append an ellipsis on a SEO title;
      // ellipsis tells Google the text was machine-cut and looks broken.
      const candidate = altHeadline.slice(0, 55);
      const lastSpace = candidate.lastIndexOf(" ");
      const cut = lastSpace > 30 ? candidate.slice(0, lastSpace) : candidate;
      // Avoid SEO titles ending with dangling connectors ("... and", "... of").
      return cut
        .replace(/[\s—\-:,]+$/, "")
        .replace(/\b(and|or|of|to|for|the|a|an)\s*$/i, "")
        .trim();
    }
    // No alternative headline available — fall back to the canonical
    // "PlatformName Investigation — Threat Score N/100" form which is
    // already short and adds no risk of mid-word truncation.
    return `${platformName} ${headlineLabel}${scoreSuffix}`;
  }
  const reviewTitleBase = pickReviewTitleBase();
  const title = reviewTitleBase.length + REVIEW_BRAND_SUFFIX.length <= 70
    ? `${reviewTitleBase}${REVIEW_BRAND_SUFFIX}`
    : reviewTitleBase;
  const description = truncate(
    row.metaDescription || row.heroDescription || row.summary || `${platformName} crypto scam investigation. Threat score ${row.threatScore}/100. Evidence, red flags, ad surveillance, and verdict from the CryptoKiller research team.`,
    160,
  );
  // ─── Phase 5: SEO localisation primitives ──────────────────────────
  // Load all published sibling translations for this master review (always,
  // not just when rendering a locale page). Needed for:
  //   • hreflang reciprocity — every page in the cluster (EN + each locale)
  //     emits the SAME alternate set.
  //   • workTranslation[] on the EN master's Review JSON-LD node.
  //   • notranslate meta on EN master when ≥1 translation exists.
  //
  // The translator_name comes along so the locale page's Review.translator
  // node has a real attribution. Status is filtered to 'published' here —
  // drafts MUST NOT leak into hreflang/sitemap/JSON-LD or Google will index
  // 404s and disable the cluster.
  const siblings = await db
    .select({
      locale: reviewTranslationsTable.locale,
      slug: reviewTranslationsTable.slug,
      translatorName: reviewTranslationsTable.translatorName,
      translationMethod: reviewTranslationsTable.translationMethod,
    })
    .from(reviewTranslationsTable)
    .where(
      and(
        eq(reviewTranslationsTable.reviewId, row.id),
        eq(reviewTranslationsTable.status, "published"),
      ),
    )
    .orderBy(asc(reviewTranslationsTable.locale));

  const isLocale = !!opts?.locale && !!translationRow;
  const inLanguage = isLocale
    ? (TRANSLATION_LOCALE_HREFLANG[opts!.locale!] ?? opts!.locale!)
    : "en";
  const htmlLang = isLocale
    ? (TRANSLATION_LOCALE_HTML_LANG[opts!.locale!] ?? opts!.locale!)
    : "en";
  // Self-canonical per page. NEVER point a translation at the EN master —
  // Google will then ignore the translation and dedupe it under the master.
  const canonical = isLocale
    ? `${BASE}/${TRANSLATION_LOCALE_URL_SEGMENT[opts!.locale!]}/review/${translationRow!.slug}`
    : `${BASE}/review/${slug}`;
  // Identical alternates set is emitted on EN master AND every locale page
  // (bidirectional reciprocity). Includes self.
  const alternates = buildReviewAlternates({
    masterSlug: row.slug,
    siblings,
  });
  // googlebot=notranslate on the EN master ONLY — and only when at least
  // one editorial translation exists. Without this, Google's Translated
  // Results feature serves a machine translation of the EN page that
  // competes with our manual one. Translation pages never get notranslate.
  const noTranslate = !isLocale && siblings.length > 0;

  // og:locale — Open Graph locale uses underscore format (`en_US`, `it_IT`).
  // The OG locale map converts from our internal BCP-47 locale keys → OG format.
  // `ogLocaleAlternates` lists the OTHER locales in the cluster so crawlers
  // can discover related translated pages via <meta property="og:locale:alternate">.
  const OG_LOCALE_MAP: Record<string, string> = {
    it: "it_IT",
    es: "es_ES",
    de: "de_DE",
    fr: "fr_FR",
    "pt-BR": "pt_BR",
  };
  const currentOgLocale = isLocale
    ? (OG_LOCALE_MAP[opts!.locale!] ?? opts!.locale!.replace("-", "_"))
    : "en_US";
  // Build alternates list — every locale in the cluster EXCEPT the current one.
  const siblingLocales = siblings.map((s) => s.locale);
  const ogLocaleAlternates: string[] = isLocale
    // Current page is a translated locale — include en_US + other siblings
    ? ["en_US", ...siblingLocales.filter((l) => l !== opts!.locale!).map((l) => OG_LOCALE_MAP[l] ?? l.replace("-", "_"))]
    // Current page is the EN master — list all translated locales
    : siblingLocales.map((l) => OG_LOCALE_MAP[l] ?? l.replace("-", "_"));

  const lastModified = row.updatedAt ? new Date(row.updatedAt).toUTCString() : undefined;
  const datePublished = row.investigationDate ? new Date(row.investigationDate).toISOString() : undefined;
  const dateModified = row.updatedAt ? new Date(row.updatedAt).toISOString() : undefined;

  const summaryText = clean(row.summary || row.heroDescription || row.verdict || "");
  const heroText = clean(row.heroDescription);
  const warningText = clean(row.warningCallout);
  const methodologyText = clean(row.methodologyText);
  const disclaimerText = clean(row.disclaimerText);
  // AI disclosure (2026-07-05 Vercel pipeline audit handoff). Plain text —
  // rendered as the "How this was created" box near the byline/methodology.
  const aiDisclosureText = clean(row.aiDisclosure ?? "");

  const stats: string[] = [];
  if (row.adCreatives) stats.push(`<li><strong>${row.adCreatives.toLocaleString()}</strong> tracked scam ad creatives</li>`);
  if (row.countriesTargeted) stats.push(`<li><strong>${row.countriesTargeted}</strong> countries targeted</li>`);
  if (row.daysActive) stats.push(`<li>Active for <strong>${row.daysActive}</strong> days</li>`);
  if (row.celebritiesAbused) stats.push(`<li><strong>${row.celebritiesAbused}</strong> celebrities impersonated</li>`);
  const weeklyAdCountHtml = `<section data-weekly-ad-count><h2>Weekly ad count</h2><p>${esc(weeklyCreativesSummary(row.weeklyVelocity ?? 0))}</p><p>${esc(platformName)}: ${esc(WEEKLY_CREATIVES_NOTE)}</p></section>`;

  // Render multi-paragraph fields by splitting on newlines
  const paragraphize = (txt: string): string =>
    txt
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${esc(p)}</p>`)
      .join("");

  // "How this was created" box (2026-07-05 Vercel pipeline audit handoff).
  // Rendered on both body paths near the byline/methodology area; omitted
  // entirely for rows that pre-date the disclosure column.
  const aiDisclosureHtml = aiDisclosureText
    ? `<section data-ai-disclosure><h2>How this was created</h2>${paragraphize(aiDisclosureText)}</section>`
    : "";

  // ── Build the new long-form sections ──

  const keyFindingsHtml = keyFindings.length
    ? `<section aria-labelledby="findings-heading"><h2 id="findings-heading">Key findings</h2><ul>${keyFindings
        .map((k) => `<li>${esc(clean(k.content))}</li>`)
        .join("")}</ul></section>`
    : "";

  const redFlagsHtml = redFlags.length
    ? `<section aria-labelledby="red-flags-heading"><h2 id="red-flags-heading">Red flags we identified</h2>${redFlags
        .map(
          (rf) =>
            `<article class="red-flag"><h3>${esc(rf.emoji || "🚩")} ${esc(rf.title)}</h3>${paragraphize(rf.description)}</article>`,
        )
        .join("")}</section>`
    : "";

  const funnelStagesHtml = dedupedFunnelStages.length
    ? `<section aria-labelledby="funnel-heading"><h2 id="funnel-heading">How the ${esc(platformName)} scam funnel works</h2>${dedupedFunnelStages
        .map((fs) => {
          const bullets =
            Array.isArray(fs.bullets) && fs.bullets.length
              ? `<ul>${fs.bullets.map((b) => `<li>${esc(String(b))}</li>`).join("")}</ul>`
              : "";
          const stat =
            fs.statValue || fs.statLabel
              ? `<p><strong>${esc(fs.statValue || "")}</strong>${fs.statValue && fs.statLabel ? " — " : ""}${esc(fs.statLabel || "")}</p>`
              : "";
          return `<article class="funnel-stage"><h3>Stage ${fs.stageNumber}: ${esc(fs.title)}</h3>${fs.description ? paragraphize(fs.description) : ""}${stat}${bullets}</article>`;
        })
        .join("")}</section>`
    : "";

  // ── Recent ads grid (SSR mirror of <RecentAdsGrid> in ReviewPage.tsx) ──
  // Consumes the new live-derived RecentAd shape from supabase-recent-ads.ts.
  // Section omitted entirely when no ads matched the brand.
  const geoFlagSsr = (geo: string | null): string => {
    if (!geo || geo.length !== 2) return "";
    const code = geo.toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return "";
    return String.fromCodePoint(0x1f1e6 + code.charCodeAt(0) - 65, 0x1f1e6 + code.charCodeAt(1) - 65);
  };
  const truncateSsr = (txt: string, n: number): string =>
    txt.length <= n ? txt : txt.slice(0, n).replace(/\s+\S*$/, "") + "…";
  // Same protocol allowlist as the CSR component (safeHttpUrl in ReviewPage.tsx).
  // Defends against a malicious upstream payload smuggling a javascript: URL into
  // any outbound CTA. Returns null when the href isn't safe http(s).
  const safeHttpUrlSsr = (raw: string | null): string | null => {
    if (!raw) return null;
    try {
      const u = new URL(raw);
      return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
    } catch {
      return null;
    }
  };

  const recentAdsHtml = recentAds.length
    ? (() => {
        const countryCount = new Set(recentAds.map((a) => a.geo).filter(Boolean)).size;
        const cards = recentAds
          .map((ad) => {
            const flag = geoFlagSsr(ad.geo);
            const fullText = (ad.adCopy ?? "").trim();
            const cardText = fullText ? truncateSsr(fullText, 120) : "";
            const parts: string[] = [];
            const meta: string[] = [];
            if (ad.geo) meta.push(`<span class="ra-geo"><span aria-hidden="true">${flag}</span> <strong>${esc(ad.geo)}</strong></span>`);
            meta.push(`<span class="ra-badge">${ad.isVideo ? "Video" : "Image"}</span>`);
            if (ad.language) meta.push(`<span class="ra-badge ra-lang">${esc(ad.language)}</span>`);
            meta.push(`<time datetime="${esc(ad.lastSeenAt)}" class="ra-date">${esc(lastRecordedUtc(ad.lastSeenAt))}</time>`);
            parts.push(`<div class="ra-meta">${meta.join("")}</div>`);
            parts.push(`<h3 class="ra-offer">${esc(truncateSsr(ad.offer, 60))}</h3>`);
            if (ad.celebrity) parts.push(`<div class="ra-celeb"><span aria-hidden="true">🎭 </span>${esc(ad.celebrity)}</div>`);
            if (cardText) parts.push(`<p class="ra-copy" title="${esc(fullText)}">&ldquo;${esc(cardText)}&rdquo;</p>`);
            // Landing domain is DISPLAY ONLY — never an href (CTA safety policy).
            if (ad.linkDomain) parts.push(`<div class="ra-domain"><span aria-hidden="true">🔗 </span>${esc(ad.linkDomain)}</div>`);
            const foot: string[] = [];
            if (ad.scrapeCount >= 5) foot.push(`<span class="ra-scrapes">Scraped ${ad.scrapeCount}×</span>`);
            // CTA safety policy: ctaUrl is the ONLY permitted href (Facebook
            // post permalink or Meta Ad Library search) — never a raw landing
            // URL. See supabase-recent-ads.ts, which derives it.
            const ctaHref = safeHttpUrlSsr(ad.ctaUrl);
            if (ctaHref) foot.push(`<a href="${esc(ctaHref)}" target="_blank" rel="${esc(ad.ctaRel || "nofollow noopener")}" class="ra-cta">${esc(ad.ctaLabel ?? "View Facebook post")} <span aria-hidden="true">→</span></a>`);
            if (foot.length) parts.push(`<div class="ra-foot">${foot.join("")}</div>`);
            return `<article class="recent-ad" data-ad-evidence-id="${esc(`#ad-evidence-${ad.id}`)}">${parts.join("")}</article>`;
          })
          .join("");
        const subtitle = capturedAdsSummary(recentAds.length, countryCount);
        return `<section aria-labelledby="recent-ads-heading" class="recent-ads"><header><h2 id="recent-ads-heading">${CAPTURED_ADS_TITLE}</h2><p class="ra-sub">${esc(subtitle)}</p></header><div class="recent-ads-grid">${cards}</div></section>`;
      })()
    : "";

  // ── Fraudulent-ad evidence (migration 0008) ──────────────────────────────
  // Structured evidence synced from the admin: creative screenshots grouped by
  // the country they targeted, with per-country "ads detected" counts. Mirrors
  // the CSR AdEvidenceSection in src/pages/ReviewPage.tsx. Inline styles keep
  // the no-JS/crawler view presentable; the `creative-images` class is the
  // stable hook used by render verification. Omitted entirely when no evidence
  // is synced or no image URL survives the http(s) allowlist.
  const adEvidenceHtml = (() => {
    const ev = row.adEvidence;
    if (!ev || !Array.isArray(ev.images) || ev.images.length === 0) return "";
    const valid = ev.images.filter((i) => i && typeof i.url === "string" && safeHttpUrlSsr(i.url));
    if (valid.length === 0) return "";
    const geoCounts: Record<string, number> =
      ev.geoCounts && typeof ev.geoCounts === "object" ? ev.geoCounts : {};
    // Group screenshots by target country, preserving first-seen order.
    const groups = new Map<string, { geo: string; celebrity: string; url: string }[]>();
    for (const img of valid) {
      const geo = (img.geo || "").toString().trim().toUpperCase() || "—";
      if (!groups.has(geo)) groups.set(geo, []);
      groups.get(geo)!.push({ geo, celebrity: (img.celebrity || "").toString(), url: img.url });
    }
    const sections = [...groups.entries()]
      .map(([geo, imgs]) => {
        const flag = geoFlagSsr(geo);
        const count = typeof geoCounts[geo] === "number" ? geoCounts[geo] : imgs.length;
        const cards = imgs
          .map((img) => {
            const safe = safeHttpUrlSsr(img.url);
            if (!safe) return "";
            const celeb = img.celebrity ? esc(img.celebrity) : "";
            const altParts = [`Fraudulent ${esc(platformName)} ad creative`];
            if (img.celebrity) altParts.push(`impersonating ${esc(img.celebrity)}`);
            if (geo !== "—") altParts.push(`targeting ${esc(geo)}`);
            return (
              `<figure class="creative-image" style="margin:0">` +
              `<img src="${esc(safe)}" alt="${altParts.join(" ")}" loading="lazy" decoding="async" style="width:100%;height:auto;display:block;border-radius:8px;border:1px solid #1e293b">` +
              (celeb
                ? `<figcaption style="font-size:12px;color:#94a3b8;margin-top:6px"><span aria-hidden="true">🎭 </span>${celeb}</figcaption>`
                : "") +
              `</figure>`
            );
          })
          .join("");
        const heading = `${flag ? `<span aria-hidden="true">${flag}</span> ` : ""}${esc(geo)} — ${count.toLocaleString()} ${count === 1 ? "ad" : "ads"} detected`;
        return (
          `<div class="ad-evidence-geo" style="margin-bottom:20px">` +
          `<h3 class="ad-evidence-geo-title" style="font-size:16px;margin:0 0 10px">${heading}</h3>` +
          `<div class="creative-images" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px">${cards}</div>` +
          `</div>`
        );
      })
      .join("");
    return `<section aria-labelledby="ad-evidence-heading" class="ad-evidence"><h2 id="ad-evidence-heading">Evidence: Fraudulent Ad Creatives by Country</h2>${sections}</section>`;
  })();

  const celebrityNames = Array.isArray(row.celebrityNames) ? row.celebrityNames.filter(Boolean) : [];
  const celebritiesHtml = celebrityNames.length
    ? `<section aria-labelledby="celebs-heading"><h2 id="celebs-heading">Celebrities impersonated</h2><p>The ${esc(platformName)} campaign fabricates endorsements from ${celebrityNames.length} public figures, including:</p><ul>${celebrityNames
        .slice(0, 30)
        .map((n) => `<li>${esc(String(n))}</li>`)
        .join("")}</ul></section>`
    : "";

  const faqHtml = faqItems.length
    ? `<section aria-labelledby="faq-heading"><h2 id="faq-heading">Frequently asked questions</h2>${faqItems
        .map(
          (f) =>
            `<div class="faq-item"><h3>${esc(f.question)}</h3>${paragraphize(f.answer)}</div>`,
        )
        .join("")}</section>`
    : "";

  // ── Rich content sections (migration 0002 columns) ──
  // All are optional — emit empty string if the column is null/empty so the
  // HTML stays clean for legacy reviews that haven't been re-synced yet.

  const heroImageHtml = row.heroImageUrl
    ? `<figure class="review-hero"><img src="${esc(row.heroImageUrl)}" alt="${esc(row.heroImageAlt || platformName + ' scam investigation')}" loading="eager" fetchpriority="high" width="1200" height="630" />${row.heroImageCredit ? `<figcaption class="review-hero-credit" style="font-size:12px;font-style:italic;color:#64748b;margin-top:6px">Credit: ${esc(row.heroImageCredit)}</figcaption>` : ""}</figure>`
    : "";

  const contentImages = Array.isArray(row.contentImages) ? row.contentImages : [];
  const renderedContentImages = new Set<string>();
  const contentImageByPlacement = (placement: string): string => {
    const found = contentImages.find((c) => c && c.placement === placement && c.url);
    if (!found || renderedContentImages.has(found.url)) return "";
    renderedContentImages.add(found.url);
    const credit = found.credit
      ? `<figcaption>${esc(found.credit)}${found.creditUrl ? ` — <a href="${esc(found.creditUrl)}" rel="nofollow">source</a>` : ""}</figcaption>`
      : "";
    return `<figure class="review-content-image"><img src="${esc(found.url)}" alt="${esc(found.alt || `Screenshot from ${platformName} investigation`)}" loading="lazy" />${credit}</figure>`;
  };

  // visual_meta entries are chart/diagram/infographic metadata with a
  // `succeeded` flag. Only render items that succeeded (i.e. polish pipeline
  // resolved the placeholder into a real asset). Skip bare IMAGE entries —
  // those overlap with content_images and would double-render.
  const succeededVisuals = Array.isArray(row.visualMeta)
    ? row.visualMeta.filter((v) => v && v.succeeded && v.url && v.type && v.type !== "IMAGE")
    : [];
  const visualsHtml = succeededVisuals.length
    ? `<section aria-labelledby="visuals-heading"><h2 id="visuals-heading">Evidence visuals</h2>${succeededVisuals
        .map(
          (v) => `<figure class="review-visual review-visual-${v.type.toLowerCase()}"><img src="${esc(v.url!)}" alt="${esc(v.altText || v.description || `Evidence visual from ${platformName} investigation`)}" loading="lazy" />${v.description ? `<figcaption>${esc(v.description)}</figcaption>` : ""}</figure>`,
        )
        .join("")}</section>`
    : "";

  const protectionStepsText = clean(row.protectionSteps);
  const protectionStepsHtml = protectionStepsText
    ? `<section aria-labelledby="protection-heading"><h2 id="protection-heading">If you've been targeted by ${esc(platformName)}</h2>${paragraphize(protectionStepsText)}</section>`
    : "";

  const notForYouText = clean(row.notForYou);
  const notForYouHtml = notForYouText
    ? `<aside class="review-not-for-you" aria-labelledby="not-for-you-heading"><h2 id="not-for-you-heading">When this review may not apply</h2>${paragraphize(notForYouText)}</aside>`
    : "";

  const expertiseDepthText = clean(row.expertiseDepth);
  const expertiseDepthHtml = expertiseDepthText
    ? `<section aria-labelledby="expertise-heading"><h2 id="expertise-heading">Why trust this investigation</h2>${paragraphize(expertiseDepthText)}</section>`
    : "";

  const sources = Array.isArray(row.sources) ? row.sources : [];
  const sourcesHtml = sources.length
    ? `<section aria-labelledby="sources-heading"><h2 id="sources-heading">Sources &amp; references</h2><ol class="review-sources">${sources
        .map((s) => {
          if (!s || !s.url) return "";
          const typeBadge = s.type ? ` <span class="source-type">[${esc(s.type)}]</span>` : "";
          const meta = [s.publisher, s.date, s.accessed_date && `accessed ${s.accessed_date}`]
            .filter(Boolean)
            .map((m) => esc(String(m)))
            .join(" · ");
          return `<li><a href="${esc(s.url)}" rel="nofollow noopener" target="_blank">${esc(s.title || s.url)}</a>${typeBadge}${meta ? ` <small>${meta}</small>` : ""}</li>`;
        })
        .filter(Boolean)
        .join("")}</ol></section>`
    : "";

  // ── full_article rendering (Task 7E) ──
  // Writer-emitted full_article is a self-contained HTML article page with its
  // own breadcrumb, hero/H1, content sections, and disclaimer. When populated,
  // we render IT as the article body and skip the structured-template body
  // composition below — otherwise the page would have two H1s, two breadcrumbs,
  // two disclaimers, etc.
  //
  // We still keep the structured fields available for JSON-LD generation
  // (FAQPage, ItemList, Dataset, etc.) — only the visual HTML composition
  // changes. The schema graph is unchanged.
  //
  // Sanitisation + speakable-selector preparation. Strips <script> tags
  // (esp. embedded JSON-LD that would duplicate our SSR jsonLd) AND
  // wraps the canonical heading sections so the Speakable cssSelector
  // targets (.review-summary, .key-takeaways) point to real DOM nodes.
  //
  // Pre-2026-04-28 the Speakable schema declared selectors that NEVER
  // matched anything in the rendered body — the writer emits headings
  // like `<h2>Investigation Summary</h2>` and `<h3>Key Takeaways</h3>`
  // with no classes, so voice-assistant excerpts were silently empty.
  // The fix runs a small post-process that:
  //
  //   - Locates the H2 "Investigation Summary" heading and wraps it
  //     plus the following <p> in a `<section class="review-summary">`
  //     so the .review-summary selector becomes valid.
  //   - Locates the H3 "Key Takeaways" heading (writer wraps it in
  //     <strong> with an emoji) and wraps it plus the following <ul>
  //     in `<section class="key-takeaways">`.
  //
  // Wrappers are non-invasive — they don't change visible layout, only
  // add a class around content that already existed. If the heading
  // text drifts (e.g. a future writer revision uses "Summary" instead),
  // the regex misses and the selector goes back to no-op rather than
  // breaking the page.
  //
  // 2026-04-28 (also): the writer's full_article emits TWO blocks
  // labelled "Important Disclaimer" — a mid-article <blockquote>
  // carrying not_for_you content and an end-of-article block carrying
  // the actual disclaimer. Rename the blockquote's label to "When this
  // review may not apply" — its actual semantic — leaving the closing
  // disclaimer block intact.
  const importantDisclaimerInBlockquoteRe =
    /(<blockquote\b[^>]*>)([\s\S]*?)(<\/blockquote>)/gi;
  function relabelDisclaimerInsideBlockquote(html: string): string {
    return html.replace(importantDisclaimerInBlockquoteRe, (_match, open, content, close) => {
      const renamed = String(content).replace(
        /<strong>\s*Important\s+Disclaimer:?\s*<\/strong>/gi,
        "<strong>When this review may not apply:</strong>",
      );
      return `${open}${renamed}${close}`;
    });
  }
  function wrapSpeakableTargets(html: string): string {
    let out = html;
    // Investigation Summary — match <h2> with optional emoji + optional
    // inline tags/wrappers. Capture the heading + following <p> as group.
    // NOTE: do not use [^<]* between tags — writer templates often emit
    // `<h2><span>📄</span>Investigation Summary</h2>`, which the older
    // regex missed entirely, leaving `.review-summary` orphaned.
    out = out.replace(
      /(<h2[^>]*>[\s\S]*?Investigation\s+Summary[\s\S]*?<\/h2>\s*<p[\s\S]*?<\/p>)/i,
      '<section class="review-summary">$1</section>',
    );
    // Key Takeaways — H3 in this writer's templates. Capture heading +
    // following <ul>.
    out = out.replace(
      /(<h3[^>]*>[\s\S]*?Key\s+Takeaways[\s\S]*?<\/h3>\s*<ul[\s\S]*?<\/ul>)/i,
      '<section class="key-takeaways">$1</section>',
    );
    return out;
  }

  // Some writer full_article payloads occasionally duplicate a funnel stage
  // card (observed: Stage 4 repeated verbatim). The DB-side stage dedupe only
  // protects the legacy structured-template path, so apply a lightweight
  // full-article pass here as well.
  function dedupeDuplicateStageCardsInFullArticle(html: string): string {
    const HOW_WORKS_MARKER = "<!-- HOW THIS SCAM WORKS";
    const RED_FLAGS_MARKER = "<!-- RED FLAGS";
    const cardOpener =
      '<div style="position:relative;display:flex;gap:0;border-radius:16px;background:rgba(136,19,55,0.3);border:1px solid rgba(190,18,60,0.5);overflow:hidden">';

    const start = html.indexOf(HOW_WORKS_MARKER);
    if (start === -1) return html;
    const end = html.indexOf(RED_FLAGS_MARKER, start);
    if (end === -1) return html;

    const before = html.slice(0, start);
    const section = html.slice(start, end);
    const after = html.slice(end);

    if (!section.includes(cardOpener)) return html;

    const chunks = section.split(cardOpener);
    const prefix = chunks[0];
    const seen = new Set<string>();
    const kept: string[] = [prefix];

    for (let i = 1; i < chunks.length; i++) {
      const cardChunk = chunks[i];
      const stageMatch = cardChunk.match(/<span[^>]*>\s*Stage\s+([1-4])\s*<\/span>/i);
      if (!stageMatch) {
        kept.push(cardOpener + cardChunk);
        continue;
      }
      const stageKey = `stage-${stageMatch[1]}`;
      if (seen.has(stageKey)) continue;
      seen.add(stageKey);
      kept.push(cardOpener + cardChunk);
    }

    return before + kept.join("") + after;
  }
  const fullArticleBodyHtml =
    row.fullArticle && row.fullArticle.trim().length > 0
      ? dedupeDuplicateStageCardsInFullArticle(
          wrapSpeakableTargets(
            relabelDisclaimerInsideBlockquote(
              sanitizeRichHtml(row.fullArticle),
            ),
          ),
        )
      : "";

  // ── Phase 7/8 — translation disclosure + stale banner (SSR) ──
  // Mirrors the React block in src/pages/ReviewPage.tsx. Renders ONLY
  // when serving a locale URL (translationRow set). Disclosure HTML is
  // injected before <article> in the full-article path AND before <h1>
  // in the legacy structured path so both branches satisfy E-E-A-T
  // transparency for YMYL. Stale = source_review_updated_at lags
  // row.updatedAt by >1h (server-of-truth — same threshold as the API).
  // Locale label, method label, date formatter, and stale threshold all
  // imported at top of file from @workspace/i18n — single source of
  // truth shared with CSR and API.
  let translationDisclosureHtml = "";
  if (translationRow) {
    const locale = translationRow.locale;
    const bcp47 = TRANSLATION_LOCALE_HREFLANG[locale] ?? locale;
    const sourceMs = translationRow.sourceReviewUpdatedAt?.getTime() ?? null;
    const isStale =
      sourceMs !== null && sourceMs < row.updatedAt.getTime() - STALE_TRANSLATION_THRESHOLD_MS;
    const languageLabel = LOCALE_LANGUAGE_LABEL_EN[locale] ?? locale;
    const translatorName = translationRow.translatorName ?? "";
    const methodKey = translationRow.translationMethod ?? "";
    const methodLabel = methodKey ? (TRANSLATION_METHOD_LABEL[methodKey] ?? "") : "";
    const sourceFormatted = formatLocaleDate(translationRow.sourceReviewUpdatedAt, bcp47);
    const reviewedFormatted = formatLocaleDate(
      translationRow.reviewedAt ?? translationRow.publishedAt ?? null,
      bcp47,
    );
    const masterUpdatedFormatted =
      formatLocaleDate(row.updatedAt, bcp47) || "recently";

    const staleBanner = isStale
      ? `<div role="status" data-translation-stale style="border:1px solid rgba(217,119,6,0.4);background:rgba(120,53,15,0.2);color:#fef3c7;padding:0.75rem 1rem;border-radius:0.5rem;margin-bottom:0.75rem;font-size:0.875rem;line-height:1.5"><strong style="color:#fde68a;font-weight:600">Heads up:</strong> This article may be slightly out of date — the original English version was updated <strong style="color:#fde68a">${esc(masterUpdatedFormatted)}</strong>. A refreshed translation is in progress.</div>`
      : "";

    // Build the disclosure prose by concatenating optional clauses so
    // missing translator/method/dates collapse cleanly instead of
    // surfacing "translated into Italian by ." with awkward punctuation.
    const parts: string[] = ["This article was originally published in English"];
    if (sourceFormatted) parts.push(` on <strong>${esc(sourceFormatted)}</strong>`);
    parts.push(` and translated into <strong>${esc(languageLabel)}</strong>`);
    if (translatorName) parts.push(` by <strong>${esc(translatorName)}</strong>`);
    if (reviewedFormatted) parts.push(` on <strong>${esc(reviewedFormatted)}</strong>`);
    if (methodLabel) parts.push(`. Translation method: <strong>${esc(methodLabel)}</strong>`);
    parts.push(".");

    translationDisclosureHtml = `<aside data-translation-disclosure aria-label="Translation information" style="margin:0 0 1.5rem 0;padding:0">${staleBanner}<p style="border-left:2px solid #334155;padding:0 0 0 0.75rem;margin:0;color:#94a3b8;font-size:0.75rem;line-height:1.6"><em>${parts.join("")}</em></p></aside>`;
  }

  // ── Byline + trust metadata for the modern full-article path ──
  // The writer-emitted full_article HTML carries no CryptoKiller byline, so
  // this branch previously shipped no visible author attribution or author-
  // profile link in SSR — author identity was schema-only, invisible to non-JS
  // crawlers on YMYL review pages. Mirror the legacy branch byline (~line 1700)
  // and the client byline in src/pages/ReviewPage.tsx: resolved persona,
  // rel="author" link to /author/:slug, published + updated dates, read time,
  // and a crawlable link to the methodology page.
  const bylinePersona = row.authorPersonaId ? WRITER_PERSONAS[row.authorPersonaId] : undefined;
  const bylineAuthorHtml = bylinePersona
    ? `<a href="/author/${bylinePersona.slug}" rel="author">${esc(bylinePersona.name)}</a>, ${esc(bylinePersona.role)}`
    : esc(row.author || "CryptoKiller Research Team");
  const bylinePublished = datePublished ? new Date(datePublished).toISOString().split("T")[0] : "";
  const bylineUpdated = dateModified ? new Date(dateModified).toISOString().split("T")[0] : "";
  const showBylineUpdated = bylineUpdated !== "" && bylineUpdated !== bylinePublished;
  // Trust block mirrors the client review page's crawlable editorial/
  // methodology copy (src/pages/ReviewPage.tsx ~lines 1324-1337) so non-JS
  // crawlers see the same E-E-A-T signals on the modern full-article path.
  const reviewTrustHtml = reviewEditorialReviewer
    ? `<p>Editorial review by <a href="/author/${reviewEditorialReviewer.slug}">${esc(reviewEditorialReviewer.name)}</a>, ${esc(reviewEditorialReviewer.role)} · Methodology: <a href="/methodology">cryptokiller.org/methodology</a></p>`
    : `<p>Methodology: <a href="/methodology">cryptokiller.org/methodology</a></p>`;
  const fullArticleBylineHtml = `<p data-review-byline><strong>Investigation by:</strong> ${bylineAuthorHtml}${bylinePublished ? ` · Published ${bylinePublished}` : ""}${showBylineUpdated ? ` · Updated ${bylineUpdated}` : ""}${row.readingMinutes ? ` · ${row.readingMinutes}-minute read` : ""} · <a href="/methodology">How we score scams</a></p>
<div data-review-trust>${reviewTrustHtml}<p>All threat scores are based on verifiable ad evidence from Meta Ad Library and Google Ads Transparency. <a href="/methodology">How we investigate →</a></p></div>`;
  const relatedInvestigationsHtml = renderRelatedInvestigationsHtml(
    row.slug,
    relatedReviews.map((related) => ({
      slug: related.slug,
      platformName: related.platformName,
      threatScore: related.threatScore,
      verdict: substituteListRowText(related.verdict, related),
    })),
  );

  const bodyHtml = fullArticleBodyHtml
    ? // ── Modern path (post-Task 7D rows): writer-emitted full_article ──
      // Writer produces a complete article page with breadcrumb, hero, sections,
      // and disclaimer. We render it inside <article> with the site chrome and
      // append a small navigation footer for crawl-graph signal. No structured
      // sections are emitted here — they live in JSON-LD via the Task 7B graph.
      // Phase 7: translationDisclosureHtml renders before <article> on locale
      // pages so the disclosure sits above the writer-emitted H1 (we can't
      // inject after the H1 without parsing the writer's HTML).
      `${siteHeaderHtml()}<main>
${translationDisclosureHtml}<article id="article-body">
${fullArticleBylineHtml}
${aiDisclosureHtml}
${fullArticleBodyHtml}
</article>
${recentAdsHtml}
${weeklyAdCountHtml}
${adEvidenceHtml}
${relatedInvestigationsHtml}
${preferredSourceHtml()}
<nav aria-label="Investigation footer"><p><a href="/investigations">Back to all investigations</a> · <a href="/methodology">How we score scams</a> · <a href="/report">Report a related scam</a></p></nav>
</main>${siteFooterHtml()}`
    : // ── Legacy fallback path (pre-Task 7D rows): structured template ──
      // For older review rows that pre-date the full_article migration. Once
      // every published review has been republished after Task 7D, this branch
      // will go unused — but we keep it so legacy rows still render coherently
      // until they're regenerated.
      `${siteHeaderHtml()}<main>
<nav aria-label="Breadcrumb"><a href="/">Home</a> · <a href="/investigations">Investigations</a> · ${esc(platformName)}</nav>
<article>
<h1>${esc(row.headline || `${platformName} ${headlineLabel}${scoreSuffix}`)}</h1>
${translationDisclosureHtml}
${heroImageHtml}
<p><strong>Verdict:</strong> ${esc(row.verdict || `${platformName} ${tier.frameAsScam ? "shows evidence consistent with confirmed scam patterns." : "is currently under investigation pending further evidence."}`)}</p>
${warningText ? `<p role="alert"><strong>Warning:</strong> ${esc(warningText)}</p>` : ""}
${heroText && heroText !== summaryText ? `<p>${esc(heroText)}</p>` : ""}
${summaryText ? `<section class="review-summary"><h2>Investigation summary</h2>${paragraphize(summaryText)}</section>` : ""}
${stats.length ? `<section><h2>Investigation at a glance</h2><ul>${stats.join("")}</ul></section>` : ""}
${keyFindingsHtml}
${contentImageByPlacement("section-1")}
${redFlagsHtml}
${contentImageByPlacement("section-2")}
${funnelStagesHtml}
${recentAdsHtml}
${weeklyAdCountHtml}
${adEvidenceHtml}
${visualsHtml}
${celebritiesHtml}
${methodologyText ? `<section><h2>How we investigated ${esc(platformName)}</h2>${paragraphize(methodologyText)}</section>` : ""}
${aiDisclosureHtml}
${expertiseDepthHtml}
${protectionStepsHtml}
${faqHtml}
${sourcesHtml}
${notForYouHtml}
${disclaimerText ? `<section><h2>Editorial notes &amp; disclaimer</h2>${paragraphize(disclaimerText)}</section>` : ""}
${relatedInvestigationsHtml}
<p><strong>Investigation by:</strong> ${reviewPersona
  ? `<a href="/author/${reviewPersona.slug}" rel="author">${esc(reviewPersona.name)}</a>`
  : esc(row.author || "CryptoKiller Research Team")}${datePublished ? ` · Published ${new Date(datePublished).toISOString().split("T")[0]}` : ""}${row.readingMinutes ? ` · ${row.readingMinutes}-minute read` : ""}${row.wordCount ? ` · ${row.wordCount.toLocaleString()} words` : ""}</p>
${reviewEditorialReviewer ? `<p><strong>Editorial review by:</strong> <a href="/author/${reviewEditorialReviewer.slug}">${esc(reviewEditorialReviewer.name)}</a>, ${esc(reviewEditorialReviewer.role)}</p>` : ""}
${preferredSourceHtml()}
<p><a href="/investigations">Back to all investigations</a> · <a href="/methodology">How we score scams</a> · <a href="/report">Report a related scam</a></p>
</article>
</main>${siteFooterHtml()}`;

  const reviewBodyText = truncate(
    [
      summaryText,
      keyFindings.map((k) => k.content).join(" "),
      redFlags.map((r) => `${r.title}. ${r.description}`).join(" "),
      methodologyText,
    ]
      .filter(Boolean)
      .join(" "),
    5000,
  );

  // Author: resolve to Person node + reference. YMYL E-E-A-T requires
  // personal authorship. Legacy rows without authorPersonaId fall back
  // to 'webb'. The Person node is appended to @graph separately below so
  // Google sees a complete entity, not just a bare @id reference.
  const { ref: authorRef, node: authorNode } = resolveAuthorPersona(row.authorPersonaId);

  // itemReviewed: typed entity node. Reads from row.itemReviewed, which
  // Vercel sync-shape populates from the writer's item_reviewed field
  // (Task 7A) and Replit's /sync/review persists via migration 0004.
  // Pre-migration rows (null) fall through to the helper's synthetic
  // Organization fallback.
  const itemReviewed = buildItemReviewedJsonLdNode(
    row.itemReviewed,
    canonical,
    platformName,
    {
      heroDescription: row.heroDescription,
      summary: row.summary,
      threatScore: row.threatScore,
      // claims is read by the builder to harvest sameAs URLs from each
      // ClaimReview's appearance — this is what surfaces scam-host URLs
      // (microoxinebof.icu, wapp-eu.site, etc.) on the SoftwareApplication
      // entity so Google can attach branded SERPs to the scam host.
      claims: row.claims,
    },
    tier,
  );

  // Ad-evidence graph fragment — shared builder with the CSR path (see
  // src/lib/adEvidenceSchema.ts) so the node shape cannot drift.
  const adEvidence = buildAdEvidenceGraph(canonical, recentAds, Boolean(itemReviewed));

  const graph: Record<string, unknown>[] = [
    legalEntityNode(),
    organizationNode(),
    websiteNode(),
    authorNode,
    ...(reviewEditorialReviewer ? [personNode(reviewEditorialReviewer)] : []),
    ...(itemReviewed ? [itemReviewed] : []),
    breadcrumbList([
      { label: "Home", href: `${BASE}/` },
      { label: "Investigations", href: `${BASE}/investigations` },
      { label: `${platformName} ${headlineLabel}`, href: canonical },
    ]),
    {
      // Single type — Review. Dual-typing with Article caused Google to
      // treat it as neither, suppressing rich results. Review covers all
      // the Article-like properties (wordCount, image, speakable) and is
      // the correct type for a brand assessment.
      "@type": "Review",
      "@id": `${canonical}#review`,
      // headline is the editorial headline a human would print under a byline.
      // It must be clean prose with no truncation marker and no site suffix.
      // Pre-2026-04-28 we passed the full <title> tag here including the
      // truncated "Tra… | CryptoKiller" suffix — broken in SERPs and bad
      // signal to Google. Prefer alternativeHeadline (the writer's clean
      // 1-line summary), then headline column, then platformName label as
      // last resort. The truncated SEO title goes in alternativeHeadline.
      headline: String(row.alternativeHeadline || row.headline || "").trim()
        || `${platformName} ${headlineLabel}`,
      alternativeHeadline: title,
      url: canonical,
      // mainEntityOfPage is the canonical Article-style reference to the
      // WebPage that hosts this Review. A bare URL string is technically
      // valid but Google's canonical Article example uses a typed
      // {@type: WebPage, @id: ...#webpage} reference, which lets the
      // separate WebPage node carry its own properties (lastReviewed,
      // significantLink, primaryImageOfPage, etc.) downstream.
      mainEntityOfPage: { "@type": "WebPage", "@id": `${canonical}#webpage` },
      description,
      inLanguage,
      isPartOf: { "@id": WEBSITE_ID },
      publisher: { "@id": ORG_ID },
      author: authorRef,
      ...(reviewEditorialReviewer ? { reviewedBy: personRef(reviewEditorialReviewer) } : {}),
      ...(datePublished ? { datePublished } : {}),
      ...(dateModified ? { dateModified } : {}),
      ...(row.wordCount ? { wordCount: row.wordCount } : {}),
      // image is a strong structured-data signal for Google's rich cards and
      // the image-tab indexing pipeline. Use the hero first, fall back to any
      // successfully-resolved visual_meta asset. Omit entirely if nothing
      // resolved so we don't emit a dangling image field.
      ...(row.heroImageUrl
        ? {
            image: {
              "@type": "ImageObject",
              url: row.heroImageUrl,
              caption: row.heroImageAlt || `${platformName} scam investigation visual`,
            },
          }
        : succeededVisuals.length && succeededVisuals[0].url
          ? {
              image: {
                "@type": "ImageObject",
                url: succeededVisuals[0].url,
                caption: succeededVisuals[0].altText || succeededVisuals[0].description || "",
              },
            }
          : {}),
      // citation[] mirrors schema.org's typed citation list. Regulatory and
      // news sources are the highest-value signal here (YMYL) — include the
      // full sources array so Google can evaluate corroboration depth.
      ...(sources.length
        ? {
            citation: sources
              .filter((s) => s && s.url)
              .map((s) => ({
                "@type": "CreativeWork",
                url: s.url,
                name: s.title || s.url,
                ...(s.publisher ? { publisher: { "@type": "Organization", name: s.publisher } } : {}),
                ...(s.date ? { datePublished: s.date } : {}),
              })),
          }
        : {}),
      // itemReviewed: reference to the typed entity node above (not inline).
      // When the helper synthesized a usable node we emit a bare @id ref —
      // otherwise fall back to an inline Organization node so Rich Results has
      // something valid to parse. Organization (not Service) because Service
      // is not a Google-accepted itemReviewed type.
      itemReviewed: itemReviewed
        ? { "@id": `${canonical}#item-reviewed` }
        : {
            "@type": "Organization",
            name: platformName,
            description: `Platform under investigation by CryptoKiller. Threat score ${row.threatScore ?? "?"}/100 (${tier.label}).`,
          },
      // reviewRating with correct polarity: high tiers → 1 star (worst),
      // low tier → no rating node at all. See lib/review-schema.js on the
      // Vercel side for the same decision tree. Google Rich Results renders
      // reviewRating AS STARS, so an inverted formula (the old bug) shipped
      // "5 stars for this scam" to Google — absence here is always safer
      // than an inverted star rating.
      ...(() => {
        const rating = reviewRatingForTier(tier);
        if (!rating) return {};
        return {
          reviewRating: {
            "@type": "Rating",
            ratingValue: rating.value,
            bestRating: 5,
            worstRating: 1,
            ratingExplanation: `${rating.explanation} Based on ${row.adCreatives ?? 0} ad creatives across ${row.countriesTargeted ?? 0} countries over ${row.daysActive ?? 0} days.`,
          },
        };
      })(),
      reviewBody: reviewBodyText,
      // hasPart references the machine-readable ad-evidence nodes below
      // (the "Ads scraped this week" grid) so AI crawlers can attach the
      // first-hand scraped-creative evidence to this Review entity.
      ...(adEvidence.hasPart.length ? { hasPart: adEvidence.hasPart } : {}),
    },
  ];

  // ── Ad-evidence JSON-LD (mirrors the recentAdsHtml grid above) ──────────
  // Node shape lives in src/lib/adEvidenceSchema.ts, shared with the CSR
  // builder in ReviewPage.tsx so the two graphs can never drift.
  for (const node of adEvidence.nodes) graph.push(node);

  if (faqItems.length) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${canonical}#faq`,
      inLanguage,
      // Backreferences to the Review + WebPage. Pre-2026-04-28 the FAQPage
      // node stood alone in the @graph — orphaned FAQ subgraphs are still
      // valid JSON-LD but Google reads connected graphs as stronger entity
      // signals. `about: { @id: review }` tells Google "this FAQ is the
      // FAQ for that Review". `isPartOf: { @id: webpage }` puts the FAQ
      // under the same WebPage container the Review is on. Identical
      // pattern to the Review.mainEntityOfPage upgrade above.
      about: { "@id": `${canonical}#review` },
      isPartOf: { "@id": `${canonical}#webpage` },
      mainEntity: faqItems.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    });
  }

  // ─── Schema enrichment nodes (migration 0003) ───
  //
  // Each builder is null/empty-safe at the input boundary. They emit a node
  // only when the source field has usable data. Review rows predating the
  // 0003 sync (or brands the writer hasn't re-generated under PR2 on the
  // Vercel side) will have empty/null enrichment fields — those silently
  // produce no extra graph nodes, preserving backward compat.
  //
  // Same surface used by renderBlogPost() below, so the entity graph stays
  // consistent between reviews and blog posts (critical for ENTITY_REGISTRY
  // cross-references and the knowledge graph relationships Google infers).
  //
  // Speakable lives on the Article node itself rather than as a separate
  // @graph entry — attached via the existing review node (it was absent
  // before; adding it here). The rest are top-level graph nodes.
  const aboutNodes    = resolveAbout(row.aboutSlugs);
  const mentionNodes  = resolveMentions(row.mentionSlugs);
  const citationNodes = buildCitations(row.citations);
  // Thread parent datePublished + brand name down so ClaimReview nodes
  // inherit the Article's publication date (no render-time drift) and
  // fall back to the brand name for itemReviewed.author when the writer
  // didn't set `claim.originator`. See blogSchemaEnrichment.buildClaimReviews.
  const claimNodes    = buildClaimReviews(row.claims, canonical, row.author ?? undefined, datePublished, platformName);
  const itemListNode  = buildItemList(row.itemList, canonical);
  const howToNode     = buildHowTo(row.howTo, canonical);
  // Pass canonical so the Dataset node emits a stable `@id` — the Review
  // node below attaches an `isBasedOn` edge pointing at the same `@id`.
  const datasetNode = buildDataset(
    datasetJsonAlignedWithReviewStats(row.dataset, {
      platformName,
      adCreatives: row.adCreatives,
      countriesTargeted: row.countriesTargeted,
      daysActive: row.daysActive,
      firstDetected: row.firstDetected,
      lastActive: row.lastActive,
    }),
    canonical,
  );
  const quotationNodes = buildQuotations(row.quotes);
  const speakableSpec = buildSpeakable(row.speakableSelectors);

  // Patch the existing Review+Article node in place to attach about[],
  // mentions[], citation[] (from typed citations), speakable, and
  // alternativeHeadline/keywords from the enrichment fields. We look up
  // by @id rather than array index so future insertions into the base
  // graph don't silently attach enrichment to the wrong entry.
  const reviewNodeId = `${canonical}#review`;
  const reviewNode = graph.find((n) => n && n["@id"] === reviewNodeId) as Record<string, unknown> | undefined;
  if (reviewNode) {
    if (aboutNodes.length) {
      reviewNode.about = aboutNodes;
    }
    if (mentionNodes.length) {
      reviewNode.mentions = mentionNodes;
    }
    // Prefer typed citations (schema.org CreativeWork enum) over the raw
    // sources array already emitted by the legacy citation block. If both
    // exist, typed wins — it's richer and came from the writer's own
    // citation list, not inferred from the sources table.
    if (citationNodes.length) {
      reviewNode.citation = citationNodes;
    }
    if (row.alternativeHeadline) {
      reviewNode.alternativeHeadline = row.alternativeHeadline;
    }
    if (row.targetKeyword) {
      reviewNode.keywords = row.targetKeyword;
    }
    // Declare the Dataset as the evidence base for this review. Only attach
    // when datasetNode actually rendered, so we never ship a dangling
    // isBasedOn pointing at a node the @graph doesn't contain.
    if (datasetNode) {
      reviewNode.isBasedOn = { "@id": `${canonical}#cryptokiller-dataset` };
    }
    reviewNode.speakable = speakableSpec;

    // ─── Phase 5: i18n graph links (workTranslation / translationOfWork) ───
    // The EN master Review carries `workTranslation: [<each locale review @id>]`
    // so AI consumers (Gemini / Perplexity / Google AI Overviews) and Google
    // Search can unify the entity across the language graph. Each locale
    // Review carries the inverse edge: `translationOfWork: {@id: <master>}`
    // plus a `translator` Organization (or named individual when supplied).
    //
    // The locale Review's @id uses its OWN canonical URL — so e.g. the IT
    // Review is `https://cryptokiller.org/it/review/<it-slug>#review`, NOT
    // the EN master URL. This is what makes the cross-language graph
    // reciprocal at the JSON-LD level (matching the hreflang reciprocity at
    // the HTML link level).
    if (!isLocale && siblings.length > 0) {
      reviewNode.workTranslation = siblings
        .map((t) => {
          const seg = TRANSLATION_LOCALE_URL_SEGMENT[t.locale];
          if (!seg) return null;
          return { "@id": `${BASE}/${seg}/review/${t.slug}#review` };
        })
        .filter((x): x is { "@id": string } => x !== null);
    } else if (isLocale) {
      reviewNode.translationOfWork = {
        "@id": `${BASE}/review/${row.slug}#review`,
      };
      // Translator attribution. `translator_name` is editorially supplied
      // — when blank, fall back to a generic Organization name so the
      // node still validates. `translation_method` informs the description
      // (Google's AI content guidance asks how content was produced).
      const translatorName = clean(translationRow!.translatorName || "")
        || "CryptoKiller Editorial Team";
      const method = translationRow!.translationMethod || "ai_assisted";
      const methodDesc =
        method === "ai_full"
          ? "AI translation"
          : method === "human_only"
            ? "Human translation, editorially reviewed"
            : "AI-assisted human-reviewed translation team";
      reviewNode.translator = {
        "@type": "Organization",
        name: translatorName,
        description: methodDesc,
      };
    }
  }

  // Push the standalone enrichment nodes as siblings in the graph.
  for (const claim of claimNodes) graph.push(claim);
  if (itemListNode) graph.push(itemListNode);
  if (howToNode) graph.push(howToNode);
  if (datasetNode) graph.push(datasetNode);
  for (const quote of quotationNodes) graph.push(quote);

  return {
    status: 200,
    title,
    description,
    canonical,
    ogType: "article",
    ogImage: row.heroImageUrl || DEFAULT_OG_IMAGE,
    // SSR <meta name="author"> matches usePageMeta's CSR value (see
    // src/pages/ReviewPage.tsx line ~770) so crawlers see the persona on
    // first byte instead of the corporate fallback baked into index.html.
    author: reviewPersona
      ? `${reviewPersona.name} — cryptokiller.org`
      : undefined,
    bodyHtml,
    jsonLd: { "@context": "https://schema.org", "@graph": graph },
    lastModified,
    htmlLang,
    alternates,
    noTranslate,
    ogLocale: currentOgLocale,
    ogLocaleAlternates: ogLocaleAlternates.length > 0 ? ogLocaleAlternates : undefined,
    // Master (EN) pages only — locale pages don't render recent ads SSR.
    // Emitted even when EMPTY: an authoritative `[]` tells the hydrated
    // client "this render observed zero ads", so a later non-empty API
    // response (independent cache) cannot conjure a grid/JSON-LD that was
    // absent from the first-byte HTML. Absence of the script (SPA
    // navigation, locale pages) is what signals "no SSR snapshot exists".
    recentAdsSnapshot: !translationRow ? { slug: row.slug, ads: recentAds } : undefined,
  };
}

async function renderBlogPost(slug: string): Promise<RenderResult> {
  // Fetch the row and platform-stat aggregates in parallel; substitution is
  // applied below to every string field of the row so {{platform_stat:KEY}}
  // tokens emitted by the writer (lib/aux-writer.js / content-prompts.js on
  // the Vercel side) render with current values rather than the snapshot
  // values frozen into prose at write time.
  const [rowsResult, platformAggregates] = await Promise.all([
    db
      .select()
      .from(blogPostsTable)
      .where(and(eq(blogPostsTable.slug, slug), eq(blogPostsTable.status, "published")))
      .limit(1),
    fetchPlatformAggregatesForRender(),
  ]);
  const rawRow = rowsResult[0];

  if (!rawRow) return renderNotFound(`/blog/${slug}`);

  // Substitute tokens once on the entire row before any downstream code reads
  // it. Backwards compatible: rows without {{platform_stat: substrings pass
  // through unchanged; the helper short-circuits on `text.indexOf(...)`.
  // Then strip markdown link syntax from all prose (writer emits markdown
  // by default; the renderer doesn't convert it).
  const row = stripMarkdownLinksDeep(
    substitutePlatformStatTokensDeep(rawRow, platformAggregates),
  );

  // Title selection — prefer the SEO `title` column (writer prompt caps it at
  // 60 chars and instructs the model to include the target keyword) over the
  // editorial `headline` column, which is allowed to be longer. Truncating
  // headline at 55 chars produced sentences ending mid-clause (e.g. "...How to")
  // — never use a truncated headline as the SEO title. Append " | CryptoKiller"
  // only when there is room; otherwise let the brand fall off rather than
  // double-truncate.
  const BRAND_SUFFIX = " | CryptoKiller";
  function pickTitleBase(): string {
    const t = String(row.title || "").trim();
    const h = String(row.headline || "").trim();
    if (t && t.length <= 55) return t;
    if (h && h.length <= 55) return h;
    // Both too long — truncate at the last word boundary before 55 chars.
    const candidate = (t || h).slice(0, 55);
    const lastSpace = candidate.lastIndexOf(" ");
    return (lastSpace > 30 ? candidate.slice(0, lastSpace) : candidate).replace(/[\s—\-:,]+$/, "");
  }
  const titleBase = pickTitleBase();
  const title = titleBase.length + BRAND_SUFFIX.length <= 70
    ? `${titleBase}${BRAND_SUFFIX}`
    : titleBase;
  const description = truncate(
    row.metaDescription || row.summary || row.headline || row.title,
    160,
  );
  const canonical = `${BASE}/blog/${slug}`;
  const lastModified = row.updatedAt ? new Date(row.updatedAt).toUTCString() : undefined;
  const datePublished = (row.publishedAt ?? row.createdAt) ? new Date((row.publishedAt ?? row.createdAt)!).toISOString() : undefined;
  // Only emit dateModified when the article has actually been edited after
  // publish. Article generation writes both timestamps within seconds of
  // each other, which Google reads as a meaningless freshness signal
  // (and may flag as auto-generated). Treat anything within 5 minutes of
  // datePublished as "no real edit" and drop the field.
  let dateModified: string | undefined;
  if (row.updatedAt && datePublished) {
    const modMs = new Date(row.updatedAt).getTime();
    const pubMs = new Date(datePublished).getTime();
    if (Math.abs(modMs - pubMs) > 5 * 60 * 1000) {
      dateModified = new Date(row.updatedAt).toISOString();
    }
  } else if (row.updatedAt) {
    dateModified = new Date(row.updatedAt).toISOString();
  }

  const persona = row.authorPersonaId ? WRITER_PERSONAS[row.authorPersonaId] : undefined;
  const blogEditorialReviewer = editorialReviewerFor(persona);
  const authorName = persona?.name || "CryptoKiller Research Team";
  const heroImage = row.heroImageUrl || DEFAULT_OG_IMAGE;
  const summaryText = clean(row.summary || row.metaDescription || "");

  const sections = Array.isArray(row.sections) ? (row.sections as Array<{ heading?: string; body?: string }>) : [];
  const faq = Array.isArray(row.faq) ? (row.faq as Array<{ question?: string; answer?: string }>) : [];
  const sources = Array.isArray(row.sources) ? (row.sources as Array<string | { title?: string; url?: string }>) : [];

  let articleBodyHtml = "";
  if (row.fullArticle && row.fullArticle.trim().length > 0) {
    // Sanitize HTML from the article body. This removes dangerous elements and
    // attributes (event handlers, javascript: URIs, etc.) while preserving all
    // safe structural and styling markup. Mirrors the same sanitization performed
    // in artifacts/api-server/src/routes/blog.ts::processContentBody.
    articleBodyHtml = sanitizeRichHtml(row.fullArticle);
  } else if (sections.length > 0) {
    articleBodyHtml = sections
      .map((s) => `${s.heading ? `<h2>${esc(s.heading)}</h2>` : ""}${s.body ? `<p>${esc(s.body)}</p>` : ""}`)
      .join("");
  }

  // Keep verification markers useful and readable in prerendered HTML.
  articleBodyHtml = articleBodyHtml.replace(
    /<span[^>]*class="[^"]*verify-tag[^"]*"[^>]*title="([^"]*)"[^>]*>\[[^<]*\]<\/span>/g,
    (_m, title) =>
      `<span class="verify-tag" title="${esc(title)}" style="display:inline-block;font-size:11px;line-height:1;vertical-align:super;padding:1px 5px;margin-left:2px;background:#f1f5f9;color:#0f172a;border:1px solid #e2e8f0;border-radius:4px;cursor:help;text-decoration:none;">✓ Verified</span>`,
  );
  articleBodyHtml = articleBodyHtml.replace(
    /<span[^>]*class="[^"]*verify-tag[^"]*"[^>]*>\[[^<]*\]<\/span>/g,
    `<span class="verify-tag" style="display:inline-block;font-size:11px;line-height:1;vertical-align:super;padding:1px 5px;margin-left:2px;background:#f1f5f9;color:#0f172a;border:1px solid #e2e8f0;border-radius:4px;cursor:help;text-decoration:none;">✓ Verified</span>`,
  );
  articleBodyHtml = articleBodyHtml.replace(/\[(CHART|DIAGRAM|IMAGE|SCREENSHOT|STEP-BY-STEP)(?:\s+NEEDED)?:[^\]]*\]/gi, "");
  articleBodyHtml = articleBodyHtml.replace(/<figcaption>\s*Image:\s*Generated by Google Imagen\s*<\/figcaption>/gi, "");
  articleBodyHtml = articleBodyHtml.replace(/<figcaption>\s*Generated by Google Imagen\s*<\/figcaption>/gi, "");
  articleBodyHtml = articleBodyHtml.replace(
    /(<h2[^>]*>[\s\S]*?<\/h2>\s*)(<p(?![^>]*\bclass=)[^>]*>)/gi,
    (_m, h2, p) => `${h2}${p.replace('<p', '<p class="section-summary"')}`,
  );
  articleBodyHtml = articleBodyHtml.replace(
    /(<h2[^>]*>[\s\S]*?<\/h2>\s*)(<p[^>]*\bclass=")([^"]*)("[^>]*>)/gi,
    (_m, h2, pStart, classes, pEnd) =>
      /\bsection-summary\b/.test(classes)
        ? `${h2}${pStart}${classes}${pEnd}`
        : `${h2}${pStart}${classes} section-summary${pEnd}`,
  );

  // Detect FAQ / Sources blocks already baked into row.fullArticle by older
  // pipeline versions (Vercel admin pre-2026-04-27 wrote both inline). Newer
  // generations stop emitting them, but legacy rows still have them — render
  // the appended faqHtml / sourcesHtml only when fullArticle does NOT already
  // contain that section, otherwise the published page shows two FAQs and
  // two Sources blocks.
  const fullArticleHasFaq = /class=["']faq-section["']|<h2[^>]*>\s*Frequently\s+Asked\s+Questions/i.test(articleBodyHtml);
  const fullArticleHasSources = /class=["']source-ledger["']|<h[23][^>]*>\s*Sources?(?:\s*&(?:amp;)?\s*References)?\s*<\/h[23]>/i.test(articleBodyHtml);

  const faqHtml = (faq.length && !fullArticleHasFaq)
    ? `<section aria-labelledby="faq-heading"><h2 id="faq-heading">Frequently Asked Questions</h2>${faq
        .map(
          (f) =>
            `<div><h3>${esc(f.question || "")}</h3><p>${esc(f.answer || "")}</p></div>`,
        )
        .join("")}</section>`
    : "";

  const sourcesHtml = (sources.length && !fullArticleHasSources)
    ? `<section aria-labelledby="sources-heading"><h2 id="sources-heading">Sources</h2><ol>${sources
        .map((s) => {
          if (typeof s === "string") return `<li>${esc(s)}</li>`;
          if (s && typeof s === "object" && s.url)
            return `<li><a href="${esc(s.url)}" rel="noopener nofollow">${esc(s.title || s.url)}</a></li>`;
          return `<li>${esc(String((s as { title?: string })?.title || ""))}</li>`;
        })
        .join("")}</ol></section>`
    : "";

  const bylineAuthor = persona
    ? `<a href="/author/${persona.slug}" rel="author">${esc(authorName)}</a>`
    : esc(authorName);

  // "How this was created" box (2026-07-05 Vercel pipeline audit handoff).
  // Plain text from the sync payload, escaped; sits under the byline. Not
  // emitted into the JSON-LD @graph by design.
  const blogAiDisclosureText = clean(row.aiDisclosure ?? "");
  const blogAiDisclosureHtml = blogAiDisclosureText
    ? `<section data-ai-disclosure><h2>How this was created</h2><p>${esc(blogAiDisclosureText)}</p></section>`
    : "";

  const bodyHtml = `${siteHeaderHtml()}<main>
<nav aria-label="Breadcrumb"><a href="/">Home</a> · <a href="/blog">Blog</a> · ${esc(row.title)}</nav>
<article>
<h1>${esc(row.headline || row.title)}</h1>
<p><strong>By</strong> ${bylineAuthor}${datePublished ? ` · Published ${new Date(datePublished).toISOString().split("T")[0]}` : ""}${row.wordCount ? ` · ${row.wordCount}-word read` : ""}</p>
${blogEditorialReviewer ? `<p><strong>Editorial review by</strong> <a href="/author/${blogEditorialReviewer.slug}">${esc(blogEditorialReviewer.name)}</a>, ${esc(blogEditorialReviewer.role)}</p>` : ""}
${blogAiDisclosureHtml}
${summaryText ? `<p>${esc(truncate(summaryText, 500))}</p>` : ""}
${articleBodyHtml}
${alertLinkHtml(slug)}
${faqHtml}
${sourcesHtml}
${preferredSourceHtml()}
<p><a href="/blog">Back to blog</a></p>
</article>
</main>${siteFooterHtml()}`;

  // ── Build the enriched @graph ─────────────────────────────────────────────
  // Order: legal entity → organisation → website → breadcrumb → author →
  // about[] entities → mention[] entities → Article (citing everything above
  // via @id refs) → FAQPage → ClaimReview[] → ItemList → HowTo → Dataset →
  // Quotation[]. All extended nodes are additive — if the DB field is absent
  // or empty, the node is simply omitted. Base Article + FAQPage always emit.
  const aboutNodes    = resolveAbout(row.aboutSlugs);
  const mentionNodes  = resolveMentions(row.mentionSlugs);
  const citationNodes = buildCitations(row.citations);
  // Blog claims are honest Claim nodes, never ClaimReview (2026-07-05 Vercel
  // pipeline audit handoff) — see buildBlogClaims for legacy-row salvage.
  const claimNodes    = buildBlogClaims(row.claims, canonical);
  const itemListNode  = buildItemList(row.itemList, canonical);
  const howToNode     = buildHowTo(row.howTo, canonical);
  const datasetNode   = buildDataset(row.dataset, canonical);
  const quotationNodes = buildQuotations(row.quotes);

  // Upgrade the base Organization.logo to a full ImageObject (Rich Results
  // requires this for Article.publisher). We shallow-clone the base node and
  // replace the `logo` field with the @id-referenced ImageObject.
  const orgLogo = publisherLogoImage();
  const orgNode = { ...organizationNode(), logo: { "@id": `${BASE}/#organization-logo` } };

  // Author with sameAs (only persona-linked authors; fall back to Organization
  // when no persona is set — we never fabricate sameAs for missing authors).
  // personNode() lives in schemaBuilder.ts and is shared with CSR so both
  // render paths emit identical Person @id + body shape.
  const authorNode: Record<string, unknown> = persona
    ? personNode(persona)
    : { "@type": "Organization", name: authorName, url: BASE };

  const articleNode: Record<string, unknown> = {
    "@type": "BlogPosting",
    "@id": `${canonical}#article`,
    headline: truncate(row.headline || row.title, 110),
    ...(row.alternativeHeadline ? { alternativeHeadline: row.alternativeHeadline } : {}),
    description,
    url: canonical,
    mainEntityOfPage: canonical,
    image: heroImageNode(heroImage, null),
    inLanguage: "en",
    isPartOf: { "@id": WEBSITE_ID },
    publisher: { "@id": ORG_ID },
    author: persona ? personRef(persona) : authorNode,
    ...(blogEditorialReviewer ? { reviewedBy: personRef(blogEditorialReviewer) } : {}),
    ...(datePublished ? { datePublished } : {}),
    ...(dateModified ? { dateModified } : {}),
    wordCount: row.wordCount || undefined,
    articleSection: row.contentType || "Crypto Scam Investigation",
    ...(row.targetKeyword ? { keywords: row.targetKeyword } : {}),
    // about[] and mentions[] reference the entity nodes by @type/name. Schema
    // parsers will happily correlate these back when the full node is in @graph.
    ...(aboutNodes.length ? { about: aboutNodes } : {}),
    ...(mentionNodes.length ? { mentions: mentionNodes } : {}),
    ...(citationNodes.length ? { citation: citationNodes } : {}),
    // Tie the Article to its evidence base (CryptoKiller Dataset) when present.
    // Use the same @id suffix as buildDataset emits; do not drift — the
    // isBasedOn edge becomes dangling otherwise.
    ...(datasetNode ? { isBasedOn: { "@id": `${canonical}#cryptokiller-dataset` } } : {}),
    speakable: buildSpeakable(row.speakableSelectors),
  };

  const graph: Record<string, unknown>[] = [
    legalEntityNode(),
    orgNode,
    orgLogo,                       // ImageObject referenced by orgNode.logo.@id
    websiteNode(),
    breadcrumbList([
      { label: "Home", href: `${BASE}/` },
      { label: "Blog", href: `${BASE}/blog` },
      { label: row.headline || row.title, href: canonical },
    ]),
  ];

  if (persona) graph.push(authorNode);
  if (blogEditorialReviewer) graph.push(personNode(blogEditorialReviewer));

  graph.push(articleNode);

  if (faq.length) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${canonical}#faq`,
      inLanguage: "en",
      mainEntity: faq.map((f) => ({
        "@type": "Question",
        name: f.question || "",
        acceptedAnswer: { "@type": "Answer", text: f.answer || "" },
      })),
    });
  }

  for (const claim of claimNodes) graph.push(claim);
  if (itemListNode) graph.push(itemListNode);
  if (howToNode) graph.push(howToNode);
  if (datasetNode) graph.push(datasetNode);
  for (const quote of quotationNodes) graph.push(quote);

  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@graph": graph,
  };

  return {
    status: 200,
    title,
    description,
    canonical,
    ogType: "article",
    ogImage: heroImage,
    // SSR <meta name="author"> matches usePageMeta's CSR value so crawlers
    // see the persona on first byte. `persona` was resolved above for the
    // byline + jsonLd Person node.
    author: persona
      ? `${persona.name} — cryptokiller.org`
      : undefined,
    bodyHtml,
    jsonLd,
    lastModified,
  };
}

async function renderAuthor(slug: string): Promise<RenderResult> {
  const persona: WriterPersona | undefined = WRITER_PERSONAS[slug];
  if (!persona) return renderNotFound(`/author/${slug}`);

  const title = `${persona.name} — ${persona.role} | CryptoKiller`;
  const description = truncate(persona.fullBio || persona.bio, 160);
  const canonical = `${BASE}/author/${persona.slug}`;

  // Fetch authored reviews and blog posts from the DB so the prerendered HTML
  // includes crawlable links — this is the path search engines index, so the
  // author-to-content hub must be present here, not only in the React render.
  const MAX_AUTHOR_ITEMS = 6;
  const [authoredReviewRows, authoredPostRows] = await Promise.all([
    db
      .select({
        slug: reviewsTable.slug,
        platformName: platformsTable.name,
        threatScore: reviewsTable.threatScore,
        verdict: reviewsTable.verdict,
        investigationDate: reviewsTable.investigationDate,
        ...LIST_ROW_STATS_COLUMNS,
      })
      .from(reviewsTable)
      .innerJoin(platformsTable, eq(reviewsTable.platformId, platformsTable.id))
      .leftJoin(reviewStatsTable, eq(reviewStatsTable.reviewId, reviewsTable.id))
      .where(and(
        eq(reviewsTable.status, "published"),
        eq(reviewsTable.authorPersonaId, slug),
      ))
      .orderBy(desc(reviewsTable.investigationDate))
      .limit(MAX_AUTHOR_ITEMS),
    db
      .select({
        slug: blogPostsTable.slug,
        title: blogPostsTable.title,
        headline: blogPostsTable.headline,
        publishedAt: blogPostsTable.publishedAt,
      })
      .from(blogPostsTable)
      .where(and(
        eq(blogPostsTable.status, "published"),
        eq(blogPostsTable.authorPersonaId, slug),
      ))
      .orderBy(desc(blogPostsTable.publishedAt))
      .limit(MAX_AUTHOR_ITEMS),
  ]);

  const investigationsSection = authoredReviewRows.length > 0
    ? `<section>
<h2>Latest investigations by ${esc(persona.name)}</h2>
<ul>
${authoredReviewRows.map(r =>
  `<li><a href="/review/${encodeURIComponent(r.slug)}">${esc(r.platformName)} Review</a> — threat score ${r.threatScore}/100, verdict: ${esc(substituteListRowText(r.verdict, r))}</li>`
).join("\n")}
</ul>
<p><a href="/investigations">Browse all investigations</a></p>
</section>`
    : "";

  const articlesSection = authoredPostRows.length > 0
    ? `<section>
<h2>Recent articles by ${esc(persona.name)}</h2>
<ul>
${authoredPostRows.map(p =>
  `<li><a href="/blog/${encodeURIComponent(p.slug)}">${esc(p.headline ?? p.title ?? p.slug)}</a></li>`
).join("\n")}
</ul>
<p><a href="/blog">Read all articles</a></p>
</section>`
    : "";

  const bodyHtml = `${siteHeaderHtml()}<main>
<nav aria-label="Breadcrumb"><a href="/">Home</a> · ${esc(persona.name)}</nav>
<article>
<h1>${esc(persona.name)}</h1>
${persona.image ? `<img src="${esc(persona.image)}" alt="${esc(persona.name)} headshot" width="240" height="240">` : ""}
<p><strong>${esc(persona.role)}</strong> · ${esc(persona.credentials)}</p>
<p>${esc(persona.fullBio || persona.bio)}</p>
<p><strong>Specialties:</strong> ${persona.specialties.map(esc).join(", ")}</p>
${persona.published ? `<p><strong>Published work:</strong> ${esc(persona.published)}</p>` : ""}
${persona.yearsExperience ? `<p><strong>Experience:</strong> ${esc(persona.yearsExperience)}</p>` : ""}
${persona.dexProfileUrl ? `<p>Biography and background claims are summarized from the <a href="${esc(persona.dexProfileUrl)}" target="_blank" rel="noopener noreferrer">public DEX team source</a> and are not presented as independently verified by CryptoKiller.</p>` : ""}
${persona.linkedin ? `<p><a href="${esc(persona.linkedin)}" target="_blank" rel="noopener noreferrer">LinkedIn profile</a></p>` : ""}
</article>
${investigationsSection}
${articlesSection}
</main>${siteFooterHtml()}`;

  // Build JSON-LD: if we have authored reviews, surface the top ones as
  // mainEntityOfPage on the Person node to give crawlers a machine-readable
  // connection between the analyst and their published investigations.
  const authoredWorkRefs = authoredReviewRows.slice(0, 3).map(r => ({
    "@type": "Article",
    url: `${BASE}/review/${r.slug}`,
    name: `${r.platformName} Investigation`,
  }));

  return {
    status: 200,
    title,
    description,
    canonical,
    ogType: "profile",
    ogImage: DEFAULT_OG_IMAGE,
    bodyHtml,
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        legalEntityNode(),
        organizationNode(),
        websiteNode(),
        breadcrumbList([
          { label: "Home", href: `${BASE}/` },
          { label: "About", href: `${BASE}/about` },
          { label: persona.name, href: canonical },
        ]),
        {
          "@type": "ProfilePage",
          "@id": canonical,
          url: canonical,
          name: `${persona.name}, ${persona.role}`,
          description,
          isPartOf: { "@id": WEBSITE_ID },
          mainEntity: {
            ...personNode(persona),
            description: persona.fullBio || persona.bio,
          },
          ...(authoredWorkRefs.length > 0 && { hasPart: authoredWorkRefs }),
        },
      ],
    },
  };
}

function renderNotFound(originalPath: string): RenderResult {
  const canonical = `${BASE}${originalPath}`;
  const title = "Page Not Found — CryptoKiller";
  const description =
    "The page you are looking for does not exist. Browse CryptoKiller's crypto scam investigations or report a scam.";

  const bodyHtml = `${siteHeaderHtml()}<main>
<h1>404 — Page Not Found</h1>
<p>The page you're looking for doesn't exist or has moved.</p>
<p><a href="/">Back to home</a> · <a href="/investigations">Browse investigations</a> · <a href="/blog">Read the blog</a></p>
</main>${siteFooterHtml()}`;

  return {
    status: 404,
    title,
    description,
    canonical,
    ogType: "website",
    ogImage: DEFAULT_OG_IMAGE,
    robots: "noindex, follow",
    bodyHtml,
  };
}

const STATIC_PAGES: Record<string, () => RenderResult> = {
  "/about": () =>
    renderStaticPage({
      path: "/about",
      title: "About CryptoKiller — Crypto Scam Intelligence Platform",
      description:
        "CryptoKiller is an independent crypto scam intelligence platform tracking 22,000+ fraudulent brands across 84+ countries with evidence-based investigations.",
      h1: "About CryptoKiller",
      analystDirectory: true,
      intro:
        "CryptoKiller is an independent crypto scam intelligence platform operated by DEX Algo Technologies Pte Ltd. in Singapore. We track over 22,000 fraudulent crypto brands across 84+ countries through real-time ad surveillance and evidence-based investigation. Our team combines blockchain forensics, OSINT, financial-crime research, and digital forensics to publish auditable threat assessments — never pay-to-remove, always evidence first.",
      sections: [
        {
          heading: "What we do",
          paragraphs: [
            "CryptoKiller exists to give every person researching a crypto platform a fast, evidence-based answer to the question \"is this a scam?\". We monitor paid-ad networks in 84+ countries, capture the ad creatives and landing pages scam operators use, and turn that raw evidence into structured investigations tied to specific brand names.",
            "Each investigation we publish includes a numeric threat score backed by six categories of evidence, side-by-side screenshots of the advertisements we captured, a breakdown of the funnel used to extract deposits, and citations to regulatory warnings issued by recognised authorities such as the FCA (United Kingdom), SEC (United States), ASIC (Australia), CONSOB (Italy), AMF (France), BaFin (Germany), and the national fraud agencies of every jurisdiction we cover.",
            "We do not sell listings, accept removal fees, or publish sponsored reviews. Our revenue model — partnerships with regulated exchanges and educational content — is described in our editorial policy below. Every published investigation is reproducible from the evidence we cite.",
          ],
        },
        {
          heading: "Who runs CryptoKiller",
          paragraphs: [
            "CryptoKiller is operated by DEX Algo Technologies Pte Ltd., a company registered in Singapore. The company holds the operational and legal responsibility for the platform and is the publisher of record for all investigations.",
            "Investigations are written by a research team with documented experience in cybercrime analysis, blockchain forensics, financial-crime research, digital forensics, and independent crypto journalism. Each investigation carries the named byline of the analyst responsible, with credentials, specialisations, and public profiles linked from the review page.",
            "The platform is editorially independent. No advertiser, exchange, or affiliate partner has veto power over which brands we investigate or what conclusions we publish. Our editors are the only parties who decide what gets published, when, and how.",
          ],
        },
        {
          heading: "Our investigation approach",
          paragraphs: [
            "Every threat score is built from evidence that is either publicly observable (paid ads, landing pages, domain registration records, regulator bulletins) or directly submitted by victims under our reporting process. We do not include unverifiable rumours, unattributed forum posts, or competitor-sourced claims in any published investigation.",
            "When we cite a regulator, we link to the specific bulletin — not a general warning page. When we quote an ad creative, we show the screenshot. When we cite a statistic about geographic reach or campaign duration, the number comes from our CryptoKiller ad-surveillance platform, which scans paid advertising in 84+ countries continuously.",
            "We publish under a model we call \"evidence-first, pay-to-remove-never\". If a brand disputes our findings, the only path to a correction is new evidence — which we will evaluate and publish a correction or full retraction for, if warranted. No brand has ever paid to have a review altered or removed, and no brand ever will.",
          ],
        },
        {
          heading: "How we're funded",
          paragraphs: [
            "CryptoKiller is funded by referral partnerships with regulated cryptocurrency exchanges (such as exchanges licensed under the EU's MiCA framework, U.S. money-service-business registrations, or equivalent jurisdictional licensing) and by sponsored educational content clearly labelled as such. We receive no funding from the subjects of our investigations or from any party with an interest in our editorial conclusions.",
            "Partner exchanges are chosen for their licensing status and track record, not their willingness to pay. Educational sponsorships are disclosed on every page where they appear and never affect our threat-scoring methodology.",
            "We do not run display advertising, advertising cookies, or behavioural ad tracking. We use Google Analytics solely to measure aggregate readership. The site exists to serve the reader's question, not to monetise their attention.",
          ],
        },
        {
          heading: "Editorial corrections",
          paragraphs: [
            "If you believe we have published something inaccurate, please email office@cryptokiller.org with the URL of the affected page and a clear explanation of the error. We review every correction request — whether it comes from a subject of an investigation, a reader, a victim, or a regulator. We do not charge for corrections and we do not condition corrections on non-publication of other content.",
            "When we make a correction, we publish a dated correction notice on the affected page rather than silently editing. When we retract a full investigation, we leave the original URL in place with a visible retraction notice so the record remains auditable.",
          ],
        },
      ],
      faq: [
        {
          question: "Does CryptoKiller accept payment to remove reviews?",
          answer:
            "No. No brand has ever paid us to remove, alter, or soften an investigation, and no brand ever will. The only way to change a published investigation is to provide new evidence that changes the factual basis. If a brand offers payment for removal, we log it and it becomes part of the public record on the investigation page.",
        },
        {
          question: "How do you decide which brands to investigate?",
          answer:
            "Our CryptoKiller ad-surveillance platform continuously scans paid advertising in 84+ countries. When a brand exceeds our threshold signals (ad volume, celebrity impersonation, jurisdictional targeting pattern, consumer-harm complaints), it enters our investigation queue. We also investigate brands reported to us directly through our reporting form.",
        },
        {
          question: "Are your threat scores objective?",
          answer:
            "Threat scores are calculated from six categories of evidence using a documented scoring function (see our methodology page). The inputs are objective — ad volume, number of celebrities impersonated, jurisdictional reach, regulatory warnings, funnel signals, and infrastructure red flags. Two analysts scoring the same brand from the same evidence will arrive at the same score. Human editorial review happens on top of the calculated score to catch edge cases.",
        },
        {
          question: "What jurisdiction is CryptoKiller based in?",
          answer:
            "CryptoKiller is operated by DEX Algo Technologies Pte Ltd., registered in Singapore. Investigations cover brands advertising globally and cite the regulators relevant to each jurisdiction where a scam is active.",
        },
        {
          question: "Can I submit a scam for investigation?",
          answer:
            "Yes. Use the reporting form at /report. Reports are confidential — your identity is never shared publicly. We cross-reference submissions with our CryptoKiller intelligence and open investigations when the evidence threshold is met.",
        },
      ],
    }),

  "/methodology": () =>
    renderStaticPage({
      path: "/methodology",
      title: "Investigation Methodology — CryptoKiller",
      description:
        "How CryptoKiller investigates crypto scams — evidence-based scoring across six categories, data sources, investigation process, and editorial standards.",
      h1: "Investigation Methodology",
      intro:
        "Every CryptoKiller threat score is built from six categories of evidence, each weighted according to its correlation with documented consumer harm. This page documents the complete methodology: what we measure, how we measure it, where the evidence comes from, how scores are calculated, how we handle edge cases, and what corrections process applies if we get something wrong. Nothing below is proprietary — the methodology is published in full so any reader can audit our conclusions against our evidence.",
      sections: [
        {
          heading: "The six evidence categories",
          paragraphs: [
            "We score every brand across six categories. Each category contributes to the final threat score out of 100. The categories were chosen because each has an independently documented correlation with consumer harm in crypto fraud, established through regulatory enforcement actions, academic research, and our own investigation archive.",
          ],
          list: [
            "Ad creative volume — total number of paid advertisements we have captured for the brand across all networks and geographies. Higher volume indicates larger marketing spend and greater victim exposure.",
            "Geographic targeting spread — number of countries in which we have captured active ads for the brand. Multi-jurisdictional targeting is a documented signal of organised rather than opportunistic fraud.",
            "Celebrity impersonation — count of public figures whose likeness, voice, or video appears in the brand's advertising without authorisation. Deepfake celebrity endorsement is among the strongest individual predictors of fraud in our archive.",
            "Funnel and registration patterns — signals from the landing page and deposit funnel: domain age, WHOIS privacy, SSL certificate issuer, payment processor, withdrawal friction, KYC patterns, and the step sequence from ad-click to deposit.",
            "Regulatory and infrastructure signals — explicit warnings from recognised regulators (FCA, SEC, ASIC, CONSOB, AMF, BaFin, and equivalents in every jurisdiction we cover), blocklist entries from payment processors, domain takedowns, and hosting infrastructure shared with known scam operations.",
            "Historical pattern matching — similarity to brands we have previously confirmed as fraudulent, measured across advertising creative, domain patterns, payment infrastructure, and funnel design.",
          ],
        },
        {
          heading: "Where the evidence comes from",
          paragraphs: [
            "The ad-creative evidence comes from CryptoKiller, our proprietary ad-surveillance platform. CryptoKiller continuously scans paid advertising on major ad networks in 84+ countries, capturing creative assets, landing-page destinations, and geographic targeting. CryptoKiller data is collected from publicly visible advertising — we do not access private ad dashboards and we do not pay for data we are not entitled to see.",
            "Regulatory evidence comes directly from regulator bulletin pages. When we cite a regulator warning, we link to the specific bulletin. We do not cite \"the regulator said\" without linking the exact source.",
            "Funnel evidence is collected by our analysts through manual inspection of landing pages, deposit flows, and withdrawal processes — without depositing real funds. When real-money interaction is required to establish a finding (for example, documenting a withdrawal-block), we note that explicitly and limit our claims to what can be established without participation.",
            "Victim reports submitted through our /report form are cross-referenced with ad-surveillance data. We only incorporate a submitted claim into a published investigation when it is independently corroborated by at least one other evidence source.",
          ],
        },
        {
          heading: "How the threat score is calculated",
          paragraphs: [
            "The threat score is a weighted sum of normalised values across the six categories, producing a number between 0 and 100. The weights reflect each category's historical correlation with confirmed fraud in our archive — celebrity impersonation and regulatory warnings carry the heaviest weight, historical pattern matching the lightest.",
            "A score of 0-19 is assigned to brands with insufficient signal for any conclusion — we explicitly avoid publishing these as \"clean\" because absence of evidence is not evidence of absence. A score of 20-39 indicates watchlist status: notable signals but not yet conclusive. 40-59 is elevated risk with multiple serious red flags. 60-79 is high risk with strong evidence of fraudulent activity. 80+ is a confirmed scam with regulator-issued warnings, multiple jurisdictional enforcement actions, or documented consumer harm.",
            "The score is a guide, not a verdict. Every investigation page presents the full evidence so the reader can form their own conclusion. We encourage readers to consult the cited regulators directly before acting on any financial decision.",
          ],
        },
        {
          heading: "Editorial process",
          paragraphs: [
            "Every investigation moves through five stages: automated detection (CryptoKiller flags the brand), evidence collection (analyst gathers ad creatives, funnel screenshots, domain records, regulator bulletins), analysis and scoring (evidence is weighed against the six-category framework), human editorial review (a second analyst independently verifies the evidence and scoring), and publication (the investigation is published with a named byline).",
            "Investigations are revisited when new evidence emerges — a new regulator warning, a domain change, a payment-processor update, or a victim report. When an update changes the threat score by more than 10 points, we republish with a change-log entry.",
            "No investigation is ever published without passing human editorial review. No investigation is ever unpublished without a documented reason. The full edit history of every published investigation is available on request.",
          ],
        },
        {
          heading: "Corrections and disputes",
          paragraphs: [
            "If a subject of an investigation, a victim, a regulator, or any other party believes we have published something inaccurate, the correction path is email office@cryptokiller.org with the URL and a clear explanation of the error. We review every correction request on the merits. Meritorious corrections result in a dated correction notice on the affected page. Substantive factual errors may result in a full retraction — in which case the original URL is preserved with a visible retraction notice, so the record remains auditable.",
            "We do not charge for corrections. We do not condition corrections on payment, silence, partnership, or any other consideration. A correction request is evaluated solely on whether the factual claim in question can be sustained against the cited evidence.",
          ],
        },
      ],
      faq: [
        {
          question: "Can a brand pay to have its threat score lowered?",
          answer:
            "No. Threat scores are calculated from evidence. The only way to change a score is to change the underlying evidence — for example, by ceasing the advertising campaign we are tracking, or by becoming licensed in the jurisdictions where we documented regulatory violations. A brand asking to pay for score changes would be logged as part of the investigation and published.",
        },
        {
          question: "Why do some investigations have scores and others don't?",
          answer:
            "We only assign a threat score when we have enough evidence across multiple categories to make it meaningful. Brands with very limited signal are not scored — we publish them as watchlist entries with the available evidence but no numeric score, because a score based on insufficient evidence is worse than no score at all.",
        },
        {
          question: "Who decides which regulators you cite?",
          answer:
            "We cite the regulator or law-enforcement agency with jurisdiction over the advertising or victim location for each specific fact. If the brand advertises to UK consumers, we cite the FCA. If it advertises to U.S. consumers, the SEC, FTC, and CFTC as applicable. If it advertises to Australian consumers, ASIC. The choice of regulator follows the jurisdiction, not our editorial preference.",
        },
        {
          question: "How do you handle a brand that changes its domain or rebrands?",
          answer:
            "We track brand identity through advertising creative, funnel infrastructure, and payment processing — not just domain names. When a known scam operation rebrands or moves to a new domain, we typically detect the continuation through CryptoKiller ad-creative similarity and publish a new investigation with a cross-reference to the previous entity.",
        },
        {
          question: "Are your investigations peer-reviewed?",
          answer:
            "Every investigation goes through internal peer review: a second analyst independently verifies evidence and scoring before publication. We also publish the full evidence base alongside every investigation, so external peer review is possible. Academic researchers studying crypto fraud can contact us for archive access.",
        },
      ],
    }),

  "/ai-disclosure": () =>
    renderStaticPage({
      path: "/ai-disclosure",
      title: "AI Disclosure & Editorial Standards — CryptoKiller",
      description:
        "How CryptoKiller uses AI: investigations are AI-drafted from collected evidence, pass automated source-verification gates, and are reviewed by a named human editor before publishing.",
      h1: "AI Disclosure & Editorial Standards",
      ogType: "article",
      intro:
        "CryptoKiller is transparent about how its investigations are produced. Our content is AI-drafted from collected evidence, passes automated source-verification gates, and is reviewed by a named human editor before it is published. AI accelerates how fast we turn verifiable evidence into a structured investigation — it never decides what is true, and every published page carries a named human reviewer who is accountable for it.",
      sections: [
        {
          heading: "How our content is created",
          paragraphs: [
            "Our pipeline is evidence-first. We begin with evidence we have collected — captured advertisements, landing pages, domain and infrastructure records, regulator bulletins, and corroborated victim reports — and only then draft an investigation from that evidence. AI assists with drafting; it does not gather the facts and it is not permitted to invent them.",
          ],
          list: [
            "Evidence first — an investigation only begins once verifiable evidence has been collected and archived.",
            "AI-assisted drafting — AI turns the collected evidence into a structured draft, with no invented facts, figures, or sources.",
            "Automated quality and source-liveness gates — drafts pass automated checks that confirm the cited sources are real and reachable before a human sees them.",
            "Human editorial review — a named human editor reviews the investigation against the evidence and is accountable for what is published.",
          ],
        },
        {
          heading: "Level of AI assistance",
          paragraphs: [
            "We classify our content as \"AI-generated with human editorial review (L3 on the L0–L4 scale).\" AI produces the draft from collected evidence, and a named human editor reviews it against that evidence before publication. The human reviewer — not the model — is accountable for the published page.",
            "AI-generated images on this site carry the IPTC DigitalSourceType value trainedAlgorithmicMedia, identifying them as machine-generated. Screenshots of scam advertisements are captured evidence — they are real artefacts we recorded from live ad campaigns, not AI-generated images.",
          ],
        },
        {
          heading: "Accountability",
          html: `<article data-editorial-reviewer><img src="${esc(EDITORIAL_REVIEWER.image ?? "")}" width="96" height="96" alt="${esc(EDITORIAL_REVIEWER.name)}" loading="lazy"><h3>${esc(EDITORIAL_REVIEWER.name)}</h3><p>${esc(EDITORIAL_REVIEWER.role)}</p><p>${esc(EDITORIAL_REVIEWER.name)}'s editorial-review role is distinct from article authorship. He reviews source handling and editorial standards before publication.</p><p><a href="/author/${EDITORIAL_REVIEWER.slug}">Reviewer profile</a>${EDITORIAL_REVIEWER.linkedin ? ` · <a href="${esc(EDITORIAL_REVIEWER.linkedin)}" target="_blank" rel="noopener noreferrer">LinkedIn profile</a>` : ""}</p></article>`,
          paragraphs: [
            "Some historic investigations publish under stable operational personas retained for accurate bylines. Current public team profiles use source-attributed names and biographies. The publisher of record for every investigation is DEX Algo Technologies Pte Ltd.",
          ],
        },
        {
          heading: "Corrections",
          paragraphs: [
            "If you believe we have published something inaccurate, email office@cryptokiller.org with the URL of the affected page and a clear explanation of the error. We review every correction request on the merits and publish a dated correction notice when warranted.",
          ],
        },
      ],
      additionalGraphNodes: [personNode(EDITORIAL_REVIEWER)],
    }),

  "/recovery": () =>
    renderStaticPage({
      path: "/recovery",
      title: "Crypto Scam Recovery Guide — CryptoKiller",
      description:
        "Step-by-step recovery guide if you have lost crypto to a scam. Immediate actions, reporting authorities in every major jurisdiction, and how to avoid recovery scams.",
      h1: "Crypto Scam Recovery Guide",
      intro:
        "If you have lost crypto to a scam, the next 48 hours matter. The steps below are what we have seen actually help victims: immediate containment, evidence preservation, legitimate reporting channels, and — critically — how to recognise and avoid recovery scams, which target scam victims specifically and have become as common as the original scams themselves. This guide is not legal advice, and the realistic outlook for recovering already-transferred crypto is often poor. But there are actions that meaningfully increase your odds and actions that meaningfully reduce them.",
      sections: [
        {
          heading: "Immediately: stop the bleeding",
          paragraphs: [
            "The first hour is for preventing further loss, not recovering what is already gone.",
          ],
          list: [
            "Stop all payments to the platform. If the scammer is still asking for \"one more deposit to release your withdrawal\" or \"a tax payment to unlock the funds\", that is part of the scam — no legitimate withdrawal has ever required an additional deposit.",
            "Contact your bank or card issuer if you funded the scam through a card or wire transfer. Request a chargeback if within the eligibility window (typically 120 days for cards, shorter for bank transfers). The sooner you report to your bank, the better your odds.",
            "Secure your existing accounts — change passwords on email, exchange accounts, banking, and any wallet where you hold remaining crypto. Enable two-factor authentication everywhere that offers it. If the scam involved remote access to your device (common in \"investment manager\" scams), treat the device as compromised and scan it from a clean device or reinstall the operating system.",
            "Cut all contact with the scammer. Do not engage with follow-up messages, do not threaten legal action in-message, and do not negotiate. Scammers who detect a victim is aware are a documented risk for retaliation via social engineering or doxxing attempts.",
          ],
        },
        {
          heading: "Preserve every piece of evidence",
          paragraphs: [
            "What you preserve in the first 48 hours is what you or a recovery professional will have to work with. Screenshots disappear, chat histories get deleted, wallet addresses get rotated. Copy everything before you do anything else.",
          ],
          list: [
            "Screenshot every conversation with the scammer — full-screen, including timestamps and usernames. Export chat histories from WhatsApp, Telegram, Instagram, or wherever the contact took place.",
            "Save every transaction ID, wallet address, bank reference number, and date. For on-chain transactions, a block explorer link (e.g. etherscan.io, blockchain.com) is sufficient.",
            "Capture the scam platform itself — landing page URL, dashboard screenshots, \"portfolio\" screenshots, any login pages. If the site is still up, use a service like archive.today to create a permanent archived copy.",
            "Save any celebrity endorsement videos or ads that led you to the platform. Deepfake evidence is critical for both prosecution and platform takedowns.",
            "Write a timeline in plain language while the details are fresh — first contact, first deposit, escalating amounts, first withdrawal attempt, moment you realised something was wrong. This becomes the narrative for every report you file.",
          ],
        },
        {
          heading: "Reporting to authorities — by jurisdiction",
          paragraphs: [
            "Report to the police and national fraud agency in your country of residence. Reporting does not guarantee recovery — but it is the only path to official case numbers, which are often required for chargebacks, insurance claims, and any eventual civil action. Many jurisdictions now have dedicated cybercrime or financial-fraud units.",
          ],
          list: [
            "United States — IC3.gov (FBI Internet Crime Complaint Center), ReportFraud.ftc.gov (Federal Trade Commission), and your state attorney general. For securities-related fraud, tips.sec.gov and cftc.gov/complaint.",
            "United Kingdom — Action Fraud (actionfraud.police.uk) and the Financial Conduct Authority (fca.org.uk/contact/report-scam-unauthorised-firm).",
            "European Union — Your national police fraud unit. In Germany, BaFin and your local Polizei. In France, Pharos (internet-signalement.gouv.fr) and AMF. In Italy, CONSOB and Polizia Postale.",
            "Australia — Scamwatch (scamwatch.gov.au), ReportCyber (cyber.gov.au/report), and ASIC (asic.gov.au/report-a-concern).",
            "Canada — Canadian Anti-Fraud Centre (antifraudcentre-centreantifraude.ca) and the RCMP.",
            "Other jurisdictions — Your national police cybercrime unit and financial regulator. Most countries now have an online reporting portal for financial fraud.",
          ],
        },
        {
          heading: "Recovery scams: avoid at all costs",
          paragraphs: [
            "Recovery scams target people who have just been scammed. They advertise heavily on the same platforms (social media, YouTube comments, Telegram, forums) and offer to recover your funds — for an upfront fee, or for \"tax\", \"escrow\", or \"blockchain unlock\" payments. They are almost always the same criminal networks behind the original scam, or closely adjacent ones working off the same leaked victim lists.",
            "There is no legitimate recovery service that requires payment before work begins. There is no \"blockchain unlock fee\", \"wallet freezing fee\", or \"government tax\" that you can pay to release your crypto. There is no hacker who can \"reverse the transaction\" on Bitcoin or Ethereum — the chains do not work that way, and anyone claiming to offer this is lying.",
          ],
          list: [
            "Red flag — Upfront fees, \"tax\" payments, \"escrow\" deposits, or any payment required before the service produces results.",
            "Red flag — Guarantees of recovery. No legitimate service guarantees recovery because no legitimate service has that power.",
            "Red flag — Contact through unsolicited direct message (DM), email, or phone call after your original loss — especially if the contact mentions specific details of your case that you did not make public.",
            "Red flag — \"Partnerships\" with recognisable authorities or companies (FBI, Interpol, banks) that cannot be verified by calling the authority directly.",
            "Red flag — High-pressure timelines, \"limited-time offers\", or any urgency to act before you can verify the service.",
            "Red flag — Requests for remote access to your device, your exchange accounts, or your existing wallets.",
          ],
        },
        {
          heading: "Legitimate paths to work through",
          paragraphs: [
            "Genuine routes to possible recovery are slower, unglamorous, and often partial — but they exist.",
          ],
          list: [
            "Chargeback through your card issuer or bank, if within the eligibility window. This is the highest-probability recovery path for card-funded scams.",
            "Exchange account freezing — if the scammer's wallet is linked to a known custodial exchange, law enforcement can sometimes freeze funds before they move. Report early enough and with enough specificity for this to be possible.",
            "Civil action against the platform operator — only realistic if the operator is identifiable and within a jurisdiction that will enforce a judgment. Requires a lawyer and is typically cost-effective only above six-figure losses.",
            "Insurance — some crypto platforms, custodial wallets, and payment providers carry policies covering specific fraud scenarios. Check the terms of any platform through which the funds transited.",
            "Class action — for large scams with many victims, class-action suits are sometimes filed. These are typically organised by law firms specialising in financial fraud, not by individual victims.",
          ],
        },
        {
          heading: "What we can do",
          paragraphs: [
            "CryptoKiller is an investigation platform, not a recovery service. We do not offer to recover funds and we do not take fees from victims. What we do is investigate and publish the brand you lost funds to, so future victims are warned. Your submitted report — through /report — becomes part of the evidence base and materially increases the visibility of the scam.",
            "If your case involves details that law enforcement or a regulator is already investigating, we will coordinate with them when appropriate. We do not share victim reports publicly without consent. Reporter identity is never disclosed.",
          ],
        },
      ],
      faq: [
        {
          question: "I just sent crypto to a scam — is there any way to reverse it?",
          answer:
            "Blockchain transactions cannot be reversed by the protocol itself. However, if the destination wallet is hosted at a custodial exchange (Coinbase, Binance, Kraken, etc.) and you report quickly, law enforcement can sometimes freeze the funds before they are moved off-exchange. Report to the exchange's abuse team, your local police, and your national fraud agency within 24 hours for the best chance.",
        },
        {
          question: "Someone contacted me offering to recover my lost funds for a fee. Is this legitimate?",
          answer:
            "Almost certainly no. There is no legitimate recovery service that requires upfront payment, and no legitimate recovery service contacts victims through unsolicited DM, email, or phone call. Recovery scammers specifically target recent scam victims using leaked victim lists. If someone contacts you out of the blue claiming they can recover your funds, treat it as a second scam attempt.",
        },
        {
          question: "The scammer is asking for a \"release fee\" to let me withdraw. Should I pay?",
          answer:
            "No. There is no legitimate financial mechanism that requires an additional deposit before a withdrawal is processed. \"Tax fees\", \"anti-money-laundering fees\", \"account verification fees\", \"unlocking fees\" — all of these are scam scripts. Every additional payment is another loss. Stop, preserve evidence, and report.",
        },
        {
          question: "Can I report the scam if I don't know the scammer's real identity?",
          answer:
            "Yes. Most scam reports start with only the platform name, wallet addresses, and communication evidence. Police cybercrime units are accustomed to working from this starting point. The more evidence you preserve — transaction IDs, screenshots, chat logs — the more useful your report is, even without knowing who is behind the operation.",
        },
        {
          question: "How long do I have to report?",
          answer:
            "Different deadlines apply for different paths. Card chargebacks typically have a 120-day window from transaction date, sometimes shorter. Bank wire reversals must be attempted within days, often hours. Police and regulator reports have no hard deadline, but evidence availability decreases over time — scam platforms go offline, chat logs get deleted, witnesses move on. File within the first week if at all possible.",
        },
      ],
    }),

  "/report": () =>
    renderStaticPage({
      path: "/report",
      title: "Report a Crypto Scam — Submit Evidence | CryptoKiller",
      description:
        "Report a crypto scam to CryptoKiller. Your confidential report helps us investigate fraudulent platforms, warn future victims, and build evidence for authorities.",
      h1: "Report a Crypto Scam",
      intro:
        "Submit a confidential report to the CryptoKiller research team. Your identity is never shared publicly — we do not publish reporter names, email addresses, or any identifying details unless you explicitly request otherwise. Reports are cross-referenced with our CryptoKiller ad-surveillance intelligence and feed directly into published investigations that warn future victims. This page explains what happens after you submit, what we do with the information, and what we cannot do.",
      sections: [
        {
          heading: "What to include in a report",
          paragraphs: [
            "The more specific the report, the more useful it is. You do not need to have all of this — send what you have. We will follow up by email if clarification is needed.",
          ],
          list: [
            "The platform name or brand as it appeared in the advertising, landing page, or chat messages.",
            "The domain or domains you were directed to (including any subdomains, URL shorteners, or redirect chains you can recall).",
            "How you were contacted or how you found the platform — ad network, social media platform, search result, direct message, phone call, email.",
            "The names or descriptions of any celebrities, public figures, or authorities whose likeness was used in the promotion.",
            "Any wallet addresses, bank account numbers, or payment-processor references you used to transfer funds.",
            "Screenshots of the platform dashboard, chat conversations, emails, or any other direct communications.",
            "A rough timeline — first contact, first deposit, moment you became suspicious.",
            "Your jurisdiction (country and region), so we know which regulator to cite.",
          ],
        },
        {
          heading: "What happens after you submit",
          paragraphs: [
            "Every report is reviewed by a member of our research team within 72 hours. If the brand is already in our investigation archive, your report is added to the evidence base and any new details update our threat score. If it is a new brand, it enters our investigation queue.",
            "We send a reply by email acknowledging the submission and explaining the next step. You will not be contacted by anyone claiming to represent CryptoKiller through any other channel — no phone calls, no social-media DMs, no follow-up asking for payment. If someone contacts you claiming to work with us and asking for money, treat it as a recovery scam (see our recovery guide).",
            "When an investigation based in part on your report is published, we notify you by email. Your name, email address, and identifying details never appear in the published investigation.",
          ],
        },
        {
          heading: "What we can and cannot do",
          paragraphs: [
            "We can investigate, publish, and warn. We can cross-reference your report against 22,000+ tracked brands and 84+ countries of ad surveillance. We can cite the regulators with jurisdiction over your case and link directly to their warning bulletins. We can coordinate with law enforcement when they ask.",
            "We cannot recover your funds. Nobody can guarantee fund recovery, and anyone who claims they can is running a second scam on top of the first one. We cannot file police reports on your behalf — that must come from you, through your national reporting channel. We cannot freeze wallets, reverse transactions, or negotiate with the scammer.",
            "If your primary need is fund recovery, see our recovery guide for the legitimate paths — chargebacks, exchange reporting, law enforcement. These are slower and less certain than recovery scammers advertise, but they are the only real options.",
          ],
        },
        {
          heading: "Confidentiality and privacy",
          paragraphs: [
            "Reports are stored in our internal intelligence system, which is accessed only by authorised research-team members under an NDA. Your identifying details are never published. Your email address is never shared with third parties, never added to a mailing list, and never sold.",
            "We may share report details with law enforcement or regulators when they make a specific request tied to an investigation they are running — but only with prior consent from you, and only to the extent legally required. If you request that your report be treated as fully confidential even from authorities, we honour that request.",
            "If you change your mind after submitting, email office@cryptokiller.org and we will delete the report from our intelligence system. Published investigation content based on multiple corroborated sources will remain, but your specific submission and any reference to it will be removed.",
          ],
        },
      ],
      faq: [
        {
          question: "Will my name appear in the investigation?",
          answer:
            "No. Reporter identities are never disclosed in published investigations. We may quote the substance of a report (for example, describing the deposit pattern you experienced) but without any identifying details. If you want to be quoted by name — as a victim speaking publicly about the scam — you must explicitly request it, and we will review the request before agreeing.",
        },
        {
          question: "I don't have much evidence — is it still worth reporting?",
          answer:
            "Yes. Even a partial report with just the brand name and one screenshot adds signal. When multiple reports cluster around the same brand, the aggregate picture becomes actionable even if each individual report is sparse. Report what you have.",
        },
        {
          question: "Do I need to report to the police too?",
          answer:
            "Yes — CryptoKiller does not file police reports on your behalf. If you have lost funds, a police report in your jurisdiction is the prerequisite for chargebacks, insurance claims, and any civil action. Our recovery guide lists the reporting channels for major jurisdictions.",
        },
        {
          question: "How long before I hear back?",
          answer:
            "Within 72 hours for the initial acknowledgement. Substantive investigation can take 1-6 weeks depending on complexity, existing evidence, and ongoing surveillance data. We email when an investigation based on your report is published.",
        },
        {
          question: "Can I submit a report about a platform that hasn't scammed me yet but looks suspicious?",
          answer:
            "Yes — preventative tips are welcome and valuable. Describe what made you suspicious (the advertising pattern, the celebrity endorsement, the platform interface, the deposit process). We treat these with the same confidentiality as victim reports.",
        },
      ],
    }),

  "/privacy": () =>
    renderStaticPage({
      path: "/privacy",
      title: "Privacy Policy — CryptoKiller",
      description:
        "CryptoKiller privacy policy. How we collect, use, and protect your information. GDPR and CCPA compliant. Aggregate analytics only — no advertising trackers.",
      h1: "Privacy Policy",
      intro:
        "This privacy policy explains what personal data CryptoKiller collects, why we collect it, how we store and protect it, who we share it with, and what rights you have over your data. It applies to all visitors of cryptokiller.org and to anyone who submits a report through our reporting form. This policy is written to comply with the European Union General Data Protection Regulation (GDPR), the California Consumer Privacy Act (CCPA) and its successor legislation, the UK Data Protection Act, and equivalent frameworks in the jurisdictions where our readers are based. Last updated: 2026-07-14.",
      sections: [
        {
          heading: "Who is the data controller",
          paragraphs: [
            "The data controller for cryptokiller.org is DEX Algo Technologies Pte Ltd., a company registered in Singapore. All questions about this privacy policy, data requests, or complaints should be directed to office@cryptokiller.org.",
            "For EU/UK data subjects, we have appointed a representative who can be contacted at the same email address. For CCPA requests from California residents, the verified-request process is described in the \"Your rights\" section below.",
          ],
        },
        {
          heading: "What information we collect",
          paragraphs: [
            "We practise data minimisation: we collect only what we need for the specific, disclosed purpose, and we keep it only as long as we need it.",
          ],
          list: [
            "When you submit a scam report through our reporting form, we collect the information you provide in that form — which typically includes your name or pseudonym, your email address, and the details of the scam incident. This is the only category of personal information we actively collect.",
            "Standard server access logs (IP address, user agent, referring URL, timestamp) are recorded for security, abuse prevention, and to detect infrastructure issues. These logs are retained for 30 days and then deleted.",
            "We use Google Analytics 4 to measure aggregate site usage (pages visited, device type, approximate region); Google Analytics 4 does not log or store IP addresses. We do not use advertising cookies, Facebook Pixel, or behavioural advertising pixels of any kind.",
            "We do not collect biometric data, precise geolocation, health information, or any special category of personal data under GDPR Article 9.",
            "We do not knowingly collect personal information from children under 16 years of age. If you believe a minor has submitted information to us, please contact office@cryptokiller.org and we will delete it.",
          ],
        },
        {
          heading: "Why we collect it — our legal basis",
          paragraphs: [
            "Under GDPR Article 6, we rely on the following legal bases:",
          ],
          list: [
            "Consent (Article 6(1)(a)) — when you submit a scam report, you consent to us processing the details of that report for the specific purpose of investigating and publishing about the brand in question.",
            "Legitimate interest (Article 6(1)(f)) — for server access logs and basic site operation. Our legitimate interest is in maintaining site security and detecting infrastructure abuse, balanced against your privacy interests. IP addresses are not used for profiling or advertising.",
            "Legal obligation (Article 6(1)(c)) — when law enforcement or a regulator makes a legally binding request for specific information, we comply with the minimum disclosure required by law.",
          ],
        },
        {
          heading: "How we share your information",
          paragraphs: [
            "We do not sell personal information. We do not share personal information with advertisers, data brokers, or marketing services. We do not license our data.",
          ],
          list: [
            "Reporter information is shared only with the CryptoKiller research team, bound by internal NDAs.",
            "Reporter information may be shared with law enforcement or regulators when they make a specific legal request tied to an active investigation — with prior notice to you where legally permitted.",
            "Server access logs may be provided to law enforcement pursuant to a valid subpoena or legal process.",
            "We use a small number of service providers (email hosting, server hosting) that act as data processors under our instructions. These processors are under GDPR-compliant Data Processing Agreements and do not use the data for their own purposes.",
          ],
        },
        {
          heading: "How long we keep it",
          paragraphs: [
            "Reports are retained in our internal intelligence system for as long as they remain relevant to an ongoing or archived investigation. You can request deletion at any time by emailing office@cryptokiller.org — see the \"Your rights\" section.",
            "Server access logs are retained for 30 days and then deleted.",
            "Email correspondence with you is retained for three years or until you request deletion, whichever comes first.",
          ],
        },
        {
          heading: "Your rights",
          paragraphs: [
            "Under GDPR, CCPA, and equivalent frameworks, you have the following rights with respect to your personal information:",
          ],
          list: [
            "Right of access — you can request a copy of any personal information we hold about you.",
            "Right to rectification — you can request correction of inaccurate personal information.",
            "Right to erasure (\"right to be forgotten\") — you can request deletion of your personal information. We honour erasure requests in full for reporter submissions and email correspondence.",
            "Right to restriction — you can request that we stop processing your information while a dispute is being resolved.",
            "Right to object — you can object to processing based on legitimate interest.",
            "Right to data portability — you can request a copy of your information in a machine-readable format.",
            "For California residents under CCPA — the right to know what personal information is collected, the right to delete personal information, the right to opt out of sale (we do not sell personal information regardless), and the right to non-discrimination for exercising these rights.",
            "Right to lodge a complaint with your data protection authority if you believe we have mishandled your information. The lead supervisory authority for our EU/UK representative is available on request.",
          ],
        },
        {
          heading: "How we protect your information",
          paragraphs: [
            "Transport encryption — all traffic to cryptokiller.org is served over HTTPS with modern TLS.",
            "Storage encryption — our databases are encrypted at rest. Reporter submissions are additionally encrypted with a separate key held only by the research team.",
            "Access controls — only named research-team members with NDAs and multi-factor authentication can access reporter data. Access is logged and audited.",
            "Data minimisation — we simply do not collect what we do not need. The less data we hold, the less there is to lose in a worst-case scenario.",
          ],
        },
        {
          heading: "Changes to this policy",
          paragraphs: [
            "We update this policy when our practices change or when legal requirements change. Material changes are announced at the top of this page and by email to anyone who has submitted a report. The last-updated date at the top of this policy is always current.",
          ],
        },
      ],
      faq: [
        {
          question: "Do you use Google Analytics?",
          answer:
            "Yes. We use Google Analytics 4 to understand aggregate site usage — pages visited, device type, and approximate region. Google Analytics 4 does not log or store IP addresses. We do not use Facebook Pixel, advertising trackers, or session-recording tools. Standard server access logs are retained for 30 days.",
        },
        {
          question: "Do you use cookies?",
          answer:
            "We use a minimal set of technical cookies required for the site to function, plus Google Analytics cookies (such as _ga) used solely to measure aggregate site usage. We do not use marketing cookies or third-party advertising cookies.",
        },
        {
          question: "If I submit a report, can I later delete it?",
          answer:
            "Yes. Email office@cryptokiller.org requesting deletion of your report, and we will remove it from our intelligence system within 30 days. Published investigation content based on multiple corroborated sources may remain, but your specific submission and any reference to it will be removed.",
        },
        {
          question: "How do I exercise my GDPR or CCPA rights?",
          answer:
            "Email office@cryptokiller.org with your request. For erasure, access, rectification, and portability requests, we respond within 30 days (or one month under GDPR). We may ask you to verify your identity before processing substantive requests to prevent impersonation.",
        },
        {
          question: "Do you sell personal information?",
          answer:
            "No. We do not sell personal information. We do not share personal information with advertisers, marketers, or data brokers. This is as true for CCPA as it is for any other framework — our business model does not depend on user data.",
        },
      ],
    }),

  "/terms": () =>
    renderStaticPage({
      path: "/terms",
      title: "Terms of Service — CryptoKiller",
      description:
        "CryptoKiller terms of service. Rules governing use of our crypto scam investigation platform, report submissions, and published content.",
      h1: "Terms of Service",
      intro:
        "These terms govern your use of cryptokiller.org and all services we provide. By using the site, browsing investigations, or submitting a report, you agree to the terms described here. If you do not agree with any part of these terms, please do not use the site. These terms apply to all visitors worldwide, with jurisdiction-specific provisions where relevant. Last updated: 2026-04-24.",
      sections: [
        {
          heading: "Who we are",
          paragraphs: [
            "cryptokiller.org is operated by DEX Algo Technologies Pte Ltd., a company registered in Singapore. References to \"CryptoKiller\", \"we\", \"us\", or \"our\" in these terms refer to DEX Algo Technologies Pte Ltd. and its authorised representatives. References to \"you\" or \"your\" refer to the individual or entity accessing the site.",
          ],
        },
        {
          heading: "Nature of our content",
          paragraphs: [
            "CryptoKiller publishes evidence-based investigations into cryptocurrency-related brands, products, and advertising campaigns. Our investigations draw conclusions — including threat scores and verbal characterisations such as \"scam\", \"high risk\", or \"confirmed fraudulent\" — from the evidence cited in each investigation. These conclusions are our editorial assessment based on the evidence available at the time of publication.",
            "Our content is not financial advice, not investment advice, and not legal advice. We do not recommend specific investments, and we do not certify any product as safe. A brand we have not investigated, or that we have assessed as low risk, is not endorsed by us — absence of a CryptoKiller investigation is not a signal of legitimacy.",
            "Investigations are updated when new evidence emerges. The latest version of any investigation is the version currently served at its canonical URL. We do not guarantee that archived snapshots of earlier versions reflect our current assessment.",
          ],
        },
        {
          heading: "Content licensing and usage",
          paragraphs: [
            "Our investigations, methodology documentation, and related written content are protected by copyright and are the property of DEX Algo Technologies Pte Ltd. You may:",
          ],
          list: [
            "Read, share, and reference our content for personal, educational, and journalistic purposes.",
            "Quote short excerpts with attribution to CryptoKiller and a link to the original source.",
            "Link to our investigations from your own site, blog, forum post, or social media.",
            "Use our published evidence — including the threat scores and red flag summaries — as a starting point for your own due diligence.",
          ],
        },
        {
          heading: "What you may not do",
          paragraphs: [
            "The following are prohibited uses of the site and its content:",
          ],
          list: [
            "Wholesale reproduction of investigation content on other sites, with or without attribution. Quote short excerpts, link to the original — do not republish full investigations.",
            "Automated scraping or crawling of the site at rates that burden our infrastructure, including bulk-downloading investigation content or evidence archives. Reasonable crawling by search engines and AI answer systems is welcomed and explicitly permitted by our robots.txt.",
            "Using our brand name, logo, or reputation to imply endorsement of any product, service, or platform.",
            "Submitting fabricated scam reports, reports about non-scam parties intended to harass, or reports designed to manipulate our threat scores for competitive or financial reasons.",
            "Any use of the site that attempts to circumvent security controls, access unauthorised data, or disrupt service for other users.",
            "Use of the site content to train machine-learning models for commercial systems without a separate agreement. AI answer engines and search systems citing our investigations in response to user queries are explicitly welcomed; bulk training on our content without attribution or permission is not.",
          ],
        },
        {
          heading: "Report submissions",
          paragraphs: [
            "When you submit a report through our reporting form, you represent that the information you provide is accurate to the best of your knowledge. You grant CryptoKiller a non-exclusive, royalty-free licence to use the submitted information for the purpose of investigation and publication, subject to the confidentiality commitments in our privacy policy.",
            "You retain all rights to your own underlying information. You can request deletion of your submission at any time — see the privacy policy for the procedure.",
            "We reserve the right to decline to publish or investigate based on submitted reports, without obligation to explain the specific decision. Submission does not guarantee investigation.",
          ],
        },
        {
          heading: "Disclaimer of warranties",
          paragraphs: [
            "The site and its content are provided \"as is\" and \"as available\". To the maximum extent permitted by applicable law, we disclaim all warranties — express, implied, or statutory — including but not limited to warranties of merchantability, fitness for a particular purpose, and non-infringement.",
            "We do not warrant that our investigations cover every scam, that our threat scores are absolute measures of risk, or that the absence of an investigation means a platform is legitimate. Due diligence beyond CryptoKiller is always your responsibility before making any financial decision.",
            "We do not warrant that the site will be uninterrupted, error-free, or free of viruses or other harmful components — though we make reasonable efforts to ensure all three.",
          ],
        },
        {
          heading: "Limitation of liability",
          paragraphs: [
            "To the maximum extent permitted by law, CryptoKiller and its operators, employees, and representatives are not liable for any indirect, incidental, special, consequential, or punitive damages arising from your use of the site, inability to use the site, or reliance on any content we publish.",
            "If despite the above disclaimers a court finds we are liable to you, our total aggregate liability is limited to USD 100 or the amount you have paid us in the preceding twelve months, whichever is greater. Since we do not charge users of the site, USD 100 is the typical maximum.",
            "Some jurisdictions do not permit certain liability limitations. In those jurisdictions, the limitations above apply to the maximum extent permitted by applicable law.",
          ],
        },
        {
          heading: "Governing law and dispute resolution",
          paragraphs: [
            "These terms are governed by the laws of Singapore, without regard to conflict-of-laws principles. Disputes arising from these terms or your use of the site are subject to the exclusive jurisdiction of the courts of Singapore — except that, where local consumer-protection law grants you non-waivable rights to bring claims in your local courts, those rights are not affected.",
            "Before pursuing any formal legal action, you agree to first contact us in good faith at office@cryptokiller.org and allow us 30 days to resolve the dispute informally.",
          ],
        },
        {
          heading: "Changes to these terms",
          paragraphs: [
            "We may update these terms as our practices or legal requirements change. Material changes are announced at the top of this page, and the last-updated date is always current. Continued use of the site after material changes constitutes acceptance of the new terms. If you do not agree with updated terms, please discontinue use of the site.",
          ],
        },
        {
          heading: "Contact",
          paragraphs: [
            "For any question about these terms, including dispute resolution, correction requests, or licensing queries, contact office@cryptokiller.org.",
          ],
        },
      ],
      faq: [
        {
          question: "Can I republish CryptoKiller investigations on my site?",
          answer:
            "No — wholesale republication of investigations is not permitted. You may quote short excerpts (a few sentences) with attribution and a link to the original source, and you may freely link to our investigations from your content. If you are a journalist or researcher requiring broader reproduction rights, contact office@cryptokiller.org to discuss a specific arrangement.",
        },
        {
          question: "Can AI systems cite your investigations?",
          answer:
            "Yes. AI search and answer systems (Google AI Overviews, ChatGPT Search, Perplexity, and similar) citing our investigations in response to user queries are explicitly welcomed. We publish with structured data specifically to make this citation accurate and attributed. Bulk-scraping our content to train models without attribution or agreement, however, is not permitted.",
        },
        {
          question: "What if I disagree with a threat score you've assigned to a brand?",
          answer:
            "The correction path is email office@cryptokiller.org with the investigation URL and a specific, evidence-based explanation of what you believe is incorrect. We review every correction request on its merits, regardless of who it comes from. We do not charge for corrections and we do not condition them on any form of payment or quiet agreement.",
        },
        {
          question: "If I suffer a financial loss based on trusting or not trusting a CryptoKiller investigation, are you liable?",
          answer:
            "No. Our content is editorial assessment based on cited evidence. It is not financial advice, and we disclaim liability for losses arising from reliance on our content. Any investment decision requires your own due diligence beyond CryptoKiller, including consulting the primary regulatory sources we cite and, where appropriate, qualified professional advisors.",
        },
        {
          question: "How do I report a legal or copyright concern?",
          answer:
            "Email office@cryptokiller.org with the URL of the content at issue and a clear description of the concern. For copyright claims, please include the specific material you claim is infringed, your contact information, and a good-faith statement that you are the rightsholder or authorised to act on their behalf. We review all legal notices promptly and act in accordance with the applicable copyright law.",
        },
      ],
    }),
};

export async function renderPage(rawPath: string): Promise<RenderResult> {
  const [pathOnly, queryString = ""] = rawPath.split("?");
  const search = new URLSearchParams(queryString);
  const cleaned = pathOnly.replace(/\/+$/, "") || "/";

  if (cleaned === "/") return renderHome();
  if (cleaned === "/investigations") return renderInvestigationsList(search);
  if (cleaned === "/blog") return renderBlogList();

  const reviewMatch = cleaned.match(/^\/review\/([^/]+)$/);
  if (reviewMatch) return renderReview(decodeURIComponent(reviewMatch[1]));

  // Locale-prefixed review routes — /it/review/:slug, /pt-br/review/:slug,
  // etc. The URL segment is lowercase; we normalise to BCP-47 canonical
  // case before forwarding to renderReview so the DB lookup (which stores
  // canonical case in review_translations.locale) succeeds. Unsupported
  // locale segments don't match this regex and fall through to NotFound.
  const localeReviewMatch = cleaned.match(/^\/(it|es|de|fr|pt-br)\/review\/([^/]+)$/);
  if (localeReviewMatch) {
    const urlLocale = localeReviewMatch[1];
    const canonicalLocale = TRANSLATION_LOCALE_CANONICAL[urlLocale];
    return renderReview(
      decodeURIComponent(localeReviewMatch[2]),
      { locale: canonicalLocale },
    );
  }

  const blogMatch = cleaned.match(/^\/blog\/([^/]+)$/);
  if (blogMatch) return renderBlogPost(decodeURIComponent(blogMatch[1]));

  const authorMatch = cleaned.match(/^\/author\/([^/]+)$/);
  if (authorMatch) return await renderAuthor(decodeURIComponent(authorMatch[1]));

  const staticHandler = STATIC_PAGES[cleaned];
  if (staticHandler) return staticHandler();

  return renderNotFound(cleaned);
}
