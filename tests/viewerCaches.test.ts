import { describe, expect, test } from 'bun:test';
import { onViewerChange, viewerChanged } from '../src/services/viewerCaches';

describe('viewer caches', () => {
  test('a viewer change drops every registered cache', () => {
    const a = new Map([['x', 1]]);
    const b = new Map([['y', 2]]);
    const offA = onViewerChange(() => a.clear());
    const offB = onViewerChange(() => b.clear());
    viewerChanged();
    expect(a.size).toBe(0);
    expect(b.size).toBe(0);
    offA();
    offB();
  });

  test('one failing reset does not stop the others', () => {
    const c = new Map([['z', 3]]);
    const offBad = onViewerChange(() => {
      throw new Error('boom');
    });
    const offC = onViewerChange(() => c.clear());
    const warn = console.warn;
    console.warn = () => {};
    viewerChanged();
    console.warn = warn;
    expect(c.size).toBe(0);
    offBad();
    offC();
  });

  test('an unregistered cache is left alone', () => {
    const d = new Map([['w', 4]]);
    const off = onViewerChange(() => d.clear());
    off();
    viewerChanged();
    expect(d.size).toBe(1);
  });
});
