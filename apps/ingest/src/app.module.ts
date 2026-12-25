import { Module } from '@nestjs/common';
import { DeviceRepo } from './persistence/device-repo.service';
import { ProtocolStatus } from './persistence/protocol-status.service';
import { DeviceSeenNotifier } from './persistence/device-seen-notifier.service';
import { Notifier } from './persistence/notifier.service';
import { PositionWriter } from './persistence/position-writer.service';
import { PrismaOutboxStore } from './persistence/prisma-outbox.store';
import { OutboxWorkerService } from './persistence/outbox-worker.service';
import { PrismaService } from './persistence/prisma.service';
import { RawPackets } from './persistence/raw-packet.service';
import { DeadLetters } from './persistence/dead-letter.service';
import { VehicleState } from './persistence/vehicle-state.service';
import { Geocoder } from './geocode/geocoder.service';
import { FrameHandler } from './processing/frame-handler.service';
import { AlertPublisher } from './processing/alert-publisher.service';
import { AlertSweep } from './processing/alert-rules/alert-sweep.service';
import { AlertNotifier } from './processing/alert-rules/alert-notifier.service';
import { Mailer } from './processing/alert-rules/smtp-mailer';
import { AlertRuleCache } from './processing/alert-rules/rule-cache.service';
import { AlertRuleEngine } from './processing/alert-rules/rule-engine.service';
import { RuleStateStore } from './processing/alert-rules/rule-state.store';
import { TripStore } from './processing/trip-store.service';
import { VehicleProcessor } from './processing/vehicle-processor.service';
import { Maintenance } from './processing/maintenance.service';
import { TcpListener } from './tcp/tcp-listener.service';
import { forwardConfig } from './forward/forward.config';
import { ForwardIngest } from './forward/forward-ingest.service';
import { ForwardListener } from './forward/forward-listener.service';
import { CommandReplyWriter } from './forward/command-reply-writer.service';
import { ReplayService } from './forward/replay.service';
import { DeviceLinker } from './forward/device-linker.service';
import { TraccarDirectory } from './forward/traccar-directory';
import { TraccarClient } from './forward/traccar-client';
import { TraccarPositionsSql } from './forward/traccar-positions-sql';
import { PrismaElectronOutboxStore } from './electron/prisma-electron-outbox.store';
import { ElectronForwarderService } from './electron/electron-forwarder.service';

@Module({
  providers: [ProtocolStatus, 
    PrismaService,
    DeviceRepo,
    DeviceSeenNotifier,
    PositionWriter,
    PrismaOutboxStore,
    OutboxWorkerService,
    // Forwarding to Electron AVL (PB): the queue the position write fills, and the worker that drains
    // it. Off unless ELECTRON_ENABLED=1, and transmitting nothing unless ELECTRON_DRY_RUN=0.
    PrismaElectronOutboxStore,
    ElectronForwarderService,
    VehicleState,
    Geocoder,
    Notifier,
    RawPackets,
    DeadLetters,
    FrameHandler,
    VehicleProcessor,
    TripStore,
    AlertPublisher,
    // The alert rules engine: the cache of the rules an operator wrote, the episode each rule keeps per
    // vehicle, and the evaluation itself, which runs on every live position a vehicle sends.
    AlertRuleCache,
    RuleStateStore,
    // What a fired rule does beside the alert: email, webhook, share email, device command.
    Mailer,
    AlertNotifier,
    AlertRuleEngine,
    // The two types no position can decide (a vehicle gone quiet, a SIM about to expire), on a timer.
    AlertSweep,
    Maintenance,
    TcpListener,
    // The Traccar forward path: the endpoint the forwarder posts to, and the replay job that reads
    // what the endpoint never received. Both feed the same pipeline as the device socket above.
    { provide: TraccarClient, useFactory: () => new TraccarClient(forwardConfig()) },
    // Replay reads Traccar's stored positions by serverTime, the clock its cursor moves in.
    { provide: TraccarPositionsSql, useFactory: () => new TraccarPositionsSql(forwardConfig()) },
    TraccarDirectory,
    ForwardIngest,
    ReplayService,
    DeviceLinker,
    ForwardListener,
    CommandReplyWriter,
  ],
})
export class AppModule {}
