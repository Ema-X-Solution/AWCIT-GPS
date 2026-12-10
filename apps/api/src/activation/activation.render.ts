/** Fills one SMS command template with the values the activation form collected. */
export type RenderValues = {
  apnName: string;
  apnUsername: string;
  apnPassword: string;
  serverIp: string;
  serverPort: number;
};

export const PLACEHOLDERS = ['%APN_NAME%', '%APN_USER%', '%APN_PASS%', '%SERVER_IP%', '%PORT%'] as const;

export function renderCommand(template: string, v: RenderValues): string {
  return template
    .split('%APN_NAME%').join(v.apnName)
    .split('%APN_USER%').join(v.apnUsername)
    .split('%APN_PASS%').join(v.apnPassword)
    .split('%SERVER_IP%').join(v.serverIp)
    .split('%PORT%').join(String(v.serverPort));
}

export function renderCommands(templates: string[], v: RenderValues): string[] {
  return templates.map((t) => renderCommand(t, v));
}

/** Which placeholders a template needs, so the screen can warn before sending an empty value. */
export function usedPlaceholders(template: string): string[] {
  return PLACEHOLDERS.filter((p) => template.includes(p));
}
