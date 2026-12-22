import React from 'react';
import { YAMA_MARK_SHAPES, YAMA_MARK_VIEWBOX, wallCovers } from './splashWallArt';

/**
 * The splash's backdrop: generated covers, tilted, drifting slowly (CSS transform only). Styled by
 * SplashScreen.css under `.spl`. The phone gate draws the same wall from splashWallArt.ts without React.
 */
export const SplashWall: React.FC = () => (
  <div className="spl-ambient" aria-hidden="true">
    <div className="spl-wall">
      {wallCovers().map((src, i) => (
        <img key={i} src={src} alt="" decoding="async" draggable={false} />
      ))}
    </div>
  </div>
);

/** The site mark, a Y made of folders. Same shapes as public/icon.svg, without its tile. */
export const YamaMark = () => (
  <svg viewBox={YAMA_MARK_VIEWBOX} aria-hidden="true" dangerouslySetInnerHTML={{ __html: YAMA_MARK_SHAPES }} />
);
