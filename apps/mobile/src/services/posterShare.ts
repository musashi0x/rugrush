import type { ComponentRef, RefObject } from 'react';
import { Platform, Share, type View } from 'react-native';
import { SOLANA_CONSTANTS } from '../config/env';
import { formatSolAmount } from '../utils/format';

export type PosterViewRef = RefObject<ComponentRef<typeof View> | null>;

export type PosterShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

export interface ShareWantedPosterParams {
  /** Ref to the Wanted Poster view to snapshot as PNG on native Android/iOS. */
  targetRef: PosterViewRef;
  /** Human-readable bounty card text used on Web or as fallback when image sharing is unavailable. */
  fallbackMessage: string;
  /** Dialog title on Android share sheet. */
  dialogTitle?: string;
}

/**
 * Exports a real PNG snapshot of a Wanted Poster on Android/iOS via `react-native-view-shot` +
 * `expo-sharing`, with graceful native Share / Web clipboard fallback so it works everywhere.
 */
export async function shareWantedPoster({
  targetRef,
  fallbackMessage,
  dialogTitle = 'Share RugRush Wanted Poster',
}: ShareWantedPosterParams): Promise<PosterShareOutcome> {
  if (Platform.OS !== 'web' && targetRef.current) {
    try {
      const [{ captureRef }, Sharing] = await Promise.all([
        import('react-native-view-shot'),
        import('expo-sharing'),
      ]);
      const uri = await captureRef(targetRef as Parameters<typeof captureRef>[0], {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      });
      if (uri && (await Sharing.isAvailableAsync())) {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle,
          UTI: 'public.png',
        });
        return 'shared';
      }
    } catch {
      // Fall through to native text share if snapshot or share sheet fails
    }
  }

  if (Platform.OS === 'web') {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    if (nav && typeof nav.share === 'function') {
      try {
        await nav.share({ title: dialogTitle, text: fallbackMessage });
        return 'shared';
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
      }
    }
    if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
      try {
        await nav.clipboard.writeText(fallbackMessage);
        return 'copied';
      } catch {
        // Ignore clipboard denial
      }
    }
    return 'failed';
  }

  try {
    const result = await Share.share({ message: fallbackMessage, title: dialogTitle });
    if (result.action === Share.dismissedAction) return 'cancelled';
    return 'shared';
  } catch {
    return 'failed';
  }
}

export function formatCaptainShareText(params: {
  displayName: string;
  rankTitle: string;
  totalPoints: number;
  bestStreak: number;
  hasSeekerSgt: boolean;
}): string {
  const sgtTag = params.hasSeekerSgt ? ' · Seeker 2x' : '';
  return `WANTED: ${params.displayName} (${params.rankTitle}${sgtTag}) — Bounty: ${params.totalPoints.toLocaleString('en-US')} PTS · Best Streak: ${params.bestStreak} on RugRush! Swipe memecoins, dodge rugs on Solana Mobile.`;
}

export function formatBlitzWinShareText(params: {
  symbol: string;
  direction: 'PUMP' | 'DUMP';
  movePctText: string;
  pointsAwarded: number;
  rugHunterBonus: boolean;
  isPractice: boolean;
  /** What the win paid, as shown on the result card. Defaults to a ticket win. */
  payoutLabel?: string;
}): string {
  const hunter = params.rugHunterBonus ? ' [RUG HUNTER +50% BONUS]' : '';
  const stake = params.isPractice
    ? 'Practice Blitz'
    : (params.payoutLabel ??
      `+${formatSolAmount(SOLANA_CONSTANTS.BLITZ_TICKET_WIN_PAYOUT_LAMPORTS)} SOL`);
  return `BOUNTY CLAIMED on RugRush!${hunter} Called ${params.direction} on $${params.symbol} (${params.movePctText}) -> ${stake} · +${params.pointsAwarded} PTS. Swipe memecoins, dodge rugs on Solana Mobile.`;
}
