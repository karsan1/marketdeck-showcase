import test from "node:test";
import assert from "node:assert/strict";
import {
  classify,
  clusterEvents,
  normalizeCandidates,
  rankBriefing,
} from "../examples/02-news-intelligence-engine.ts";

const NOW = Date.parse("2026-10-24T16:00:00.000Z");

test("normalizeCandidates enforces HTTPS, strips tracking params, and filters unrelated symbols", () => {
  const raw = [
    {
      id: 101,
      headline: "Sample Corp Raises Full-Year Revenue Guidance",
      url: "https://news.example.com/article/101?utm_source=feed&fbclid=abc&ref=ok#section",
      datetime: Math.floor((NOW - 2 * 3_600_000) / 1000),
      source: "Example Wire",
      related: "AAPL,MSFT",
    },
    {
      id: 102,
      headline: "Insecure HTTP link should be rejected",
      url: "http://news.example.com/article/102",
      datetime: Math.floor((NOW - 3_600_000) / 1000),
      source: "Example Wire",
      related: "AAPL",
    },
    {
      id: 103,
      headline: "Unrelated ticker should be rejected",
      url: "https://news.example.com/article/103",
      datetime: Math.floor((NOW - 3_600_000) / 1000),
      source: "Example Wire",
      related: "NVDA",
    },
  ];

  const normalized = normalizeCandidates(raw, "AAPL", NOW);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].canonicalUrl, "https://news.example.com/article/101?ref=ok");
  assert.equal(normalized[0].sourceId, "provider:101");
});

test("classify distinguishes high-signal corporate events from commentary and unconfirmed rumors", () => {
  const guidance = classify({
    sourceId: "provider:1",
    publisher: "Example Wire",
    title: "Sample Corp Raises Full-Year Revenue Guidance",
    url: "https://news.example.com/1",
    publishedAt: new Date(NOW).toISOString(),
  });
  assert.equal(guidance.category, "guidance_change");
  assert.equal(guidance.evidenceStatus, "reported_secondary");
  assert.equal(guidance.importance.score, 80);
  assert.equal(guidance.importance.tier, "High");

  const rumor = classify({
    sourceId: "provider:2",
    publisher: "Example Wire",
    title: "Sample Corp Reportedly Considering Acquisition of Rival",
    url: "https://news.example.com/2",
    publishedAt: new Date(NOW).toISOString(),
  });
  assert.equal(rumor.evidenceStatus, "unconfirmed");
  assert.ok(rumor.importance.score <= 65);

  const commentary = classify({
    sourceId: "provider:3",
    publisher: "Example Wire",
    title: "Should You Buy Sample Corp Before Quarterly Earnings?",
    url: "https://news.example.com/3",
    publishedAt: new Date(NOW).toISOString(),
  });
  assert.equal(commentary.category, "other");
  assert.equal(commentary.importance.score, 10);
  assert.equal(commentary.importance.tier, "Low");
});

test("clusterEvents deduplicates within 48h, preserves stable eventId, and rankBriefing prioritizes owned holdings", () => {
  const raw = [
    {
      id: 201,
      headline: "Sample Corp Raises Full-Year Revenue Guidance",
      url: "https://wire-a.example.com/story?utm_medium=rss",
      datetime: Math.floor((NOW - 4 * 3_600_000) / 1000),
      source: "Wire A",
      related: "AAPL",
    },
    {
      id: 202,
      headline: "Sample Corp Raises Full-Year Revenue Guidance!",
      url: "https://wire-b.example.com/story",
      datetime: Math.floor((NOW - 2 * 3_600_000) / 1000),
      source: "Wire B",
      related: "AAPL",
    },
    {
      id: 203,
      headline: "Other Firm Files Form 10-Q Quarterly Report",
      url: "https://wire-a.example.com/10q",
      datetime: Math.floor((NOW - 1 * 3_600_000) / 1000),
      source: "Wire A",
      related: "MSFT",
    },
  ];

  const aaplCandidates = normalizeCandidates(raw.slice(0, 2), "AAPL", NOW);
  const msftCandidates = normalizeCandidates(raw.slice(2), "MSFT", NOW);
  const events = clusterEvents([...aaplCandidates, ...msftCandidates]);

  assert.equal(events.length, 2);
  const guidanceEvent = events.find((e) => e.category === "guidance_change")!;
  assert.equal(guidanceEvent.sources.length, 2);
  assert.equal(guidanceEvent.impactDirection, "unclear");

  // Re-clustering with previous events preserves the exact stable eventId.
  const reclustered = clusterEvents([...aaplCandidates, ...msftCandidates], events);
  assert.equal(
    reclustered.find((e) => e.category === "guidance_change")!.eventId,
    guidanceEvent.eventId,
  );

  const ranked = rankBriefing(events, new Set(["AAPL"]), new Set(["MSFT"]), NOW);
  assert.equal(ranked[0].relationship, "owned");
  assert.equal(ranked[0].whyShown, "You own AAPL.");
  assert.equal(ranked[1].relationship, "watched");
  assert.ok(ranked[0].displayRank > ranked[1].displayRank);
});
