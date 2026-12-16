# Device activation: what the screen knows, and which clock it reads

## Three clocks, kept apart

| Fact | Column | What it means |
| --- | --- | --- |
| When the operator registered the device | `devices.created_at` | The waiting states are measured from this, so closing the screen never restarts the clock. |
| When the device first reached us | `positions.received_at` | The only honest answer to "did it connect?". A replayed record has a receive time of now. |
| When the device says the fix happened | `positions.ts` | The device's own time. After a replay this can be ten days old. |

`GET /devices/:id/first-contact` answers all three separately: `firstReceivedAt`, `lastReceivedAt`,
`firstFixAt` with `firstFixReceivedAt`, and `secondsSinceRegistration`. A ten-day-old fix received a
minute ago is a device that connected a minute ago carrying an old fix, and the screen says that.

## Waiting states

| Elapsed since registration | What the screen says |
| --- | --- |
| 0-5 minutes | Waiting for the first connection; usually within five minutes. |
| 5-15 minutes | Guidance: power, SIM, APN, coverage. |
| after 15 minutes | Registered and never connected, with the usual causes. |

A device that has not connected keeps a **resume activation** action on the devices table; reopening
it lands on the same phase, not on a fresh timer.

## The SIM and APN block

Every field is optional. `apnPassword` is write-only: it is encrypted with AES-256-GCM under
`APN_SECRET` before it reaches the database, and no route returns it - the device payload carries
`hasApnPassword` instead. A deployment with no `APN_SECRET` still registers a device without a
password and refuses to store one with a clear message, rather than storing it in the clear.
