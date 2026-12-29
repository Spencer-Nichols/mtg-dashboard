-- Card price history with one row per card per month, instead of one row per card per day.
-- prices[1] is the 1st of the month, prices[29] the 29th. A day with no saved price is null.
-- binder_card_history is left untouched; it gets dropped later, once this table is proven.

CREATE TABLE binder_card_prices (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  month date NOT NULL,
  display_name text NOT NULL,
  prices numeric[] NOT NULL,
  PRIMARY KEY (user_id, month, display_name)
);

ALTER TABLE binder_card_prices ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage their own card prices"
  ON binder_card_prices
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Saves one day's price for many cards. p_prices looks like {"Sol Ring": 1.5, "Opt": 0.1}.
-- Runs with the caller's own access, so the policy above still applies.
CREATE FUNCTION save_binder_card_prices(p_user_id uuid, p_day date, p_prices jsonb)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  INSERT INTO public.binder_card_prices AS saved (user_id, month, display_name, prices)
  SELECT
    p_user_id,
    date_trunc('month', p_day)::date,
    card.key,
    array_fill(NULL::numeric, ARRAY[extract(day FROM p_day)::int - 1]) || card.value::numeric
  FROM jsonb_each_text(p_prices) AS card
  ON CONFLICT (user_id, month, display_name)
  DO UPDATE SET prices[extract(day FROM p_day)::int] = EXCLUDED.prices[extract(day FROM p_day)::int];
$$;

-- Copy the existing history. Safe to run again.
-- Some June 2026 rows have a time in the date ("2026-06-04T12"); the last one of each day wins.
WITH daily AS (
  SELECT DISTINCT ON (user_id, display_name, left(date, 10))
    user_id, display_name, left(date, 10)::date AS day, price
  FROM binder_card_history
  ORDER BY user_id, display_name, left(date, 10), date DESC
),
months AS (
  SELECT user_id, display_name, date_trunc('month', day)::date AS month, max(day) AS last_day
  FROM daily
  GROUP BY 1, 2, 3
)
INSERT INTO binder_card_prices (user_id, month, display_name, prices)
SELECT months.user_id, months.month, months.display_name, array_agg(daily.price ORDER BY slot.day)
FROM months
CROSS JOIN LATERAL generate_series(months.month::timestamp, months.last_day::timestamp, interval '1 day') AS slot(day)
LEFT JOIN daily
  ON daily.user_id = months.user_id
  AND daily.display_name = months.display_name
  AND daily.day = slot.day::date
GROUP BY months.user_id, months.month, months.display_name
ON CONFLICT (user_id, month, display_name) DO UPDATE SET prices = EXCLUDED.prices;
