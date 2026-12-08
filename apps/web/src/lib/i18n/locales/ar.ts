export type LangCode = 'ar' | 'en' | 'zh' | 'hi';

/**
 * Arabic: the default language and the reference shape. Every other locale file must match these keys.
 * Modern Standard Arabic throughout, with one word per concept: سيارة، محرك، متوقفة، متحركة، سجل، تنبيه.
 */
export const ar = {
  code: 'ar' as LangCode, dir: 'rtl' as 'rtl' | 'ltr', dateLocale: 'ar-EG', name: 'العربية', short: 'ع',
  meta: { title: 'AWCIT GPS | تتبع المركبات والأساطيل لحظة بلحظة', description: 'تتبع لحظي لأسطولك على خريطة حية: السرعة والإشعال والبطارية، ورحلات وتقارير يومية، وتنبيهات تجاوز السرعة والدخول إلى المناطق والخروج منها. من AWCIT على awcit.tech.' },
  appName: 'AWCIT GPS',
  login: { title: 'تسجيل الدخول', email: 'البريد الإلكتروني', password: 'كلمة المرور', submit: 'دخول', error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة', showPassword: 'إظهار كلمة المرور', hidePassword: 'إخفاء كلمة المرور' },
  dialog: {
    addTitle: 'إضافة سيارة', editTitle: (name: string) => `تعديل ${name}`, save: 'حفظ',
    name: 'الاسم', plate: 'رقم اللوحة', speedLimit: 'حد السرعة', imei: 'IMEI الجهاز', gpsOn: 'تفعيل جهاز GPS',
    iconType: 'نوع الأيقونة', iconArrow: 'سهم', iconSide: 'جانبي',
    colorMoving: 'متحرك', colorStopped: 'متوقف', colorOffline: 'غير متصل', colorEngine: 'المحرك خامل', colorBlocked: 'مخطوف',
    group: 'المجموعة', phone: 'رقم الهاتف', installDate: 'تاريخ التثبيت', registrationNo: 'رقم التسجيل',
    simActivatedAt: 'تاريخ تفعيل الشريحة', simExpiresAt: 'انتهاء صلاحية الشريحة', vin: 'VIN', owner: 'مالك السيارة',
    notes: 'ملاحظات إضافية', comment: 'تعليق',
    gpsCheck: 'التحقق من صحة الموقف من متوسط السرعة', detectMoveBy: 'كشف التحرك بواسطة', detectSpeedBy: 'كشف السرعة بواسطة',
    byGps: 'نظام تحديد المواقع', byIgnition: 'الإشعال', byObd: 'OBD',
    minMoveSpeed: 'أقل سرعة للتحرك (كم/س)', fuelIncrease: 'أقل فرق لزيادة الوقود', fuelTheft: 'أقل فرق لسرقة الوقود',
    trailColor: 'لون الذيل', trailLength: 'طول الذيل (0-10)',
    soonHint: 'التاب ده بيقرأ من جداول هتتعمل في المرحلة الثانية، فمفيش قيم وهمية هنا.',
    tabs: { main: 'رئيسي', icons: 'الأيقونات', advanced: 'متقدم', accuracy: 'دقة', trail: 'ذيل', sensors: 'أجهزة الاستشعار', maintenance: 'الصيانة', expenses: 'نفقات', cameras: 'كاميرات' },
  },
  nav: {
    vehicles: 'السيارات', alerts: 'التنبيهات', history: 'السجل', reports: 'التقارير', commands: 'إرسال الأوامر',
    camera: 'الكاميرا والوسائط', sharing: 'المشاركة', activation: 'تفعيل جهاز GPS', maintenance: 'أعمال الصيانة',
    tasks: 'المهام', drivers: 'السائقون', geofences: 'الحدود الجغرافية', roads: 'الطرق', cases: 'الحالات المهمة',
    summary: 'الملخص', logout: 'تسجيل الخروج', collapse: 'طيّ القائمة', expand: 'فتح القائمة',
    soon: 'قريبًا', soonHint: 'هذه الشاشة غير متاحة في النسخة الحالية',
 },
  account: { title: 'الحساب', admin: 'مدير', viewer: 'مشاهد' },
  status: { moving: 'متحركة', idle: 'متوقفة والمحرك يعمل', stopped: 'متوقفة والمحرك متوقف', offline: 'غير متصلة', disabled: 'غير نشطة', expired: 'منتهية' },
  filter: {
    title: 'منقي', open: 'عوامل التصفية',
    inList: 'تصفية في القائمة', onMap: 'تصفية على الخريطة',
    chooseState: 'الحالة', searchStates: 'بحث', selectAll: 'اختر الكل', clearAll: 'الغاء تحديد الكل',
    noMatch: 'لا توجد حالة بهذا الاسم',
    lastSeen: 'اخر اتصال (دقائق)', from: 'من', to: 'الى', unit: 'دقائق',
    clean: 'تنضيف', cancel: 'الغاء', apply: 'تطبيق', remove: 'إزالة', clearAllFilters: 'مسح كل الفلاتر',
    group: 'المجموعة', allGroups: 'كل المجموعات', noGroup: 'ليست في مجموعة',
    states: {
      move: 'متحرك', stop: 'متوقف', engine_on: 'المحرك شغال', engine_off: 'المحرك واقف', online: 'متصل',
      offline: 'غير متصل', park: 'موقف', idle: 'خامل', expired: 'منتهي', inactive: 'غير نشط',
    },
  },
  vehicle: { speed: 'السرعة', ignition: 'الإشعال', on: 'يعمل', off: 'متوقف', lastUpdate: 'وقت آخر تحديث', limit: 'حد السرعة', plate: 'اللوحة', battery: 'البطارية', address: 'العنوان', none: 'لا توجد بيانات', kmh: 'كم/س', distanceToday: 'المسافة اليوم', trips: 'الرحلات', replay: 'إعادة الرحلة', noTripToday: 'لا توجد رحلة اليوم', powerVehicle: 'بطارية السيارة', powerInternal: 'البطارية الداخلية', volt: 'فولت', data: 'بيانات السيارة', state: 'الحالة', power: 'مصدر الطاقة' },
  map: { showList: 'إظهار قائمة السيارات', hideList: 'إخفاء قائمة السيارات', fullscreen: 'ملء الشاشة', street: 'خريطة', satellite: 'قمر صناعي', satelliteAr: 'قمر صناعي بالعربية', satelliteEn: 'قمر صناعي بالإنجليزية', fitAll: 'عرض جميع السيارات', layers: 'نوع الخريطة', zoomIn: 'تكبير', zoomOut: 'تصغير', settings: 'الإعدادات' },
  widgets: {
    sensors: 'أجهزة الاستشعار', maintenance: 'الصيانة', cameras: 'الكاميرات', state: 'الحالة',
    stopDuration: 'مدة التوقف', driver: 'السائق', engineState: 'حالة المحرك', engineHours: 'ساعات المحرك',
    weight: 'الوزن', satellites: 'الأقمار', odometer: 'عداد المسافات', showOnMap: 'إظهار على الخريطة',
    emptyMaintenance: 'لا توجد أعمال صيانة مسجّلة', emptyCameras: 'لا توجد كاميرات مسجّلة',
    addService: 'إضافة عمل صيانة', addCamera: 'إضافة كاميرا',
    pin: 'تثبيت الشريط بعرض الصفحة', unpin: 'إلغاء تثبيت الشريط', collapse: 'طيّ الشريط', show: 'إظهار شريط الكروت',
    duration: (h: number, m: number) => `${h} س ${m} د`,
  },
   navShort: { vehicles: 'السيارات', alerts: 'التنبيهات', history: 'السجل', reports: 'التقارير', geofences: 'الحدود', logout: 'خروج' },
  list: {
    addNew: 'اضف جديد', title: 'السيارات', search: 'البحث بالاسم أو رقم اللوحة', searchShort: 'بحث', groupsItem: 'المجموعات', vehicleCol: 'السيارة', all: 'الكل', empty: 'لا توجد سيارات', add: 'إضافة سيارة', filters: 'عوامل التصفية', fullView: 'العرض الكامل', select: 'تحديد السيارة', options: 'خيارات القائمة', clear: 'إلغاء التحديد', count: (n: number) => `${n} سيارة`, backToMap: 'العودة إلى الخريطة', chooseStatus: 'اختيار الحالة...', selectAll: 'اختيار الكل', apply: 'تطبيق', addTitle: 'إضافة سيارة', ofTotal: (n: number) => `من ${n}`, emptyFiltered: 'لا توجد سيارات مطابقة للفلتر', clearFilter: 'تنضيف الفلتر',  },
  groups: {
    title: 'المجموعات', breadcrumb: 'السيارات', search: 'بحث',
    withDevices: 'مع الأجهزة', withOption: 'بها أجهزة', withoutOption: 'بدون أجهزة',
    deviceCount: 'عدد الأجهزة', countZero: 'بدون أجهزة', countMore: 'فيها أجهزة',
    columnTitle: 'العنوان', columnDevices: 'الاجهزة', empty: 'لم يتم العثور على أي بيانات.',
    addTitle: 'مجموعة السيارات', nameLabel: 'العنوان', namePlaceholder: 'إدراج العنوان...',
    devices: 'الاجهزة', notInGroup: 'ليست في مجموعة', allDevices: 'كل الأجهزة',
    selectAll: 'اختر الكل', clearAll: 'الغاء تحديد الكل', searchDevices: 'بحث',
    save: 'حفظ', cancel: 'الغاء', deleteTitle: 'حذف المجموعة',
  },
  table: {
    title: 'جدول السيارات', open: 'الجدول', back: 'الخريطة',
    chooseStatus: 'يختار الحالة…', chooseGroup: 'يختار مجموعة…', allGroups: 'كل المجموعات',
    settings: 'الإعدادات', export: 'تصدير', refresh: 'ينعش',
    columns: 'الأعمدة', selectAll: 'اختر الكل', searchColumns: 'بحث في الأعمدة',
    defaultSort: 'عمود الفرز الافتراضي', direction: 'الاتجاه', asc: 'تصاعدي', desc: 'تنازلي',
    pageSize: 'الصفوف لكل صفحة', perPage: 'لكل صفحة', goToPage: 'انتقل إلى صفحة', page: 'صفحة',
    of: 'من', total: (n: number) => `${n} سيارة`, loading: 'بيحمّل…',
    empty: 'لا توجد سيارات مطابقة للفلتر', clearFilter: 'تنضيف الفلتر',
    hideColumn: 'إخفاء العمود', sortBy: 'ترتيب حسب', yes: 'نعم', no: 'لا',
    col: {
      name: 'الاسم', status: 'الحالة', plate: 'اللوحة', imei: 'IMEI', group: 'المجموعة',
      online: 'متصل', lastSeen: 'آخر اتصال', speed: 'السرعة', ignition: 'المحرك',
      engineStatus: 'حالة المحرك', battery: 'البطارية', address: 'العنوان', deviceEnabled: 'الجهاز مفعل',
      active: 'نشط', simExpires: 'انتهاء الشريحة', isExpired: 'الشريحة منتهية', deviceLastSeen: 'آخر باكت',
    },
  },

  menu: { edit: 'تعديل السيارة', label: 'خيارات السيارة', lastHour: 'عرض سجل الساعة الأخيرة', today: 'عرض سجل اليوم', yesterday: 'عرض سجل الأمس', commands: 'إرسال الأوامر', follow: 'المتابعة', share: 'المشاركة' },
  follow: { on: (name: string) => `متابعة ${name}`, stop: 'إيقاف المتابعة' },
  alerts: {
    title: 'التنبيهات', empty: 'لا توجد تنبيهات', markAll: 'تحديد الكل كمقروء',
    type: { overspeed: 'تجاوز السرعة', geofence_enter: 'دخول منطقة', geofence_exit: 'خروج من منطقة' },
    filterAll: 'جميع الأنواع', unreadOnly: 'غير المقروءة فقط',
  },
  settings: {
    title: 'الإعدادات', vehicles: 'السيارات', devices: 'الأجهزة', add: 'إضافة', name: 'الاسم', plate: 'رقم اللوحة', limit: 'حد السرعة (كم/س)',
    imei: 'رقم IMEI (15 رقمًا)', imeiOptional: 'اختياري: لربط جهاز GPS بالسيارة', vehicle: 'السيارة', unassigned: 'بدون سيارة', save: 'حفظ', adminOnly: 'للمدير فقط',
  addDevice: 'إضافة جهاز', model: 'الموديل', lastSeen: 'آخر اتصال', noDevices: 'لا توجد أجهزة بعد',
    edit: 'تعديل الجهاز', remove: 'حذف الجهاز', delete: 'حذف', deleteTitle: 'حذف الجهاز', deviceMenu: 'خيارات الجهاز',
    deleteBody: (imei: string) => `سيتم حذف الجهاز ${imei} نهائيًا ولا يمكن التراجع. هل تريد المتابعة؟`,
  },
  trips: {
    title: 'الرحلات', vehicle: 'السيارة', date: 'التاريخ', empty: 'لا توجد رحلات في هذا اليوم', distance: 'المسافة', maxSpeed: 'أقصى سرعة',
    duration: 'المدة', start: 'البداية', end: 'النهاية', running: 'جارية', play: 'تشغيل', speed: 'سرعة الإعادة', pause: 'إيقاف مؤقت', pick: 'اختر رحلة لعرضها', km: 'كم', min: 'د', noPoints: 'لا توجد نقاط لهذه الرحلة',
  },
  reports: {
    title: 'التقارير', tabs: { trips: 'الرحلات', stops: 'التوقفات', summary: 'ملخص يومي' }, allVehicles: 'جميع السيارات', from: 'من', to: 'إلى',
    export: 'تصدير CSV', empty: 'لا توجد بيانات في هذه الفترة', vehicle: 'السيارة', day: 'اليوم', trips: 'عدد الرحلات', distance: 'المسافة (كم)',
    maxSpeed: 'أقصى سرعة', drive: 'مدة القيادة (د)', stop: 'مدة التوقف (د)', startTime: 'البداية', endTime: 'النهاية', duration: 'المدة (د)',
    location: 'الموقع', open: 'مستمر', limitNote: 'يُعرض أحدث 200 رحلة لكل سيارة خلال الفترة', total: 'الإجمالي',
  },
  geofences: {
    title: 'المناطق', add: 'إضافة منطقة', name: 'اسم المنطقة', radius: 'نصف القطر (متر)', vehicles: 'السيارات المرتبطة', onEnter: 'تنبيه عند الدخول', onExit: 'تنبيه عند الخروج',
    hint: 'اضغط على الخريطة لتحديد مركز المنطقة', save: 'حفظ المنطقة', remove: 'حذف', empty: 'لا توجد مناطق', adminOnly: 'إضافة المناطق للمدير فقط',
  },
  theme: { light: 'التحويل إلى الوضع الفاتح', dark: 'التحويل إلى الوضع الداكن' },
  common: { loading: 'جارٍ التحميل...', error: 'حدث خطأ', ago: 'منذ', never: 'لم تتصل بعد', language: 'اللغة', meter: 'م', cancel: 'إلغاء', close: 'إغلاق', save: 'حفظ' },
  time: { now: 'الآن', minutes: (n: number) => `منذ ${n} دقيقة`, hours: (n: number) => `منذ ${n} ساعة`, days: (n: number) => `منذ ${n} يوم` },
};
export type Strings = typeof ar;
