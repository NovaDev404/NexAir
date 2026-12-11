# NexAir server

This directory contains the website API and the RemotePairing process controller. It does not yet configure strongSwan automatically.

## Requirements

- Linux server with Python 3.10+ and Node.js 20+.
- A working IKEv2 server, with a fixed client subnet you control.
- Bonjour/mDNS forwarding between the server's pairing host and the VPN clients.
- `pymobiledevice3` installed in a dedicated Python virtual environment.
- HTTPS in front of the Node.js API.

## Install

From this directory:

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --upgrade pip pymobiledevice3
npm install
cp .env.example .env
```

Edit `.env`:

- Set `NEXAIR_API_TOKEN` to a random value of at least 32 characters. Generate one with `openssl rand -hex 32`.
- Set `NEXAIR_DATA_DIR` to a private directory such as `/var/lib/nexair`, writable only by the NexAir service account.
- Set `NEXAIR_PYMOBILEDEVICE3_BIN` to the venv executable, for example `/opt/nexair/server/.venv/bin/pymobiledevice3`.
- Set `NEXAIR_PYTHON_BIN` to the same venv's Python executable.
- Set `NEXAIR_VPN_ALLOWED_CIDRS` to the exact VPN client pool, for example `10.7.0.0/24` only if that is actually your configured pool.
- Keep `HOST=127.0.0.1`; put nginx or Caddy in front of the app and use HTTPS.
- Set `NEXAIR_ALLOWED_ORIGINS` only when the website is hosted on a different origin. Use an exact origin, not a wildcard.

Then start it:

```sh
npm start
```

The web console is served by the same process on the configured port (8787 by default). The API token is entered into the web page and kept in the current browser tab's session storage.

## What the buttons do

### Start pairing session

The API runs:

```sh
pymobiledevice3 remote pair-host --name NexAir --timeout 360
```

The server advertises itself as a pairable host. On the iPhone, enable Developer Mode and open Settings → Developer → Paired Macs. Select NexAir under Other Devices and enter the short-lived six-digit code shown by the website. The phone initiates the initial pairing exchange; the server accepts it and writes the RPPairing plist.

This is intentionally not described as a server-initiated first connection. iOS 27's pair-host procedure requires the device-side Paired Macs screen to discover and select the host.

### Connect from server

Once the first pairing record has been saved, enter the iPhone's VPN IPv4 address and the UDID reported by the pairing operation. The API runs:

```sh
pymobiledevice3 remote rsd-info --remotepairing-host 10.7.0.2:49152 --udid DEVICE_UDID
```

The address must be inside `NEXAIR_VPN_ALLOWED_CIDRS`. This endpoint initiates the TCP RemotePairing connection from the server to the iPhone and asks for its RemoteServiceDiscovery information. It is a reachability/authentication test, not a persistent tunnel manager.

## VPN and Bonjour integration

A normal IKEv2 tunnel does not automatically transport link-local multicast DNS. The first-time `pair-host` flow therefore depends on the mDNS advertisement being visible to the iPhone and the advertised TCP endpoint being routed back to the server. This repository does not guess an Avahi/strongSwan reflector configuration: route-based and policy-based IPsec deployments expose different interfaces and multicast behaviour.

Before attempting pairing, validate all of the following on the actual deployment:

1. The iPhone has its IKEv2 profile connected and receives an address from the configured VPN pool.
2. The iPhone can reach the server over the VPN.
3. The iOS Paired Macs screen can discover the NexAir host advertisement over that VPN.
4. The iPhone can reach the host's advertised TCP port over the tunnel.
5. After the first pairing, the server can reach the iPhone's RemotePairing listener on the VPN address (default port 49152).

Do not assume that a working ping proves that multicast discovery or the pairing TCP connection works.

## Pairing-record storage

Records are kept under `NEXAIR_DATA_DIR`, outside the public `web/` directory. The server creates private directories, applies restrictive file permissions where supported, and reads records with Python's standard-library `plistlib` (XML and binary plist). API responses redact cryptographic/key fields by default. The reveal button returns the full contents only to a request with the API token.

Never expose the data directory through nginx, never log the record contents, and do not commit it.

## API

- `GET /api/health` — server capabilities.
- `POST /api/pairing/start` — start the initial pair-host process (Bearer token required).
- `GET /api/pairing/:sessionId` — session status and redacted record (Bearer token required).
- `POST /api/pairing/:sessionId/cancel` — cancel an active first-pairing session.
- `POST /api/pairing/connect` — server-initiated connection to a previously paired phone's VPN address.

All pairing endpoints require `Authorization: Bearer <NEXAIR_API_TOKEN>`. API sessions are in-memory and active pair-host processes do not survive a server restart.
