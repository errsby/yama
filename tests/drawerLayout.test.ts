import { expect, test } from 'bun:test';
import {
  MIN_PAGE_WIDTH,
  fitSearchWidth,
  fitsBothSidebars,
  placeActions,
  placeDock,
  placeLibrary,
  type Area,
} from '../src/services/drawerLayout';

const dock = { w: 300, h: 38 };
const actions = { w: 520, h: 34 };
const inside = (a: Area, x: number, y: number, w: number, h: number) =>
  x >= a.left && y >= a.top && x + w <= a.right && y + h <= a.bottom;

test('dock, action bar and library stay inside the free area and off each other', () => {
  for (const [w, h] of [[1360, 860], [1024, 700], [800, 600], [1360, 420]] as const) {
    for (const [left, right] of [[0, 0], [w >= 1024 ? 340 : 0, 0], [0, w >= 1024 ? 340 : 0]] as const) {
      const area: Area = { left, top: 0, right: w - right, bottom: h };
      for (const saved of [null, { x: 0, y: 0 }, { x: w, y: h }, { x: w / 2, y: h / 2 }]) {
        const d = placeDock(saved, dock, area);
        expect(inside(area, d.x, d.y, dock.w, dock.h)).toBe(true);
        for (const open of [true, false]) {
          const a = placeActions(d, dock, actions, area, open);
          expect(inside(area, a.x, a.y, actions.w, actions.h)).toBe(true);
          const onDock = a.side !== 'beside';
          const lib = placeLibrary(null, { w: 340, h: 900 }, area, {
            x: d.x,
            top: onDock && a.side === 'above' ? a.y : d.y,
            bottom: onDock && a.side === 'below' ? a.y + actions.h : d.y + dock.h,
          });
          expect(inside(area, lib.x, lib.y, 340, lib.height)).toBe(true);
          const clear = (y: number, height: number) => lib.y + lib.height <= y || lib.y >= y + height;
          expect(clear(d.y, dock.h)).toBe(true);
          if (onDock) expect(clear(a.y, actions.h)).toBe(true);
        }
      }
    }
  }
});

test('sidebars always leave room for the page', () => {
  expect(1360 - 340 - fitSearchWidth(800, 1360, 340)).toBeGreaterThanOrEqual(MIN_PAGE_WIDTH);
  expect(fitsBothSidebars(1360, 340)).toBe(true);
  expect(fitsBothSidebars(1024, 340)).toBe(false);
  expect(fitSearchWidth(440, 390, 0)).toBe(390);
});
