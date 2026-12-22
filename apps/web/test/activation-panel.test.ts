import { APN_PRESETS, DEVICE_MODELS, MANUFACTURERS, manufacturerOf } from '@/lib/activation-panel';
import { activationErrors, activationPayload } from '@/lib/activation-prepare';

describe('the activation panel', () => {
  it('offers the Gulf carriers only', () => {
    expect(APN_PRESETS.map((p) => p.key)).toEqual(['zain-sa', 'stc-sa', 'mobily-sa', 'du-ae', 'etisalat-ae']);
    expect(APN_PRESETS.every((p) => p.apn.length > 0)).toBe(true);
  });

  it('lists the two brands AWCIT sells and their models', () => {
    expect(MANUFACTURERS.map((m) => m.label)).toEqual(['Teltonika', 'Concox (GT06)']);
    expect(DEVICE_MODELS.teltonika).toContain('FMB920');
    expect(DEVICE_MODELS.concox).toContain('GT06N');
    expect(manufacturerOf('FMB920')).toBe('teltonika');
    expect(manufacturerOf('GT06N')).toBe('concox');
    expect(manufacturerOf('unknown')).toBeNull();
  });

  it('sends the device alone when no APN was chosen', () => {
    expect(activationPayload({ deviceId: 'd1', configId: '', apnName: '', apnUsername: '', apnPassword: '' }))
      .toEqual({ deviceId: 'd1' });
  });

  it('sends the device, the configuration and the APN fields together', () => {
    expect(activationPayload({ deviceId: 'd1', configId: 'stc-sa', apnName: 'stc', apnUsername: 'user', apnPassword: '1234' }))
      .toEqual({ deviceId: 'd1', configId: 'stc-sa', apnName: 'stc', apnUsername: 'user', apnPassword: '1234' });
  });

  it('trims what was typed and leaves an empty field out', () => {
    expect(activationPayload({ deviceId: 'd1', configId: ' stc-sa ', apnName: ' stc ', apnUsername: '  ', apnPassword: '' }))
      .toEqual({ deviceId: 'd1', configId: 'stc-sa', apnName: 'stc' });
  });

  it('asks for the device, and for nothing else', () => {
    expect(activationErrors({ deviceId: '', configId: '', apnName: '', apnUsername: '', apnPassword: '' }))
      .toEqual({ deviceId: true });
    expect(activationErrors({ deviceId: '', configId: 'stc-sa', apnName: '', apnUsername: '', apnPassword: '' }))
      .toEqual({ deviceId: true });
    expect(activationErrors({ deviceId: 'd1', configId: '', apnName: '', apnUsername: '', apnPassword: '' }))
      .toEqual({});
  });
});
