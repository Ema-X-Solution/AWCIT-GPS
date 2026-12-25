import { IsBoolean, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
/**
 * The SIM and APN a device needs. Every field is optional: a device can be registered before its SIM
 * is known, and an installer without the SIM details must still be able to finish.
 *
 * `apnPassword` is write-only. It is encrypted before it reaches the database and no route returns it.
 */
export class SimApnDto {
  @IsOptional() @IsString() simNumber?: string | null;
  @IsOptional() @IsString() simIccid?: string | null;
  @IsOptional() @IsString() simCarrier?: string | null;
  @IsOptional() @IsString() simCountry?: string | null;
  @IsOptional() @IsString() apn?: string | null;
  @IsOptional() @IsString() apnUsername?: string | null;
  /** Write-only: sent once, stored encrypted, never read back. */
  @IsOptional() @IsString() apnPassword?: string | null;
}


export class CreateDeviceDto extends SimApnDto {
  /**
   * The identifier the device answers to. Usually a 15-digit IMEI, but a gateway tracker may be
   * registered under a serial, so this is text and not a number: leading zeros are part of the value.
   * The rule is `identifierProblem` in @awcit/core, which the forward path and the dashboard share.
   */
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/, {
    message: 'identifier must be 1-64 letters, digits, ".", "_", ":" or "-", and start with a letter or digit',
  })
  /**
   * A value made only of digits is an IMEI, and an IMEI is fifteen digits: a fourteen-digit number is
   * a typo, not a serial, and it must not become a device. A gateway tracker that answers to a serial
   * carries a letter, so it keeps the looser rule above and still registers.
   */
  @Matches(/^(?:\d{15}|(?=.*[^0-9])[\s\S]+)$/, {
    message: 'a numeric identifier must be a 15-digit IMEI',
  })
  imei!: string;
  @IsOptional() @IsString() model?: string;
  /**
   * The catalog row the activation screen picked. When it is sent, the model name comes from that row
   * and the row's protocol must be the protocol the device is registered as.
   */
  @IsOptional() @IsUUID() modelId?: string;
  /** Which protocol the device speaks. The route it takes follows from this, through the registry. */
  @IsOptional() @IsString() protocol?: string;
  @IsOptional() @IsUUID() vehicleId?: string;
}

/**
 * Activating a vehicle that has no device yet: the model, and the APN when one is known.
 *
 * There is no IMEI here on purpose. The activation panel has no IMEI field - the vehicle is the
 * identity - so the identifier is read from the vehicle record itself. When the vehicle carries none
 * the answer is a 422 naming `imei`, not a device registered under an invented value.
 */
export class ActivateVehicleDto extends SimApnDto {
  @IsUUID() vehicleId!: string;
  /** The catalog row the panel picked; its protocol is the protocol the device is registered as. */
  @IsUUID() modelId!: string;
  /** The APN preset the operator picked, when one was picked. */
  @IsOptional() @IsString() configId?: string;
}

export class UpdateDeviceDto extends SimApnDto {
  @IsOptional() @IsString() model?: string;
  /** Switching a device off takes its vehicle out of the active ones (the "inactive" state). */
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsUUID() vehicleId?: string | null;
}
