# NexAir VPN profile

The intended profile type is Apple's built-in IKEv2 VPN (`com.apple.vpn.managed`), so a separate VPN app is not required.

## Configuration required

A working profile must be generated for the actual server and authentication material. At minimum, configure:
- VPN server DNS name.
- Remote identifier matching the server certificate identity.
- Trusted CA certificate.
- Per-device client authentication.
- A unique device identifier and credentials.

Do not commit private keys, PKCS#12 files, passwords, or real user profiles to Git.

## Why there is no install-ready mobileconfig yet

The repository does not contain a server hostname, CA, server certificate, or client credentials. A static profile with invented values would not connect and would be misleading. Generate a per-device profile only after the IKEv2 server has been provisioned and its certificate chain is ready.

Apple documentation: https://developer.apple.com/documentation/devicemanagement/vpn
