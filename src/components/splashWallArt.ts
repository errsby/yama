/**
 * The splash's shared pieces without React: the cover-wall art and the Yama mark. Used by the splash
 * (SplashWall.tsx) and by the phone gate (PhoneGate.ts), which draws with plain DOM so phones load no React.
 */
import { crateArtDataUri, hashString } from '../services/crateArt';

/** Backdrop: a tilted wall of crate-art covers from fixed, made-up seeds. Drawn in the browser, no network. */
const WALL_TILES = 80;
let wallArt: string[] | null = null;
export const wallCovers = (): string[] =>
  (wallArt ??= Array.from({ length: WALL_TILES }, (_, i) =>
    crateArtDataUri(hashString(`splash-wall-${i}`).toString(16).padStart(8, '0'))
  ));

/** The site mark, a Y made of folders. Same shapes as public/icon.svg, without its tile. */
export const YAMA_MARK_VIEWBOX = '46 62 86 73';
export const YAMA_MARK_SHAPES =
  '<path fill="#00dfbf" d="M60 65h18.8q1.2 0 1.8 1l1.6 3H62z"/>' +
  '<path fill="#ff575d" d="M103 62.4h10q1.3 0 1.7 1.1l.6 1.4h13.2q4 0 2.5 3.8l-2.2 3.6-3-3H98.300l2.700-5.200q.600-1.700 2-1.700z"/>' +
  '<path fill="#f4f4f1" d="M48.500 62.400h12q1.200 0 1.900 1.100l2.200 4.300h15.200q1.200 0 1.900 1.200l6 10q.900 1.200 2.300 1.200t2.200-1.200l6.600-11.200H127q3.500 0 2.200 2.600l-7 11.400q-1.200 2-3.700 2H61q-2.400 0-3.700-2L46.700 65.500q-1.300-3.100 1.800-3.100z"/>' +
  '<path fill="#ff575d" d="M65.500 88h13.100q1.200 0 1.700 1l.700 1.600h31q4 0 2.700 3.400l-1.700 3H66.600l-3-5.500Q62 88 65.500 88z"/>' +
  '<path fill="#f4f4f1" d="M69 93.800h42q3 0 1.600 2.400L106 107q-1.600 2.200-4 2.200H77q-2.400 0-3.800-2.200L67 96.600q-1-2.800 2-2.800z"/>' +
  '<path fill="#00dfbf" d="M86 116h16.400q2.400 0 2.400 2.400V123H86z"/>' +
  '<path fill="#ff575d" d="M77.500 113.200h9q1.500 0 2.200 1.300l2.900 5.500v3H75.200v-7.500q0-2.300 2.300-2.300z"/>' +
  '<rect fill="#f4f4f1" x="75.200" y="118.800" width="29.600" height="15.900" rx="1.600"/>';
