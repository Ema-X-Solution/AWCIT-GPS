/**
 * GT06 (Concox) frames carry a CRC-16/X25 over the length byte through the serial number.
 * Checked against a published login frame: 78 78 0D 01 0123456789012345 0001 8CDD 0D 0A
 * computes to 0x8CDD (see gt06.test.ts).
 */
export function crc16x25(data: Buffer): number {
  let crc = 0xffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >> 1) ^ 0x8408 : crc >> 1;
    }
  }
  return crc ^ 0xffff;
}
