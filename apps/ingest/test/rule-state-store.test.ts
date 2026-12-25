import { RuleStateStore } from '../src/processing/alert-rules/rule-state.store';

/**
 * The sweeper's episode state must be read and written through its transaction: a save on the
 * store's own connection survives a rollback of the alert it belongs to, and that outage would
 * then never alert again (`alerted: true` durable, no alert row).
 */
describe('RuleStateStore executor', () => {
  const delegate = () => ({
    alertRuleState: {
      findMany: jest.fn(async () => [{ vehicleId: 'v1', ruleId: 'r1', state: { alerted: true } }]),
      upsert: jest.fn(async () => ({})),
    },
  });

  it('reads and writes through the executor it is given, not its own connection', async () => {
    const own = delegate();
    const tx = delegate();
    const store = new RuleStateStore(own as never);

    const states = await store.loadMany(['v1'], tx as never);
    expect(states.get('v1:r1')).toEqual({ alerted: true });
    await store.save('v1', [{ ruleId: 'r1', state: { alerted: true } }], tx as never);
    await store.load('v1', tx as never);

    expect(tx.alertRuleState.findMany).toHaveBeenCalledTimes(2);
    expect(tx.alertRuleState.upsert).toHaveBeenCalledTimes(1);
    expect(own.alertRuleState.findMany).not.toHaveBeenCalled();
    expect(own.alertRuleState.upsert).not.toHaveBeenCalled();
  });

  it('still uses its own connection when no executor is given (the position path)', async () => {
    const own = delegate();
    const store = new RuleStateStore(own as never);
    await store.save('v1', [{ ruleId: 'r1', state: { alerted: false } }]);
    expect(own.alertRuleState.upsert).toHaveBeenCalledTimes(1);
  });
});
