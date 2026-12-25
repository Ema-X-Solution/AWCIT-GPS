/**
 * The carriers' APN settings behind «تكوين APN»: pick a carrier and its APN name fills in, and every
 * field stays editable afterwards.
 *
 * The manufacturers and the models are not here any more: they come from the device catalog the api
 * serves, so the panel can only offer a model that a device can actually be registered as today.
 */
export interface ApnPreset {
  key: string;
  carrier: string;
  country: string;
  apn: string;
  username: string;
  password: string;
}

/**
 * The carriers the fleet runs on: Saudi Arabia and the Gulf, which is where AWCIT's customers are.
 * Egypt and the wider list are deliberately absent - a preset that has never been tested on a device
 * is worse than an empty field.
 */
export const APN_PRESETS: ApnPreset[] = [
  { key: 'zain-sa', carrier: 'زين', country: 'السعودية', apn: 'zain', username: '', password: '' },
  { key: 'stc-sa', carrier: 'STC', country: 'السعودية', apn: 'stc', username: '', password: '' },
  { key: 'mobily-sa', carrier: 'موبايلي', country: 'السعودية', apn: 'mobily', username: '', password: '' },
  { key: 'du-ae', carrier: 'du', country: 'الإمارات', apn: 'du', username: '', password: '' },
  { key: 'etisalat-ae', carrier: 'اتصالات', country: 'الإمارات', apn: 'etisalat', username: '', password: '' },
];
