import { ApiError, api } from './api';

/**
 * What the activation panel collects and what «تفعيل» sends: one vehicle that has no device, the
 * model from the device catalog, and the APN when one is known. Only the vehicle and the model are
 * required - the configuration and the three APN fields may all be left empty, and the vehicle is
 * then activated with no network data, which is how most of the fleet is registered.
 *
 * There is no IMEI here. The vehicle is the identity, and the api reads the identifier from the
 * vehicle record; a vehicle that carries none comes back as a 422 naming `imei`, and the panel says
 * that plainly instead of asking for a number the vehicle is supposed to already have.
 */
export interface ActivationInput {
  vehicleId: string;
  modelId: string;
  configId: string;
  apn: string;
  apnUsername: string;
  apnPassword: string;
}

export interface ActivationBody {
  vehicleId: string;
  modelId: string;
  configId?: string;
  apn?: string;
  apnUsername?: string;
  apnPassword?: string;
}

export type ActivationField = 'vehicleId' | 'modelId' | 'imei';
export type ActivationErrors = Partial<Record<ActivationField, true>>;

/** The trimmed request body. A field left empty is left out rather than sent as an empty string. */
export function activationBody(input: ActivationInput): ActivationBody {
  const body: ActivationBody = { vehicleId: input.vehicleId.trim(), modelId: input.modelId.trim() };
  const configId = input.configId.trim();
  const apn = input.apn.trim();
  const apnUsername = input.apnUsername.trim();
  const apnPassword = input.apnPassword.trim();
  if (configId) body.configId = configId;
  if (apn) body.apn = apn;
  if (apnUsername) body.apnUsername = apnUsername;
  if (apnPassword) body.apnPassword = apnPassword;
  return body;
}

/** The fields the panel asks about before it sends: the vehicle and the model, and nothing else. */
export function activationErrors(input: ActivationInput): ActivationErrors {
  const errors: ActivationErrors = {};
  if (!input.vehicleId.trim()) errors.vehicleId = true;
  if (!input.modelId.trim()) errors.modelId = true;
  return errors;
}

/** The api answers 422 with the fields it is missing, and with the reason in `message`. */
function answered(body: string): { errors: ActivationErrors; message: string } | null {
  try {
    const parsed = JSON.parse(body) as { errors?: Record<string, unknown>; message?: unknown };
    if (!parsed?.errors) return null;
    const errors: ActivationErrors = {};
    for (const key of ['vehicleId', 'modelId', 'imei'] as ActivationField[]) {
      if (parsed.errors[key]) errors[key] = true;
    }
    return { errors, message: typeof parsed.message === 'string' ? parsed.message : '' };
  } catch {
    return null;
  }
}

export type SubmitResult =
  | { ok: true }
  | { ok: false; errors: ActivationErrors; message: string };

/**
 * One request: `POST /devices/activate`. A 422 comes back naming what it could not do - a missing
 * model, or a vehicle with no identifier to register - so the panel can put the message where the
 * person is looking. Every other failure is thrown and shown as one line.
 */
export async function submitActivation(input: ActivationInput): Promise<SubmitResult> {
  try {
    await api('/devices/activate', { method: 'POST', body: JSON.stringify(activationBody(input)) });
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) {
      const parsed = answered(error.message);
      if (parsed) return { ok: false, errors: parsed.errors, message: parsed.message };
    }
    throw error;
  }
}
