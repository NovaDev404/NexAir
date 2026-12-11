# NexAir server

This directory is reserved for the external IKEv2 endpoint and, later, a RemotePairing host service.

## IKEv2

The intended native iOS-compatible VPN protocol is IKEv2/IPsec, commonly implemented on Linux with strongSwan.

A production setup needs:
- A public DNS name and reachable server.
- UDP 500 and UDP 4500 reachable from the internet.
- A server certificate whose SAN matches the DNS name.
- A trusted CA certificate and per-device authentication.
- Per-client address allocation and isolation.
- Firewall rules that do not expose management services.
- A tested route design for the required device traffic.

A `.mobileconfig` can configure Apple's built-in IKEv2 client. It cannot install custom packet-processing code. Do not assume a plain IKEv2 server automatically provides a `10.7.0.1` loopback reflector.

## RemotePairing

Do not expose an unauthenticated pairing host. Pairing requires explicit approval on the iPhone and a real RemotePairing protocol implementation. A website cannot replace Bonjour discovery or arbitrary TCP sockets in Safari.

Pairing records are sensitive. Keep them out of logs, public URLs, analytics, and shared storage.
