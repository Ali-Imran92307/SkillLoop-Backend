BEGIN;
CREATE TABLE IF NOT EXISTS skill_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner text NOT NULL,
  type text NOT NULL CHECK (type IN ('offer','want')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 3000),
  category text NOT NULL CHECK (length(trim(category)) BETWEEN 1 AND 64),
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags)<=3),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  latitude float8 CHECK (latitude BETWEEN -90 AND 90),
  longitude float8 CHECK (longitude BETWEEN -180 AND 180),
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listing_owner ON skill_listings(owner);
CREATE INDEX IF NOT EXISTS listing_browse ON skill_listings(type,lower(category)) WHERE status='published';
CREATE INDEX IF NOT EXISTS listing_tags ON skill_listings USING gin(tags);

-- Use the center latitude of each row to fix its longitude grid.
-- No distance or public field depends on position within a cell.
CREATE OR REPLACE VIEW listing_cards AS
WITH cells AS (
 SELECT l.id::text AS id,l.owner,l.title,l.description,l.type,l.tags,l.category,l.status,l.created_at,
   (least(40029,floor((latitude+90)*40030/180))+0.5)*180/40030-90 AS lat_center,
   latitude IS NOT NULL AS located,longitude
 FROM skill_listings l JOIN trust_accounts a ON a.id=l.owner
), bands AS (
 SELECT *, greatest(1,round(80060*cos(radians(lat_center)))) AS columns_count FROM cells
)
SELECT id,owner,title,description,type,tags,category,status,created_at,
 CASE WHEN located THEN lat_center END AS lat,
 CASE WHEN located THEN (least(columns_count-1,floor((longitude+180)*columns_count/360))+0.5)*360/columns_count-180 END AS lon,
 coalesce(s.score,0) AS trust
FROM bands LEFT JOIN skill_scores s ON s.member=owner;

CREATE OR REPLACE VIEW trust_listings AS
SELECT c.id,c.owner,c.tags AS have,
 ARRAY(SELECT DISTINCT tag FROM listing_cards w CROSS JOIN LATERAL unnest(w.tags) AS tag
 WHERE w.owner=c.owner AND w.status='published' AND w.type='want') AS want,
 c.lat,c.lon,c.title,c.trust AS score FROM listing_cards c WHERE c.status='published' AND c.type='offer';
COMMIT;
