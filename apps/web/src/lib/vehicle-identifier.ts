/**
 * Whether the identifier in the vehicle form has to be refused. What a person types is an IMEI, fifteen
 * digits. What the vehicle already carried is left alone: a gateway tracker answers to a serial, which the
 * activation screen accepts, and an edit of the vehicle's name must not be refused over it.
 */
export function identifierRefused(typed: string, stored: string): boolean {
  const value = typed.trim();
  return value !== '' && value !== stored.trim() && !/^\d{15}$/.test(value);
}
