# A server with your own certificate authority, on Android

The Android app connects to a sync server (GLANCEvault, WebDAV, Nextcloud) over
https when the phone trusts its certificate. A certificate from a public
authority such as Let's Encrypt needs nothing. One from your own authority, such
as Caddy's internal one (`tls internal`), needs two steps.

1. **Install the authority's root certificate on the phone.** Copy it to the
   phone and add it in Android's settings as a **CA certificate**: search the
   settings for "CA certificate" (the place differs between phones). It is the
   root certificate, not the server's own. In Caddy's data directory it is
   `pki/authorities/local/root.crt`.
2. **Turn on "Trust certificates installed on this phone"**, under the server's
   address in **Settings › Sync**. It applies at once and to that server only;
   press **Test Connection** to check.

A server reached by a local address (`192.168.x.x`, `10.x.x.x`, `172.16.x.x` to
`172.31.x.x`, or a `.local` name) needs only the first step, and shows no switch.

The certificate still has to name the address you typed, and there is no way to
turn certificate checks off. While the switch is on, anyone who can add a
certificate to the phone, such as an employer that manages it, could read the
connection to that server, which includes the sync password or token.

Redirects are not followed for a server that uses installed certificates, so
enter its final address.

On iPhone, Mac and Windows the app uses the system's own list, so there is no
switch: install the root certificate there. On iPhone, also turn it on under
**Settings › General › About › Certificate Trust Settings**.
