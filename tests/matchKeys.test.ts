import { describe, expect, test } from 'bun:test';
import { matchKey, primaryArtistKey, usableId } from '../src/services/matchKeys';

describe('matchKeys', () => {
  test('drops edition tags, accents, punctuation and a leading "The"', () => {
    expect(matchKey('Abbey Road (Remastered 2019)')).toBe('abbey road');
    expect(matchKey('Abbey Road - 2009 Remaster')).toBe('abbey road');
    expect(matchKey('The Beatles')).toBe(matchKey('Beatles'));
    expect(matchKey('Café Tacvba')).toBe('cafe tacvba');
    expect(matchKey('Simon & Garfunkel')).toBe('simon and garfunkel');
  });
  test('keeps real title words', () => {
    expect(matchKey('Live at Leeds')).toBe('live at leeds');
    expect(matchKey('AM')).toBe('am');
  });
  test('primary artist of a credit', () => {
    expect(primaryArtistKey('Drake feat. Rihanna')).toBe('drake');
    expect(primaryArtistKey('Daft Punk, Pharrell Williams')).toBe('daft punk');
  });
  test('placeholder ids are not ids', () => {
    expect(usableId('—')).toBe('');
    expect(usableId(' GBAYE0601690 ')).toBe('GBAYE0601690');
  });
});
