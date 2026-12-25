/** Text for a Leaflet popup, which takes HTML: whatever a person typed is shown, never run. */
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
