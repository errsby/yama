import React, { useState, useEffect, useMemo } from 'react';
import type {
  DeezerSession,
  MediaArchiveSummary,
  MediaChartTrack,
  MediaNewsArticle,
  MediaNewsResponse,
  MediaSubsectionFeed,
  MediaSubsectionKey,
  Track,
} from '../types';
import { fetchMediaNews, getCachedMediaNews } from '../api';
import { CoverArt } from './CoverArt';
import { PageShell } from './PageShell';
import { playerService, type PlayerState } from '../services/playerService';
import {
  Compass,
  ExternalLink,
  Layers,
  Loader2,
  Newspaper,
  Pause,
  Play,
  Radio,
  X,
} from 'lucide-react';

interface MediaCenterViewProps {
  filterText: string;
  onClearFilter: () => void;
  isMcActive: boolean;
  mcWidth: number;
  deezerSession: DeezerSession | null;
  disableMusicPreviews?: boolean;
  libraryArtistNames: string[];
  selectedArchiveDate: string | null;
  onSelectArchiveDate: (dateKey: string | null) => void;
  onArchivesLoaded: (archives: MediaArchiveSummary[]) => void;
  onNavigateToArtist: (artistName: string) => void;
  onNavigateToAlbum: (albumName: string, artistName?: string) => void;
  /** Where the workspace tab strip sits, under the masthead as on every other page. */
  barSlot?: React.ReactNode;
}

const SUBSECTION_ORDER: MediaSubsectionKey[] = [
  'releases',
  'business',
  'live',
  'culture',
  'tech',
];

function formatRelativeTime(timestamp: number): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return '1d ago';
  if (days < 14) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function previewToTrack(
  preview: NonNullable<MediaNewsArticle['previewTrack']> | MediaChartTrack
): Track {
  return {
    id: -Math.abs(preview.id),
    node_id: 'media:wire',
    t: preview.title,
    a: preview.artist,
    al: preview.album || '',
    y: 0,
    f: 'Digital',
    c: '',
    bc: '',
    mb: `deezer-${preview.id}`,
    isrc: '',
    len: preview.duration || 30,
    bpm: 0,
    key: '',
    sort_order: 0,
    cover_url: preview.coverUrl,
  };
}

function StoryVisual({
  article,
  variant = 'card',
}: {
  article: MediaNewsArticle;
  variant?: 'hero' | 'card';
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [article.imageUrl]);

  if (article.imageUrl && !imgFailed) {
    return (
      <div className={`media-visual media-visual-${variant}`}>
        <img
          src={article.imageUrl}
          alt={article.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
        <div className="media-visual-vignette" />
      </div>
    );
  }

  return (
    <div className={`media-visual media-visual-${variant} is-fallback`}>
      <div className="media-visual-fallback-inner">
        <CoverArt
          id={article.id}
          src={null}
          alt={article.detectedArtist || article.sourceName}
          size={variant === 'hero' ? 92 : 64}
          type="album"
          seed={article.detectedArtist || article.title}
          rounded={8}
        />
        <div className="media-visual-fallback-kicker">
          <span>{article.sourceName}</span>
        </div>
      </div>
    </div>
  );
}

export const MediaCenterView: React.FC<MediaCenterViewProps> = ({
  filterText,
  onClearFilter,
  isMcActive,
  mcWidth,
  deezerSession,
  disableMusicPreviews = false,
  libraryArtistNames,
  selectedArchiveDate,
  onSelectArchiveDate,
  onArchivesLoaded,
  onNavigateToArtist,
  onNavigateToAlbum,
  barSlot,
}) => {
  const [data, setData] = useState<MediaNewsResponse | null>(() =>
    getCachedMediaNews(selectedArchiveDate)
  );
  const [loading, setLoading] = useState<boolean>(
    () => !getCachedMediaNews(selectedArchiveDate)
  );
  const [error, setError] = useState<string | null>(null);

  const [chartsTab, setChartsTab] = useState<'tracks' | 'albums'>('tracks');
  const [clusterModalArticle, setClusterModalArticle] = useState<MediaNewsArticle | null>(null);

  const [playerState, setPlayerState] = useState<PlayerState>(() => playerService.getState());

  useEffect(() => {
    return playerService.subscribe(setPlayerState);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedMediaNews(selectedArchiveDate);
    if (cached) {
      setData(cached);
      setLoading(false);
      if (cached.availableArchives) {
        onArchivesLoaded(cached.availableArchives);
      }
    } else {
      setLoading(true);
    }
    const load = async () => {
      setError(null);
      try {
        const payload = await fetchMediaNews(
          selectedArchiveDate ? { date: selectedArchiveDate } : undefined
        );
        if (!cancelled) {
          setData(payload);
          if (payload.availableArchives) {
            onArchivesLoaded(payload.availableArchives);
          }
        }
      } catch (err: any) {
        if (!cancelled && !cached) {
          setError(err?.message || 'Unable to load music news wire.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [selectedArchiveDate, onArchivesLoaded]);

  const normalizedLibSet = useMemo(() => {
    return libraryArtistNames.map(a => a.trim()).filter(a => a.length >= 4);
  }, [libraryArtistNames]);

  const allRankedArticles = useMemo<MediaNewsArticle[]>(() => {
    if (!data) return [];
    const base = data.rankedWire.map(art => {
      if (art.inLibrary || normalizedLibSet.length === 0) return art;
      const hay = `${art.title} ${art.summary}`.toLowerCase();
      const clientMatches = normalizedLibSet
        .filter(artist => {
          const lower = artist.toLowerCase();
          const idx = hay.indexOf(lower);
          if (idx === -1) return false;
          const before = idx > 0 ? hay[idx - 1] : ' ';
          const after = idx + lower.length < hay.length ? hay[idx + lower.length] : ' ';
          return !/[a-z0-9]/i.test(before || '') && !/[a-z0-9]/i.test(after || '');
        })
        .slice(0, 4);
      if (clientMatches.length === 0) return art;
      return {
        ...art,
        inLibrary: true,
        matchedArtists: clientMatches,
        detectedArtist: art.detectedArtist || clientMatches[0],
      };
    });

    const query = filterText.trim().toLowerCase();
    const filtered = !query
      ? base
      : base.filter(art => {
          const hay = [
            art.title,
            art.summary,
            art.sourceName,
            art.subsectionLabel,
            art.detectedArtist || '',
            ...art.matchedArtists,
            ...art.relatedSources.map(s => s.name),
          ]
            .join(' ')
            .toLowerCase();
          return hay.includes(query);
        });

    return [...filtered].sort((a, b) => {
      if (b.importanceScore !== a.importanceScore) return b.importanceScore - a.importanceScore;
      return b.timestamp - a.timestamp;
    });
  }, [data, normalizedLibSet, filterText]);

  const subsectionBands = useMemo<MediaSubsectionFeed[]>(() => {
    const serverMetaMap = new Map<MediaSubsectionKey, MediaSubsectionFeed>();
    for (const s of data?.carouselSubsections || []) {
      serverMetaMap.set(s.key, s);
    }

    return SUBSECTION_ORDER.map(key => {
      const serverSec = serverMetaMap.get(key);
      const articles = allRankedArticles.filter(a => a.subsection === key).slice(0, 8);
      return {
        key,
        label: serverSec?.label || key,
        kicker: serverSec?.kicker || '',
        accentColor: serverSec?.accentColor || '#f3a87b',
        articles,
      };
    }).filter(sec => sec.articles.length > 0);
  }, [data, allRankedArticles]);

  const handlePlayPreview = (
    preview: NonNullable<MediaNewsArticle['previewTrack']> | MediaChartTrack,
    queueSources: Array<NonNullable<MediaNewsArticle['previewTrack']> | MediaChartTrack>
  ) => {
    if (disableMusicPreviews) return;
    const targetTrack = previewToTrack(preview);
    const isCurrent = playerState.currentTrack?.id === targetTrack.id;
    if (isCurrent && playerState.isPlaying) {
      playerService.pause();
    } else if (isCurrent) {
      playerService.resume();
    } else {
      const playlist = queueSources.map(previewToTrack);
      playerService.playTrack(targetTrack, playlist, deezerSession?.arl);
    }
  };

  const heroStory = allRankedArticles[0] || null;
  const secondaryFrontStories = allRankedArticles.slice(1, 3);
  const leftBriefs = useMemo(() => {
    const usedIds = new Set<string>(
      [heroStory?.id, ...secondaryFrontStories.map(s => s.id)].filter(Boolean) as string[]
    );
    const preferred = allRankedArticles.filter(
      a => !usedIds.has(a.id) && (a.subsection === 'business' || a.subsection === 'tech')
    );
    const fallback = allRankedArticles.filter(a => !usedIds.has(a.id));
    return (preferred.length >= 4 ? preferred : fallback).slice(0, 6);
  }, [allRankedArticles, heroStory?.id, secondaryFrontStories]);

  const rightWire = useMemo(() => {
    return allRankedArticles.slice(0, 6);
  }, [allRankedArticles]);

  const chartTracks = data?.charts.tracks || [];
  const chartAlbums = data?.charts.albums || [];

  return (
    <PageShell
      className="media-center-page"
      title="Music Wire"
      meta={
        data?.editionDate ||
        new Date().toLocaleDateString('en-US', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })
      }
      aside={
        // Room for the sticky filter / calendar / actions in the top right corner
        <div
          className={`hero-top-actions-spacer media-top-actions-spacer ${isMcActive ? 'is-expanded' : ''}`}
          style={isMcActive && mcWidth ? { minWidth: `min(${Math.max(mcWidth, 480)}px, 55%)` } : undefined}
        />
      }
    >
      {barSlot}
      {/* Header Filter Search Indicator (when using top-right Filter page... ⌘F) */}
      {filterText.trim() && (
        <div className="media-active-filter-bar">
          <span>
            Showing <strong>{allRankedArticles.length}</strong> stories matching “
            {filterText.trim()}”
          </span>
          <button
            type="button"
            className="media-clear-filter-btn"
            onClick={onClearFilter}
          >
            <X size={11} />
            <span>Clear filter</span>
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="media-loading-state">
          <Loader2 size={26} className="animate-spin" style={{ color: '#f3a87b' }} />
          <div className="media-loading-title">Loading music wire…</div>
          <div className="media-loading-sub">
            Clustering Google News, music press &amp; live charts
          </div>
        </div>
      ) : error && !data ? (
        <div className="media-error-state">
          <Newspaper size={30} style={{ color: '#f3a87b' }} />
          <div className="media-loading-title">Could not load music wire</div>
          <div className="media-loading-sub">{error}</div>
          <button
            type="button"
            className="p"
            onClick={() => onSelectArchiveDate(null)}
          >
            <span>Return to Live Wire</span>
          </button>
        </div>
      ) : (
        <div className="media-editorial-container">
          {/* =========================================================
              1. FT THREE-COLUMN BROADSHEET FRONT PAGE + CHARTS PULSE PANEL
             ========================================================= */}
          {heroStory && (
            <section className="media-frontpage-grid" aria-label="Front Page Broadsheet">
              {/* Left Column: Industry & Audio Briefs */}
              <div className="media-fp-col media-fp-left">
                <div className="media-column-header">
                  <span className="media-column-rule" style={{ backgroundColor: '#fbbf24' }} />
                  <h2 className="media-column-title">Industry &amp; Desk Briefs</h2>
                </div>
                <div className="media-briefs-list">
                  {leftBriefs.map(item => (
                    <article key={item.id} className="media-brief-item">
                      <div className="media-article-meta-row">
                        <span className="media-subsection-kicker">{item.subsectionLabel}</span>
                        <span className="media-time-tag">
                          {formatRelativeTime(item.timestamp)}
                        </span>
                      </div>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="media-headline-link"
                      >
                        <h3 className="media-brief-headline">{item.title}</h3>
                      </a>
                      <div className="media-brief-foot">
                        <span>{item.sourceName}</span>
                        <span className="mono">Signal {item.importanceScore}</span>
                        {item.clusterSize > 1 && (
                          <button
                            type="button"
                            className="media-inline-link-btn"
                            onClick={() => setClusterModalArticle(item)}
                          >
                            +{item.clusterSize - 1} more
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </div>

              {/* Center Column: #1 Front Page Lead + Secondary Double */}
              <div className="media-fp-col media-fp-center">
                <article className="media-lead-article">
                  <div className="media-lead-kicker-row">
                    <span className="media-lead-badge">LEAD STORY</span>
                    <span className="media-signal-badge mono">{heroStory.importanceReason}</span>
                    {heroStory.inLibrary && (
                      <span className="media-library-badge">In Library</span>
                    )}
                  </div>

                  <a
                    href={heroStory.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="media-headline-link"
                  >
                    <h2 className="media-lead-headline">{heroStory.title}</h2>
                  </a>

                  <p className="media-lead-deck">{heroStory.summary}</p>

                  <a
                    href={heroStory.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="media-lead-visual-link"
                  >
                    <StoryVisual article={heroStory} variant="hero" />
                  </a>

                  <div className="media-lead-footer">
                    <div className="media-lead-attribution">
                      <strong>{heroStory.sourceName}</strong>
                      <span> · {formatRelativeTime(heroStory.timestamp)}</span>
                    </div>
                    <div className="media-article-actions">
                      {heroStory.detectedArtist && (
                        <button
                          type="button"
                          className="media-action-btn"
                          onClick={() => onNavigateToArtist(heroStory.detectedArtist!)}
                        >
                          <Compass size={11} />
                          <span>Open {heroStory.detectedArtist}</span>
                        </button>
                      )}
                      {!disableMusicPreviews && heroStory.previewTrack && (
                        <button
                          type="button"
                          className="media-action-btn is-play"
                          onClick={() =>
                            handlePlayPreview(heroStory.previewTrack!, [heroStory.previewTrack!])
                          }
                        >
                          <Play size={10} fill="currentColor" />
                          <span>Listen</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {heroStory.relatedSources.length > 1 && (
                    <div className="media-cluster-strip">
                      <span className="media-cluster-label">Also reporting:</span>
                      {heroStory.relatedSources.slice(0, 4).map(src => (
                        <a
                          key={`${src.name}-${src.url}`}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="media-cluster-source-pill"
                        >
                          {src.name}
                        </a>
                      ))}
                      {heroStory.relatedSources.length > 4 && (
                        <button
                          type="button"
                          className="media-cluster-more-btn"
                          onClick={() => setClusterModalArticle(heroStory)}
                        >
                          All {heroStory.relatedSources.length} outlets
                        </button>
                      )}
                    </div>
                  )}
                </article>

                {/* Secondary Two-Up Front Page Stories */}
                {secondaryFrontStories.length > 0 && (
                  <div className="media-secondary-double">
                    {secondaryFrontStories.map((item, idx) => (
                      <article key={item.id} className="media-secondary-card">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="media-secondary-visual-link"
                        >
                          <StoryVisual article={item} variant="card" />
                        </a>
                        <div className="media-article-meta-row">
                          <span className="media-rank-inline mono">#{idx + 2}</span>
                          <span className="media-source-tag">{item.sourceName}</span>
                          <span className="media-time-tag">
                            {formatRelativeTime(item.timestamp)}
                          </span>
                        </div>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="media-headline-link"
                        >
                          <h3 className="media-secondary-headline">{item.title}</h3>
                        </a>
                        <p className="media-secondary-deck">{item.summary}</p>
                        <div className="media-article-actions">
                          <span className="media-signal-inline mono">
                            Signal {item.importanceScore}
                          </span>
                          {item.clusterSize > 1 && (
                            <button
                              type="button"
                              className="media-action-btn"
                              onClick={() => setClusterModalArticle(item)}
                            >
                              <Layers size={11} />
                              <span>{item.clusterSize} outlets</span>
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>

              {/* Right Column: Most Important Wire + Charts Pulse Panel */}
              <div className="media-fp-col media-fp-right">
                <div className="media-column-header">
                  <span className="media-column-rule" style={{ backgroundColor: '#f3a87b' }} />
                  <h2 className="media-column-title">Most Important Wire</h2>
                </div>
                <ol className="media-ranked-list">
                  {rightWire.map((item, idx) => (
                    <li key={item.id} className="media-ranked-item">
                      <span className="media-ranked-num mono">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="media-ranked-body">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="media-headline-link"
                        >
                          <h4 className="media-ranked-headline">{item.title}</h4>
                        </a>
                        <div className="media-ranked-meta">
                          <span>{item.sourceName}</span>
                          <span> · {formatRelativeTime(item.timestamp)}</span>
                          {item.clusterSize > 1 && (
                            <span className="mono"> · {item.clusterSize}x</span>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>

                {/* Charts Pulse Studio Panel */}
                {(chartTracks.length > 0 || chartAlbums.length > 0) && (
                  <div className="media-charts-panel">
                    <div className="media-charts-panel-head">
                      <div className="media-charts-panel-title-wrap">
                        <Radio size={12} style={{ color: '#f3a87b' }} />
                        <h2 className="media-column-title">Charts Pulse</h2>
                      </div>
                      <div className="rate-filter-pills" role="tablist" aria-label="Charts mode">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={chartsTab === 'tracks'}
                          className={`rate-filter-pill ${chartsTab === 'tracks' ? 'is-active' : ''}`}
                          onClick={() => setChartsTab('tracks')}
                        >
                          Singles
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={chartsTab === 'albums'}
                          className={`rate-filter-pill ${chartsTab === 'albums' ? 'is-active' : ''}`}
                          onClick={() => setChartsTab('albums')}
                        >
                          Albums
                        </button>
                      </div>
                    </div>

                    {chartsTab === 'tracks' ? (
                      <div className="media-charts-board-list">
                        {chartTracks.slice(0, 6).map(tr => {
                          const isPlayingThis =
                            playerState.currentTrack?.id === -Math.abs(tr.id) &&
                            playerState.isPlaying;
                          return (
                            <div
                              key={tr.id}
                              className={`media-chart-board-row ${isPlayingThis ? 'is-playing' : ''}`}
                            >
                              <span className="media-chart-board-rank mono">
                                {String(tr.position).padStart(2, '0')}
                              </span>
                              <div className="media-chart-board-art">
                                <CoverArt
                                  id={tr.id}
                                  src={tr.coverUrl || null}
                                  alt={tr.title}
                                  size={34}
                                  type="track"
                                  seed={tr.title}
                                  rounded={5}
                                  heal={tr.artist ? { kind: 'artist', artist: tr.artist } : null}
                                />
                                {!disableMusicPreviews && (
                                  <button
                                    type="button"
                                    className={`media-chart-board-play ${isPlayingThis ? 'is-playing' : ''}`}
                                    onClick={() => handlePlayPreview(tr, chartTracks)}
                                    title={
                                      isPlayingThis
                                        ? 'Pause preview'
                                        : `Play ${tr.title} by ${tr.artist}`
                                    }
                                  >
                                    {isPlayingThis ? (
                                      <Pause size={11} fill="currentColor" />
                                    ) : (
                                      <Play size={11} fill="currentColor" style={{ marginLeft: 1 }} />
                                    )}
                                  </button>
                                )}
                              </div>
                              <div className="media-chart-board-info">
                                <span className="media-chart-album-title">{tr.title}</span>
                                <button
                                  type="button"
                                  className="media-chart-board-artist-btn"
                                  onClick={() => onNavigateToArtist(tr.artist)}
                                >
                                  {tr.artist}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="media-charts-board-list">
                        {chartAlbums.slice(0, 6).map(alb => (
                          <button
                            key={alb.id}
                            type="button"
                            className="media-chart-album-row"
                            onClick={() => onNavigateToAlbum(alb.title, alb.artist)}
                          >
                            <span className="media-chart-board-rank mono">
                              {String(alb.position).padStart(2, '0')}
                            </span>
                            <CoverArt
                              id={alb.id}
                              src={alb.coverUrl || null}
                              alt={alb.title}
                              size={34}
                              type="album"
                              seed={alb.title}
                              rounded={5}
                              heal={alb.artist ? { kind: 'album', artist: alb.artist, album: alb.title } : null}
                            />
                            <div className="media-chart-album-info">
                              <span className="media-chart-album-title">{alb.title}</span>
                              <span className="media-chart-album-artist">{alb.artist}</span>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* =========================================================
              2. SUBSECTION BROADSHEET BANDS
             ========================================================= */}
          <div className="media-subsection-bands">
            {subsectionBands.map(sec => (
              <section key={sec.key} className="media-band" aria-label={sec.label}>
                <div
                  className="media-band-header"
                  style={{ borderTopColor: sec.accentColor }}
                >
                  <div>
                    <span className="media-band-kicker" style={{ color: sec.accentColor }}>
                      {sec.kicker}
                    </span>
                    <h2 className="media-band-title">{sec.label}</h2>
                  </div>
                  <span className="media-band-count mono">
                    {sec.articles.length} {sec.articles.length === 1 ? 'story' : 'stories'}
                  </span>
                </div>

                <div className="media-band-grid">
                  {sec.articles.slice(0, 4).map(item => (
                    <article key={item.id} className="media-band-card">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="media-band-visual-link"
                      >
                        <StoryVisual article={item} variant="card" />
                      </a>
                      <div className="media-article-meta-row">
                        <span className="media-source-tag">{item.sourceName}</span>
                        <span className="media-time-tag">
                          {formatRelativeTime(item.timestamp)}
                        </span>
                      </div>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="media-headline-link"
                      >
                        <h3 className="media-band-headline">{item.title}</h3>
                      </a>
                      <p className="media-band-summary">{item.summary}</p>
                      <div className="media-article-actions">
                        <span className="media-signal-inline mono">
                          Signal {item.importanceScore}
                        </span>
                        {item.clusterSize > 1 && (
                          <button
                            type="button"
                            className="media-action-btn"
                            onClick={() => setClusterModalArticle(item)}
                          >
                            <Layers size={11} />
                            <span>{item.clusterSize} outlets</span>
                          </button>
                        )}
                        {item.detectedArtist && (
                          <button
                            type="button"
                            className="media-action-btn"
                            onClick={() => onNavigateToArtist(item.detectedArtist!)}
                          >
                            <Compass size={11} />
                            <span>{item.detectedArtist}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {/* Multi-Outlet Cluster Comparison Modal */}
      {clusterModalArticle && (
        <div
          className="media-cluster-backdrop"
          onClick={() => setClusterModalArticle(null)}
        >
          <div
            className="media-cluster-modal"
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-label="Multi-outlet story coverage"
          >
            <div className="media-cluster-modal-head">
              <div>
                <span className="media-signal-badge mono">
                  SIGNAL {clusterModalArticle.importanceScore} · {clusterModalArticle.clusterSize}{' '}
                  OUTLETS COVERING
                </span>
                <h3 className="media-cluster-modal-title">{clusterModalArticle.title}</h3>
              </div>
              <button
                type="button"
                className="media-cluster-close-btn"
                onClick={() => setClusterModalArticle(null)}
                aria-label="Close coverage modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className="media-cluster-modal-list">
              {clusterModalArticle.relatedSources.map(src => (
                <a
                  key={`${src.name}-${src.url}`}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="media-cluster-outlet-row"
                >
                  <div className="media-cluster-outlet-main">
                    <span className="media-cluster-outlet-name">{src.name}</span>
                    <span className="media-cluster-outlet-title">{src.title}</span>
                  </div>
                  <ExternalLink size={14} style={{ flexShrink: 0, opacity: 0.7 }} />
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
    </PageShell>
  );
};
