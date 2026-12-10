import { SeekerConnect } from '@solana-mobile/seeker-connect-react-native';
import { SendTransactionError, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { Buffer } from 'buffer';
import { WalletAccountMismatchError } from './mwaSession';
import { extractEd25519Signature, type WalletTransport } from './walletTypes';

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

/**
 * Seeker Connect: the native connection to the certified wallet on a Seeker. The SDK keeps the
 * authorization itself, so sessions carry no token. Not exercised on a real Seeker yet; the
 * app only chooses it when `walletAvailability()` reports a certified wallet.
 */
export const seekerTransport: WalletTransport = {
  kind: 'seeker',

  async signIn(payload) {
    const result = await SeekerConnect.signIn(payload);
    return {
      kind: 'seeker',
      walletAddress: result.address,
      authToken: null,
      accountAddressB64: toBase64(result.publicKey),
      signedMessageB64: toBase64(result.signedMessage),
      signatureB64: toBase64(result.signature),
    };
  },

  async signMessage(message, session) {
    const signed = await SeekerConnect.signMessages([session.walletAddress], [message]);
    if (!signed[0]) {
      throw new Error('Wallet did not return a signed message payload.');
    }
    return { signature: extractEd25519Signature(signed[0]), session };
  },

  async sendTransaction(transaction, { session, minContextSlot, connection }) {
    // The wallet only signs. The app submits to devnet itself, because the wager must land on
    // the cluster the server verifies against whatever cluster the wallet is pointed at.
    const unsigned = transaction.serialize({ requireAllSignatures: false, verifySignatures: false });
    const signed = await SeekerConnect.signTransactions([new Uint8Array(unsigned)]);
    if (!signed[0]) {
      throw new Error('Wallet returned no signed transaction.');
    }

    // The player pays the fee, so the player's signature is the transaction id. If it is not
    // there, the wallet signed as some other account: refuse before anything is sent.
    const signedTx = Transaction.from(signed[0]);
    const playerSignature = signedTx.signatures.find(
      (entry) => entry.publicKey.toBase58() === session.walletAddress,
    )?.signature;
    if (!playerSignature || signedTx.feePayer?.toBase58() !== session.walletAddress) {
      throw new WalletAccountMismatchError();
    }
    const signature = bs58.encode(playerSignature);

    try {
      await connection.sendRawTransaction(signed[0], {
        minContextSlot,
        preflightCommitment: 'confirmed',
      });
    } catch (err) {
      // The node answered and refused: nothing was sent
      if (err instanceof SendTransactionError) throw err;
      // No answer (connection lost, timeout): the node may have taken the wager anyway. Hand the
      // signature back so the caller watches the chain, which settles it either way.
    }
    return { signature, session };
  },

  async signOut() {
    try {
      await SeekerConnect.disconnect();
    } catch {
      // The player is signed out of RugRush whatever the SDK answers
    }
  },
};
