import type { Strings } from './ar';

export const en: Strings = {
  code: 'en', dir: 'ltr', dateLocale: 'en-GB', name: 'English', short: 'EN',
  meta: { title: 'AWCIT GPS | Live vehicle and fleet tracking', description: 'Live tracking of your fleet on a real-time map: speed, ignition and battery, daily trips and reports, and alerts for speeding and entering or leaving zones. From AWCIT at awcit.tech.' },
  appName: 'AWCIT GPS',
  login: { title: 'Sign in', email: 'Email', password: 'Password', submit: 'Sign in', error: 'Incorrect email or password', showPassword: 'Show password', hidePassword: 'Hide password' },
  nav: {
    vehicles: 'Vehicles', alerts: 'Alerts', history: 'History', reports: 'Reports', commands: 'Send Commands',
    camera: 'Camera & Media', sharing: 'Sharing', activation: 'GPS Device Activation', maintenance: 'Maintenance',
    tasks: 'Tasks', drivers: 'Drivers', geofences: 'Geofences', roads: 'Roads', cases: 'Important Cases',
    summary: 'Summary', logout: 'Log out', collapse: 'Collapse menu', expand: 'Expand menu',
    soon: 'Soon', soonHint: 'This screen is not available in this version yet',
 },
  account: { title: 'Account', admin: 'Admin', viewer: 'Viewer' },
  status: { moving: 'Moving', idle: 'Idle (engine on)', stopped: 'Stopped (engine off)', offline: 'Offline' },
  vehicle: { speed: 'Speed', ignition: 'Ignition', on: 'On', off: 'Off', lastUpdate: 'Time', limit: 'Speed limit', plate: 'Plate', battery: 'Battery', address: 'Address', none: 'No data', kmh: 'km/h', distanceToday: 'Distance today', trips: 'Trips', replay: 'Replay trip', noTripToday: 'No trip today', powerVehicle: 'Vehicle power', powerInternal: 'Internal battery', volt: 'V', data: 'Vehicle data', state: 'State', power: 'Power source' },
  map: { showList: 'Show vehicle list', hideList: 'Hide vehicle list', fullscreen: 'Full screen', street: 'Map', satellite: 'Satellite', satelliteAr: 'Satellite (Arabic names)', satelliteEn: 'Satellite (English names)', fitAll: 'Show all vehicles', layers: 'Map type', zoomIn: 'Zoom in', zoomOut: 'Zoom out', settings: 'Settings' },
  widgets: {
    sensors: 'Sensors', maintenance: 'Maintenance', cameras: 'Cameras', state: 'State',
    stopDuration: 'Stopped for', driver: 'Driver', engineState: 'Engine state', engineHours: 'Engine hours',
    weight: 'Weight', satellites: 'Satellites', odometer: 'Odometer', showOnMap: 'Show on map',
    emptyMaintenance: 'No maintenance recorded', emptyCameras: 'No cameras recorded',
    addService: 'Add maintenance', addCamera: 'Add camera',
    pin: 'Pin the strip to the page width', unpin: 'Unpin the strip', collapse: 'Collapse the strip', show: 'Show the cards strip',
    duration: (h: number, m: number) => `${h}h ${m}m`,
  },
   navShort: { vehicles: 'Vehicles', alerts: 'Alerts', history: 'History', reports: 'Reports', geofences: 'Zones', logout: 'Exit' },
  list: { title: 'Vehicles', search: 'Search by name or plate', vehicleCol: 'Vehicle', all: 'All', empty: 'No vehicles', add: 'Add vehicle', filters: 'Filters', fullView: 'Full view', select: 'Select vehicle', options: 'List options', clear: 'Clear selection', count: (n: number) => `${n} vehicles`, backToMap: 'Back to map', chooseStatus: 'Choose status...', selectAll: 'Select all', apply: 'Apply', addTitle: 'Add vehicle' },
  menu: { label: 'Vehicle options', lastHour: 'View last hour', today: 'View today', yesterday: 'View yesterday', commands: 'Send commands', follow: 'Follow', share: 'Share' },
  follow: { on: (name: string) => `Following ${name}`, stop: 'Stop following' },
  alerts: {
    title: 'Alerts', empty: 'No alerts', markAll: 'Mark all as read',
    type: { overspeed: 'Speeding', geofence_enter: 'Zone entered', geofence_exit: 'Zone left' },
    filterAll: 'All types', unreadOnly: 'Unread only',
  },
  settings: {
    title: 'Settings', vehicles: 'Vehicles', devices: 'Devices', add: 'Add', name: 'Name', plate: 'Plate number', limit: 'Speed limit (km/h)',
    imeiOptional: 'Optional: bind a GPS device to this vehicle',
    imei: 'IMEI (15 digits)', vehicle: 'Vehicle', unassigned: 'No vehicle', save: 'Save', adminOnly: 'Admin only',
  },
  trips: {
    title: 'Trips', vehicle: 'Vehicle', date: 'Date', empty: 'No trips on this day', distance: 'Distance', maxSpeed: 'Max speed',
    duration: 'Duration', start: 'Start', end: 'End', running: 'In progress', play: 'Play', speed: 'Replay speed', pause: 'Pause', pick: 'Pick a trip to view', km: 'km', min: 'min', noPoints: 'No points for this trip',
  },
  reports: {
    title: 'Reports', tabs: { trips: 'Trips', stops: 'Stops', summary: 'Daily summary' }, allVehicles: 'All vehicles', from: 'From', to: 'To',
    export: 'Export CSV', empty: 'No data in this period', vehicle: 'Vehicle', day: 'Day', trips: 'Trips', distance: 'Distance (km)',
    maxSpeed: 'Max speed', drive: 'Driving time (min)', stop: 'Stopped time (min)', startTime: 'Start', endTime: 'End', duration: 'Duration (min)',
    location: 'Location', open: 'Ongoing', limitNote: 'Shows the latest 200 trips per vehicle in the period', total: 'Total',
  },
  geofences: {
    title: 'Zones', add: 'Add zone', name: 'Zone name', radius: 'Radius (meters)', vehicles: 'Linked vehicles', onEnter: 'Alert on entry', onExit: 'Alert on exit',
    hint: 'Click the map to set the zone center', save: 'Save zone', remove: 'Delete', empty: 'No zones', adminOnly: 'Only admins can add zones',
  },
  theme: { light: 'Switch to light mode', dark: 'Switch to dark mode' },
  common: { loading: 'Loading...', error: 'Something went wrong', ago: 'ago', never: 'Never connected', language: 'Language', meter: 'm', cancel: 'Cancel', close: 'Close' },
  time: { now: 'Just now', minutes: (n: number) => `${n} min ago`, hours: (n: number) => `${n} h ago`, days: (n: number) => `${n} d ago` },
};
