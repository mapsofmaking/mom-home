# Manual test suite

**A kit version is not validated until this has been run against a live
provider.** The automated checks (`npm run verify`) cover the logic and the
design tokens. They do not cover sign-in, and must never be read as if they did:
OIDC needs a browser, a real provider and real credentials, so it is verified by
hand or not at all.

Run this after `npm run dev`, on your own machine, before adopting a kit version
for a new app.

---

## Run record

Copy this block into the repo (or the app's own README) when you complete a run.
A finished run is what backs the claim that the kit works.

```
core version: 0.4.0          (solid-kit-core, from package.json)
app commit  : da2ab94
provider    : https://pod.nicolasdb.eu/
browser     : 
date        : 
result      : 
```

A step that fails is a finding to write down, not something to retry until it
passes quietly. "The provider did not prompt for consent" is useful; a blank is
not.

---

## Before you start

```bash
npm install
npm run verify     # typecheck + tests + design audit — all must pass
npm run dev
```

If `npm run verify` fails, stop. There is no point testing sign-in against a kit
that does not pass its own checks.

---

## 1 · The app loads

**Do:** open the dev server URL.

**Expect:** the sign-in screen, styled — heading, explanatory line, a labelled
field prefilled with `DEFAULT_IDENTIFIER`, one primary button. No unstyled flash
before the CSS lands.

**Observed:**

---

## 2 · Sign in with a pod address

**Do:** leave the prefilled issuer URL (`https://pod.nicolasdb.eu/`) and submit.

**Expect:** the button shows "Redirecting…", then the provider's own login page
appears. Sign in, consent. You land back on the app, which shows your WebID and
the discovered pod root.

This exercises `isOidcIssuer` — the `.well-known/openid-configuration` probe
succeeds and the address is used as the issuer directly, with no profile read.

**Observed:**

---

## 3 · Sign in with a WebID

**Do:** sign out. Enter your WebID (`…/profile/card#me`) and submit.

**Expect:** the same end state, reached differently — an identifier containing
`#` skips the probe entirely and goes to `discoverOidcIssuer`, which reads the
profile document for `solid:oidcIssuer`.

Both paths must work. This is the one that breaks when a profile is served
without the right content type.

**Observed:**

---

## 4 · The session survives a reload

**Do:** while signed in, reload the page.

**Expect:** still signed in, no redirect. `restorePreviousSession` did its job.

**Observed:**

---

## 5 · Session ids do not collide

**Do:** serve a second copy of the kit on a different port with a *different*
`SESSION_ID` in `src/config.ts`. Sign in to both.

**Expect:** both stay signed in independently.

Then set them to the *same* `SESSION_ID` and repeat.

**Expect:** they interfere — this is the failure that forced valisette and the
backoffice onto separate subdomains, and reproducing it once is worth more than
reading the comment about it. Set the ids back to distinct values afterwards.

**Observed:**

---

## 6 · Pod discovery without `pim:storage`

**Do:** sign in with a WebID whose profile has no `pim:storage` triple (an older
pod, or one edited to remove it).

**Expect:** the pod root is still found, via the Link-header walk — **and it is
the user's pod, not the server root.** On a multi-pod server the root advertises
`pim:Storage` too, so a walk that does not stop at the first match silently
returns something unwritable.

**Observed:**

---

## 7 · An expired session reports itself

**Do:** sign in, then invalidate the session (revoke the app in the provider's
UI, or leave it until the token expires) and trigger a pod read.

**Expect:** "the session has expired…" naming the resource — not a raw 401, and
not the server's error graph.

On a private pod an expired token makes *everything* answer 401, existence
probes included, so this is the message that decides whether the next failure is
diagnosable.

**Observed:**

---

## 8 · An unreachable provider says so

**Do:** enter an address that does not resolve, or disconnect and submit.

**Expect:** a message naming the address and suggesting what to check — not
"Failed to fetch".

**Observed:**

---

## 9 · The design system, all three themes

**Do:** in a fresh private window with the OS set to dark, open the app. Then
open `/styleguide.html` and use the Light / Dark / High contrast preview.
Back in the app, press the theme button: Dark, then Same as this device.
Reload on Dark. With Same as this device chosen, switch the OS between light
and dark without reloading. Finally turn on the OS "increase contrast" setting.

**Expect:** the app opens **light** despite the dark OS, with no flash of
dark. Every contrast badge reads AA (AAA in High contrast). Nothing unreadable
in any theme — particularly no token that renders one theme's text on another
theme's ground, which is what a slot defined in only one mode looks like. The
button's label follows each press ("Theme: same as this device. Change it").
The reload stays dark with no flash of light. Same as this device follows the
OS live, both ways, and gives High contrast once contrast is increased. The
display serif and Commit Mono load (titles in Newsreader, never bold).

**Observed:**

---

## 10 · Mobile layout

**Do:** open the app on a real phone with a notch — a simulator will not do,
because `env(safe-area-inset-*)` resolves to zero in most of them.

**Expect:** content clears the notch and the gesture bar. Rotate, and scroll to
the bottom: nothing sits under a browser bar, because the layout uses `dvh`
rather than `vh`.

**Observed:**

---

## Identity pages of a CSS instance

For an instance running the `solid-css-overlay` image, after its deploy, on the
live server. That repo's local smoke run (`test/`) covers sign-up, pods, a test client's consent,
themes and 360 px; these are what it cannot reach.

**Do:** sign in to a real app (Valisette, the backoffice) from a fresh browser,
through the instance. On consent, choose a WebID other than the first and
authorize. Sign out of the app, sign in again.

**Expect:** consent names the app as the app calls itself, lists the account's
WebIDs grouped by pod with the pod and document readable at a glance, and the
second time pre-selects the WebID chosen the first time. Nothing on the page
is in a different font or colour from the rest.

**Observed:**

**Do:** leave an app signed in, delete or recreate the account it used (or
clear only the app's storage), and return to the app.

**Expect:** "Getting you signed back in", then the app, signed out and
legible. If the repair fails, "Your sign-in for this app is out of date" with
a button that works, and the technical detail folded away.

**Observed:**

**Do:** on a phone, choose Dark in the footer of any identity page, then open
the welcome page and a public `.md` link on the same instance.

**Expect:** all three dark, no light flash on load; the choice does not carry
to another domain (it is per origin).

**Observed:**

---

## 11 · Device feedback, if the app wires it

Skip if the app has no sound / haptics / screen-wake toggles. None of this is
machine-checkable, and all of it fails silently.

**Do:** on a real Android phone and a real iPhone, turn each toggle on *before*
starting anything, then run the app's main flow, then background the tab for a
minute and come back.

**Expect:** the toggle takes effect on tap, not at the next action — a toggle
that shows itself as on while holding nothing is the bug
[`docs/device-feedback.md`](https://github.com/nicolasdb/solid-kit/blob/f880797/docs/device-feedback.md) exists to prevent. Sound plays
from the first event (the `AudioContext` was armed by a gesture). The haptics
toggle is absent on iPhone rather than present and inert. The screen holds while
the toggle is on and dims normally once it is off, and the app says which path
is holding it. Coming back from the background: the screen lock is re-acquired,
the elapsed time is right rather than short, and a burst of queued signals does
not fire at once.

**Observed:**

---

## 12 · Creating a pod from home (Story 14.3), on Safari and iOS

**Deferred (2026-11-02): nobody on the project has macOS or an iPhone.** Chromium and
WebKit (Playwright's Ubuntu image) passed on production, but Playwright's WebKit does not
reproduce Safari's tracking protection, the one thing here that can break. Run this
when someone with a device can, and write the result in the run record.

Why Safari matters: the app logs in through the provider's account API right after the
pod is made, so the provider's `css-account` cookie spares the person its login page
(flow A). Safari may refuse that cookie as a third-party one, though `home.` and `pod.`
share `mapsofmaking.org`. Either result is acceptable, because the app does not depend
on the cookie. The test is that **both ways still end back on home, signed in**.

**Do:** on Safari (macOS) and Safari (iOS), with a private tab, open
`https://home.mapsofmaking.org`, "Fill in an example" (or type a name and a town), "Show me
my card", "Publish it", the pod door. Use a throwaway email you can read and an address
beginning `zz-`. "Create it". Note whether the pod's page asks for the passphrase before
"Authorize". Authorize.

**Expect:**
- The form says "Taken" for `nicolas-test` (nothing was created), and the email field then locks.
- After "Create it" the browser goes to the pod's own page. Either it shows only "Authorize"
  (flow A), or a login page first, with the email and passphrase you just made, then "Authorize"
  (flow B).
- Back on home you are signed in ("Signed in as ..."), tile B says the pod is ready, and
  nothing is written in the pod yet.
- The passphrase is nowhere on the page after "Create it" (not in the fields, not after Back).
- Five creations from one connection in an hour: the sixth says "Press Create it again in about N
  minutes", not "isn't answering".

Throwaway accounts made here are removed by the wipe before launch.

## 13 · Network from tile A (Maakbib)

A network serves an area and has no address (decisions.md, 2026-11-19). Run it on production with a
throwaway pod (`zz-` address), at 1541×751 and on a phone.

**Do:** open `https://home.mapsofmaking.org` signed out. In tile A press "A network". Type the name
"Maakbib (test)", type "Flanders" as the area served and pick "Flanders, Belgium", add a description, the website
`maakbib.be` and the email. "Show me my card", then "Publish it", the pod door, create the pod, sign in,
"Put it on the map". Then open the map from the threshold.

**Expect:**
- The picked kind is plain to see: ink fill and a check mark, in light, dark and high contrast.
- After "A network" the name's label says "Network name", the street and city are gone, and the area
  box is there; "A space" brings street and city back with what was typed in them.
- Typing "Flanders" asks the geocoder once the typing pauses and offers a short list under the box, no
  pop-up and no added scroll at 1541×751; Tab or arrow down reaches it, Enter picks. Picking drops the pin
  at the centre of the area with no second ask; the line under it says the network sits at the centre of
  Flanders. Typing again drops the pick and the pin. "Île-de-France" and "France" are offered too. The pin line names Vlaanderen (not West-Vlaanderen:
  that is the map's bug, fixed there, and home does not work around it).
- The card says "Maakbib (test)" and "Serves Flanders"; with no name yet it says "Your network".
- `space.ttl` in the pod reads `a mom:Network, schema:Organization`, one `schema:areaServed [ a
  schema:AdministrativeArea ; schema:identifier "BE-VLG" ; schema:name "Flanders" ]`,
  the geo and `mom:geolocationFidelity "region"`, and no `schema:address`.
- On the map the network's card says "Serves Flanders", and the threshold says "Anyone looking for a
  workshop in Flanders can find you now."
- Signed out and in again: tile A is done, the form reopens on "A network" with Flanders picked.
- Tile C on a network: hours and logo work; the profile tool shows no address field; no "move" panel.

**Then, the self-host door:** in a fresh private tab, describe the same network, "Show me my card",
"Publish it", "Take the file". The downloaded `maakbib-test.json` has `location` with `country_code`,
`lat` and `lon` and no `address`, and `"mom": {"kind": "network", "areaServed": [{"code": "BE-VLG", "name": "Flanders"}],
"geolocationFidelity": "region"}`.

**Observed:**

---

## 14 · A network welcomes its members (#69)

A network's own tile, "Welcome your members" (hex q0 r1), shows the invitation link once the network is a Solid
collective. We set that up with the network, in the backoffice; home only reads it. Run on production with
throwaway accounts (`zz-` addresses), at 1541×751, with the browser's network tab open.

**(a) A new network: not set up, then set up by us.**

**Do:** signed out, tile A: "A network", name "ZZ Net", area "Flanders", a description. "Publish it", the pod
door, create `zz-net`, sign in, "Put it on the map". Then the welcome tile (it opens first). Then, in the
backoffice as `zz-net`, "Set up a collective on this pod", and reload home.

**Expect:**
- A space never sees this tile (describe a space in a fresh tab: no hex at q0 r1).
- Before: one Bernard line and one sentence saying we set this up with the network. Nothing to press, no scroll.
- After: the tile is done, its link ending in `/collective.ttl`. Copy puts it on the clipboard; "Requests to join
  arrive in the backoffice" opens the backoffice.
- Home's own requests for the tile are GET and HEAD only (`collective.ttl`, `config.ttl`, the roster, `inbox/`).
- In a private window, the invitation opens; another `zz-` account asks to join, and `zz-net` can accept it.

**A network home set up before (`config.ttl`, `membres.ttl`).** **Do:** sign in as one. **Expect:** the tile is done as
before, its link ending in `/config.ttl`, the members list under it (§16), and nothing written to either file.

**(b) Maakbib, made by hand: done, nothing written.**

**Do:** sign in to home as Maakbib's account (its collective moved to `collective.ttl`, whose roster is
`collective/members.ttl`; `config.ttl` is only a note saying so). Open the welcome tile.

**Expect:** the tile is done and shows Maakbib's invitation link, ending in `/collective.ttl`. The tile's requests
are GET and HEAD only (`collective.ttl`, `collective/members.ttl`, `inbox/`): **no PUT and no PATCH** to
`collective.ttl`, `config.ttl`, `collective/members.ttl`, `members.ttl`, `membres.ttl`, `inbox/`, `space.ttl` or any `.acl`, and `space.ttl` is not even read by the tile. One write is expected, once,
and is not the tile's: the sign-in brings home's section of `settings/README.md` up to date, because the
footprint list changed (and, if the space isn't in the public Type Index yet, it is listed there).

**Observed:**

---

## 15 · Tile A starts from a file (#73)

Signed out, tile A fills from a file someone already has, read by the map (`/api/read-url`); nothing is written
until the coordinator publishes as usual. Production, throwaway accounts (`zz-`), 1541×751, network tab open.

**(a) A space with networks (Ingegno, read only).** **Do:** fresh private window, home, tile A: "Already have a
SpaceAPI file? Start from it", paste
`https://gitlab.com/de-creatieve-stem-group/map-ingegno-maker-space/-/raw/main/ingegno-maker-space-drongen-gent-2026-09-23.json`,
"Read it". **Expect:** one `POST /api/read-url`, nothing else; the form shows the name, street "Antoon
Catriestraat 6, Drongen", city Gent, the pin line at 51.0503, 3.6574 · Gent · 9031 · BE without "Working out where
that is"; email, Matrix room, website, logo, description filled; one line "Not carried over from your file:
next_event, state"; "Also from your file" names the networks, goals, topics, hours and the two links (Facebook, Instagram). No scroll added at 1541×751. Reload: everything is
still there (the draft keeps the networks too, check `localStorage` `mom-home:draft:space` holds `memberOf`).

**(b) Mother Sands to a zz pod.** **Do:** "Start over", then import
`https://mapsofmaking.org/canary/mother-sands.json`. **Expect:** "Not carried over" names `ext_canary`, `ext_fab`,
`issue_report_channels`, `state`, `timezone: UTC+0`, `contact.irc` (and `country_code: sol-3` until the canary file says `XZ`); the
twitter handle is a link under "Also from your file". The country is `XZ` (international waters), or, on the old file, the field is open and empty: type `XZ`. Change the name to "zz Mother Sands", "Show me my card", "Publish
it", pod door, `zz-mothersand`, sign in, publish the file. **Expect:** `space.ttl` holds `mom:memberOf
<urn:mak:network/canary>, <urn:mak:network/vulca>` and `mom:sdgs 9, 11, 12, 14, 17`. With the canary's own name, "Put it on the
map" is refused (`name_taken`, map #85, §16 (c)); under another name it makes a new pin: delete the zz record and
the account with the admin TUI.

**(c) A network (Maakbib's pod file).** **Do:** fresh window, import `https://maakbib.pod.mapsofmaking.org/space.ttl`.
**Expect:** "A network" pressed, area Flanders picked with its pin, nothing not carried over.

**(d) `?from=`.** **Do:** open `https://home.mapsofmaking.org/?from=https://mapsofmaking.org/canary/mother-sands.json`
in a fresh window. **Expect:** the address bar loses `?from=…`, the form fills by itself. Again in a window that
has a draft: the box holds the address, nothing is read until "Read it".

**(e) Failures.** `https://example.org/` (a web page): "That file can't be read: …" with the map's reason, focus
back in the box, the draft untouched. Signed in, tile A shows no import line.

**(f) `?space=` (the map card's "Register this space").** **Do:** on the map, open an unclaimed VOW space, press
"Register this space", in a fresh window. **Expect:** the address loses `?space=…`; name, street, city, pin and
website are filled; "Filled in from the map. Keep the name as it is…" shows; "Not carried over from the map: memberOf:
vow". Again with a draft in this browser: "This replaces everything typed here…" is asked first. Publishing under the
same name takes over the unclaimed pin (map, 25 km rule); under another name it makes a second one.

## 16 · A network's members on the map, and a name already taken (#74)

Production, 1541×751. Needs map #95 deployed (`/api/network-members`). Nothing in this section writes anywhere
except (c), which writes a zz pod's own file. The map not answering (the list says so, the invitation stays) is
covered by `welcome.test.ts`, not here.

**(a) Maakbib's list** (design N1 on the onboarding canvas). **Do:** sign in as Maakbib, open "Welcome your
members" (done). **Expect:** "Your invitation" with the link shortened on one line (`backoffice.mapsofmaking.org/?collective=maakbib.pod…`,
the whole link on hover) and "Copy the link" beside it; then "One space on the map says it's part of maakbib" and
one white row: "Ingegno Maker Space ↗" (opens `?space=ingegno-maker-space-drongen`), a `FILE` tag, "Copy a message
to send them" on the row, `info@decreatievestem.be · #ingegnomakerspace:matrix.org` under the name (no Facebook,
no Instagram). No dotted rules. The `maakbib-*` pods are not listed: their files don't name Maakbib
(`mom:memberOf`), as expected. One `GET /api/network-members`; no other request. No scroll added at 1541×751.
Since map #128 the spaces whose account asked to join are listed too, and the roster is read: see (d).

**(b) The message** (design N2). **Do:** open "The message you send them", then "Copy a message to send them", paste
it somewhere. **Expect:** the preview shows Ingegno's message with short links; the pasted one holds them whole:
the invitation (`https://backoffice.mapsofmaking.org/?collective=…config.ttl`) and the claim link
`https://home.mapsofmaking.org/?from=https%3A%2F%2Fgitlab.com%2F…json`. "Copied. Send it yourself." under the
button, the preview still open. Open the claim link in a fresh private window: tile A fills from Ingegno's JSON
(as §15 (a)).

Publishing that one ends on the same quiet line as (c) since map #95 (same name within 25 km of Ingegno's pin,
whatever its id); before #95 it made a second pin. (c) uses the canary, which never risks one.

**(c) A name already on the map.** **Do:** fresh private window, import
`https://mapsofmaking.org/canary/mother-sands.json` and keep its name "Mother Sands" (the canary's id is always
taken), publish through a `zz-mothersand` pod up to "Put it on the map". **Expect:** the file and public steps
done; the map step says "A space with this name is already on the map, from another address, so the map kept that
one. …", no "press again" and no "Put it on the map" button left (#82); Bernard's line above says "Your file is in your
pod, and anyone can read it.", not "Nothing is in it yet"; no second Mother Sands pin. Then delete the zz account with the admin TUI.

**(d) Who already asked, who is a member.** Needs map #129 deployed (`webid` and `asked` in
`/api/network-members`); before it, every row keeps its button. **Do:** sign in as Maakbib, open the tile, and
compare with the members and the requests in the backoffice. **Expect:**
- A space whose account is in the roster says "A member of maakbib." with no button. One that asked and isn't in the
  roster says "Already asked to join. The answer is given in the backoffice." with no button, the same for a
  request waiting and one refused. Any other keeps its contact and "Copy a message to send them". That includes
  Ingegno, even with its account in the roster: the map reads it from a file outside any pod, so nothing links
  the two until it moves to its pod.
- "The message you send them" shows a space that still has the button; with none left, the fold isn't there.
- Network tab: after `GET /api/network-members`, one `GET collective/members.ttl`, on the pod, and nothing sent
  anywhere else. The console, `localStorage` and `sessionStorage` hold no WebID from the roster but your own.
- No scroll added at 1541×751 compared with the same list before; at 360 px wide the sentences wrap inside the row.

**Observed:**

**(e) A claim checked by hand.** Needs the map's approval list deployed. **Do:** from a zz pod, publish under the name
of a space listed from the SpaceAPI directory, near its pin. **Expect:** the third step stays open ("…", not "!"), "Your
file is safe in your pod… Maps of Making checks that it's yours", then the line that skips the wait. Approved on the
map's side and signed in again: tile B is done. Refused, and the button pressed again: "couldn't confirm", with the
line for the old file still offered.

## 17 · Switching WebID, and remembered accounts when signed out (solid-kit-core 0.3)

Production, 1541×751, network tab open. Needs two WebIDs at two providers that both still know this browser
(signed in there once, consent given): mom-team at `pod.mapsofmaking.org` and OpenFab at its own provider; and a
second WebID at `pod.mapsofmaking.org` for (b). A silent switch needs `/id.jsonld` (`PUBLIC_URL` set): never on
localhost.

**(a) Another provider, silent.** **Do:** signed in as mom-team, open the account menu, pick OpenFab. **Expect:**
no consent page and no login page: a redirect with `prompt=none` and straight back, signed in as OpenFab. Then
OpenFab → mom-team, the same.

**(b) Same provider.** **Do:** signed in as mom-team, pick the other `pod.mapsofmaking.org` WebID. **Expect:** the
provider's own page (its WebID picker), never a silent sign-in that hands back mom-team.

**(c) Cancel, then a remembered account.** **Do:** signed in, "Another WebID…", then cancel (or go back) at the
provider. **Expect:** home, signed out, and in the header "On the map already?", then mom-team and OpenFab as
chips (name and ×), then "Sign in"; on one line, the header no taller, no scroll added. Pick one: signed in as it
(silent when its provider allows). With nothing remembered (× on each), the header is "On the map already? Sign
in", as before. What was typed in tile A signed out is still there after a pick.

**(d) Logged out at the provider.** **Do:** sign out of OpenFab on its provider's own page, come back to home
signed in as mom-team, pick OpenFab. **Expect:** one silent attempt that comes back refused, then the provider's
normal login page, once: no loop, no error message on home, no flash of the onboarding page in between.

**(e) Core 0.3.1: no silent try that cannot work.** **Do:** after (b), signed in as the second
`pod.mapsofmaking.org` WebID, pick OpenFab, then mom-team. **Expect:** the provider last gave this app the second
WebID, so the switch to mom-team goes straight to its WebID picker: in the network tab, no `prompt=none` request
to `pod.mapsofmaking.org` before it.

**(f) Core 0.3.2: the WebID asked for is preselected.** **Do:** (b) or (e). **Expect:** the authorization request
carries `login_hint` with the WebID picked, and the consent page (solid-css-overlay 7.3.0-13, kit ADR 016) opens
with that WebID already checked: one click to continue.

**Observed:**

- **9 Dec 2026, core 0.3.0** (production; app commit not recorded): (a)–(d) all passed (Nicolas).
- (e) not yet run here; the same behaviour passed on the backoffice's dev copy against `pod.nicolasdb.eu`, 9 Dec 2026.
- (f) not yet run here (live on core 0.3.2 since 9 Dec, `da2ab94`); passed on the backoffice's dev copy, 9 Dec 2026.

## 18 · Home settings saved from two tabs (solid-kit-core 0.4)

Production once it runs core 0.4.0, 1541×751, Chrome or Chromium. The one setting the screen saves is whether "What
you can do" is folded (`settings/mom-home.ttl`, `onb:folded`), so two tabs change the same setting and the last save
wins. The test is that a tab never saves over a version it has not read. That a save keeps the file's other lines is
covered by `home.test.ts`, not here.

**Before (a):** open home in two separate windows (tab 1, tab 2), signed in with the same WebID; if tab 2 opens
signed out, sign in there. In tab 1 press "Fold", then "Unfold tiles" (if it opened folded, only "Unfold tiles"), so
the file exists and says `false`. Reload tab 2: it opens unfolded. In both, open the developer tools, network tab,
filter `mom-home.ttl`. Ignore any `OPTIONS` request.

**(a) One after the other.** **Do:** in tab 1 press "Fold" and wait for its `PUT`. In tab 2, without reloading, press
"Fold", wait for its `PUT`, then "Unfold tiles". **Expect:** every press sends one `GET`, then one `PUT` whose
`If-Match` is the `ETag` of that `GET`; no 412. Tab 2's first `GET` already says `onb:folded true`: tab 1's save. Tab 1
stays folded on screen: a tab reads the file only when it loads or saves. Do not reload; (b) starts from here.

**(b) Both at once: the refused tab reads again.** In tab 1's developer tools, Sources, "XHR/fetch Breakpoints", add
`mom-home.ttl`: tab 1 now stops before each request to the file. Do not leave a `PUT` stopped for more than a few
seconds: it is already signed, and the pod may refuse an old signature (a 401: start again). If tab 2 freezes while tab 1 is
stopped, use a second browser signed in to the same pod as tab 2.
**Do:** in tab 1 press "Unfold tiles"; it stops before the `GET`. Resume once; it stops before the `PUT`. In tab 2
press "Fold" and wait for its `PUT`. In tab 1 resume until it no longer stops. **Expect:** tab 1 sends `GET`, `PUT`
(412), `GET`, `PUT` (accepted). Its first `GET` says `onb:folded false`, the second `onb:folded true` (tab 2's save) with
another `ETag`, which the last `PUT` sends as `If-Match`. No "Could not keep the fold" in the console. Remove the
breakpoint and reload both tabs: both unfolded, tab 1's choice, the last one saved.

**(c) Refused twice: tab 1 gives up.** **Do:** after (b), both tabs unfolded, put the breakpoint back in tab 1. In tab
1 press "Fold", resume once (stopped before the `PUT`). In tab 2 press "Fold", wait for its `PUT`. In tab 1 resume
twice: the 412, then the second `GET`; it is stopped before its second `PUT`. In tab 2 press "Unfold tiles", wait for its
`PUT`. In tab 1 resume. **Expect:** tab 1's second `PUT` is a 412 too, and no third try. Tab 1's console says "Could not keep the
fold in settings/mom-home.ttl:", with "keeps changing under us — the edit was not applied." Nothing shows on the page:
"Your pod didn't take that change. It holds for this visit." is for screen readers only. Tab 1 stays folded; remove
the breakpoint and reload it: unfolded, tab 2's choice, not erased.

**(d) The very first save, from both.** Needs a throwaway account (`zz-`) that never pressed "Fold", so the file does
not exist. **Do:** open both tabs as it, both unfolded, then put the breakpoint in tab 1. In tab 1 press "Fold",
resume once: the `GET` is a 404 and it is stopped before a `PUT` with `If-None-Match: *`. In tab 2 press "Fold",
wait for its `PUT`, then "Unfold tiles", and wait for that `PUT`. In tab 1 resume until it no longer stops.
**Expect:** tab 1's first `PUT` is a 412: it does not replace the file tab 2 made. Then a `GET` that says
`onb:folded false` and a `PUT` with `If-Match`, accepted. Remove the breakpoint and reload both: both folded.

**Observed:**

## UX review

Not machine-checkable. Answer these per release, about whatever screens the app
has grown — the kit's own shell is small enough that most only become real once
an app is built on it.

- Does every step present **at most four** things to hold at once?
- Does every screen have exactly **one** primary action, visually distinct?
- Is the friendly view the default, with the technical one available on demand
  rather than always shown?
- Is progress through anything multi-step **visible**, and grouped into a few
  phases rather than counted in steps?
- Does every mutating action offer an **undo**?
- Does the closing screen **restate the model** rather than just confirming?
- Is any state indicated by **color alone**?
- Does the copy name things as a person would recognize them — a pod, a name on
  the web, who can see what — rather than as the system is built?

Error states carry their own questions, because `renderError` can enforce that
there *is* a way forward but not that the way forward is any good:

- Does every error say **what happened**, **which resource refused**, and **what
  to do next** — and is the "what to do next" something the person can actually
  do from where they are standing?
- Does the copy avoid implying the failure was **their mistake**? An expired
  token, a provider down and a moved pod are all the system's doing.
- Does it say what happened to **their work**? "Nothing was lost" is the
  sentence people are actually looking for, and it must be true when written.
- Is the raw failure available on demand and **not** on the screen by default?

And two from the laws the kit follows without a machine check
([`ux-principles.md`](ux-principles.md)):

- Can someone who **skipped every explanation** still use the app? The paradox
  of the active user says most people will, whatever the onboarding does.
- Does the sign-in field accept the address in whatever shape the person has it
  — WebID, pod URL, with or without a trailing slash?

See [`ux-principles.md`](ux-principles.md) for where these come from.
