# Relays (TURN)

WebRTC tries three paths, in this order, and uses the first that works:

1. **Same network**: both devices on the same Wi-Fi or Ethernet, talking directly.
2. **Direct over the internet**: STUN finds each device's public address and they connect straight to each other.
3. **Through a relay**: a TURN server passes the data along. It is still end-to-end encrypted, so the relay can't read it.

Many university, office, hotel and guest Wi-Fi networks keep devices apart and block the direct paths, so on those networks only a relay works. PeerJS's free public relay is often down, so set up your own. The site supports two kinds, and you can set either or both:

| Provider | Repository settings | Notes |
| --- | --- | --- |
| Cloudflare (Worker) | Variable `ICE_URL` | Port 443 over TLS, gets through most firewalls. 1,000 GB a month free. |
| Fixed-login TURN, e.g. ExpressTURN | Variable `TURN_HOST`, secrets `TURN_USERNAME` and `TURN_PASSWORD` | Port 3478 on free plans, which some networks block. The login ends up in the page's code. |

Repository settings are under **Settings → Secrets and variables → Actions**. After changing them, run the workflow again (**Actions → Test and deploy to GitHub Pages → Run workflow**).

## Direct-first connection strategy

When a TURN relay is configured, File Drop runs two phases on the same PeerJS WebSocket to avoid jumping to a relay prematurely:

1. **Phase 1 (direct only).** Sender and receiver negotiate with STUN only (`stun.cloudflare.com:3478`, `stun.l.google.com:19302` and `stun1.l.google.com:19302`) and no TURN allocation. That prevents a `(local relay ↔ remote srflx)` shortcut from winning before direct UDP hole punching completes. Early remote candidates are queued until `remoteDescription` is set.
2. **Phase 2 (relay fallback).** If Phase 1 fails or times out (`4.5 s`), Phase 2 starts immediately on the same signaling socket with full STUN+TURN and a brief staged relay window (`2 s`). Extra parallel relay lanes connect with zero delay.

**Connection details** lists direct-only attempts (`sender (direct)`, `receiver (direct)`) separately from fallback attempts so you can see whether direct traversal succeeded.

Two checks decide which relays are used:

1. **At deploy.** The step **Test relays** logs in to each relay that is set, opens two relay connections and sends data between them through the server ([`tools/check_relays.py`](../tools/check_relays.py)). Only the ones that pass are built into the site, Cloudflare first. The log says why one was left out. If GitHub's network can't reach a relay that you know works, set the variable `RELAY_CHECK` to `skip` to include it without the test.
2. **When the page opens.** The visitor's browser checks each relay again and uses only the ones that answer. If one of yours works, PeerJS's public relay is left out. **Connection details** (at the bottom of the page) shows which relays answered.

## Test a relay before you use it

Open [`turn-test.html`](https://dohaison.github.io/filedrop/turn-test.html) on the network you care about, for example the university Wi-Fi.

- **Test this site's relays** tests the ones the site is set up with.
- **Any TURN server** tests a server you type in, before you put it in the repository. The username and password go only to that server.

Each test reports how long connecting took, the round trip and the throughput through the relay.

## ExpressTURN

1. Sign up on ExpressTURN's site and copy the server (like `free.expressturn.com:3478`), username and password from its dashboard.
2. Try them on the test page under **Any TURN server**, with UDP and then TCP.
3. If they work, add the variable `TURN_HOST` (for example `free.expressturn.com:3478`) and the secrets `TURN_USERNAME` and `TURN_PASSWORD`, then run the workflow again.

The free plan has a fixed password. GitHub keeps it hidden in the repository, but the built page has to contain it for browsers to log in, so anyone who reads the page's code can use your allowance.

## Cloudflare

Cloudflare's passwords last two hours and are made by a small Worker, so nothing reusable sits in the page. The code is in [`cloudflare/turn-worker.js`](../cloudflare/turn-worker.js).

1. In the Cloudflare dashboard, open **Realtime → TURN Server** and create a TURN key. Copy the **Key ID** and the **API token** (shown only once).
2. Open **Workers & Pages → Create → Worker**, name it `filedrop-turn`, deploy the starter, then **Edit code**, paste `cloudflare/turn-worker.js` and **Deploy**.
3. In the Worker's **Settings → Variables and Secrets**, add `TURN_KEY_ID` (text) and `TURN_KEY_API_TOKEN` (secret). If the site isn't on `https://dohaison.github.io`, add `ALLOWED_ORIGINS` with its origin.
4. Monthly cap: add `ACCOUNT_ID` (text, your account ID from the dashboard's overview page), `ANALYTICS_TOKEN` (secret, an API token with **Account Analytics: Read**) and `CAP_GB` (text, default `800`). Once this month's relay traffic reaches the cap, the Worker stops handing out passwords until the next month, and the site falls back to the other paths. Cloudflare's usage figures can lag, which is why the cap sits below the 1,000 GB free allowance. Without `ACCOUNT_ID` and `ANALYTICS_TOKEN` the Worker hands out no passwords at all, because it cannot check the cap.
5. Copy the Worker's address (like `https://filedrop-turn.<you>.workers.dev`) and add it in this repository as the variable `ICE_URL`. Run the workflow again.

The Worker answers only pages from `ALLOWED_ORIGINS`, so other websites can't spend your allowance through their visitors.

## Advanced

`ICE_SERVERS` (variable) adds a JSON list of RTCIceServer entries as they are, without the check:

```json
[{"urls": "turns:turn.example.com:443?transport=tcp", "username": "user", "credential": "secret"}]
```
