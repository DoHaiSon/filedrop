#!/usr/bin/env python3
"""Check the site's TURN relays before a deploy, and keep only the ones that work.

Run by .github/workflows/pages.yml. For each relay provider whose settings are present
and well-formed, it logs in to the TURN server, opens two relay allocations and sends
data from one to the other through the server. A provider that passes is written to
$GITHUB_ENV for the build; one that fails is left out, and the log says why.

Providers, in priority order (the site offers them in this order):
  1. Cloudflare Worker:  ICE_URL (an https address that returns TURN credentials)
  2. ExpressTURN or any fixed-login TURN server:
                         TURN_HOST (host:port), TURN_USERNAME, TURN_PASSWORD
To add another provider, add an entry to PROVIDERS at the bottom.

Set RELAY_CHECK=skip to put every well-formed provider in without testing it, for
example if the runner's network blocks TURN but you know the server works.
Only the Python standard library is used. Passwords are never printed.
"""
import hashlib, hmac, json, os, re, socket, ssl, struct, sys, threading, time, urllib.request

MAGIC = 0x2112A442
ALLOCATE, CREATE_PERM, REFRESH, SEND_IND, DATA_IND = 0x003, 0x008, 0x004, 0x016, 0x017
A_USER, A_MI, A_ERR, A_REALM, A_NONCE = 0x0006, 0x0008, 0x0009, 0x0014, 0x0015
A_RELAYED, A_TRANSPORT, A_PEER, A_DATA, A_LIFETIME = 0x0016, 0x0019, 0x0012, 0x0013, 0x000D
TIMEOUT = 5


def attr(t, v):
    return struct.pack("!HH", t, len(v)) + v + b"\0" * ((4 - len(v) % 4) % 4)


def parse(msg):
    mtype, mlen, _ = struct.unpack("!HHI", msg[:8])
    tid, out, i = msg[8:20], {}, 20
    while i + 4 <= 20 + mlen:
        t, l = struct.unpack("!HH", msg[i:i + 4])
        out.setdefault(t, msg[i + 4:i + 4 + l])
        i += 4 + l + (4 - l % 4) % 4
    return mtype, tid, out


def xaddr(ip, port):
    return struct.pack("!BBH", 0, 1, port ^ (MAGIC >> 16)) + struct.pack("!I", struct.unpack("!I", socket.inet_aton(ip))[0] ^ MAGIC)


def unxaddr(v):
    port = struct.unpack("!H", v[2:4])[0] ^ (MAGIC >> 16)
    return socket.inet_ntoa(struct.pack("!I", struct.unpack("!I", v[4:8])[0] ^ MAGIC)), port


class Conn:
    """One STUN/TURN connection over udp, tcp or tls."""

    def __init__(self, host, port, transport):
        self.transport = transport
        addr = (socket.gethostbyname(host), port)
        if transport == "udp":
            self.s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self.s.settimeout(TIMEOUT)
            self.s.connect(addr)
        else:
            raw = socket.create_connection(addr, timeout=TIMEOUT)
            self.s = ssl.create_default_context().wrap_socket(raw, server_hostname=host) if transport == "tls" else raw
            self.s.settimeout(TIMEOUT)
        self.buf = b""

    def send(self, msg):
        if self.transport == "udp": self.s.send(msg)
        else: self.s.sendall(msg)

    def recv(self):
        if self.transport == "udp": return self.s.recv(65535)
        while True:  # STUN over a stream: 20-byte header, then the length it gives
            if len(self.buf) >= 4:
                first = struct.unpack("!H", self.buf[:2])[0]
                if first >= 0x4000:  # ChannelData (not used, but skip it)
                    n = 4 + struct.unpack("!H", self.buf[2:4])[0]; n += (4 - n % 4) % 4
                else:
                    n = 20 + struct.unpack("!H", self.buf[2:4])[0]
                if len(self.buf) >= n:
                    msg, self.buf = self.buf[:n], self.buf[n:]
                    if first < 0x4000: return msg
                    continue
            chunk = self.s.recv(65535)
            if not chunk: raise RuntimeError("the server closed the connection")
            self.buf += chunk

    def close(self):
        try: self.s.close()
        except Exception: pass


class Client:
    def __init__(self, host, port, transport, user, pw):
        self.c = Conn(host, port, transport)
        self.user, self.pw = user, pw
        self.realm = self.nonce = self.key = None

    def request(self, method, attrs):
        for _ in range(3):
            tid = os.urandom(12)
            body = b"".join(attrs)
            if self.key:
                body += attr(A_USER, self.user.encode()) + attr(A_REALM, self.realm) + attr(A_NONCE, self.nonce)
                head = struct.pack("!HHI", method, len(body) + 24, MAGIC) + tid
                body += attr(A_MI, hmac.new(self.key, head + body, hashlib.sha1).digest())
            self.c.send(struct.pack("!HHI", method, len(body), MAGIC) + tid + body)
            while True:
                mtype, rtid, a = parse(self.c.recv())
                if rtid == tid: break
            if mtype & 0x0110 == 0x0110:
                code = a.get(A_ERR, b"\0\0\0\0"); num = code[2] * 100 + code[3]
                if num in (401, 438) and A_NONCE in a:
                    self.realm = a.get(A_REALM, self.realm); self.nonce = a[A_NONCE]
                    self.key = hashlib.md5(f"{self.user}:{self.realm.decode()}:{self.pw}".encode()).digest()
                    continue
                raise RuntimeError(f"server said {num} {code[4:].decode(errors='replace')}".strip())
            return a
        raise RuntimeError("login refused (wrong username or password?)")

    def allocate(self):
        return unxaddr(self.request(ALLOCATE, [attr(A_TRANSPORT, bytes([17, 0, 0, 0]))])[A_RELAYED])

    def permit(self, ip):
        self.request(CREATE_PERM, [attr(A_PEER, xaddr(ip, 0))])

    def send_to(self, peer, payload):
        body = attr(A_PEER, xaddr(*peer)) + attr(A_DATA, payload)
        self.c.send(struct.pack("!HHI", SEND_IND, len(body), MAGIC) + os.urandom(12) + body)

    def close(self):
        try: self.request(REFRESH, [attr(A_LIFETIME, b"\0\0\0\0")])
        except Exception: pass
        self.c.close()


def test_turn(host, port, transport, user, pw, seconds=3):
    """Log in, relay data between two allocations. Returns a one-line result; raises on failure."""
    t0 = time.time()
    a = Client(host, port, transport, user, pw); ra = a.allocate()
    login_ms = (time.time() - t0) * 1000
    b = Client(host, port, transport, user, pw)
    try:
        rb = b.allocate()
        a.permit(rb[0]); b.permit(ra[0])
        b.c.s.settimeout(2)
        pings = 0
        for i in range(5):  # make sure data really comes through
            a.send_to(rb, b"ping")
            try:
                while parse(b.c.recv())[0] != DATA_IND: pass
                pings += 1
            except (socket.timeout, TimeoutError): pass
        if not pings: raise RuntimeError("logged in, but no data came through the relay")
        # A short paced run (up to 8 Mb/s) to see data keeps flowing. Runner networks
        # vary, so the figure is a rough lower bound, not the speed visitors get.
        got, stop = [0], threading.Event()
        b.c.s.settimeout(0.5)
        def rx():
            while not stop.is_set():
                try:
                    m = b.c.recv()
                    if parse(m)[0] == DATA_IND: got[0] += len(parse(m)[2].get(A_DATA, b""))
                except Exception: pass
        th = threading.Thread(target=rx, daemon=True); th.start()
        chunk, sent, start = os.urandom(1000), 0, time.time()
        while time.time() - start < seconds:
            while sent < 1e6 * (time.time() - start): a.send_to(rb, chunk); sent += len(chunk)
            time.sleep(0.002)
        time.sleep(1); stop.set(); th.join(2)
        mbps = got[0] * 8 / seconds / 1e6
        loss = 100 * (1 - got[0] / max(sent, 1))
        return f"login {login_ms:.0f} ms, {pings}/5 test messages through, ~{mbps:.1f} Mb/s in a short test ({loss:.0f}% lost)"
    finally:
        a.close(); b.close()


def parse_url(u):
    m = re.match(r"^(turns?):([^:?]+)(?::(\d+))?(?:\?transport=(udp|tcp))?$", u.strip())
    if not m: return None
    scheme, host, port, tr = m.groups()
    if scheme == "turns": return host, int(port or 443), "tls"
    return host, int(port or 3478), tr or "udp"


def try_urls(name, urls, user, pw):
    for u in urls:
        p = parse_url(u)
        if not p: continue
        host, port, tr = p
        if port == 53: continue
        try:
            print(f"  {tr.upper()} {host}:{port}: OK, {test_turn(host, port, tr, user, pw)}")
            return True
        except Exception as e:
            print(f"  {tr.upper()} {host}:{port}: failed ({e})")
    return False


def check_cloudflare(env):
    url = env.get("ICE_URL", "").strip()
    if not url: return None, "ICE_URL not set"
    if not re.match(r"^https://[^\s/]+(/\S*)?$", url): return False, "ICE_URL is not an https address"
    origin = env.get("SITE_ORIGIN", "").lower()
    req = urllib.request.Request(url, headers={"Origin": origin, "Cache-Control": "no-store"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            status = r.headers.get("X-TURN-Status", "")
            body = json.loads(r.read().decode())
    except Exception as e:
        return False, f"the Worker did not answer ({e})"
    servers = body if isinstance(body, list) else body.get("iceServers", [])
    turn = [s for s in servers if any(str(u).startswith("turn") for u in ([s.get("urls")] if isinstance(s.get("urls"), str) else s.get("urls", [])))]
    if not turn: return False, f"the Worker gave no TURN server (status: {status or 'unknown'}; over the cap, or not set up?)"
    for s in turn:
        urls = [s["urls"]] if isinstance(s["urls"], str) else s["urls"]
        # Try UDP first, then TCP, then TLS on 443: the order WebRTC prefers.
        urls = sorted(urls, key=lambda u: (u.startswith("turns"), "transport=tcp" in u))
        if try_urls("Cloudflare", urls, s.get("username", ""), s.get("credential", "")):
            return True, {"VITE_ICE_URL": url}
    return False, "no Cloudflare TURN address worked from the runner"


def check_fixed(env):
    host, user, pw = env.get("TURN_HOST", "").strip(), env.get("TURN_USERNAME", "").strip(), env.get("TURN_PASSWORD", "")
    if not (host or user or pw): return None, "TURN_HOST not set"
    if not (host and user and pw): return False, "TURN_HOST, TURN_USERNAME and TURN_PASSWORD must all be set"
    bare = re.sub(r"^turns?:/*", "", host, flags=re.I).split("?")[0]
    if not re.match(r"^[A-Za-z0-9.-]+:\d{1,5}$", bare): return False, "TURN_HOST must look like host:port, e.g. free.expressturn.com:3478"
    if any(c in user + pw for c in "\r\n"): return False, "TURN_USERNAME or TURN_PASSWORD has a line break"
    tls = host.lower().startswith("turns:")
    urls = [f"turns:{bare}?transport=tcp"] if tls else [f"turn:{bare}?transport=udp", f"turn:{bare}?transport=tcp"]
    ok = try_urls(bare, urls, user, pw)
    out = {"VITE_TURN_HOST": host, "VITE_TURN_USERNAME": user, "VITE_TURN_PASSWORD": pw}
    return (True, out) if ok else (False, "the server did not work from the runner over UDP or TCP")


# Priority order: the site offers relays in this order.
PROVIDERS = [("Cloudflare Worker", check_cloudflare), ("Fixed-login TURN (ExpressTURN)", check_fixed)]


def main():
    env = os.environ
    skip = env.get("RELAY_CHECK", "").strip().lower() == "skip"
    keep, used = {}, []
    for name, check in PROVIDERS:
        print(f"{name}:")
        try:
            ok, res = check(env) if not skip else _formed(check, env)
        except Exception as e:
            ok, res = False, f"check crashed ({e})"
        if ok is None: print(f"  not set ({res})"); continue
        if ok: keep.update(res); used.append(name); print(f"  -> included in the site")
        else: print(f"::warning::{name} left out of the site: {res}")
    if not used:
        print("No relay of our own passed. The site falls back to PeerJS's public relay.")
    else:
        print("Relays in the site, in priority order: " + ", ".join(used))
    path = env.get("GITHUB_ENV")
    if path:
        with open(path, "a") as f:
            for k, v in keep.items(): f.write(f"{k}={v}\n")


def _formed(check, env):
    """RELAY_CHECK=skip: accept well-formed settings without contacting the servers."""
    if check is check_cloudflare:
        url = env.get("ICE_URL", "").strip()
        if not url: return None, "ICE_URL not set"
        if not re.match(r"^https://[^\s/]+(/\S*)?$", url): return False, "ICE_URL is not an https address"
        print("  RELAY_CHECK=skip: not tested"); return True, {"VITE_ICE_URL": url}
    host, user, pw = env.get("TURN_HOST", "").strip(), env.get("TURN_USERNAME", "").strip(), env.get("TURN_PASSWORD", "")
    if not (host or user or pw): return None, "TURN_HOST not set"
    if not (host and user and pw): return False, "TURN_HOST, TURN_USERNAME and TURN_PASSWORD must all be set"
    print("  RELAY_CHECK=skip: not tested")
    return True, {"VITE_TURN_HOST": host, "VITE_TURN_USERNAME": user, "VITE_TURN_PASSWORD": pw}


if __name__ == "__main__":
    main()
