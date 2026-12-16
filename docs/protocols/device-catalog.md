# The device catalog: from the published list to the activation screen

## The pipeline

1. **The page.** `https://www.traccar.org/devices/` is fetched by a person, not by a build.
   `scripts/db/import-traccar-devices.mjs` parses it into `docs/protocols/traccar-devices.tsv`
   (2 192 rows, 2 160 distinct names, 267 protocols, 24 rows naming a group instead of a protocol),
   and `--check` compares the checked-in file with a fresh parse.
2. **The manufacturers.** `docs/protocols/device-manufacturers.tsv` maps a brand token to the company
   it belongs to and to the page that was read. A row without a source is refused by the importer, so
   an entry nobody can check cannot get in.
3. **The import.** `scripts/db/import-device-catalog.mjs` writes the list into `device_models`
   (migration 0036), linking each row to the protocol it was published under. It is idempotent: the
   second run reports every row unchanged, because a row's identity is its published name plus its
   protocol.
4. **The api.** `GET /api/device-catalog` answers with the catalog, the filters, and whether each
   model can be registered today. `GET /api/protocols` carries the port a device of each protocol
   points at.
5. **The screen.** `apps/web/src/components/devices/ActivationFlow.tsx`: search by model, company or
   protocol, pick a model, then register it with the IMEI and an optional vehicle.

## Three things the pipeline refuses to invent

| Fact | Why it is not derived | What happens instead |
| --- | --- | --- |
| The manufacturer | The published list has no company column. Deriving a company from a device name is a guess, and a guess here becomes a wrong suggestion in the activation screen. | A brand is recorded only when `device-manufacturers.tsv` names the company and its source. Every other row keeps an empty manufacturer and the screen shows it as unresolved. |
| The protocol | A published protocol that is not in the `protocols` table is not matched to something similar. | The row is imported unlinked and reported. It appears in the catalog and can never be registered. |
| Availability | Storing "available" on the row would go stale the moment a protocol is switched on. | Availability is read from the protocol registry at request time: `enabled`, `tested` and `verified` can register a device; `catalogued` cannot. |

## What the screen enforces

- A model published under **one** protocol carries it. A model published under **several** asks which
  one, even when only one of them is switched on. The registration sends the catalog row (`modelId`)
  and the chosen protocol, and the api refuses the pair when they disagree.
- A model that cannot be registered is **shown** with the reason it cannot (no published protocol, a
  protocol we do not know, a protocol that is catalogued only). It has no button that would register
  it.
- The **test level** is shown next to every model: `verified` (a real device reported through it),
  `tested` (driven end to end on a disposable database), `enabled` (switched on, unproven),
  `catalogued` (never run here).
- The address and the port on the confirmation come from the protocol registry, never from the page.

## Measured today

| Number | Value | How it was measured |
| --- | --- | --- |
| Published rows | 2 192 | `docs/protocols/traccar-devices.tsv` |
| Distinct published names | 2 160 | same |
| Published protocols | 267 | same (the catalog holds 269: `orbcomm` and `tk102` are catalog-only) |
| Rows with no protocol | 24 | same (17 clones, 7 relay) |
| Registrable rows | 200 | 91 `teltonika` + 109 `gt06`, the only two protocols with a lifecycle that allows registration |
| Manufacturer resolved | 1 085 of 2 192 | `docs/protocols/device-manufacturers.tsv` (49 brand tokens) |
| Names published under more than one protocol | 31 | computed from the same file |

## What is not done yet

- **Manufacturer coverage is partial on purpose.** The table covers the 200 registrable rows and the
  large families; the remaining ~1 100 rows have no established company. Adding a brand means adding a
  row with its source, not changing code.
- **Only two protocols can register a device.** Queclink on 5004 is the next family; when it is
  switched on, its 101 published rows become registrable without any change to this pipeline.
- **No commands, no SIM data, no first-position map.** Those steps of the activation design are not
  part of this change.
