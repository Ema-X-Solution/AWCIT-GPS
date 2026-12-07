import type { Strings } from './ar';

export const hi: Strings = {
  code: 'hi', dir: 'ltr', dateLocale: 'hi-IN', name: 'हिन्दी', short: 'हि',
  meta: { title: 'AWCIT GPS | लाइव वाहन और फ्लीट ट्रैकिंग', description: 'रीयल-टाइम मैप पर अपने फ्लीट को ट्रैक करें: गति, इग्निशन और बैटरी, यात्राएँ और दैनिक रिपोर्ट, और ओवरस्पीड तथा ज़ोन में प्रवेश/निकास के अलर्ट। awcit.tech पर AWCIT से।' },
  appName: 'AWCIT GPS',
  login: { title: 'साइन इन', email: 'ईमेल', password: 'पासवर्ड', submit: 'साइन इन', error: 'ईमेल या पासवर्ड गलत है', showPassword: 'पासवर्ड दिखाएँ', hidePassword: 'पासवर्ड छिपाएँ' },
  nav: {
    vehicles: 'वाहन', alerts: 'अलर्ट', history: 'इतिहास', reports: 'रिपोर्ट', commands: 'कमांड भेजें',
    camera: 'कैमरा और मीडिया', sharing: 'साझा करें', activation: 'GPS डिवाइस सक्रियण', maintenance: 'रखरखाव',
    tasks: 'कार्य', drivers: 'ड्राइवर', geofences: 'जियोफेंस', roads: 'सड़कें', cases: 'महत्वपूर्ण मामले',
    summary: 'सारांश', logout: 'लॉग आउट', collapse: 'मेनू छोटा करें', expand: 'मेनू खोलें',
    soon: 'जल्द आ रहा है', soonHint: 'यह स्क्रीन इस संस्करण में अभी उपलब्ध नहीं है',
 },
  account: { title: 'खाता', admin: 'एडमिन', viewer: 'व्यूअर' },
  status: { moving: 'चल रहा है', idle: 'खड़ा (इंजन चालू)', stopped: 'खड़ा (इंजन बंद)', offline: 'ऑफ़लाइन' },
  vehicle: { speed: 'गति', ignition: 'इग्निशन', on: 'चालू', off: 'बंद', lastUpdate: 'समय', limit: 'गति सीमा', plate: 'नंबर प्लेट', battery: 'बैटरी', address: 'पता', none: 'कोई डेटा नहीं', kmh: 'किमी/घं', distanceToday: 'आज की दूरी', trips: 'यात्राएँ', replay: 'यात्रा दोबारा देखें', noTripToday: 'आज कोई यात्रा नहीं', powerVehicle: 'वाहन पावर', powerInternal: 'आंतरिक बैटरी', volt: 'वोल्ट', data: 'वाहन डेटा', state: 'स्थिति', power: 'पावर स्रोत' },
  map: { showList: 'वाहन सूची दिखाएँ', hideList: 'वाहन सूची छिपाएँ', fullscreen: 'पूर्ण स्क्रीन', street: 'मैप', satellite: 'सैटेलाइट', satelliteAr: 'सैटेलाइट (अरबी नाम)', satelliteEn: 'सैटेलाइट (अंग्रेज़ी नाम)', fitAll: 'सभी वाहन दिखाएँ', layers: 'मैप प्रकार', zoomIn: 'ज़ूम इन', zoomOut: 'ज़ूम आउट', settings: 'सेटिंग्स' },
  widgets: {
    sensors: 'सेंसर', maintenance: 'रखरखाव', cameras: 'कैमरे', state: 'स्थिति',
    stopDuration: 'रुके रहने की अवधि', driver: 'चालक', engineState: 'इंजन की स्थिति', engineHours: 'इंजन घंटे',
    weight: 'वज़न', satellites: 'उपग्रह', odometer: 'ओडोमीटर', showOnMap: 'मैप पर दिखाएँ',
    emptyMaintenance: 'कोई रखरखाव दर्ज नहीं', emptyCameras: 'कोई कैमरा दर्ज नहीं',
    addService: 'रखरखाव जोड़ें', addCamera: 'कैमरा जोड़ें',
    pin: 'कार्ड पट्टी को पूरी चौड़ाई पर स्थिर करें', unpin: 'कार्ड पट्टी स्थिरता हटाएँ', collapse: 'कार्ड पट्टी समेटें', show: 'कार्ड पट्टी दिखाएँ',
    duration: (h: number, m: number) => `${h}घं ${m}मि`,
  },
   navShort: { vehicles: 'वाहन', alerts: 'अलर्ट', history: 'इतिहास', reports: 'रिपोर्ट', geofences: 'जोन', logout: 'बाहर' },
  list: { title: 'वाहन', search: 'नाम या नंबर प्लेट से खोजें', vehicleCol: 'वाहन', all: 'सभी', empty: 'कोई वाहन नहीं', add: 'वाहन जोड़ें', filters: 'फ़िल्टर', fullView: 'पूरा दृश्य', select: 'वाहन चुनें', options: 'सूची विकल्प', clear: 'चयन हटाएँ', count: (n: number) => `${n} वाहन`, backToMap: 'मैप पर लौटें', chooseStatus: 'स्थिति चुनें...', selectAll: 'सभी चुनें', apply: 'लागू करें', addTitle: 'वाहन जोड़ें' },
  menu: { label: 'वाहन विकल्प', lastHour: 'पिछला एक घंटा देखें', today: 'आज देखें', yesterday: 'कल देखें', commands: 'निर्देश भेजें', follow: 'फ़ॉलो करें', share: 'साझा करें' },
  follow: { on: (name: string) => `${name} को फ़ॉलो कर रहे हैं`, stop: 'फ़ॉलो बंद करें' },
  alerts: {
    title: 'अलर्ट', empty: 'कोई अलर्ट नहीं', markAll: 'सभी को पढ़ा हुआ करें',
    type: { overspeed: 'ओवरस्पीड', geofence_enter: 'ज़ोन में प्रवेश', geofence_exit: 'ज़ोन से निकास' },
    filterAll: 'सभी प्रकार', unreadOnly: 'केवल अपठित',
  },
  settings: {
    title: 'सेटिंग्स', vehicles: 'वाहन', devices: 'डिवाइस', add: 'जोड़ें', name: 'नाम', plate: 'नंबर प्लेट', limit: 'गति सीमा (किमी/घं)',
    imeiOptional: 'वैकल्पिक: GPS डिवाइस को इस वाहन से जोड़ें',
    imei: 'IMEI (15 अंक)', vehicle: 'वाहन', unassigned: 'कोई वाहन नहीं', save: 'सहेजें', adminOnly: 'केवल एडमिन',
  },
  trips: {
    title: 'यात्राएँ', vehicle: 'वाहन', date: 'तारीख', empty: 'इस दिन कोई यात्रा नहीं', distance: 'दूरी', maxSpeed: 'अधिकतम गति',
    duration: 'अवधि', start: 'शुरू', end: 'अंत', running: 'चल रही है', play: 'चलाएँ', speed: 'रीप्ले गति', pause: 'रोकें', pick: 'देखने के लिए यात्रा चुनें', km: 'किमी', min: 'मिनट', noPoints: 'इस यात्रा के कोई बिंदु नहीं',
  },
  reports: {
    title: 'रिपोर्ट', tabs: { trips: 'यात्राएँ', stops: 'ठहराव', summary: 'दैनिक सारांश' }, allVehicles: 'सभी वाहन', from: 'से', to: 'तक',
    export: 'CSV निर्यात', empty: 'इस अवधि में कोई डेटा नहीं', vehicle: 'वाहन', day: 'दिन', trips: 'यात्राएँ', distance: 'दूरी (किमी)',
    maxSpeed: 'अधिकतम गति', drive: 'चलने का समय (मिनट)', stop: 'ठहराव समय (मिनट)', startTime: 'शुरू', endTime: 'अंत', duration: 'अवधि (मिनट)',
    location: 'स्थान', open: 'जारी', limitNote: 'अवधि में प्रति वाहन नवीनतम 200 यात्राएँ दिखाता है', total: 'कुल',
  },
  geofences: {
    title: 'ज़ोन', add: 'ज़ोन जोड़ें', name: 'ज़ोन का नाम', radius: 'त्रिज्या (मीटर)', vehicles: 'जुड़े वाहन', onEnter: 'प्रवेश पर अलर्ट', onExit: 'निकास पर अलर्ट',
    hint: 'ज़ोन का केंद्र चुनने के लिए मैप पर क्लिक करें', save: 'ज़ोन सहेजें', remove: 'हटाएँ', empty: 'कोई ज़ोन नहीं', adminOnly: 'केवल एडमिन ज़ोन जोड़ सकते हैं',
  },
  theme: { light: 'लाइट मोड पर जाएँ', dark: 'डार्क मोड पर जाएँ' },
  common: { loading: 'लोड हो रहा है...', error: 'कुछ गलत हुआ', ago: 'पहले', never: 'कभी कनेक्ट नहीं', language: 'भाषा', meter: 'मी', cancel: 'रद्द करें', close: 'बंद करें' },
  time: { now: 'अभी', minutes: (n: number) => `${n} मिनट पहले`, hours: (n: number) => `${n} घंटे पहले`, days: (n: number) => `${n} दिन पहले` },
};
