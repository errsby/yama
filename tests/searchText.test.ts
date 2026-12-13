import { describe, expect, test } from 'bun:test';
import { foldSearch, parseSearchQuery, searchHay, hayMatches, textMatches } from '../src/services/searchText';

describe('foldSearch', () => {
  test('drops accents and marks', () => {
    expect(foldSearch('Björk')).toBe('bjork');
    expect(foldSearch('Sigur Rós')).toBe('sigur ros');
    expect(foldSearch('Mötley Crüe')).toBe('motley crue');
    expect(foldSearch('V̅CCCLXXXV')).toBe('vccclxxxv');
  });
  test('maps look-alikes', () => {
    expect(foldSearch('Røyksopp')).toBe('royksopp');
    expect(foldSearch('Łódź')).toBe('lodz');
    expect(foldSearch('Straße')).toBe('strasse');
  });
  test('punctuation is a word break', () => {
    expect(foldSearch('AC/DC')).toBe('ac dc');
    expect(foldSearch('(həd) p.e.')).toBe('hed p e');
  });
});

describe('textMatches', () => {
  const cases: Array<[string, string]> = [
    ['bjork', 'Björk'],
    ['BJÖRK', 'björk'],
    ['sigur ros', 'Sigur Rós'],
    ["guns n' roses", 'Guns N’ Roses'],
    ['guns n roses', 'Guns N’ Roses'],
    ['ac/dc', 'AC/DC'],
    ['acdc', 'AC/DC'],
    ['ac dc', 'AC/DC'],
    ['p!nk', 'P!nk'],
    ['pnk', 'P!nk'],
    ['$uicideboy$', '$uicideboy$'],
    ['"weird al"', '“Weird Al” Yankovic'],
    ['*nsync', '*NSYNC'],
    ['radiohead ok computer', 'OK Computer Radiohead'],
    ['beyonce', 'Beyoncé'],
    ['ead', 'Radiohead'],
  ];
  for (const [q, text] of cases) test(`${q} finds ${text}`, () => expect(textMatches(q, text)).toBe(true));

  test('punctuation-only queries match literally', () => {
    expect(textMatches('!!!', '!!! (Chk Chk Chk)')).toBe(true);
    expect(textMatches('!!!', 'Radiohead')).toBe(false);
    expect(textMatches('?', 'Who? What?')).toBe(true);
  });
  test('every word must appear', () => {
    expect(textMatches('radiohead kid a', 'OK Computer Radiohead')).toBe(false);
  });
  test('empty query matches everything', () => {
    expect(parseSearchQuery('   ')).toBeNull();
    expect(hayMatches(searchHay('anything'), null)).toBe(true);
  });
});
