import { APN_PRESETS } from '@/lib/activation-panel';
import { activationBody, activationErrors } from '@/lib/activation-request';

const empty = { vehicleId: '', modelId: '', configId: '', apn: '', apnUsername: '', apnPassword: '' };

describe('the activation panel', () => {
  it('offers the Gulf carriers only', () => {
    expect(APN_PRESETS.map((p) => p.key)).toEqual(['zain-sa', 'stc-sa', 'mobily-sa', 'du-ae', 'etisalat-ae']);
    expect(APN_PRESETS.every((p) => p.apn.length > 0)).toBe(true);
  });

  it('sends the vehicle and the model alone when no APN was given', () => {
    expect(activationBody({ ...empty, vehicleId: 'v1', modelId: 'm1' })).toEqual({ vehicleId: 'v1', modelId: 'm1' });
  });

  it('sends the configuration and the APN fields with them', () => {
    expect(activationBody({ vehicleId: 'v1', modelId: 'm1', configId: 'stc-sa', apn: 'stc', apnUsername: 'user', apnPassword: '1234' }))
      .toEqual({ vehicleId: 'v1', modelId: 'm1', configId: 'stc-sa', apn: 'stc', apnUsername: 'user', apnPassword: '1234' });
  });

  it('trims what was typed and leaves an empty field out', () => {
    expect(activationBody({ vehicleId: ' v1 ', modelId: ' m1 ', configId: ' stc-sa ', apn: ' stc ', apnUsername: '  ', apnPassword: '' }))
      .toEqual({ vehicleId: 'v1', modelId: 'm1', configId: 'stc-sa', apn: 'stc' });
  });

  it('asks for the vehicle and the model, and for nothing else', () => {
    expect(activationErrors(empty)).toEqual({ vehicleId: true, modelId: true });
    expect(activationErrors({ ...empty, vehicleId: 'v1' })).toEqual({ modelId: true });
    expect(activationErrors({ ...empty, vehicleId: 'v1', modelId: 'm1' })).toEqual({});
  });

  it('never asks for an IMEI: the vehicle carries it', () => {
    expect(activationErrors({ ...empty, vehicleId: 'v1', modelId: 'm1' })).not.toHaveProperty('imei');
    expect(Object.keys(activationBody({ ...empty, vehicleId: 'v1', modelId: 'm1' }))).not.toContain('imei');
  });
});
