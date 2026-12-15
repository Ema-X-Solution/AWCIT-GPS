import { forwardConfig } from '../src/forward/forward.config';
import { routeAllows, routeEnforcementEnabled } from '../src/forward/routing';

/**
 * Each switch on its own.
 *
 * The point of these is that turning one thing on cannot turn another on with it: replay and linking
 * are two different acts on another system, and routing enforcement is a third. A deployment that sets
 * one flag gets exactly that one.
 */
describe('feature flags', () => {
  it('has everything that writes to another system off by default', () => {
    const config = forwardConfig({});
    expect(config.replay.enabled).toBe(false);
    expect(config.linking.enabled).toBe(false);
    // The sweep only runs inside a replay pass, so it is on by default and harmless on its own.
    expect(config.replay.sweep.enabled).toBe(true);
  });

  it('turns replay on alone', () => {
    const config = forwardConfig({ REPLAY_ENABLED: '1', TRACCAR_TOKEN: 'token' });
    expect(config.replay.enabled).toBe(true);
    expect(config.linking.enabled).toBe(false);
  });

  it('turns linking on alone', () => {
    const config = forwardConfig({ LINKING_ENABLED: '1', TRACCAR_TOKEN: 'token' });
    expect(config.linking.enabled).toBe(true);
    expect(config.replay.enabled).toBe(false);
  });

  it('refuses replay without a token, because a token is what it reads Traccar with', () => {
    expect(forwardConfig({ REPLAY_ENABLED: '1' }).replay.enabled).toBe(false);
  });

  it('leaves routing enforcement off until it is asked for', () => {
    expect(routeEnforcementEnabled({})).toBe(false);
    expect(routeEnforcementEnabled({ ROUTE_ENFORCEMENT: '0' })).toBe(false);
    expect(routeEnforcementEnabled({ ROUTE_ENFORCEMENT: '1' })).toBe(true);
  });

  it('turns the receipt sweep off on its own, without touching replay', () => {
    const config = forwardConfig({ REPLAY_ENABLED: '1', TRACCAR_TOKEN: 'token', REPLAY_SWEEP_ENABLED: '0' });
    expect(config.replay.enabled).toBe(true);
    expect(config.replay.sweep.enabled).toBe(false);
  });

  it('lets a device deliver only on the path its route names', () => {
    expect(routeAllows('direct', 'direct')).toBe(true);
    expect(routeAllows('gateway', 'gateway')).toBe(true);
    expect(routeAllows('direct', 'gateway')).toBe(false);
    expect(routeAllows('gateway', 'direct')).toBe(false);
    // An unknown or missing route is never a pass: it is a row nobody has classified yet.
    expect(routeAllows(null, 'direct')).toBe(false);
    expect(routeAllows(undefined, 'gateway')).toBe(false);
    expect(routeAllows('', 'direct')).toBe(false);
  });
});
