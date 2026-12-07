export type LangCode = 'ar' | 'en' | 'zh' | 'hi';

/** Arabic: the default language and the reference shape. Every other locale file must match these keys. */
export const ar = {
  code: 'ar' as LangCode, dir: 'rtl' as 'rtl' | 'ltr', dateLocale: 'ar-EG', name: 'العربية', short: 'ع',
  meta: { title: 'AWCIT GPS | تتبع العربيات والأساطيل لحظة بلحظة', description: 'تتبع لحظي لأسطولك على خريطة حية: السرعة والإشعال والبطارية، رحلات وتقارير يومية، وتنبيهات تجاوز السرعة والدخول والخروج من المناطق. من AWCIT على awcit.tech.' },
  appName: 'AWCIT GPS',
  login: { title: 'تسجيل الدخول', email: 'البريد الإلكتروني', password: 'كلمة المرور', submit: 'دخول', error: 'البريد أو كلمة المرور غير صحيحة', showPassword: 'إظهار كلمة المرور', hidePassword: 'إخفاء كلمة المرور' },
  nav: {
    vehicles: 'السيارات', alerts: 'التنبيهات', history: 'السجل', reports: 'التقارير', commands: 'إرسال الأوامر',
    camera: 'الكاميرا والوسائط', sharing: 'المشاركة', activation: 'تفعيل جهاز GPS', maintenance: 'أعمال الصيانة',
    tasks: 'المهام', drivers: 'السائقون', geofences: 'الحدود الجغرافية', roads: 'الطرق', cases: 'الحالات المهمة',
    summary: 'الملخص', logout: 'خروج', collapse: 'طي القائمة', expand: 'فتح القائمة',
    soon: 'قريبًا', soonHint: 'الشاشة دي لسه مش متاحة في النسخة الحالية',
  },
  account: { title: 'الحساب', admin: 'مدير', viewer: 'مشاهد' },
  status: { moving: 'ماشية', idle: 'واقفة والموتور شغال', stopped: 'واقفة والموتور مقفول', offline: 'غير متصلة' },
  vehicle: { speed: 'السرعة', ignition: 'الإشعال', on: 'شغال', off: 'مطفي', lastUpdate: 'الوقت', limit: 'حد السرعة', plate: 'اللوحة', battery: 'البطارية', address: 'العنوان', none: 'لا توجد بيانات', kmh: 'كم/س', distanceToday: 'المسافة اليوم', trips: 'الرحلات', replay: 'إعادة الرحلة', noTripToday: 'لا توجد رحلة اليوم', powerVehicle: 'بطارية العربية', powerInternal: 'البطارية الداخلية', volt: 'فولت', data: 'بيانات العربية', state: 'الحالة', power: 'مصدر الطاقة' },
  map: { showList: 'إظهار قائمة السيارات', hideList: 'إخفاء قائمة السيارات', fullscreen: 'ملء الشاشة', street: 'خريطة', satellite: 'قمر صناعي', satelliteAr: 'قمر صناعي بالعربي', satelliteEn: 'قمر صناعي بالإنجليزي', fitAll: 'عرض كل السيارات', layers: 'نوع الخريطة', zoomIn: 'تكبير', zoomOut: 'تصغير', settings: 'الإعدادات' },
  list: { title: 'السيارات', search: 'بحث بالاسم أو اللوحة', all: 'الكل', empty: 'لا توجد سيارات', add: 'إضافة سيارة', filters: 'الفلاتر', select: 'تحديد السيارة', options: 'خيارات القائمة', clear: 'إلغاء التحديد', count: (n: number) => `${n} سيارة`, backToMap: 'الرجوع للخريطة', chooseStatus: 'اختيار الحالة...', selectAll: 'اختر الكل', apply: 'تطبيق', addTitle: 'إضافة عربية' },
  menu: { label: 'خيارات العربية', lastHour: 'عرض سجل آخر ساعة', today: 'عرض سجل اليوم', yesterday: 'عرض سجل الأمس', commands: 'إرسال أوامر', follow: 'اتباع', share: 'مشاركة' },
  follow: { on: (name: string) => `متابعة ${name}`, stop: 'إيقاف المتابعة' },
  alerts: {
    title: 'التنبيهات', empty: 'لا توجد تنبيهات', markAll: 'تعليم الكل كمقروء',
    type: { overspeed: 'تجاوز السرعة', geofence_enter: 'دخول منطقة', geofence_exit: 'خروج من منطقة' },
    filterAll: 'كل الأنواع', unreadOnly: 'غير المقروء فقط',
  },
  settings: {
    title: 'الإعدادات', vehicles: 'السيارات', devices: 'الأجهزة', add: 'إضافة', name: 'الاسم', plate: 'رقم اللوحة', limit: 'حد السرعة (كم/س)',
    imei: 'رقم IMEI (15 رقم)', imeiOptional: 'اختياري: لربط جهاز GPS بالعربية', vehicle: 'السيارة', unassigned: 'بدون سيارة', save: 'حفظ', adminOnly: 'للمدير فقط',
  },
  trips: {
    title: 'الرحلات', vehicle: 'السيارة', date: 'التاريخ', empty: 'لا توجد رحلات في هذا اليوم', distance: 'المسافة', maxSpeed: 'أقصى سرعة',
    duration: 'المدة', start: 'البداية', end: 'النهاية', running: 'جارية', play: 'تشغيل', speed: 'سرعة الإعادة', pause: 'إيقاف', pick: 'اختر رحلة لعرضها', km: 'كم', min: 'د', noPoints: 'لا توجد نقاط لهذه الرحلة',
  },
  reports: {
    title: 'التقارير', tabs: { trips: 'الرحلات', stops: 'التوقفات', summary: 'ملخص يومي' }, allVehicles: 'كل السيارات', from: 'من', to: 'إلى',
    export: 'تصدير CSV', empty: 'لا توجد بيانات في هذه الفترة', vehicle: 'السيارة', day: 'اليوم', trips: 'عدد الرحلات', distance: 'المسافة (كم)',
    maxSpeed: 'أقصى سرعة', drive: 'مدة القيادة (د)', stop: 'مدة التوقف (د)', startTime: 'البداية', endTime: 'النهاية', duration: 'المدة (د)',
    location: 'الموقع', open: 'مستمر', limitNote: 'يعرض أحدث 200 رحلة لكل سيارة في الفترة', total: 'الإجمالي',
  },
  geofences: {
    title: 'المناطق', add: 'إضافة منطقة', name: 'اسم المنطقة', radius: 'نصف القطر (متر)', vehicles: 'السيارات المرتبطة', onEnter: 'تنبيه عند الدخول', onExit: 'تنبيه عند الخروج',
    hint: 'اضغط على الخريطة لتحديد مركز المنطقة', save: 'حفظ المنطقة', remove: 'حذف', empty: 'لا توجد مناطق', adminOnly: 'إضافة المناطق للمدير فقط',
  },
  common: { loading: 'جاري التحميل...', error: 'حدث خطأ', ago: 'منذ', never: 'لم يتصل بعد', language: 'اللغة', meter: 'م', cancel: 'إلغاء', close: 'إغلاق' },
  time: { now: 'الآن', minutes: (n: number) => `منذ ${n} دقيقة`, hours: (n: number) => `منذ ${n} ساعة`, days: (n: number) => `منذ ${n} يوم` },
};
export type Strings = typeof ar;
