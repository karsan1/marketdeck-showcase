/**
 * MarketDeck Showcase — Example 02: Deterministic News Intelligence & Event Clustering Engine
 *
 * Origin: Sanitized excerpt from `lib/news-intelligence/engine.ts`.
 *
 * Demonstrates:
 * - Strict URL canonicalization (HTTPS-only, credential rejection, tracking-parameter stripping).
 * - Deterministic 12-rule corporate-event classification with commentary/rumor demotion.
 * - 48-hour event clustering with stable SHA-256 event IDs and provenance continuity.
 * - Portfolio/watchlist-aware briefing ranking without external LLM inference latency or cost.
 *
 * Omitted Dependencies:
 * - Symbol validation helpers (`@/lib/validation`) are inlined as minimal equivalents below.
 * - PostgreSQL persistence (`./persistence`) and Finnhub news fetcher (`./index-server`) are omitted.
 */

import { createHash } from "node:crypto";

export type Category =
  | "analyst_rating"
  | "guidance_change"
  | "merger_acquisition"
  | "earnings_results"
  | "sec_filing"
  | "regulatory_legal"
  | "capital_raise"
  | "dividend_buyback"
  | "leadership"
  | "product_operations"
  | "macro_sector"
  | "other";

export type EvidenceStatus = "reported_secondary" | "unconfirmed" | "insufficient_data";

export interface NewsSource {
  sourceId: string;
  publisher: string;
  title: string;
  url: string;
  publishedAt: string;
}

export interface Candidate extends NewsSource {
  canonicalUrl: string;
  retrievedAt: string;
  symbols: string[];
}

export interface NewsEvent {
  schemaVersion: 1;
  eventId: string;
  headline: string;
  symbols: string[];
  category: Category;
  evidenceStatus: EvidenceStatus;
  importance: {
    score: number;
    tier: "High" | "Moderate" | "Low";
    reasons: string[];
    ruleVersion: string;
  };
  impactDirection: "unclear";
  publishedAt: string;
  firstSeenAt: string;
  updatedAt: string;
  sources: NewsSource[];
}

export interface BriefingEvent extends NewsEvent {
  relationship: "owned" | "watched" | "market";
  displayRank: number;
  whyShown: string;
}

const HOUR = 3_600_000;
const MAX_CANDIDATES = 250;
const TRACKING_PARAMS = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid)$/i;

const normalizeSymbol = (raw: string) => raw.trim().toUpperCase();
const isValidSymbol = (symbol: string) => /^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol);

function articleUrl(value: unknown): { original: string; canonical: string } | undefined {
  if (typeof value !== "string" || value.length > 4096) return;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return;
    const original = url.href;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    return { original, canonical: url.href };
  } catch {
    return;
  }
}

export function normalizeCandidates(value: unknown, symbol: string, now = Date.now()): Candidate[] {
  if (!Array.isArray(value)) throw new Error("Malformed company news response");
  const candidates = value.flatMap((entry): Candidate[] => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const { id, headline, url, datetime, source, related } = entry as Record<string, unknown>;
    const link = articleUrl(url);
    if (
      !Number.isSafeInteger(id) ||
      typeof headline !== "string" ||
      !headline.trim() ||
      !link ||
      typeof datetime !== "number" ||
      !Number.isSafeInteger(datetime) ||
      datetime * 1000 < now - 8 * 24 * HOUR ||
      datetime * 1000 > now + HOUR
    ) {
      return [];
    }
    const relatedSymbols =
      typeof related === "string"
        ? related.split(",").map(normalizeSymbol).filter(isValidSymbol)
        : [];
    if (typeof related === "string" && related.trim() && !relatedSymbols.includes(symbol)) return [];
    return [
      {
        sourceId: `provider:${id}`,
        title: headline.trim().slice(0, 500),
        publisher:
          typeof source === "string" ? source.trim().slice(0, 100) || "Unknown source" : "Unknown source",
        url: link.original,
        canonicalUrl: link.canonical,
        publishedAt: new Date(datetime * 1000).toISOString(),
        retrievedAt: new Date(now).toISOString(),
        symbols: [symbol],
      },
    ];
  });

  if (value.length && !candidates.length) throw new Error("Company news contained no valid articles");
  return candidates
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.sourceId.localeCompare(b.sourceId))
    .slice(0, MAX_CANDIDATES);
}

const EVENT_RULES: ReadonlyArray<[Category, RegExp, number, string]> = [
  ["analyst_rating", /\b(?:analyst|brokerage)\b.*\b(?:upgrades?|downgrades?|price target|initiates coverage)\b|\b(?:upgrades?|downgrades?)\b.*\b(?:buy|sell|hold|neutral|outperform)\b/i, 35, "Analyst rating or price-target language in the headline."],
  ["guidance_change", /\b(?:raises?|cuts?|lowers?|revises?|withdraws?|updates?)\b.{0,45}\b(?:guidance|forecast|outlook)\b/i, 80, "Headline reports a change to company guidance or outlook."],
  ["merger_acquisition", /\b(?:announces?|agrees? to|completes?)\b.{0,40}\b(?:merger|acquisition|acquire|buyout)\b/i, 80, "Headline reports a merger or acquisition announcement."],
  ["earnings_results", /\b(?:reports?|posts?|announces?)\b.{0,45}\b(?:earnings|financial results|quarterly results)\b/i, 65, "Headline reports company earnings or financial results."],
  ["sec_filing", /\b(?:files?|filing|form)\b.{0,24}\b(?:8-K|10-K|10-Q|S-1)\b/i, 50, "Headline identifies an SEC filing."],
  ["regulatory_legal", /\b(?:FDA (?:approves?|rejects?|decision)|antitrust lawsuit|regulatory action|files? for bankruptcy)\b/i, 65, "Headline reports a legal or regulatory action."],
  ["capital_raise", /\b(?:announces?|prices?|closes?)\b.{0,42}\b(?:stock offering|debt offering|public offering|capital raise|private placement)\b/i, 65, "Headline reports a financing announcement."],
  ["dividend_buyback", /\b(?:declares?|raises?|cuts?|authorizes?|announces?)\b.{0,40}\b(?:dividend|buyback|share repurchase)\b/i, 50, "Headline reports a dividend or share-repurchase action."],
  ["leadership", /\b(?:(?:appoints?|names?)\b.{0,35}\b(?:CEO|CFO)|(?:CEO|CFO)\b.{0,25}\b(?:resigns?|steps down))\b/i, 50, "Headline reports a change in executive leadership."],
  ["product_operations", /\b(?:recalls?|suspends? production|plant shutdown)\b/i, 50, "Headline reports a product recall or operational disruption."],
  ["product_operations", /\b(?:launches?|unveils?)\b/i, 35, "Headline reports a product or commercial announcement."],
  ["macro_sector", /\b(?:Fed rate decision|central bank rate decision|inflation report)\b/i, 35, "Headline describes a macroeconomic release or decision."],
];

export function classify(article: NewsSource): Pick<NewsEvent, "category" | "evidenceStatus" | "importance"> {
  const uncertain = /\b(?:rumou?rs?|unconfirmed|speculat\w+|might|could|may|reportedly considering|denies)\b/i.test(article.title);
  const commentary = /\b(?:analyst says|opinion|what to expect|preview|should you|could mean)\b|\?\s*$|[“”"]/i.test(article.title);
  const [category, , base, reason] =
    (!commentary && EVENT_RULES.find(([, pattern]) => pattern.test(article.title))) ||
    (["other", /./, 10, "Headline provides limited evidence of a specific company event."] as const);

  const evidenceStatus: EvidenceStatus = uncertain
    ? "unconfirmed"
    : article.publisher === "Unknown source" || category === "other"
      ? "insufficient_data"
      : "reported_secondary";

  const score = Math.min(
    84,
    Math.max(0, base - (uncertain ? 15 : 0) - (evidenceStatus === "insufficient_data" && base > 10 ? 25 : 0)),
  );

  return {
    category,
    evidenceStatus,
    importance: {
      score,
      tier: score >= 65 ? "High" : score >= 40 ? "Moderate" : "Low",
      reasons: [
        reason,
        uncertain
          ? "Headline contains uncertainty or speculation."
          : evidenceStatus === "reported_secondary"
            ? "Attributed report from the news feed."
            : "Available metadata provides limited evidence.",
      ],
      ruleVersion: "news-rules-v1",
    },
  };
}

function headlineKey(title: string): string {
  return title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}$%]+/gu, " ").trim();
}

export function clusterEvents(candidates: Candidate[], previous: NewsEvent[] = []): NewsEvent[] {
  const groups: Candidate[][] = [];
  const classifications = new Map(candidates.map((article) => [article, classify(article)]));
  const keys = new Map(candidates.map((article) => [article, headlineKey(article.title)]));
  const ordered = [...candidates].sort(
    (a, b) => a.publishedAt.localeCompare(b.publishedAt) || a.sourceId.localeCompare(b.sourceId),
  );

  for (const article of ordered) {
    const match = groups.find(
      ([first, ...others]) =>
        [first, ...others].some(
          (member) => article.sourceId === member.sourceId || article.canonicalUrl === member.canonicalUrl,
        ) ||
        (article.symbols.some((symbol) => first.symbols.includes(symbol)) &&
          Date.parse(article.publishedAt) - Date.parse(first.publishedAt) <= 48 * HOUR &&
          keys.get(article) === keys.get(first) &&
          classifications.get(article)?.category === classifications.get(first)?.category &&
          classifications.get(article)?.evidenceStatus === classifications.get(first)?.evidenceStatus),
    );
    if (match) match.push(article);
    else groups.push([article]);
  }

  const used = new Set<string>();
  return groups.map((group) => {
    const seenIds = new Set<string>();
    const seenUrls = new Set<string>();
    const articles = group.filter((a) => {
      if (seenIds.has(a.sourceId) || seenUrls.has(a.canonicalUrl)) return false;
      seenIds.add(a.sourceId);
      seenUrls.add(a.canonicalUrl);
      return true;
    });

    const first = articles[0];
    const old = previous.find(
      (event) =>
        !used.has(event.eventId) &&
        event.sources.some((source) =>
          articles.some(
            (article) =>
              article.sourceId === source.sourceId ||
              article.canonicalUrl === articleUrl(source.url)?.canonical,
          ),
        ),
    );

    const eventId =
      old?.eventId ?? `evt_${createHash("sha256").update(first.canonicalUrl).digest("hex").slice(0, 32)}`;
    used.add(eventId);

    const classification = classify(first);
    const materialChange =
      old && (old.category !== classification.category || old.evidenceStatus !== classification.evidenceStatus);

    return {
      schemaVersion: 1,
      eventId,
      headline: first.title,
      symbols: [...new Set(group.flatMap((article) => article.symbols))].sort(),
      ...classification,
      impactDirection: "unclear",
      publishedAt: old && old.publishedAt < first.publishedAt ? old.publishedAt : first.publishedAt,
      firstSeenAt: old?.firstSeenAt ?? first.retrievedAt,
      updatedAt: materialChange ? first.retrievedAt : old?.updatedAt ?? first.retrievedAt,
      sources: articles.map(({ sourceId, publisher, title, url, publishedAt }) => ({
        sourceId,
        publisher,
        title,
        url,
        publishedAt,
      })),
    };
  });
}

export function rankBriefing(
  events: NewsEvent[],
  owned: Set<string>,
  watched: Set<string>,
  now: number,
): BriefingEvent[] {
  return events
    .map((event): BriefingEvent => {
      const ownedSymbol = event.symbols.find((symbol) => owned.has(symbol));
      const watchedSymbol = event.symbols.find((symbol) => watched.has(symbol));
      const freshness = Math.min(100, Math.max(0, 100 * (1 - (now - Date.parse(event.publishedAt)) / (48 * HOUR))));
      const relevance = ownedSymbol ? 100 : watchedSymbol ? 70 : 20;
      return {
        ...event,
        relationship: ownedSymbol ? "owned" : watchedSymbol ? "watched" : "market",
        displayRank: Math.round(0.65 * event.importance.score + 0.25 * relevance + 0.10 * freshness),
        whyShown: ownedSymbol
          ? `You own ${ownedSymbol}.`
          : watchedSymbol
            ? `${watchedSymbol} is on your watchlist.`
            : "Market context.",
      };
    })
    .sort(
      (a, b) =>
        b.displayRank - a.displayRank ||
        b.publishedAt.localeCompare(a.publishedAt) ||
        a.eventId.localeCompare(b.eventId),
    );
}
