/**
 * Static (non-animated) art for the pirate UI. The PNGs are produced by the scripts in
 * apps/mobile/art-src; animated art lives in sprites.ts.
 */
import bountyEmblem from '../../../assets/art/bounty-emblem.png';
import modalScrollBottom from '../../../assets/art/modal-scroll-bottom.png';
import modalScrollTop from '../../../assets/art/modal-scroll-top.png';
import mugshotBg from '../../../assets/art/mugshot-bg.png';
import pinArt from '../../../assets/art/pin.png';
import posterWanted from '../../../assets/art/poster-wanted.png';
import wantedMarine from '../../../assets/art/wanted-marine.png';
import wantedSub from '../../../assets/art/wanted-sub.png';
import wantedTitle from '../../../assets/art/wanted-title.png';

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

export const ART_WANTED = {
  posterSheet: posterWanted,
  mugshotBg,
  bountyEmblem,
  pin: pinArt,
  wantedTitle,
  wantedSub,
  wantedMarine,
} as const;
