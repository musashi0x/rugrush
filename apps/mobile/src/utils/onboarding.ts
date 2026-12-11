/**
 * What a new player is told before the game: one page for each thing they will meet, in the
 * order they can try them. Copy only, so it can be checked without rendering a screen.
 *
 * No prices, no payouts and no candle counts here: they belong to the pool and the chart being
 * played and can change, so the ticket sheet, the round and the chart quote them, not the
 * introduction.
 */
export interface OnboardingPage {
  key: 'arcade' | 'blitz' | 'tickets' | 'bounties';
  /** The part of the game the page is about, as the tab bar names it. */
  kicker: string;
  title: string;
  body: string;
}

export const ONBOARDING_PAGES: readonly OnboardingPage[] = [
  {
    key: 'arcade',
    kicker: 'ARCADE',
    title: 'PUMP OR DUMP?',
    body: 'A real chart, the token hidden. Call the next candle: swipe right to PUMP or left to DUMP before the fuse burns out. Free to try, no wallet.',
  },
  {
    key: 'blitz',
    kicker: 'BLITZ',
    title: 'PAID IN SECONDS',
    body: 'Call a live Solana token over 5, 15 or 30 seconds. A right call pays SOL straight to your wallet.',
  },
  {
    key: 'tickets',
    kicker: 'TICKETS',
    title: 'STACK UP ONCE',
    body: 'Buy a whole stack with one wallet approval, in Devnet SOL. An Arcade run keeps its ticket until you are rugged. Unspent tickets cash out.',
  },
  {
    key: 'bounties',
    kicker: 'BOUNTIES',
    title: 'CLIMB THE BOARD',
    body: 'Right calls earn points, and streaks multiply them. A Seeker scores double. The top 50 captains make the board.',
  },
];

/** The one button under the pages: on to the next page, or into the game from the last. */
export function onboardingAction(index: number): { label: 'NEXT' | 'SET SAIL'; last: boolean } {
  const last = index >= ONBOARDING_PAGES.length - 1;
  return { label: last ? 'SET SAIL' : 'NEXT', last };
}

/** Which page a horizontal scroll offset rests on. */
export function pageAtOffset(offsetX: number, pageWidth: number): number {
  if (pageWidth <= 0) return 0;
  const page = Math.round(offsetX / pageWidth);
  return Math.max(0, Math.min(ONBOARDING_PAGES.length - 1, page));
}
