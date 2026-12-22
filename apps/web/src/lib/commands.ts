/** The two kinds the screen sends, and the two camera requests whose bytes are known. */
export type CommandKind = 'custom' | 'photo';
export type PhotoSide = 'front' | 'both';

/** The camera requests as they travel on the wire, the same strings the api sends. */
export const PHOTO_PAYLOAD: Record<PhotoSide, string> = { front: 'camreq:1,1', both: 'camreq:1,3' };

/** The four states a command can be in, as the log shows them. */
export type CommandStatus = 'sent' | 'queued' | 'delivered' | 'failed';

export interface CommandRow {
  id: string;
  deviceId: string;
  imei: string;
  vehicleName: string | null;
  kind: CommandKind;
  payload: string;
  channel: string;
  status: CommandStatus;
  attempts: number;
  traccarResponse: string | null;
  createdByEmail: string | null;
  createdAt: string;
}

/** The one colour each state gets: green for a command the device took, amber for one still waiting. */
export function statusColor(status: CommandStatus): string {
  if (status === 'sent' || status === 'delivered') return '#0E8A5F';
  if (status === 'queued') return '#B26A00';
  return '#DF1B41';
}

/**
 * The payload this form will send, for the confirmation step.
 *
 * Kept here rather than in the dialog so the confirmation shows the same string the api will put on the
 * wire, including the trim - a confirmation that shows something else is worse than none.
 */
export function previewPayload(kind: CommandKind, text: string, side: PhotoSide): string {
  return kind === 'photo' ? PHOTO_PAYLOAD[side] : text.trim();
}

/** A device row the screen lists and the modal picks from. */
export interface CommandDevice {
  id: string;
  imei: string;
  label: string;
  online: boolean;
}

/** A saved command text, as the templates tab and the send dialog read it. */
export interface GprsTemplate {
  id: string;
  title: string | null;
  /** `all` for the whole fleet, `devices` for the ones it names. */
  scope: 'all' | 'devices' | string;
  message: string;
  deviceIds: string[];
  createdByEmail: string | null;
  createdAt: string;
  updatedAt: string;
}
