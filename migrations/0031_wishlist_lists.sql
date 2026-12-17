-- Named groups of wishlist singles (e.g. cards for a deck retool), shown as their own sections.
-- A single with list_id null sits in the main Singles section. Deleting a list deletes its cards.

CREATE TABLE wishlist_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX wishlist_lists_user_id_idx ON wishlist_lists (user_id);

ALTER TABLE wishlist_lists ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage their own wishlist lists"
  ON wishlist_lists
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

ALTER TABLE wishlist_singles ADD COLUMN list_id uuid REFERENCES wishlist_lists(id) ON DELETE CASCADE;
