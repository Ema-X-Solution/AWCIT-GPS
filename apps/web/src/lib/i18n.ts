/** All user-facing text. Arabic first; add an `en` object with the same keys to support English. */
export const ar = {
  appName: 'AWCIT GPS',
  login: { title: 'تسجيل الدخول', email: 'البريد الإلكتروني', password: 'كلمة المرور', submit: 'دخول', error: 'البريد أو كلمة المرور غير صحيحة' },
  nav: { map: 'الخريطة', alerts: 'التنبيهات', settings: 'الإعدادات', logout: 'خروج' },
  status: { moving: 'متحركة', stopped: 'واقفة', offline: 'أوفلاين' },
  vehicle: { speed: 'السرعة', ignition: 'الإشعال', on: 'شغال', off: 'مطفي', lastUpdate: 'آخر تحديث', limit: 'حد السرعة', plate: 'اللوحة', none: 'لا توجد بيانات', kmh: 'كم/س' },
  list: { title: 'العربيات', search: 'بحث بالاسم أو اللوحة', all: 'الكل', empty: 'لا توجد عربيات' },
  alerts: {
    title: 'التنبيهات', empty: 'لا توجد تنبيهات', markAll: 'تعليم الكل كمقروء',
    type: { overspeed: 'تجاوز السرعة', geofence_enter: 'دخول منطقة', geofence_exit: 'خروج من منطقة' },
    filterAll: 'كل الأنواع', unreadOnly: 'غير المقروء فقط',
  },
  settings: {
    title: 'الإعدادات', vehicles: 'العربيات', devices: 'الأجهزة', add: 'إضافة', name: 'الاسم', plate: 'رقم اللوحة', limit: 'حد السرعة (كم/س)',
    imei: 'رقم IMEI (15 رقم)', vehicle: 'العربية', unassigned: 'بدون عربية', save: 'حفظ', adminOnly: 'للمدير فقط',
  },
  common: { loading: 'جاري التحميل...', error: 'حدث خطأ', ago: 'منذ', never: 'لم يتصل بعد' },
};
export type Strings = typeof ar;
export const t: Strings = ar;
