-- Merge one household into another, by hand in the Supabase SQL editor.
--
-- Everything of the SOURCE household (recipes, tags, planner, shopping, members, ...)
-- moves into the TARGET household; the source household is then deleted.
-- Names that exist in both (tags, tag groups, shopping categories) keep the
-- target's row; plans for the same week are joined; the source's shopping
-- items go onto the target's current list.
--
-- 1. Find the two ids:
--
--      SELECT h.id, h.name, h.created_at, array_agg(u.email) AS members
--      FROM households h
--      LEFT JOIN profiles p ON p.household_id = h.id
--      LEFT JOIN auth.users u ON u.id = p.id
--      GROUP BY h.id ORDER BY h.created_at DESC;
--
-- 2. Put them in the two lines below and run the whole file. It runs in one
--    transaction and prints what it moved; it fails (and changes nothing) if
--    an id is wrong.
-- 3. Moved members may see their old (now empty) household for up to an hour,
--    until the app's cached household id expires.

BEGIN;

CREATE TEMP TABLE merge_args ON COMMIT DROP AS
SELECT
  '00000000-0000-0000-0000-000000000000'::uuid AS source,  -- household to dissolve
  '00000000-0000-0000-0000-000000000000'::uuid AS target;  -- household to keep

DO $$
DECLARE
  src uuid := (SELECT source FROM merge_args);
  dst uuid := (SELECT target FROM merge_args);
  dst_list uuid;
  tbl record;
  n int;
BEGIN
  IF src = dst THEN RAISE EXCEPTION 'source and target are the same household'; END IF;
  IF NOT EXISTS (SELECT 1 FROM households WHERE id = src) THEN RAISE EXCEPTION 'no source household %', src; END IF;
  IF NOT EXISTS (SELECT 1 FROM households WHERE id = dst) THEN RAISE EXCEPTION 'no target household %', dst; END IF;

  -- Tag groups with a name the target already has: point their tags at the target's group.
  UPDATE tags t SET group_id = dg.id
  FROM tag_groups sg JOIN tag_groups dg ON dg.household_id = dst AND dg.name = sg.name
  WHERE sg.household_id = src AND t.group_id = sg.id;
  DELETE FROM tag_groups sg USING tag_groups dg
  WHERE sg.household_id = src AND dg.household_id = dst AND dg.name = sg.name;

  -- Tags and shopping categories are referenced by name, so a duplicate can just go.
  DELETE FROM tags s USING tags d
  WHERE s.household_id = src AND d.household_id = dst AND d.name = s.name;
  DELETE FROM shopping_categories s USING shopping_categories d
  WHERE s.household_id = src AND d.household_id = dst AND d.name = s.name;
  -- Keep the source's remaining categories after the target's.
  UPDATE shopping_categories
  SET sort_order = sort_order + (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM shopping_categories WHERE household_id = dst)
  WHERE household_id = src;

  -- Week plans for a week the target already has: move their rules and lists, drop the plan.
  UPDATE week_plan_rules r SET week_plan_id = dp.id
  FROM week_plans sp JOIN week_plans dp ON dp.household_id = dst AND dp.week_start = sp.week_start
  WHERE sp.household_id = src AND r.week_plan_id = sp.id;
  UPDATE shopping_lists l SET week_plan_id = dp.id
  FROM week_plans sp JOIN week_plans dp ON dp.household_id = dst AND dp.week_start = sp.week_start
  WHERE sp.household_id = src AND l.week_plan_id = sp.id;
  DELETE FROM week_plans sp USING week_plans dp
  WHERE sp.household_id = src AND dp.household_id = dst AND dp.week_start = sp.week_start;

  -- The app shows only a household's newest shopping list: put the source's items on it.
  SELECT id INTO dst_list FROM shopping_lists WHERE household_id = dst ORDER BY created_at DESC LIMIT 1;
  IF dst_list IS NOT NULL THEN
    UPDATE shopping_items SET shopping_list_id = dst_list
    WHERE shopping_list_id IN (SELECT id FROM shopping_lists WHERE household_id = src);
    UPDATE shopping_lists SET generated_weeks = ARRAY(
      SELECT DISTINCT unnest(generated_weeks || (
        SELECT COALESCE(array_agg(w), '{}') FROM shopping_lists, unnest(generated_weeks) w WHERE household_id = src
      )) ORDER BY 1)
    WHERE id = dst_list;
    DELETE FROM shopping_lists WHERE household_id = src;
  END IF;

  -- Everything else, members included: every table with a household_id column.
  FOR tbl IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'household_id'
      AND t.table_type = 'BASE TABLE' AND c.table_name <> 'households'
    ORDER BY c.table_name
  LOOP
    EXECUTE format('UPDATE public.%I SET household_id = $1 WHERE household_id = $2', tbl.table_name)
      USING dst, src;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN RAISE NOTICE 'moved % row(s) of %', n, tbl.table_name; END IF;
  END LOOP;

  DELETE FROM households WHERE id = src;
  RAISE NOTICE 'merged household % into %', src, dst;
END $$;

COMMIT;
