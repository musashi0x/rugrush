import { describe, expect, it } from 'vitest';
import { buildSignInPayload, verifySiws } from '../../src/services/siws';
import { createTestWallet, signSiws } from '../helpers/testEnv';

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const DOMAIN = 'rugrush.app';

function issue() {
  return buildSignInPayload({ domain: DOMAIN, nonce: 'a1b2c3d4e5f60718', nowMs: NOW, ttlSeconds: 300 });
}

describe('buildSignInPayload', () => {
  it('issues a devnet payload for our domain that expires after the ttl', () => {
    expect(issue()).toEqual({
      domain: 'rugrush.app',
      statement: 'Sign in to RugRush. This does not move any funds.',
      uri: 'https://rugrush.app',
      version: '1',
      chainId: 'solana:devnet',
      nonce: 'a1b2c3d4e5f60718',
      issuedAt: '2026-12-10T12:00:00.000Z',
      expirationTime: '2026-12-10T12:05:00.000Z',
    });
  });
});

describe('verifySiws', () => {
  it('accepts a signature over the issued payload', () => {
    const wallet = createTestWallet();
    const payload = issue();
    const signed = signSiws(wallet, payload);

    expect(
      verifySiws({
        payload,
        walletAddress: wallet.publicKeyBase58,
        signedMessageB64: signed.signed_message,
        signatureB64: signed.signature,
        expectedDomain: DOMAIN,
        nowMs: NOW + 1_000,
      })
    ).toEqual({ ok: true });
  });

  it('accepts a base64url signed message, as the wallet adapter fallback returns it', () => {
    const wallet = createTestWallet();
    const payload = issue();
    const signed = signSiws(wallet, payload);
    const urlSafe = signed.signed_message.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    expect(
      verifySiws({
        payload,
        walletAddress: wallet.publicKeyBase58,
        signedMessageB64: urlSafe,
        signatureB64: signed.signature,
        expectedDomain: DOMAIN,
        nowMs: NOW,
      })
    ).toEqual({ ok: true });
  });

  it('rejects a message whose domain is not ours', () => {
    const wallet = createTestWallet();
    const payload = issue();
    const signed = signSiws(wallet, payload, { domain: 'evil.example' });

    expect(
      verifySiws({
        payload,
        walletAddress: wallet.publicKeyBase58,
        signedMessageB64: signed.signed_message,
        signatureB64: signed.signature,
        expectedDomain: DOMAIN,
        nowMs: NOW,
      })
    ).toEqual({ ok: false, reason: 'domain' });
  });

  it('rejects after expirationTime', () => {
    const wallet = createTestWallet();
    const payload = issue();
    const signed = signSiws(wallet, payload);

    expect(
      verifySiws({
        payload,
        walletAddress: wallet.publicKeyBase58,
        signedMessageB64: signed.signed_message,
        signatureB64: signed.signature,
        expectedDomain: DOMAIN,
        nowMs: NOW + 300_001,
      })
    ).toEqual({ ok: false, reason: 'expired' });
  });

  it('rejects a signature from another key', () => {
    const wallet = createTestWallet();
    const attacker = createTestWallet();
    const payload = issue();
    const text = signSiws(wallet, payload).signed_message;
    const forged = Buffer.from(attacker.signBytes(Buffer.from(text, 'base64'))).toString('base64');

    expect(
      verifySiws({
        payload,
        walletAddress: wallet.publicKeyBase58,
        signedMessageB64: text,
        signatureB64: forged,
        expectedDomain: DOMAIN,
        nowMs: NOW,
      })
    ).toEqual({ ok: false, reason: 'signature' });
  });

  it('rejects a validly signed message that carries a different nonce', () => {
    const wallet = createTestWallet();
    const payload = issue();
    const signed = signSiws(wallet, payload, { nonce: 'ffffffffffffffff' });

    expect(
      verifySiws({
        payload,
        walletAddress: wallet.publicKeyBase58,
        signedMessageB64: signed.signed_message,
        signatureB64: signed.signature,
        expectedDomain: DOMAIN,
        nowMs: NOW,
      })
    ).toEqual({ ok: false, reason: 'signature' });
  });

  it.each([
    ['a signed message that is not base64', '***not base64***', null],
    ['a truncated signature', null, 'AAAA'],
    ['a signed message that is not a sign-in message', Buffer.from('hello').toString('base64'), null],
  ])('rejects %s as malformed', (_label, badMessage, badSignature) => {
    const wallet = createTestWallet();
    const payload = issue();
    const signed = signSiws(wallet, payload);

    expect(
      verifySiws({
        payload,
        walletAddress: wallet.publicKeyBase58,
        signedMessageB64: badMessage ?? signed.signed_message,
        signatureB64: badSignature ?? signed.signature,
        expectedDomain: DOMAIN,
        nowMs: NOW,
      })
    ).toEqual({ ok: false, reason: 'malformed' });
  });
});
