import { runProtocolContract } from './support/protocol-contract';

/**
 * GL200, through the checks every protocol gets.
 *
 * The device identifier here is the one the lab run will use, so the same fixture proves the record
 * path in CI and is the shape the lab replays through a real Traccar. What this file cannot prove is
 * that a GL200 reports: that needs the gateway, and it is the lab's job.
 */
runProtocolContract({ protocolId: 'gl200', identifier: '869300000999001' });
