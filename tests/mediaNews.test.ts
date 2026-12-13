import { describe, test, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../server/migrations/runner';
import {
  cleanHeadlineAndSource,
  parseRssItems,
  clusterAndRankItems,
  classifySubsection,
  computeStoryDiffRatio,
  archiveWireIfEligible,
  getMediaArchiveSummaries,
  type MediaNewsArticle,
  type RawFeedItem,
} from '../server/mediaNews';

describe('mediaNews automated aggregation & ranking', () => {
  test('cleanHeadlineAndSource extracts Google News publisher suffix cleanly', () => {
    const res = cleanHeadlineAndSource(
      'Radiohead Announce Surprise 2027 European Tour - Pitchfork',
      'Google News',
      'google_news'
    );
    expect(res.title).toBe('Radiohead Announce Surprise 2027 European Tour');
    expect(res.sourceName).toBe('Pitchfork');
  });

  test('parseRssItems extracts Google News and direct RSS thumbnails cleanly', () => {
    const nowRfc = new Date().toUTCString();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
      <channel>
        <item>
          <title><![CDATA[Tame Impala Drops New Album &#8216;Currents II&#8217; - Rolling Stone]]></title>
          <link>https://news.google.com/rss/articles/abc123</link>
          <pubDate>${nowRfc}</pubDate>
          <source url="https://www.rollingstone.com">Rolling Stone</source>
          <media:thumbnail url="https://example.com/tame.jpg" />
        </item>
      </channel>
    </rss>`;

    const items = parseRssItems(xml, {
      id: 'gn-test',
      url: 'https://news.google.com/rss',
      sourceName: 'Google News',
      feedKind: 'google_news',
      hintSubsection: 'headlines',
    });

    expect(items.length).toBe(1);
    expect(items[0]?.title).toBe("Tame Impala Drops New Album ‘Currents II’");
    expect(items[0]?.sourceName).toBe('Rolling Stone');
    expect(items[0]?.imageUrl).toBe('https://example.com/tame.jpg');
  });

  test('clusterAndRankItems ranks multi-outlet stories above single-outlet stories automatically', () => {
    const now = Date.now();
    const recentIso = new Date(now - 2 * 3600 * 1000).toUTCString();
    const items: RawFeedItem[] = [
      {
        title: 'Universal Music Group Acquires Independent Catalog for $1.2 Billion',
        link: 'https://www.musicbusinessworldwide.com/umg-deal',
        pubDate: recentIso,
        summary: 'Major streaming and catalog acquisition shakes the music industry.',
        sourceName: 'Music Business Worldwide',
        sourceUrl: 'https://www.musicbusinessworldwide.com',
        imageUrl: 'https://example.com/umg.jpg',
        feedKind: 'music_press',
        hintSubsection: 'business',
      },
      {
        title: 'Universal Music Group acquires independent catalog in $1.2B deal',
        link: 'https://news.google.com/rss/articles/umg1',
        pubDate: recentIso,
        summary: '',
        sourceName: 'Billboard',
        sourceUrl: 'https://www.billboard.com',
        feedKind: 'google_news',
        hintSubsection: 'business',
      },
      {
        title: 'Universal Music acquires indie catalog for $1.2 billion',
        link: 'https://news.google.com/rss/articles/umg2',
        pubDate: recentIso,
        summary: '',
        sourceName: 'Financial Times',
        sourceUrl: 'https://www.ft.com',
        feedKind: 'google_news',
        hintSubsection: 'headlines',
      },
      {
        title: 'Local indie band releases three-track live session EP on Friday',
        link: 'https://example.com/local-ep',
        pubDate: recentIso,
        summary: 'A quiet acoustic live session recorded in Portland.',
        sourceName: 'Indie Blog',
        sourceUrl: 'https://example.com',
        feedKind: 'music_press',
        hintSubsection: 'releases',
      },
    ];

    const ranked = clusterAndRankItems(items, ['Universal Music', 'Daft Punk'], now);
    expect(ranked.length).toBe(2);
    expect(ranked[0]?.clusterSize).toBe(3);
    expect(ranked[0]?.subsection).toBe('business');
    expect(ranked[0]?.importanceScore).toBeGreaterThan(ranked[1]!.importanceScore);
    expect(ranked[0]?.relatedSources.length).toBe(3);
  });

  test('classifySubsection routes music stories into appropriate FT-style subsections', () => {
    const base: Omit<RawFeedItem, 'title' | 'summary' | 'hintSubsection'> = {
      link: 'https://example.com/story',
      pubDate: new Date().toUTCString(),
      sourceName: 'Pitchfork',
      sourceUrl: 'https://pitchfork.com',
      feedKind: 'music_press',
    };

    expect(
      classifySubsection({
        ...base,
        title: 'Coachella 2027 Lineup & World Tour Dates Revealed',
        summary: 'Festival headliners set for April stadium shows.',
        hintSubsection: 'headlines',
      })
    ).toBe('live');

    expect(
      classifySubsection({
        ...base,
        title: 'Moog Announces New Analog Synthesizer With Ableton Link',
        summary: 'Studio hardware update for electronic music production.',
        hintSubsection: 'headlines',
      })
    ).toBe('tech');
  });

  test('computeStoryDiffRatio measures unique stories including near-duplicate headlines', () => {
    const day1 = [
      { id: 's1', title: 'Radiohead Announce 2027 World Tour Dates' },
      { id: 's2', title: 'Universal Music Group Acquires Indie Catalog' },
      { id: 's3', title: 'Coachella Reveals Spring Festival Headliners' },
      { id: 's4', title: 'Tame Impala Releases Surprise Psychedelic EP' },
      { id: 's5', title: 'Vinyl Pressing Plants Report Record Demand' },
    ];

    // 4 out of 5 overlap (1 same id, 3 similar headlines) -> only 1/5 = 20% different
    const day2LowDiff = [
      { id: 's1', title: 'Radiohead Announce 2027 World Tour Dates' },
      { id: 's2-alt', title: 'Universal Music Group acquires indie catalog in major deal' },
      { id: 's3-alt', title: 'Coachella reveals spring festival headliners lineup' },
      { id: 's4-alt', title: 'Tame Impala releases surprise psychedelic EP today' },
      { id: 's6', title: 'Ableton Launches New Spatial Audio Mixing Engine' },
    ];
    expect(computeStoryDiffRatio(day2LowDiff, day1)).toBeCloseTo(0.2, 5);

    // 3 out of 5 are brand new -> 60% different
    const day2HighDiff = [
      { id: 's1', title: 'Radiohead Announce 2027 World Tour Dates' },
      { id: 's2', title: 'Universal Music Group Acquires Indie Catalog' },
      { id: 's6', title: 'Ableton Launches New Spatial Audio Mixing Engine' },
      { id: 's7', title: 'Phoebe Bridgers Joins Orchestra for Benefit Concert' },
      { id: 's8', title: 'Spotify Updates Lossless Audio Tier Rollout' },
    ];
    expect(computeStoryDiffRatio(day2HighDiff, day1)).toBeCloseTo(0.6, 5);
  });

  test('archiveWireIfEligible saves daily editions only when >=40% stories differ', () => {
    const memDb = new Database(':memory:');
    runMigrations(memDb);

    const makeArticle = (id: string, title: string): MediaNewsArticle => ({
      id,
      title,
      summary: `${title} summary`,
      url: `https://example.com/${id}`,
      sourceName: 'Pitchfork',
      sourceDomain: 'pitchfork.com',
      sourceKind: 'music_press',
      publishedAt: '2026-12-10T12:00:00.000Z',
      timestamp: Date.parse('2026-12-10T12:00:00.000Z'),
      subsection: 'headlines',
      subsectionLabel: 'Top Headlines',
      importanceScore: 85,
      importanceReason: 'Direct wire',
      clusterSize: 1,
      relatedSources: [],
      matchedArtists: [],
      inLibrary: false,
    });

    const makePayload = (articles: MediaNewsArticle[], dateIso: string) => ({
      generatedAt: dateIso,
      editionDate: dateIso.slice(0, 10),
      heroStory: articles[0] || null,
      secondaryStories: articles.slice(1, 5),
      rankedWire: articles,
      carouselSubsections: [],
      charts: { tracks: [], albums: [] },
      stats: {
        rawFetched: articles.length,
        clusteredStories: articles.length,
        sourcesCount: 1,
        googleNewsFeeds: 5,
        musicPressFeeds: 5,
      },
    });

    const day1Stories = [
      makeArticle('a1', 'Radiohead Announce 2027 European Tour'),
      makeArticle('a2', 'Universal Music Acquires Jazz Catalog'),
      makeArticle('a3', 'Coachella Headliners Confirmed for April'),
      makeArticle('a4', 'Tame Impala Drops Surprise EP'),
      makeArticle('a5', 'Vinyl Sales Surge Across Independent Shops'),
    ];
    const r1 = archiveWireIfEligible(
      makePayload(day1Stories, '2026-12-09T12:00:00.000Z'),
      memDb,
      Date.parse('2026-12-09T12:00:00.000Z')
    );
    expect(r1.archived).toBe(true);
    expect(r1.dateKey).toBe('2026-12-09');

    // Day 2: only 1/5 (20%) different -> must be skipped
    const day2LowStories = [
      ...day1Stories.slice(0, 4),
      makeArticle('a6', 'Ableton Releases Live Spatial Update'),
    ];
    const r2 = archiveWireIfEligible(
      makePayload(day2LowStories, '2026-12-10T12:00:00.000Z'),
      memDb,
      Date.parse('2026-12-10T12:00:00.000Z')
    );
    expect(r2.archived).toBe(false);
    expect(r2.reason).toBe('below_diff_threshold');
    expect(r2.diffRatio).toBeLessThan(0.4);

    // Day 3: 3/5 (60%) different -> must be archived
    const day3HighStories = [
      day1Stories[0]!,
      day1Stories[1]!,
      makeArticle('a6', 'Ableton Releases Live Spatial Update'),
      makeArticle('a7', 'Phoebe Bridgers Performs With Symphony'),
      makeArticle('a8', 'Glastonbury Expands Electronic Stage Lineup'),
    ];
    const r3 = archiveWireIfEligible(
      makePayload(day3HighStories, '2026-12-11T12:00:00.000Z'),
      memDb,
      Date.parse('2026-12-11T12:00:00.000Z')
    );
    expect(r3.archived).toBe(true);
    expect(r3.dateKey).toBe('2026-12-11');
    expect(r3.diffRatio).toBeCloseTo(0.6, 5);

    const summaries = getMediaArchiveSummaries(memDb);
    expect(summaries.map(s => s.dateKey)).toEqual(['2026-12-11', '2026-12-09']);
    memDb.close();
  });
});
