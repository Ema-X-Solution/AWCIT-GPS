import { Controller, Get, Header } from '@nestjs/common';

/**
 * Map keys for the browser, for signed-in sessions only.
 *
 * The Esri key used to be served by the web app's own /map-config route, which answered anyone who
 * asked. It now lives behind the api's global auth guard, so a visitor without a session gets 401
 * and never sees it. The key still reaches the browser for the label style, so it stays restricted
 * by referrer on Esri's side as well.
 */
@Controller('map')
export class MapController {
  @Get('config')
  @Header('Cache-Control', 'no-store')
  config(): { esriKey: string } {
    return { esriKey: process.env.ESRI_API_KEY ?? '' };
  }
}
