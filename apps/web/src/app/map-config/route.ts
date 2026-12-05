// Serves the Esri public-application key from the server's runtime environment,
// so it is never baked into the build or committed. Restricted by referrer on Esri's side.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ esriKey: process.env.ESRI_API_KEY ?? '' }, { headers: { 'Cache-Control': 'no-store' } });
}
