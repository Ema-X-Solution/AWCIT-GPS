/**
 * What a «تهيئة» is missing, kept away from the service so the rule can be tested without a database
 * or a framework: the panel puts each message under the field the key names.
 */
export interface ConfigErrors {
  deviceId?: 'required';
}

/**
 * The one field a «تهيئة» cannot do without is the device. The APN configuration and its three fields
 * are optional: most of the fleet already runs without an APN change, so preparing a device with no
 * APN at all is a normal request, not a mistake.
 */
export function configProblems(dto: { deviceId?: string; configId?: string | null }): ConfigErrors {
  const errors: ConfigErrors = {};
  if (!dto.deviceId) errors.deviceId = 'required';
  return errors;
}
