# Teltonika activation: from a SIM in hand to positions in our system

What a Teltonika tracker needs before it can report to our ingest on **port 5027**.

## 1. Register the IMEI in our system first

The ingest only accepts a device whose IMEI is in `devices` and enabled. An unknown IMEI gets
`00` (rejected) at login and the socket is closed, and the log line reads
`Rejected unregistered IMEI <imei>`; a disabled device gets the same answer with
`Rejected disabled IMEI <imei>`.

- Admin screen: **السيارات** → add the vehicle, then add the device with its IMEI (15 digits).
- API: `POST /api/devices` with `{ "imei": "<15 digits>", "vehicleId": "<vehicle id>" }`.

The IMEI is the 15 digits printed on the device label, also returned by the SMS command
`getinfo` on most FMB models.

## 2. The SMS sequence the operator sends to the device's number

Placeholders: `<APN>`, `<APN_USER>`, `<APN_PASS>` come from the APN preset the operator picks
on the activation screen (for a Saudi STC SIM: `jawalnet.com.sa`); `<SERVER_IP>` is our public
ingest address and `<PORT>` is 5027.

```
setparam 1240 1
setparam 1242 <APN>
setparam 1243 <APN_USER>
setparam 1244 <APN_PASS>
setparam 1245 <SERVER_IP>
setparam 1246 <PORT>
```

- `1240 1` turns the GPRS context on, `1242`-`1244` are the APN name, user and password,
  `1245`/`1246` are our server address and port.
- The device answers each SMS with a confirmation listing the parameter it stored. A wrong
  parameter number is answered with an error, not silence, so one SMS tells you if the model
  uses a different numbering.
- Some Teltonika models document the same block as `2001`-`2006` (APN, user, pass, IP, port,
  protocol). If the `124x` set is rejected, send the same values as
  `setparam 2001:<APN>;2002:<APN_USER>;2003:<APN_PASS>;2004:<SERVER_IP>;2005:<PORT>;2006:0`.

The rest of the manufacturer template we seed (parameters `1000`-`1610`) sets reporting
intervals, IO and event behaviour. None of it is needed for the first position; keep the
defaults until the device is visible, then tune.

## 3. What the ingest does from first contact

| Moment | Behaviour |
| --- | --- |
| TCP connect | One `Connection` per socket; no state kept between connections, so a power cut just reconnects and logs in again. |
| Login (IMEI) | Looked up in `devices`. Known and enabled → `01` ack. Unknown or disabled → `00` ack, socket closed. |
| Codec 8 / 8E data | Records parsed, IO mapped, one `Position` row each; ack is the record count **after** the rows are stored. No ack means the device resends. |
| Bad CRC | Frame dropped without an ack, so the device resends it. |
| Duplicate records | `positions` is unique per (device, timestamp) and written with `skipDuplicates`, so a resend adds nothing. |
| Out-of-order records | History keeps them; the vehicle's live marker only ever moves to a newer timestamp. |
| Bad time / position / speed | Records dated more than 5 minutes in the future, outside ±90/±180, or faster than 300 km/h are dropped and logged. |
| Idle | The socket is closed after `INGEST_IDLE_TIMEOUT_SECONDS` (default 300); the device reconnects on its next send. |

## 4. What still needs Amr's word

- Opening/confirming inbound TCP **5027** on the server's firewall for the device's network.
- `INGEST_HOST` is `0.0.0.0` by default; narrowing it to the APN/VPN interface is a server change.
