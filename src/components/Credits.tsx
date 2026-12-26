import React from 'react';
import { PageSection, PageRow } from './PageShell';

/** Credits for the third-party services Yama uses, and how Yama was made. Shown on the Index › Credits page. */

interface Credit {
  name: string;
  url: string;
  use: string;
}

const MUSIC_DATA: Credit[] = [
  { name: 'Deezer', url: 'https://www.deezer.com', use: 'Playback and history' },
  { name: 'MusicBrainz', url: 'https://musicbrainz.org', use: 'Catalog' },
  { name: 'Cover Art Archive', url: 'https://coverartarchive.org', use: 'Artwork' },
  { name: 'Discogs', url: 'https://www.discogs.com', use: 'Release details' },
  { name: 'Wikipedia & Wikidata', url: 'https://www.wikipedia.org', use: 'Artist bios' },
  { name: 'Apple Music', url: 'https://music.apple.com', use: 'Link matching' },
  { name: 'Odesli', url: 'https://odesli.co', use: 'Share links' },
  { name: 'Rate Your Music', url: 'https://rateyourmusic.com', use: 'Outbound links' },
];

const LIVE: Credit[] = [
  { name: 'Ticketmaster', url: 'https://www.ticketmaster.com', use: 'Shows and tickets, when set up' },
  { name: 'MusicBrainz', url: 'https://musicbrainz.org', use: 'Shows (CC0)' },
  { name: 'GeoNames', url: 'https://www.geonames.org', use: 'Towns and cities (CC BY 4.0)' },
];

const NEWS: Credit[] = [
  { name: 'Google News', url: 'https://news.google.com', use: 'Headlines' },
  { name: 'Music publications', url: 'https://pitchfork.com', use: 'Pitchfork, Stereogum, NME and more' },
];

const SOFTWARE: Credit[] = [
  { name: 'React', url: 'https://react.dev', use: 'Interface' },
  { name: 'Vite', url: 'https://vite.dev', use: 'Build' },
  { name: 'TypeScript', url: 'https://www.typescriptlang.org', use: 'Language' },
  { name: 'Bun & SQLite', url: 'https://bun.sh', use: 'Server and data' },
  { name: 'Lucide', url: 'https://lucide.dev', use: 'Icons' },
  { name: 'Boring Avatars', url: 'https://boringavatars.com', use: 'Avatars' },
  { name: 'Google Fonts', url: 'https://fonts.google.com', use: 'Type' },
];

const CreditList: React.FC<{ items: Credit[] }> = ({ items }) => (
  <>
    {items.map(c => (
      <PageRow
        key={c.name}
        title={
          <a href={c.url} target="_blank" rel="noopener noreferrer" className="about-credit-link">
            {c.name}
          </a>
        }
        description={c.use}
      />
    ))}
  </>
);

export const CreditsContent: React.FC = () => (
  <>
    <PageSection title="Music data">
      <CreditList items={MUSIC_DATA} />
    </PageSection>
    <PageSection title="Live shows">
      <CreditList items={LIVE} />
    </PageSection>
    <PageSection title="News">
      <CreditList items={NEWS} />
    </PageSection>
    <PageSection title="Software">
      <CreditList items={SOFTWARE} />
    </PageSection>
    <PageSection title="Made">
      <div className="about-made">
        <p>Written with an LLM, directed and tested by hand. Not affiliated with any service above.</p>
      </div>
    </PageSection>
  </>
);
