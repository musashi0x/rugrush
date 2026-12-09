/**
 * Static (non-animated) art for the pirate UI. The PNGs are produced by the scripts in
 * apps/mobile/art-src; animated art lives in sprites.ts.
 */
import modalScrollBottom from '../../../assets/art/modal-scroll-bottom.png';
import modalScrollTop from '../../../assets/art/modal-scroll-top.png';

export const ART_SCROLL = {
  top: modalScrollTop,
  bottom: modalScrollBottom,
  /** Source pixel metrics of the caps (900 x 120). */
  width: 900,
  height: 120,
  /** The parchment sheet between the rollers spans these source x positions. */
  sheetLeft: 59,
  sheetRight: 841,
  inkWidth: 7,
} as const;
