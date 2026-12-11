# NexAir

NexAir is an experimental, app-less iOS pairing research project.

## Layout
- `server/` — IKEv2 server notes.
- `web/` — local pairing-record inspector.
- `profile/` — native IKEv2 profile requirements.

## Important limitation
A native iOS IKEv2 profile can establish a VPN without a separate VPN app. It does not install custom packet-processing code, advertise Bonjour services on the phone's LAN, or make Safari a general-purpose TCP/Bonjour client.

The iOS 27 RemotePairing host discovery flow uses Bonjour. A remote host on a VPS is not automatically discoverable merely because an IKEv2 tunnel exists. A browser cannot directly initiate arbitrary TCP connections or Bonjour discovery.

This scaffold does not claim to perform wireless pairing or generate an RPPairing record. The web page can inspect a pairing record selected locally by the device owner. Pairing records contain sensitive credentials and are never uploaded by this page.

## Status
- [x] Repository structure and architecture notes.
- [x] Local-only pairing-record inspector.
- [ ] Tested IKEv2 provisioning and iOS profile generation.
- [ ] Verified iOS 27 RemotePairing host implementation.
- [ ] Supported discovery/transport design without an iOS helper app.
- [ ] End-to-end testing on real iOS 27 devices.

Do not deploy an untested VPN profile or expose a pairing service publicly. Use a dedicated test device and restrict access to your own devices.
