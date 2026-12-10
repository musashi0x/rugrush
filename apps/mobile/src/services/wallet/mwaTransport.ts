import { transact } from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import { authorizeSession, revokeAuthorization, type MwaAuthorization } from './mwaSession';
import { extractEd25519Signature, type WalletSession, type WalletTransport } from './walletTypes';

function toSession(auth: MwaAuthorization): WalletSession {
  return {
    kind: 'mwa',
    walletAddress: auth.walletAddress,
    authToken: auth.authToken,
    accountAddressB64: auth.accountAddressB64,
  };
}

/** Mobile Wallet Adapter: works with every Solana wallet app on Android. */
export const mwaTransport: WalletTransport = {
  kind: 'mwa',

  async signIn(payload, cached) {
    const auth = await transact((wallet) =>
      authorizeSession(wallet, { cachedAuthToken: cached?.authToken, signInPayload: payload }),
    );
    if (!auth.signIn) {
      throw new Error('The wallet did not return a sign-in signature. Try connecting again.');
    }
    return { ...toSession(auth), ...auth.signIn };
  },

  async signMessage(message, session) {
    return transact(async (wallet) => {
      const auth = await authorizeSession(wallet, {
        cachedAuthToken: session.authToken,
        expectedWalletAddress: session.walletAddress,
      });
      const signedPayloads = await wallet.signMessages({
        addresses: [auth.accountAddressB64],
        payloads: [message],
      });
      const signedPayload = signedPayloads[0];
      if (!signedPayload) {
        throw new Error('Wallet did not return a signed message payload.');
      }
      return { signature: extractEd25519Signature(signedPayload), session: toSession(auth) };
    });
  },

  async sendTransaction(transaction, { session, minContextSlot, onAuthorized }) {
    // Held outside the session: `transact` closes the session after the callback, and a failure
    // there would otherwise throw away the signature of a transaction the wallet already sent
    let sent: { signature: string; session: WalletSession } | null = null;
    try {
      return await transact(async (wallet) => {
        // Refuses before anything is signed if the wallet switched to another account
        const auth = await authorizeSession(wallet, {
          cachedAuthToken: session.authToken,
          expectedWalletAddress: session.walletAddress,
        });
        onAuthorized?.(toSession(auth));
        const signatures = await wallet.signAndSendTransactions({
          transactions: [transaction],
          minContextSlot,
          commitment: 'confirmed',
        });
        if (!signatures[0]) {
          throw new Error('Wallet returned no transaction signature.');
        }
        sent = { signature: signatures[0], session: toSession(auth) };
        return sent;
      });
    } catch (err) {
      if (sent) return sent;
      throw err;
    }
  },

  async signOut(session) {
    const authToken = session?.authToken;
    if (!authToken) return;
    try {
      await transact((wallet) => revokeAuthorization(wallet, authToken));
    } catch {
      // The player is signed out of RugRush whatever the wallet answers
    }
  },
};
