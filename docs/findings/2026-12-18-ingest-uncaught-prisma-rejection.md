# Finding: a transient DNS failure kills the ingest listener (2026-12-18, production)

**Status:** observed on production, not fixed. Recorded so it can be accepted or rejected as its own
work item. No code in this batch changes it.

## What happened

At 04:43:45Z the ingest container (`awcit-gps-ingest-1`) stopped and was restarted by its policy at
04:46:35Z. The device ports it owns were down for about three minutes, and every open device session
was lost with the process.

## Evidence

`docker inspect awcit-gps-ingest-1`:

```
started=2026-12-18T04:46:31Z restarts=1 oom=false exit=0 policy=unless-stopped
```

`docker logs awcit-gps-ingest-1 --since 2026-12-18T04:35:00Z --until 2026-12-18T04:48:00Z` — last
normal line at 04:43:45Z (a ReplayService receipt sweep, 15 read / 15 with id / 0 missing), then:

```
PrismaClientKnownRequestError:
Invalid `prisma.device.findUnique()` invocation:

getaddrinfo EAI_AGAIN db
    at vn.handleRequestError (/app/node_modules/@prisma/client/runtime/client.js:65:8640)
    at vn.handleAndLogRequestError (/app/node_modules/@prisma/client/runtime/client.js:65:7929)
    at vn.request (/app/node_modules/@prisma/client/runtime/client.js:65:7636)
    at async FrameHandler.handle (/app/apps/ingest/dist/processing/frame-handler.service.js:45:31)
    at async /app/apps/ingest/dist/tcp/connection.js:38:36 {
  code: 'EAI_AGAIN',
  meta: { modelName: 'Device' },
  clientVersion: '7.10.1'
}
Node.js v24.24.0
```

then, at 04:46:35Z, `Starting Nest application...` and both listeners back up (5027, 5030).

`docker events --since 04:40 --until 04:50 --filter container=awcit-gps-ingest-1` returned nothing:
the daemon did not retain those events, so the attribution rests on the log above, not on events.

## Why it matters

The failure is not the DNS lookup — a container that cannot resolve `db` for a moment is ordinary.
The failure is that the rejection was unhandled at the frame-handler call site: one failed lookup
terminated the whole process, so every device on every port lost its connection at once, including
devices of protocols that had nothing to do with the frame being handled. The reconnect storm that
follows is the second half of the cost.

Two questions for the owner, not answered here:

1. Should a failed device lookup close that one session (as `findByImei` returning null does) rather
   than end the process?
2. Is `restarts=1, exit=0` the expected record of this crash? Node normally exits non-zero on an
   uncaught exception, so either the exit code is recorded from the restart rather than the crash, or
   the process exited some other way after printing the stack.
