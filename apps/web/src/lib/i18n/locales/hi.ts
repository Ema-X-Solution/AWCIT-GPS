import type { Strings } from './ar';

export const hi: Strings = {
  code: 'hi', dir: 'ltr', dateLocale: 'hi-IN', name: 'हिन्दी',
  meta: { title: 'AWCIT GPS | वाहन और फ्लीट की लाइव ट्रैकिंग', description: 'लाइव मैप पर अपनी फ्लीट को ट्रैक करें: गति, इग्निशन और बैटरी, रोज़ की यात्राएँ और रिपोर्ट, तथा ओवरस्पीड और ज़ोन में आने-जाने के अलर्ट। AWCIT, awcit.tech।' },
  appName: 'AWCIT GPS',
  login: { title: 'साइन इन', email: 'ईमेल', password: 'पासवर्ड', submit: 'साइन इन', error: 'ईमेल या पासवर्ड गलत है' },
  nav: { map: 'मैप', trips: 'यात्राएँ', reports: 'रिपोर्ट', geofences: 'ज़ोन', alerts: 'अलर्ट', settings: 'सेटिंग्स', logout: 'लॉग आउट', collapse: 'मेनू छोटा करें', expand: 'मेनू खोलें' },
  status: { moving: 'चल रही', idle: 'रुकी, इंजन चालू', stopped: 'रुकी, इंजन बंद', offline: 'ऑफ़लाइन' },
  vehicle: { speed: 'गति', ignition: 'इग्निशन', on: 'चालू', off: 'बंद', lastUpdate: 'आखिरी अपडेट', limit: 'गति सीमा', plate: 'नंबर प्लेट', battery: 'बैटरी', address: 'पता', none: 'कोई डेटा नहीं', kmh: 'किमी/घंटा', distanceToday: 'आज की दूरी', trips: 'यात्राएँ', replay: 'यात्रा दोबारा चलाएँ', noTripToday: 'आज कोई यात्रा नहीं', powerVehicle: 'गाड़ी की पावर', powerInternal: 'अंदरूनी बैटरी', volt: 'वोल्ट' },
  map: { showList: 'वाहन सूची दिखाएँ', hideList: 'वाहन सूची छिपाएँ', fullscreen: 'फ़ुल स्क्रीन', street: 'मैप', satellite: 'सैटेलाइट', satelliteAr: 'सैटेलाइट (अरबी नाम)', satelliteEn: 'सैटेलाइट (अंग्रेज़ी नाम)', fitAll: 'सभी वाहन दिखाएँ', layers: 'मैप का प्रकार', zoomIn: 'ज़ूम इन', zoomOut: 'ज़ूम आउट' },
  list: { title: 'वाहन', search: 'नाम या नंबर प्लेट से खोजें', all: 'सभी', empty: 'कोई वाहन नहीं' },
  alerts: {
    title: 'अलर्ट', empty: 'कोई अलर्ट नहीं', markAll: 'सभी को पढ़ा हुआ मार्क करें',
    type: { overspeed: 'ओवरस्पीड', geofence_enter: 'ज़ोन में प्रवेश', geofence_exit: 'ज़ोन से बाहर' },
    filterAll: 'सभी प्रकार', unreadOnly: 'सिर्फ़ अनपढ़े',
  },
  settings: {
    title: 'सेटिंग्स', vehicles: 'वाहन', devices: 'डिवाइस', add: 'जोड़ें', name: 'नाम', plate: 'नंबर प्लेट', limit: 'गति सीमा (किमी/घंटा)',
    imei: 'IMEI (15 अंक)', vehicle: 'वाहन', unassigned: 'कोई वाहन नहीं', save: 'सेव करें', adminOnly: 'सिर्फ़ एडमिन के लिए',
  },
  trips: {
    title: 'यात्राएँ', vehicle: 'वाहन', date: 'तारीख', empty: 'इस दिन कोई यात्रा नहीं', distance: 'दूरी', maxSpeed: 'अधिकतम गति',
    duration: 'अवधि', start: 'शुरू', end: 'अंत', running: 'जारी', play: 'चलाएँ', speed: 'रीप्ले की गति', pause: 'रोकें', pick: 'देखने के लिए यात्रा चुनें', km: 'किमी', min: 'मिनट', noPoints: 'इस यात्रा के लिए कोई पॉइंट नहीं',
  },
  reports: {
    title: 'रिपोर्ट', tabs: { trips: 'यात्राएँ', stops: 'ठहराव', summary: 'दैनिक सारांश' }, allVehicles: 'सभी वाहन', from: 'से', to: 'तक',
    export: 'CSV एक्सपोर्ट', empty: 'इस अवधि में कोई डेटा नहीं', vehicle: 'वाहन', day: 'दिन', trips: 'यात्राओं की संख्या', distance: 'दूरी (किमी)',
    maxSpeed: 'अधिकतम गति', drive: 'ड्राइविंग समय (मिनट)', stop: 'ठहराव का समय (मिनट)', startTime: 'शुरू', endTime: 'अंत', duration: 'अवधि (मिनट)',
    location: 'स्थान', open: 'जारी', limitNote: 'अवधि में हर वाहन की ताज़ा 200 यात्राएँ दिखाई जाती हैं', total: 'कुल',
  },
  geofences: {
    title: 'ज़ोन', add: 'ज़ोन जोड़ें', name: 'ज़ोन का नाम', radius: 'त्रिज्या (मीटर)', vehicles: 'जुड़े वाहन', onEnter: 'प्रवेश पर अलर्ट', onExit: 'बाहर जाने पर अलर्ट',
    hint: 'ज़ोन का केंद्र चुनने के लिए मैप पर क्लिक करें', save: 'ज़ोन सेव करें', remove: 'हटाएँ', empty: 'कोई ज़ोन नहीं', adminOnly: 'ज़ोन सिर्फ़ एडमिन जोड़ सकता है',
  },
  common: { loading: 'लोड हो रहा है...', error: 'कुछ गलत हो गया', ago: 'पहले', never: 'कभी कनेक्ट नहीं हुआ', language: 'भाषा', meter: 'मी' },
  time: { now: 'अभी', minutes: (n: number) => `${n} मिनट पहले`, hours: (n: number) => `${n} घंटे पहले`, days: (n: number) => `${n} दिन पहले` },
};
