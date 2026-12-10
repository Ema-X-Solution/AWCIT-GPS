CREATE TABLE "map_groups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'landmark',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "map_groups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "landmarks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT NOT NULL DEFAULT 'pin',
    "lat" DOUBLE PRECISION NOT NULL,
    "lon" DOUBLE PRECISION NOT NULL,
    "group_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "landmarks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "roads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#1938ff',
    "points" JSONB NOT NULL,
    "group_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "roads_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "vehicle_share_landmarks" (
    "share_id" UUID NOT NULL,
    "landmark_id" UUID NOT NULL,
    CONSTRAINT "vehicle_share_landmarks_pkey" PRIMARY KEY ("share_id","landmark_id")
);

CREATE TABLE "vehicle_share_roads" (
    "share_id" UUID NOT NULL,
    "road_id" UUID NOT NULL,
    CONSTRAINT "vehicle_share_roads_pkey" PRIMARY KEY ("share_id","road_id")
);

CREATE INDEX "landmarks_group_id_idx" ON "landmarks"("group_id");
CREATE INDEX "roads_group_id_idx" ON "roads"("group_id");
CREATE INDEX "vehicle_share_landmarks_landmark_id_idx" ON "vehicle_share_landmarks"("landmark_id");
CREATE INDEX "vehicle_share_roads_road_id_idx" ON "vehicle_share_roads"("road_id");

ALTER TABLE "landmarks" ADD CONSTRAINT "landmarks_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "map_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "roads" ADD CONSTRAINT "roads_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "map_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_share_landmarks" ADD CONSTRAINT "vehicle_share_landmarks_share_id_fkey" FOREIGN KEY ("share_id") REFERENCES "vehicle_shares"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_share_landmarks" ADD CONSTRAINT "vehicle_share_landmarks_landmark_id_fkey" FOREIGN KEY ("landmark_id") REFERENCES "landmarks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_share_roads" ADD CONSTRAINT "vehicle_share_roads_share_id_fkey" FOREIGN KEY ("share_id") REFERENCES "vehicle_shares"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_share_roads" ADD CONSTRAINT "vehicle_share_roads_road_id_fkey" FOREIGN KEY ("road_id") REFERENCES "roads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
