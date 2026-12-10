export type AppTab = 'arcade' | 'blitz' | 'leaderboard' | 'connect';

/** What fills the screen: one of the tabs, or the sign-in screen (which hides the tab bar). */
export type Stage = AppTab | 'login';

/**
 * Crew is the signed-in player's page. With nobody signed in, the same destination is the
 * sign-in screen: full screen, no tab bar, nothing but the logo and the connect button.
 */
export function stageFor(tab: AppTab, isConnected: boolean): Stage {
  return tab === 'connect' && !isConnected ? 'login' : tab;
}
