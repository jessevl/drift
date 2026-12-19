# Suite apps

The rail's app switcher lists the other suite apps (Yard, Harbour, Lighthouse, Reel) installed next to Drift. Only Yard knows which are installed, so it writes the list into `DRIFT_SUITE_APPS` for every app it installs and keeps it current. An app installed by hand has no list and shows no switcher, unless its owner sets the variable.

## Configuration

`DRIFT_SUITE_APPS`: `Name=https://address` pairs separated by commas, for example `Yard=https://yard.home,Harbour=https://mail.home`. A pair without `=`, with an empty name, or whose address is not `http` or `https` with a host is skipped. The id is the lowercased name. The variable is read at start.

## GET /api/suite/apps

Signed-in users only (any user, no workspace needed); `401` otherwise.

```json
{ "apps": [{ "id": "yard", "name": "Yard", "url": "https://yard.home" }] }
```

`{"apps":[]}` when the variable is unset or holds no valid pair. The frontend loads it once per page and draws the switcher only when it lists an app other than Drift.
