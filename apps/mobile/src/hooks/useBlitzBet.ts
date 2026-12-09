import { useCallback, useState } from 'react';
import { transact } from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import { Buffer } from 'buffer';
import { APP_IDENTITY, ENV, SOLANA_CONSTANTS } from '../config/env';
import { ApiError, apiClient } from '../services/apiClient';
import type { BlitzBetResponse, Direction } from '../types/api';

export interface PlaceBlitzBetParams {
  tokenAddress: string;
  tokenSymbol: string;
  direction: Direction;
  walletAddress: string;
  mwaAuthToken?: string | null;
  debugSgt?: boolean;
}

export interface UseBlitzBetReturn {
  isPlacingBet: boolean;
  lastBet: BlitzBetResponse | null;
  lastTxSignature: string | null;
  error: string | null;
  placeBet: (params: PlaceBlitzBetParams) => Promise<BlitzBetResponse>;
  clearError: () => void;
}

export function buildBlitzWagerTransaction(params: {
  payer: PublicKey;
  vault: PublicKey;
  tokenAddress: string;
  direction: Direction;
  recentBlockhash: string;
}): Transaction {
  const memoPayload = `blitz:${params.tokenAddress}:${params.direction}`;

  const transferInstruction = SystemProgram.transfer({
    fromPubkey: params.payer,
    toPubkey: params.vault,
    lamports: SOLANA_CONSTANTS.BLITZ_WAGER_LAMPORTS,
  });

  // Construct SPL Memo v2 instruction directly against canonical MemoSq4... program ID
  const memoInstruction = new TransactionInstruction({
    keys: [{ pubkey: params.payer, isSigner: true, isWritable: false }],
    programId: new PublicKey(SOLANA_CONSTANTS.SPL_MEMO_PROGRAM_ID),
    data: Buffer.from(memoPayload, 'utf8'),
  });

  const tx = new Transaction({
    feePayer: params.payer,
    recentBlockhash: params.recentBlockhash,
  });
  tx.add(transferInstruction, memoInstruction);
  return tx;
}

export function useBlitzBet(): UseBlitzBetReturn {
  const [isPlacingBet, setIsPlacingBet] = useState(false);
  const [lastBet, setLastBet] = useState<BlitzBetResponse | null>(null);
  const [lastTxSignature, setLastTxSignature] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const placeBet = useCallback(
    async (params: PlaceBlitzBetParams): Promise<BlitzBetResponse> => {
      if (!params.walletAddress) {
        const msg = 'Connect your Solana wallet before placing a Blitz wager.';
        setError(msg);
        throw new Error(msg);
      }

      setIsPlacingBet(true);
      setError(null);

      try {
        const payerPubkey = new PublicKey(params.walletAddress);
        const vaultPubkey = new PublicKey(ENV.vaultPublicKey);
        const connection = new Connection(ENV.solanaRpcUrl, 'confirmed');

        const {
          context: { slot: minContextSlot },
          value: latestBlockhash,
        } = await connection.getLatestBlockhashAndContext('confirmed');

        const transaction = buildBlitzWagerTransaction({
          payer: payerPubkey,
          vault: vaultPubkey,
          tokenAddress: params.tokenAddress,
          direction: params.direction,
          recentBlockhash: latestBlockhash.blockhash,
        });

        const txSignature = await transact(async (wallet) => {
          if (params.mwaAuthToken) {
            try {
              await wallet.authorize({
                chain: SOLANA_CONSTANTS.MWA_CHAIN,
                identity: APP_IDENTITY,
                auth_token: params.mwaAuthToken,
              });
            } catch {
              await wallet.authorize({
                chain: SOLANA_CONSTANTS.MWA_CHAIN,
                identity: APP_IDENTITY,
              });
            }
          } else {
            await wallet.authorize({
              chain: SOLANA_CONSTANTS.MWA_CHAIN,
              identity: APP_IDENTITY,
            });
          }

          const signatures = await wallet.signAndSendTransactions({
            transactions: [transaction],
            minContextSlot,
            commitment: 'confirmed',
          });

          if (!signatures[0]) {
            throw new Error('Wallet returned no transaction signature.');
          }

          return signatures[0];
        });

        setLastTxSignature(txSignature);

        await connection.confirmTransaction(
          {
            signature: txSignature,
            blockhash: latestBlockhash.blockhash,
            lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
          },
          'confirmed',
        );

        const betResponse = await apiClient.placeBlitzBet({
          token_address: params.tokenAddress,
          token_symbol: params.tokenSymbol,
          direction: params.direction,
          bet_tx_sig: txSignature,
          debug_sgt: params.debugSgt || undefined,
        });

        setLastBet(betResponse);
        return betResponse;
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Blitz wager transaction failed.';
        setError(message);
        throw err;
      } finally {
        setIsPlacingBet(false);
      }
    },
    [],
  );

  const clearError = useCallback(() => setError(null), []);

  return {
    isPlacingBet,
    lastBet,
    lastTxSignature,
    error,
    placeBet,
    clearError,
  };
}
