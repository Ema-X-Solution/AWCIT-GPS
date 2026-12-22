import { ApiError, api } from './api';

/**
 * What the panel collects and what «تهيئة» sends: one request with the device, the APN configuration
 * it is prepared with, and the APN's three fields. Only the device is required - the configuration and
 * the three APN fields may all be left empty, and the record is then written for the device alone.
 *
 * The panel itself creates nothing. On the platform AWCIT compares with, the vehicle is made first and
 * activation is what sets the tracker up on it, so there is no vehicle or device creation here.
 */
export interface ActivationConfig {
  deviceId: string;
  configId: string;
  apnName: string;
  apnUsername: string;
  apnPassword: string;
}

export interface ActivationPayload {
  deviceId: string;
  configId?: string;
  apnName?: string;
  apnUsername?: string;
  apnPassword?: string;
}

export type ActivationField = 'deviceId';
export type ActivationErrors = Partial<Record<ActivationField, true>>;

/** The trimmed request body. A field left empty is left out rather than sent as an empty string. */
export function activationPayload(config: ActivationConfig): ActivationPayload {
  const payload: ActivationPayload = { deviceId: config.deviceId };
  const configId = config.configId.trim();
  const apnName = config.apnName.trim();
  const apnUsername = config.apnUsername.trim();
  const apnPassword = config.apnPassword.trim();
  if (configId) payload.configId = configId;
  if (apnName) payload.apnName = apnName;
  if (apnUsername) payload.apnUsername = apnUsername;
  if (apnPassword) payload.apnPassword = apnPassword;
  return payload;
}

/** The field the api checks, for a caller that wants to ask before it sends. */
export function activationErrors(config: ActivationConfig): ActivationErrors {
  const errors: ActivationErrors = {};
  if (!config.deviceId) errors.deviceId = true;
  return errors;
}

/** The api answers 422 with the fields it is missing; anything else is a failure of its own. */
function fieldErrors(body: string): ActivationErrors | null {
  try {
    const parsed = JSON.parse(body) as { errors?: Record<string, unknown> };
    if (!parsed?.errors) return null;
    const errors: ActivationErrors = {};
    for (const key of ['deviceId'] as ActivationField[]) if (parsed.errors[key]) errors[key] = true;
    return errors;
  } catch {
    return null;
  }
}

export type SubmitResult = { ok: true } | { ok: false; errors: ActivationErrors };

/**
 * One request: `POST /device-configs`. A 422 comes back naming the field it is missing (the device), so
 * the panel can put the message under that field; every other failure is thrown and shown as one line.
 */
export async function submitActivation(config: ActivationConfig): Promise<SubmitResult> {
  try {
    await api('/device-configs', { method: 'POST', body: JSON.stringify(activationPayload(config)) });
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) {
      const errors = fieldErrors(error.message);
      if (errors) return { ok: false, errors };
    }
    throw error;
  }
}
