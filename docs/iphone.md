# iPhone app

A native iPhone app asks aloud too, through the same voice socket as the
[web client](api.md#web-client). A red eye glows while it waits, and pulses with
the speech while it answers. A question started in the app goes on when the
screen locks: it is heard, answered and spoken with the phone in a pocket.

How it works, and why, is in
[Design decisions](design-decisions.md#the-iphone-app); its files are listed in
[Architecture](architecture.md#source-tree), its tests and icon in
[Development](development.md#checks-and-tests).

## Installing it

It needs a Mac with Xcode 26 and an iPhone on iOS 26, and the server reachable
from the phone, as in [From a phone](api.md#from-a-phone). No paid developer
account is needed for your own phone:

1. In Xcode, Settings → Accounts, add your Apple ID; that makes a free personal
   team.
2. Copy the signing settings, and write your team's ID in the copy (Xcode shows
   it under the account). Git ignores the copy.

   ```bash
   cp ios/Signing.local.xcconfig.example ios/Signing.local.xcconfig
   ```

   If Xcode says the bundle id is taken, set another there.

3. On the iPhone, turn on Developer Mode (Settings → Privacy & Security), and
   restart it.
4. Open `ios/Bendeguz.xcodeproj`, choose the phone as the destination, and run
   it (⌘R). The first time, trust the developer on the phone: Settings → General
   → VPN & Device Management.
5. In the app, set the server's `https://<machine>.<tailnet>.ts.net` address and
   the API token.

## Using it

Hold the big button while asking, or tap the small one to start and again to
stop; the square stops an answer. With a free personal team the app stops
opening after 7 days: run it from Xcode again. A paid developer account makes
that a year. [Testing the voice by hand](voice-manual-testing.md#the-iphone-app)
has the app's checks too.
