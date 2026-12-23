-- Ready-made command templates for reading a device's state.
--
-- Every one of these only asks the device something: none of them stops an engine, changes a setting,
-- or restarts anything. They exist so an operator sends `getinfo` by picking a name instead of typing a
-- command they have to remember. All are documented for the FMC920 on Teltonika's own command list
-- (wiki.teltonika-gps.com/view/FMC920_SMS/GPRS_Commands).
--
-- Idempotent: each row is inserted only when a template with the same title and text is not there yet,
-- so a re-run adds nothing and an operator's own edit to a template is never overwritten.
--
-- Additive only. Rollback is deleting the rows this file inserts.
INSERT INTO gprs_templates (title, scope, message)
SELECT v.title, 'all', v.message
FROM (VALUES
  ('معلومات الجهاز',              'getinfo'),
  ('إصدار الفيرموير',            'getver'),
  ('حالة الشبكة والشريحة',        'getstatus'),
  ('الموقع الحالي',               'getgps'),
  ('حالة المداخل والمخارج',       'getio'),
  ('حالة مدخل الكونتاكت DIN1',    'readio 1'),
  ('الفولت الحالي',               'readio 66'),
  ('مصدر الكونتاكت',             'getparam 101'),
  ('عتبات الفولت (عالي وواطي)',   'getparam 104;105'),
  ('عدد الريكوردات المحفوظة',     'countrecs')
) AS v(title, message)
WHERE NOT EXISTS (
  SELECT 1 FROM gprs_templates t WHERE t.title = v.title AND t.message = v.message
);
