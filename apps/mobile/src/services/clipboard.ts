import { Clipboard } from 'react-native';

/**
 * Copies `text` to the device clipboard. Returns whether it was copied.
 *
 * This is React Native's own clipboard, which is already inside every build of the app, so
 * copying needs no new native module (and no rebuild). React Native marks it as deprecated:
 * when it is finally removed, swap this one function over to `expo-clipboard`.
 */
export function copyText(text: string): boolean {
  if (!text) return false;
  try {
    Clipboard.setString(text);
    return true;
  } catch {
    return false;
  }
}
