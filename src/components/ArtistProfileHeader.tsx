import React, { useState } from 'react';
import type { ArtistProfileData, ArtistSocialPlatform } from '../api';
import {
  ExternalLink,
  Globe,
  Users,
  User,
  Calendar,
  MapPin,
  ChevronDown,
  ChevronUp,
  Disc,
  Sparkles,
  Tag,
  Building2,
  Music,
} from 'lucide-react';

interface ArtistProfileHeaderProps {
  profile: ArtistProfileData | null;
  loading: boolean;
  artistName: string;
  onNavigateToArtist?: (artistName: string) => void;
}

function safeExternalUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export const ArtistProfileHeader: React.FC<ArtistProfileHeaderProps> = ({
  profile,
  loading,
  artistName,
  onNavigateToArtist,
}) => {
  const [isBioExpanded, setIsBioExpanded] = useState(false);
  const [showAllMembers, setShowAllMembers] = useState(false);

  const formatFans = (num?: number): string => {
    if (!num) return '';
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
    return num.toLocaleString();
  };

  const getPlatformStyle = (platform: ArtistSocialPlatform | string): { bg: string; color: string; border: string } => {
    switch (platform) {
      case 'rym':
        return { bg: 'rgba(59, 130, 246, 0.14)', color: '#93c5fd', border: 'rgba(59, 130, 246, 0.34)' };
      case 'musicbrainz':
        return { bg: 'rgba(249, 115, 22, 0.12)', color: '#fdba74', border: 'rgba(249, 115, 22, 0.32)' };
      case 'allmusic':
        return { bg: 'rgba(14, 165, 233, 0.12)', color: '#7dd3fc', border: 'rgba(14, 165, 233, 0.3)' };
      case 'genius':
        return { bg: 'rgba(250, 204, 21, 0.12)', color: '#fde047', border: 'rgba(250, 204, 21, 0.3)' };
      case 'deezer':
        return { bg: 'rgba(168, 85, 247, 0.12)', color: '#c084fc', border: 'rgba(168, 85, 247, 0.3)' };
      case 'spotify':
        return { bg: 'rgba(34, 197, 94, 0.12)', color: '#4ade80', border: 'rgba(34, 197, 94, 0.3)' };
      case 'apple':
        return { bg: 'rgba(239, 68, 68, 0.12)', color: '#f87171', border: 'rgba(239, 68, 68, 0.3)' };
      case 'bandcamp':
        return { bg: 'rgba(56, 189, 248, 0.12)', color: '#38bdf8', border: 'rgba(56, 189, 248, 0.3)' };
      case 'soundcloud':
        return { bg: 'rgba(249, 115, 22, 0.12)', color: '#fb923c', border: 'rgba(249, 115, 22, 0.3)' };
      case 'discogs':
        return { bg: 'rgba(255, 255, 255, 0.08)', color: '#e4e4e7', border: 'rgba(255, 255, 255, 0.2)' };
      case 'youtube':
        return { bg: 'rgba(239, 68, 68, 0.12)', color: '#f87171', border: 'rgba(239, 68, 68, 0.3)' };
      case 'wikipedia':
        return { bg: 'rgba(255, 255, 255, 0.06)', color: '#d4d4d8', border: 'rgba(255, 255, 255, 0.16)' };
      case 'instagram':
        return { bg: 'rgba(236, 72, 153, 0.12)', color: '#f472b6', border: 'rgba(236, 72, 153, 0.3)' };
      case 'twitter':
        return { bg: 'rgba(14, 165, 233, 0.12)', color: '#38bdf8', border: 'rgba(14, 165, 233, 0.3)' };
      default:
        return { bg: 'rgba(255, 255, 255, 0.05)', color: '#a1a1aa', border: 'rgba(255, 255, 255, 0.12)' };
    }
  };

  if (loading && !profile) {
    return (
      <div className="artist-profile-box artist-profile-loading">
        <div className="artist-profile-loading-row">
          <Sparkles size={13} className="spin" style={{ color: '#38bdf8' }} />
          <span>Fetching artist dossier, lineup, genres &amp; links...</span>
        </div>
      </div>
    );
  }

  if (!profile) return null;

  const bioText = profile.bio || profile.description || '';
  const isLongBio = bioText.length > 260;
  const displayedBio = isLongBio && !isBioExpanded ? `${bioText.slice(0, 255)}…` : bioText;

  const originText = profile.origin || profile.country || '';
  const timelineText =
    profile.formed && profile.formed !== profile.yearsActive
      ? `${profile.formed}${profile.disbanded ? ` – ${profile.disbanded}` : ' – Present'}`
      : profile.yearsActive || '';

  const allMembers = profile.members || [];
  const visibleMembers = showAllMembers ? allMembers : allMembers.slice(0, 10);
  const hiddenMembersCount = Math.max(0, allMembers.length - visibleMembers.length);

  const hasDossierFields = Boolean(
    originText ||
      timelineText ||
      (profile.realName && profile.realName.toLowerCase() !== artistName.trim().toLowerCase()) ||
      (profile.aliases && profile.aliases.length > 0) ||
      (profile.instruments && profile.instruments.length > 0) ||
      (profile.labels && profile.labels.length > 0) ||
      allMembers.length > 0 ||
      (profile.memberOf && profile.memberOf.length > 0) ||
      (profile.relatedArtists && profile.relatedArtists.length > 0) ||
      (profile.influences && profile.influences.length > 0)
  );

  return (
    <div className="artist-profile-box">
      {/* Quick Metrics & Taxonomy Strip */}
      <div className="artist-profile-tags-row">
        {profile.artistType && (
          <span className="artist-info-pill is-accent" title="Artist Type">
            {profile.artistType === 'Person' ? <User size={11} /> : <Users size={11} />}
            <span>{profile.artistType}</span>
            {profile.disambiguation && (
              <span className="artist-info-disambig">· {profile.disambiguation}</span>
            )}
          </span>
        )}
        {originText && (
          <span className="artist-info-pill" title="Origin / Location">
            <MapPin size={11} />
            <span>{originText}</span>
          </span>
        )}
        {(profile.yearsActive || timelineText) && (
          <span className="artist-info-pill" title="Years Active">
            <Calendar size={11} />
            <span>{profile.yearsActive || timelineText}</span>
          </span>
        )}
        {typeof profile.fanCount === 'number' && profile.fanCount > 0 && (
          <span className="artist-info-pill" title="Deezer Followers">
            <Users size={11} />
            <span>{formatFans(profile.fanCount)} Fans</span>
          </span>
        )}
        {typeof profile.albumCount === 'number' && profile.albumCount > 0 && (
          <span className="artist-info-pill" title="Total Releases Cataloged">
            <Disc size={11} />
            <span>{profile.albumCount} Releases</span>
          </span>
        )}
      </div>

      {/* Genres (Primary) & Community Styles (Secondary) */}
      {((profile.genres && profile.genres.length > 0) || (profile.styles && profile.styles.length > 0)) && (
        <div className="artist-profile-genres">
          {profile.genres.map(g => (
            <span key={`genre-${g}`} className="artist-genre-badge is-primary" title="Primary Genre">
              {g}
            </span>
          ))}
          {profile.styles?.map(s => (
            <span key={`style-${s}`} className="artist-genre-badge is-style" title="Style / Tag">
              {s}
            </span>
          ))}
        </div>
      )}

      {/* RYM-Depth Structured Artist Dossier */}
      {hasDossierFields && (
        <div className="artist-dossier-card">
          <div className="artist-dossier-grid">
            {profile.realName && profile.realName.toLowerCase() !== artistName.trim().toLowerCase() && (
              <div className="artist-dossier-row">
                <span className="artist-dossier-key">Real Name</span>
                <span className="artist-dossier-val">{profile.realName}</span>
              </div>
            )}

            {originText && (
              <div className="artist-dossier-row">
                <span className="artist-dossier-key">Origin</span>
                <span className="artist-dossier-val">{originText}</span>
              </div>
            )}

            {timelineText && (
              <div className="artist-dossier-row">
                <span className="artist-dossier-key">Active</span>
                <span className="artist-dossier-val">{timelineText}</span>
              </div>
            )}

            {profile.aliases && profile.aliases.length > 0 && (
              <div className="artist-dossier-row is-wide">
                <span className="artist-dossier-key">
                  <Tag size={10} />
                  <span>Also Known As</span>
                </span>
                <div className="artist-dossier-chips">
                  {profile.aliases.map(alias => (
                    <span key={`alias-${alias}`} className="artist-dossier-chip">
                      {alias}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {profile.instruments && profile.instruments.length > 0 && (
              <div className="artist-dossier-row is-wide">
                <span className="artist-dossier-key">
                  <Music size={10} />
                  <span>Instruments</span>
                </span>
                <div className="artist-dossier-chips">
                  {profile.instruments.map(inst => (
                    <span key={`inst-${inst}`} className="artist-dossier-chip">
                      {inst}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {profile.labels && profile.labels.length > 0 && (
              <div className="artist-dossier-row is-wide">
                <span className="artist-dossier-key">
                  <Building2 size={10} />
                  <span>Labels</span>
                </span>
                <div className="artist-dossier-chips">
                  {profile.labels.map(label => (
                    <span key={`lbl-${label}`} className="artist-dossier-chip">
                      {label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {allMembers.length > 0 && (
              <div className="artist-dossier-row is-wide">
                <span className="artist-dossier-key">Members</span>
                <div className="artist-dossier-chips">
                  {visibleMembers.map(member => (
                    <button
                      key={`mem-${member.name}`}
                      type="button"
                      className={`artist-dossier-link-chip ${member.active === false ? 'is-past' : ''}`}
                      onClick={() => onNavigateToArtist?.(member.name)}
                      title={[
                        member.role || 'Member',
                        member.years,
                        member.active === false ? '(past)' : '(active)',
                        onNavigateToArtist ? '· Click to open artist' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <span className={`artist-member-dot ${member.active === false ? 'is-past' : 'is-active'}`} />
                      <span>{member.name}</span>
                      {(member.role || member.years) && (
                        <span className="artist-chip-meta">
                          ({[member.role, member.years].filter(Boolean).join(' · ')})
                        </span>
                      )}
                    </button>
                  ))}
                  {hiddenMembersCount > 0 && (
                    <button
                      type="button"
                      className="artist-dossier-more-btn"
                      onClick={() => setShowAllMembers(true)}
                    >
                      +{hiddenMembersCount} more
                    </button>
                  )}
                  {showAllMembers && allMembers.length > 10 && (
                    <button
                      type="button"
                      className="artist-dossier-more-btn"
                      onClick={() => setShowAllMembers(false)}
                    >
                      Show fewer
                    </button>
                  )}
                </div>
              </div>
            )}

            {profile.memberOf && profile.memberOf.length > 0 && (
              <div className="artist-dossier-row is-wide">
                <span className="artist-dossier-key">Member Of</span>
                <div className="artist-dossier-chips">
                  {profile.memberOf.map(group => (
                    <button
                      key={`grp-${group.name}`}
                      type="button"
                      className="artist-dossier-link-chip"
                      onClick={() => onNavigateToArtist?.(group.name)}
                      title={`Open ${group.name}`}
                    >
                      <span>{group.name}</span>
                      {group.years && <span className="artist-chip-meta">({group.years})</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {profile.influences && profile.influences.length > 0 && (
              <div className="artist-dossier-row is-wide">
                <span className="artist-dossier-key">Influenced By</span>
                <div className="artist-dossier-chips">
                  {profile.influences.map(inf => (
                    <button
                      key={`inf-${inf}`}
                      type="button"
                      className="artist-dossier-link-chip is-influence"
                      onClick={() => onNavigateToArtist?.(inf)}
                      title={`Open ${inf}`}
                    >
                      <span>{inf}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {profile.relatedArtists && profile.relatedArtists.length > 0 && (
              <div className="artist-dossier-row is-wide">
                <span className="artist-dossier-key">Related Acts</span>
                <div className="artist-dossier-chips">
                  {profile.relatedArtists.map(rel => (
                    <button
                      key={`rel-${rel}`}
                      type="button"
                      className="artist-dossier-link-chip"
                      onClick={() => onNavigateToArtist?.(rel)}
                      title={`Open ${rel}`}
                    >
                      <span>{rel}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Biography Section */}
      {bioText && (
        <div className="artist-profile-bio-card">
          <p className="artist-profile-bio-text">{displayedBio}</p>
          {isLongBio && (
            <button
              type="button"
              className="artist-bio-expand-btn"
              onClick={() => setIsBioExpanded(!isBioExpanded)}
            >
              <span>{isBioExpanded ? 'Show less' : 'Read more'}</span>
              {isBioExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            </button>
          )}
        </div>
      )}

      {/* Socials, References & Streaming Links */}
      {profile.socials && profile.socials.length > 0 && (
        <div className="artist-profile-socials">
          <span className="artist-socials-label">References, Streaming &amp; Socials</span>
          <div className="artist-socials-list">
            {profile.socials.map(link => {
              const safeHref = safeExternalUrl(link.url);
              if (!safeHref) return null;
              const style = getPlatformStyle(link.platform);
              return (
                <a
                  key={`${link.platform}-${safeHref}`}
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="artist-social-pill"
                  style={{
                    backgroundColor: style.bg,
                    color: style.color,
                    borderColor: style.border,
                  }}
                  title={`Open ${link.label} for ${artistName}`}
                >
                  {link.platform === 'official' ? <Globe size={11} /> : null}
                  <span>{link.label}</span>
                  <ExternalLink size={10} style={{ opacity: 0.7 }} />
                </a>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
