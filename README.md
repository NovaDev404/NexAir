# NexAir

NexAir is an experimental, app-less iOS RemotePairing project. It uses Apple's built-in IKEv2 client and the iOS 27 pairing UI; there is no NexAir iPhone app and no sideloading.

## Repository

- `server/` — Node.js control API, `pymobiledevice3` pairing process, private pairing-record storage, and VPN connection test.
- `web/` — NexAir pairing console and local plist inspector.
- `profile/` — requirements for a native IKEv2 `.mobileconfig` profile.

## Pairing model

NexAir has two separate phases:

1. **First-time trust:** the website asks the server to run `pymobiledevice3 remote pair-host`. The server advertises a pairable host and displays the short-lived code. On the iPhone, the owner opens Settings → Developer → Paired Macs, selects NexAir, and enters that code. iOS initiates this first pairing handshake; the server accepts it and saves the RPPairing record.
2. **Subsequent server-initiated connection:** once the record exists, the website can ask the server to connect to the iPhone's VPN address using `pymobiledevice3 remote rsd-info --remotepairing-host HOST:PORT --udid UDID`. The API only permits IPv4 addresses inside `NEXAIR_VPN_ALLOWED_CIDRS`.

The first-time pairing step is not server-initiated. That is an iOS 27 RemotePairing design requirement, not a NexAir UI limitation. After trust exists, the server-initiated connection test is available.

## Important networking limitation

The IKEv2 profile establishes IP connectivity; it does not automatically forward Bonjour/mDNS multicast. For first-time discovery, the NexAir host's Bonjour advertisement and TCP pairing connection must both be reachable from the iPhone across the VPN. The exact mDNS forwarding/reflector configuration depends on the VPN server and must be validated on a real iPhone. A standard website cannot itself advertise Bonjour or open arbitrary TCP sockets.

The direct post-pair connection is a separate test. It uses the iPhone's VPN address and the RemotePairing listener (default port 49152) with the saved pairing record.

## Start the server

See [server/README.md](server/README.md). The server requires Node.js 20+, Python 3.10+, and `pymobiledevice3`.

## Security

- Keep `server/.env` and `NEXAIR_DATA_DIR` private.
- Use HTTPS and a long random API token.
- Keep the API bound to localhost behind a reverse proxy unless you have configured a firewall and TLS.
- Set `NEXAIR_VPN_ALLOWED_CIDRS` to the exact IKEv2 client subnet; do not leave it broad.
- Pairing files contain private cryptographic material. NexAir stores them outside the web root with restrictive permissions and redacts sensitive plist values by default.
- Do not paste pairing records into support tickets, commit them, or publish them.
- Sessions are held in memory. Restarting the Node process cancels active sessions; completed pairing files remain on disk.

## Status

- [x] Website-triggered first-time pair-host process.
- [x] Six-digit code and session status polling.
- [x] Private pairing-record storage and redacted plist inspection.
- [x] Server-initiated RemotePairing reachability test using a VPN IPv4 address.
- [x] API token authentication and VPN-subnet allow-list.
- [ ] Working mDNS/TCP forwarding over the final IKEv2 configuration.
- [ ] Installable IKEv2 profile generated from real server certificates and credentials.
- [ ] End-to-end test on a real iOS 27 device and deployed VPN server.

The code is a working integration scaffold, but it is not yet a verified end-to-end remote pairing deployment. Test with a device you own and keep the pairing service private.
