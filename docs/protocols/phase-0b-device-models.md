# Phase 0B: device models and manufacturers, from the fleet

Status: plan, not started. Runs in parallel with Phase 1 (position attributes); neither blocks the other.

## Why this is separate from Phase 0

Phase 0 imported what Traccar's source tree actually carries: one row per protocol, with its default
port, its transports and its command types. That tree has **no model list**, so the catalog cannot
produce one, and the registry's 6 models are the 6 a person typed into `overlay.ts` for the two
protocols we run.

A model field that only knows `FMB920`, `FMB130`, `FMC130`, `GT06N` and two others is not a model
catalog. It is enough to refuse a device registered against the wrong decoder (which is what Phase 0
needs), and not enough for anything that groups, filters or reports by model.

## Where a real list can come from

Three sources, in the order they should be trusted:

1. **The fleet's own device rows.** Every device Traccar holds has a model string, typed by whoever
   installed it. This is evidence of what is actually in the field, in the spelling the operators use.
2. **The device table in this system.** `devices.model` already stores what registration accepted, and
   the projection links a known model to a `device_models` row. The two lists are the same question
   asked twice.
3. **Manufacturer documentation**, for models we intend to support but have never seen. Lowest value:
   it is a promise, not a fact, and nothing exercises it.

## What to measure before writing code

None of this has been measured yet; each item is a step, not a finding.

- The exact columns Traccar 6.18.1 puts on its device table (model, and whatever it uses for
  manufacturer or category), read from the running Traccar database's own schema, not from memory.
- How many distinct model strings the live fleet carries, and how many of them match an overlay model
  today. That number is the size of the problem.
- Whether any fleet row's model string contradicts its protocol (a Teltonika model on a `gt06` device),
  which is the same wrong-decoder case `resolveModel` refuses at registration, found after the fact.

All of it reads a disposable copy of the Traccar database. No production table is written, and no
Traccar row is changed.

## Shape of the change

- A generated `models.generated.ts` next to `catalog.generated.ts`, produced by a script that reads the
  fleet rows, so the list is regenerable and its provenance is a command rather than a memory.
- Manufacturers grouped from the same rows, with the overlay's `manufacturer` as the authority when
  the two disagree: a person's decision beats a string an installer typed.
- `device_models` gains nothing it does not already have. If a manufacturer column is missing, that is
  a migration of its own, reviewed like any other, and it waits for Phase 1 to land so the two schema
  changes are not in one PR.
- `resolveModel` keeps its current behaviour for unknown strings: stored as typed, device still usable.
  A generated list makes `known` more often; it must not turn an unknown string into an error.

## What this phase does not do

No port is published, no Traccar row is enabled, no device moves between decoders, and the client's two
ports are untouched. The model list changes what the dashboard can offer, not what the ingest accepts.
