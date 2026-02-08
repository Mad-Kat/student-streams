# Student Streams

Privacy-focused live screen and camera sharing for education proctoring. Teachers create sessions with a 4-digit code, students join and share their screen or camera, and the teacher sees a live grid of all streams. Nothing is recorded — everything is live and in-memory only.

## How It Works

```
Student Browser                   Server (Node.js)                Teacher Browser
───────────────                   ────────────────                ────────────────
getUserMedia() /
getDisplayMedia()
      │
  SendTransport ──WebRTC(UDP)──> [mediasoup Router] ──WebRTC(UDP)──> RecvTransport
   .produce()                     SFU: forward only                  .consume()
                                  (no transcoding)                       │
                                                                    consumer.track
                                                                         │
                                                                      <video>
```

mediasoup acts as an SFU (Selective Forwarding Unit) — it relays media without transcoding. One Router per session provides isolation and clean teardown.

## Quick Start

```bash
npm install
npm run build-client
npm start
```

Open http://localhost:3000.

1. Click **I'm a Teacher** → **Create Session** → a 4-digit code appears
2. Open a second tab → **I'm a Student** → enter the code and your name → **Join**
3. Choose **Share Screen** or **Share Camera**
4. The teacher tab shows the student's stream in a live grid

## LAN / Multi-Machine Setup

`getDisplayMedia()` requires a secure context on non-localhost origins. For LAN demos, generate a self-signed certificate and start in HTTPS mode:

```bash
mkdir -p certs
openssl req -x509 -newkey rsa:2048 \
  -keyout certs/key.pem -out certs/cert.pem \
  -days 365 -nodes -subj "/CN=localhost"

ANNOUNCED_IP=192.168.x.x npm run start:https
```

Replace `192.168.x.x` with the server's LAN IP. Clients connect to `https://<that-ip>:3000` and accept the self-signed certificate warning.

## Configuration

All config lives in `config.js`. Key settings:

| Variable                  | Default         | Purpose                                                            |
| ------------------------- | --------------- | ------------------------------------------------------------------ |
| `PORT`                    | `3000`          | HTTP(S) listen port                                                |
| `HTTPS`                   | `0`             | Set to `1` to enable HTTPS (or pass `--https`)                     |
| `ANNOUNCED_IP`            | `127.0.0.1`     | Public IP sent in ICE candidates — set to LAN IP for multi-machine |
| `rtcMinPort`–`rtcMaxPort` | `40000`–`40200` | UDP port range for WebRTC media                                    |

## Project Structure

```
student-streams/
├── config.js                    # mediasoup + server config
├── server.js                    # Express + Socket.io + signaling
├── lib/
│   ├── mediasoup-manager.js     # Worker/Router lifecycle
│   └── sessions.js              # In-memory session store (Map)
├── public/
│   ├── index.html               # Landing: role selection
│   ├── teacher.html             # Dashboard: session code + stream grid
│   ├── student.html             # Join form + source selection + preview
│   ├── css/
│   │   └── style.css            # Dark theme, responsive grid
│   └── js/
│       ├── teacher.js           # Recv transport, consume student producers
│       ├── student.js           # Send transport, produce screen/camera
│       └── mediasoup-client-bundle.js  # Built by npm run build-client
└── scripts/
    └── build-client.js          # esbuild bundler for mediasoup-client
```

## Tech Stack

- **Backend**: Node.js, Express, Socket.io, mediasoup (SFU)
- **Frontend**: Vanilla HTML/CSS/JS, mediasoup-client (bundled via esbuild)
- **No database** — all state in-memory

## Limitations

This is a proof-of-concept. Intentional trade-offs:

- No TURN server (works on LAN only, not across NATs). Firefox with hardened privacy settings blocks WebRTC without a TURN relay — use Chrome/Chromium or set `media.peerconnection.ice.relay_only` to `false` in `about:config`
- No authentication (anyone with the 4-digit code can join)
- No simulcast or adaptive bitrate
- Single mediasoup Worker (production would use one per CPU core)
- Minimal error handling
- No recording (by design — privacy requirement)
