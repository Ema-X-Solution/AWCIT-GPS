# The pinned protocol table

`traccar-6.18.1-protocols.tsv` is the inventory of everything Traccar tag `v6.18.1` can decode,
generated from that tag's own source, not from documentation or memory.

| Column | Meaning | Where it comes from |
| --- | --- | --- |
| `protocol` | Traccar's protocol id, which is also the key our registry uses | the class name in `org/traccar/config/ProtocolConfig.java` |
| `default_port` | the port Traccar opens for it on a fresh install | the `put(...)` table in `ProtocolConfig.java` |
| `tcp_server`, `udp_server` | which socket a device can connect to | the `TrackerServer` constructors in `<Name>Protocol.java` |
| `http` | the "port" is an HTTP endpoint rather than a raw device socket | an HTTP/WebSocket decoder in the protocol class |
| `outbound_client` | we connect out to a vendor cloud; a device cannot point at us | `addClient` in the protocol class |
| `data_commands`, `text_commands` | the command types the protocol accepts, named the way Traccar's API names them (`engineStop`, not `ENGINE_STOP`) | `setSupportedDataCommands` / `setSupportedTextCommands`, translated through the constants in `model/Command.java` |

Regenerating it (needs the tag, no network beyond the clone):

```bash
git clone --depth 1 --branch v6.18.1 https://github.com/traccar/traccar.git /tmp/traccar-src
node scripts/db/import-traccar-catalog.mjs --source /tmp/traccar-src --out docs/protocols/traccar-6.18.1-protocols.tsv
```

Both files are generated, and `--check` proves the shipped copies still match the tree they claim to
come from (exit 2 on any difference). `apps/api/test/protocol-catalog.test.ts` additionally compares
the table with `packages/protocols/src/catalog.generated.ts` row for row, so a change to one without
the other fails a test. See `docs/PROTOCOL-CATALOG.md`.
