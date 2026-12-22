-- Tasks, and the groups they are filed under, as the platform AWCIT compares with keeps them.
--
-- Additive: two new tables and nothing else. No existing table gains a column and no row is
-- rewritten, so a deployment that runs this before the screen ships changes nothing for anything
-- that reads vehicles, positions or trips.
--
-- A task belongs to a car (the platform's «جهاز», which in this product is the vehicle the tracker
-- sits in) and to a group it can be filed under. Both links are nullable and both die with a SET
-- NULL: deleting a car or a group must not delete the work somebody recorded against it.
--
-- «عنوان الاستلام» is the one field the platform refuses to save empty; it answers with a raw
-- translation key there («حقل tasks.0.pickup_address مطلوب»), and this product answers the same
-- refusal in Arabic. Every other column accepts nothing, because the platform's own form does.
--
-- The pickup point is stored twice on purpose: the address a person reads, and the point the map
-- picker chose. The address can be corrected by hand afterwards without losing where it is, and a
-- point without an address still draws on the map.

CREATE TABLE IF NOT EXISTS task_groups (
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL,
  CONSTRAINT task_groups_pkey PRIMARY KEY (id)
);

-- The group list is ordered by name and the form's picker searches it.
CREATE INDEX IF NOT EXISTS task_groups_name_idx ON task_groups (name);

CREATE TABLE IF NOT EXISTS tasks (
  id               uuid NOT NULL DEFAULT gen_random_uuid(),
  -- «العنوان»: what the card and the first table column show.
  title            text,
  vehicle_id       uuid,
  group_id         uuid,
  -- «رقم الفاتورة».
  invoice_no       text,
  -- «أفضلية»: low | normal | high, the platform's «أولوية منخفضة / عادية / عالية».
  priority         text NOT NULL DEFAULT 'normal',
  -- The segmented control's two modes: pickup_delivery, or location alone.
  kind             text NOT NULL DEFAULT 'pickup_delivery',
  -- «عنوان الاستلام» and the point the map picker returned.
  pickup_address   text NOT NULL,
  pickup_at        timestamptz(3),
  pickup_lat       double precision,
  pickup_lon       double precision,
  -- «تغيير الحالة التلقائية»: move the task on by itself when its time comes.
  auto_status      boolean NOT NULL DEFAULT false,
  -- «عنوان التسليم» and «موعد التسليم».
  delivery_address text,
  delivery_at      timestamptz(3),
  -- «تعليق».
  comment          text,
  -- new | in_progress | done | failed.
  status           text NOT NULL DEFAULT 'new',
  created_at       timestamptz(3) NOT NULL DEFAULT now(),
  updated_at       timestamptz(3) NOT NULL,
  CONSTRAINT tasks_pkey PRIMARY KEY (id),
  CONSTRAINT tasks_priority_check CHECK (priority IN ('low', 'normal', 'high')),
  CONSTRAINT tasks_kind_check CHECK (kind IN ('pickup_delivery', 'location')),
  CONSTRAINT tasks_status_check CHECK (status IN ('new', 'in_progress', 'done', 'failed'))
);

-- The table filters on the car and the status, and sorts by the newest first.
CREATE INDEX IF NOT EXISTS tasks_vehicle_id_idx ON tasks (vehicle_id);
CREATE INDEX IF NOT EXISTS tasks_group_id_idx ON tasks (group_id);
CREATE INDEX IF NOT EXISTS tasks_status_idx ON tasks (status);
CREATE INDEX IF NOT EXISTS tasks_created_at_idx ON tasks (created_at DESC);

-- A deleted car or group leaves the task in place, unfiled.
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_vehicle_id_fkey;
ALTER TABLE tasks ADD CONSTRAINT tasks_vehicle_id_fkey
  FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_group_id_fkey;
ALTER TABLE tasks ADD CONSTRAINT tasks_group_id_fkey
  FOREIGN KEY (group_id) REFERENCES task_groups (id) ON DELETE SET NULL ON UPDATE NO ACTION;
