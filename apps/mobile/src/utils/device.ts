import { Platform } from 'react-native';

/**
 * True on a Solana Seeker phone. For display only: the model string can be spoofed, so this
 * never grants a perk. Perks come from the on-chain Seeker Genesis Token check on the server.
 */
export function isSeekerDevice(): boolean {
  if (Platform.OS !== 'android') return false;
  const model = (Platform.constants as { Model?: unknown } | undefined)?.Model;
  return model === 'Seeker';
}
