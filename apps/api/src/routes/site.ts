import { Hono } from 'hono';
import type { AppEnv, Bindings } from '../types';

/**
 * The public pages a store listing links to: landing page, privacy policy and terms.
 * Plain HTML with inline CSS and no scripts, images or third-party requests.
 */

const DEFAULT_SUPPORT_CONTACT = 'https://github.com/musashi0x/rugrush/issues';
const EFFECTIVE_DATE = '10 December 2026';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The support contact as a link when it is one, otherwise as plain text. Always escaped. */
function supportContact(env: Bindings): string {
  const contact = env.SUPPORT_CONTACT?.trim() || DEFAULT_SUPPORT_CONTACT;
  const safe = escapeHtml(contact);
  if (!/^(https:\/\/|mailto:)[^\s"'<>]+$/i.test(contact)) return safe;
  return `<a href="${safe}">${escapeHtml(contact.replace(/^mailto:/i, ''))}</a>`;
}

const STYLE = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #0B1A33; color: #FFF9EC; font: 17px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 44rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
  h1 { font-size: 2.4rem; line-height: 1.15; margin: 0 0 .5rem; color: #FFB800; letter-spacing: .01em; }
  h2 { font-size: 1.2rem; margin: 2.2rem 0 .4rem; color: #FFB800; }
  p, li { color: #E9E2D0; }
  ul { padding-left: 1.2rem; }
  a { color: #7FE9C5; }
  .lede { font-size: 1.15rem; color: #FFF9EC; }
  .note { border: 2px solid #FFB800; border-radius: 10px; padding: .8rem 1rem; background: #10244A; }
  nav, footer { font-size: .95rem; }
  nav { margin-bottom: 2rem; }
  nav a, footer a { margin-right: 1.1rem; }
  footer { margin-top: 3rem; padding-top: 1rem; border-top: 1px solid #2A3F66; color: #B9B3A3; }
  small { color: #B9B3A3; }
`;

function layout(env: Bindings, title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<nav><a href="/">RugRush</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>
${body}
<footer>
<p>Support: ${supportContact(env)}</p>
<p><a href="/">Home</a><a href="/privacy">Privacy policy</a><a href="/terms">Terms of use</a></p>
<p><small>Market data provided by CoinGecko. RugRush runs on Solana Devnet.</small></p>
</footer>
</main>
</body>
</html>`;
}

const LANDING = `
<h1>RugRush</h1>
<p class="lede">Call the next move of a trending Solana token before the fuse burns out. A pirate-themed prediction game for Solana Mobile, on live CoinGecko on-chain data.</p>
<h2>Two ways to play</h2>
<ul>
  <li><strong>Blitz.</strong> Buy tickets from your wallet with one approval (0.0025 Devnet SOL each, as many as you like), then swipe PUMP or DUMP on a trending token: each call spends one ticket and starts at once, with no wallet prompt. Call it right and the vault pays 0.00475 Devnet SOL to your wallet. Unspent tickets can be cashed out at any time.</li>
  <li><strong>Blind Chart Arcade.</strong> Thirty anonymous candles, ten seconds, one question: does candle 31 close higher or lower? No wallet needed to practise. Signed in, a run rides on one ticket and scores points: the ticket is yours until a call goes wrong.</li>
</ul>
<h2>Built for Seeker</h2>
<ul>
  <li>Sign In With Solana through Seeker Connect or any Mobile Wallet Adapter wallet.</li>
  <li>Holders of a Seeker Genesis Token earn double bounty points.</li>
  <li>Your <code>.skr</code> name is shown on the leaderboard.</li>
</ul>
<p class="note">RugRush runs on <strong>Solana Devnet</strong>. Devnet SOL has no monetary value: nothing in the game can be bought, sold or cashed out.</p>
`;

const PRIVACY = `
<h1>Privacy policy</h1>
<p><small>RugRush · effective ${EFFECTIVE_DATE}</small></p>
<p class="lede">RugRush has no accounts, no email sign-up, no advertising and no analytics or tracking SDKs. You sign in with a Solana wallet, and what we keep is the game record of that wallet.</p>

<h2>What we store</h2>
<ul>
  <li>Your <strong>wallet address</strong> (a public key).</li>
  <li>Your <strong>scores</strong>: bounty points, current and best streak, wins and losses.</li>
  <li>Your <strong>wagers</strong> in Blitz: the token, your call, entry and exit price, the result, and the signature of the payout transaction.</li>
  <li>Your <strong>tickets</strong>: how many you hold, your ticket purchases (the transaction signature, the number of tickets and the amount) and your cash-outs.</li>
  <li>Your Blind Chart Arcade rounds: the chart shown, your guess and whether it was right.</li>
  <li>Your <strong>.skr</strong> name, if your wallet has one, and whether your wallet holds a Seeker Genesis Token (and which token earned the perk). Both are read from public on-chain data.</li>
  <li>A <strong>push notification token</strong>, only if you turn notifications on.</li>
</ul>

<h2>What we do not collect</h2>
<p>No name, email address, phone number, contacts, precise location, advertising identifier or device fingerprint. We never see your private key or seed phrase: signing happens inside your wallet app.</p>

<h2>Short-lived technical data</h2>
<ul>
  <li>If you play the Arcade without signing in, your IP address is used to limit how many rounds one connection can request. That counter expires within 20 minutes.</li>
  <li>A one-time sign-in code is kept for up to 5 minutes while you sign in.</li>
</ul>

<h2>On your device</h2>
<p>Your session token and wallet authorization are kept in the device's encrypted storage, and are removed when you sign out or delete your data. An unfinished wager or round is kept there too, and so is a ticket purchase that has not been credited yet, so that SOL you already sent is not lost if the app closes: it stays on the device until that purchase, wager or round is finished, or until you clear the app's data or uninstall it.</p>

<h2>Who else is involved</h2>
<ul>
  <li><strong>Solana.</strong> Ticket purchases, payouts and cash-outs are transactions on Solana Devnet. Blockchain data is public and cannot be changed or deleted by anyone.</li>
  <li><strong>Cloudflare</strong> hosts the game server and database.</li>
  <li><strong>CoinGecko</strong> provides market data. Requests for it are made by our server, not by your device; token pictures may be loaded directly from the image host named in that data.</li>
  <li>A <strong>Solana RPC provider</strong> answers the blockchain lookups. Your wallet address is sent to it, from our server and from the app, to read your balance, confirm your ticket purchases and look up your .skr name and Seeker token.</li>
  <li>Your <strong>wallet app</strong> handles sign-in and transaction approval under its own policy.</li>
</ul>
<p>We do not sell your data, and we do not share it with anyone other than the services listed above.</p>

<h2>Deleting your data</h2>
<p>In the app, open <strong>Crew</strong> and choose <strong>Delete my data</strong>. This permanently removes your wallet address, scores, wagers, Arcade rounds, .skr name, Seeker perk record and push notification token from our database, and takes you off the leaderboard. It is refused while a round is still running or being settled, until its payout is confirmed on Solana; try again once the round has been paid. It is also refused while you hold unspent tickets: cash out first (Blitz, ticket stack, Cash out), wait until the cash-out is confirmed, then delete.</p>
<p>One thing is kept: the <strong>transaction signatures</strong> of your past wagers and ticket purchases, with nothing else attached, so that a transaction that was already used cannot be registered a second time. These signatures are already public on Solana.</p>

<h2>Age</h2>
<p>RugRush is not directed at anyone under 18.</p>

<h2>Changes and contact</h2>
<p>If this policy changes, the new version is published on this page with a new date. Questions and requests go to the support contact below.</p>
`;

const TERMS = `
<h1>Terms of use</h1>
<p><small>RugRush · effective ${EFFECTIVE_DATE}</small></p>
<p class="lede">RugRush is a prediction game built for a hackathon. By using it you agree to these terms.</p>

<h2>Devnet only, no monetary value</h2>
<p class="note">The game runs on <strong>Solana Devnet</strong>. Devnet SOL, bounty points and leaderboard positions have <strong>no monetary value</strong> and cannot be bought, sold, withdrawn or exchanged for anything. RugRush is not gambling for money and not a trading or investment product.</p>

<h2>Who can play</h2>
<p>You must be at least 18 years old and allowed to use the app where you live.</p>

<h2>Your wallet</h2>
<p>You sign in and approve every transaction in your own wallet app. You are responsible for your wallet and its keys; we never have access to them. Check each prompt before you approve it, and use a Devnet wallet.</p>

<h2>How rounds are decided</h2>
<ul>
  <li><strong>Blitz:</strong> a ticket costs 0.0025 Devnet SOL and you can buy any number in one transaction. Each call spends one ticket. When the round's timer ends the server compares the token's price with the price at entry: a correct call pays 0.00475 Devnet SOL to your wallet, an unchanged price gives the ticket back, a wrong call loses it. Unspent tickets can be cashed out at full price at any time. Tickets belong to the wallet that bought them and cannot be transferred.</li>
  <li><strong>Arcade:</strong> you have 10 seconds to call the next candle; the server decides and keeps the deadline. Signed in, you need a ticket to be dealt a chart, the same tickets Blitz uses. A run keeps its ticket while your calls are right and loses it on a wrong call, when the timer runs out, or when you leave a chart unanswered. The Arcade pays points, never SOL. Without a wallet the charts are practice: free, and never scored.</li>
  <li>Prices come from CoinGecko. The server's reading at settlement is final, including when data is delayed or a token stops trading.</li>
</ul>

<h2>Not financial advice</h2>
<p>Tokens shown in the game are picked automatically from trending market data. Showing a token is not a recommendation, and many trending tokens are high-risk or outright scams. Nothing in RugRush is financial advice.</p>

<h2>Fair play</h2>
<p>Do not use bots, scripts, multiple wallets or exploits to farm points or payouts, and do not interfere with the service. We may remove scores or refuse service to wallets that do.</p>

<h2>No warranty</h2>
<p>The game is provided as is. It may be unavailable, lose data, or be reset or shut down at any time, including scores and the leaderboard. To the extent the law allows, we are not liable for losses arising from its use.</p>

<h2>Your data</h2>
<p>See the <a href="/privacy">privacy policy</a>. You can delete your data at any time from the Crew screen.</p>

<h2>Changes and contact</h2>
<p>We may update these terms; the current version is always on this page. Questions go to the support contact below.</p>
`;

export const siteRoutes = new Hono<AppEnv>();

siteRoutes.get('/', (c) => c.html(layout(c.env, 'RugRush', LANDING)));
siteRoutes.get('/privacy', (c) => c.html(layout(c.env, 'RugRush: privacy policy', PRIVACY)));
siteRoutes.get('/terms', (c) => c.html(layout(c.env, 'RugRush: terms of use', TERMS)));
