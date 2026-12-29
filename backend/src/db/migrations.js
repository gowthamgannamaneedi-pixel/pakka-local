// Append-only migration list. Never edit a shipped migration; add a new one.
// All money is stored as integer paise. All timestamps are ISO-8601 UTC text.
export const migrations = [
  {
    id: '001_initial',
    sql: `
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('customer','restaurant','rider','admin')),
  phone TEXT NOT NULL UNIQUE,
  email TEXT,
  name TEXT NOT NULL,
  password_hash TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  token_version INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_users_role ON users(role);

CREATE TABLE customers (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  default_location_id INTEGER,
  promo_opt_in INTEGER NOT NULL DEFAULT 1,
  txn_push_opt_in INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE restaurants (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT, address TEXT, phone TEXT, cuisine TEXT,
  logo_path TEXT, image_path TEXT, maps_link TEXT,
  admin_visible INTEGER NOT NULL DEFAULT 0,      -- admin Show/Hide; takes priority
  approved INTEGER NOT NULL DEFAULT 0,
  commission_bps INTEGER NOT NULL DEFAULT 1000,  -- 1000 = 10.00%
  markup_paise INTEGER NOT NULL DEFAULT 0,       -- per-item markup
  packing_buffer_min INTEGER NOT NULL DEFAULT 5,
  rating REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE restaurant_users (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id)
);
CREATE INDEX idx_ru_rest ON restaurant_users(restaurant_id);

CREATE TABLE restaurant_operating_status (
  restaurant_id INTEGER PRIMARY KEY REFERENCES restaurants(id),
  is_open INTEGER NOT NULL DEFAULT 0,
  reopen_mode TEXT CHECK (reopen_mode IN ('auto','manual')),
  reopen_at TEXT,
  updated_at TEXT
);
CREATE INDEX idx_ros_reopen ON restaurant_operating_status(is_open, reopen_at);

CREATE TABLE riders (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  verification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending','approved','rejected','corrections_requested','suspended')),
  is_online INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  photo_path TEXT, address TEXT, emergency_phone TEXT,
  vehicle_category TEXT, vehicle_make TEXT, vehicle_model TEXT, vehicle_reg_no TEXT,
  vehicle_photo_path TEXT, rc_path TEXT, licence_no TEXT, licence_path TEXT,
  insurance_no TEXT, insurance_path TEXT
);
CREATE INDEX idx_riders_avail ON riders(verification_status, is_online);

CREATE TABLE food_categories (
  id INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE food_items (
  id INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  category_id INTEGER REFERENCES food_categories(id),
  name TEXT NOT NULL, description TEXT, image_path TEXT,
  base_price_paise INTEGER NOT NULL CHECK (base_price_paise >= 0),
  prep_time_min INTEGER NOT NULL DEFAULT 15,
  available INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_food_rest ON food_items(restaurant_id, deleted);

CREATE TABLE delivery_locations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL, kind TEXT, address TEXT NOT NULL, area TEXT, contact TEXT,
  delivery_fee_paise INTEGER NOT NULL DEFAULT 0, distance_km REAL,
  maps_link TEXT, lat REAL, lng REAL, active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,               -- PL20261104A1B2C3
  customer_id INTEGER NOT NULL REFERENCES users(id),
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  status TEXT NOT NULL CHECK (status IN ('PAYMENT_PENDING','PAYMENT_FAILED','EXPIRED','PLACED','ACCEPTED',
    'PREPARING','READY','PICKED_UP','DELIVERED','REJECTED','CANCELLED')),
  delivery_location_id INTEGER REFERENCES delivery_locations(id),
  dest_text TEXT, dest_lat REAL, dest_lng REAL, dest_maps_link TEXT,
  instructions TEXT,
  customer_name TEXT, customer_phone TEXT,
  -- immutable price snapshot (paise)
  items_base_paise INTEGER NOT NULL, markup_paise INTEGER NOT NULL,
  delivery_paise INTEGER NOT NULL, surge_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0, total_paise INTEGER NOT NULL,
  commission_bps INTEGER NOT NULL, commission_paise INTEGER NOT NULL,
  restaurant_payout_paise INTEGER NOT NULL, rider_payout_paise INTEGER NOT NULL DEFAULT 0,
  rejection_reason TEXT, rejection_note TEXT,
  rider_id INTEGER REFERENCES users(id),
  eta_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT
);
CREATE INDEX idx_orders_rest ON orders(restaurant_id, status);
CREATE INDEX idx_orders_cust ON orders(customer_id, created_at);
CREATE INDEX idx_orders_rider ON orders(rider_id, status);
CREATE INDEX idx_orders_status ON orders(status, created_at);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  food_item_id INTEGER REFERENCES food_items(id),
  name TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0),
  base_price_paise INTEGER NOT NULL, customer_price_paise INTEGER NOT NULL, prep_time_min INTEGER
);
CREATE INDEX idx_oi_order ON order_items(order_id);

CREATE TABLE order_events (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  event_type TEXT NOT NULL,
  actor_user_id INTEGER, actor_role TEXT, metadata TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_oe_order ON order_events(order_id, created_at);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  provider TEXT NOT NULL DEFAULT 'phonepe',
  merchant_order_id TEXT NOT NULL UNIQUE,
  provider_txn_id TEXT,
  amount_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SUCCESS','FAILED','EXPIRED')),
  raw_response TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT
);
CREATE INDEX idx_pay_status ON payments(status, created_at);
CREATE TABLE refunds (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  merchant_refund_id TEXT NOT NULL UNIQUE,
  amount_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'REFUND_INITIATED'
    CHECK (status IN ('REFUND_INITIATED','REFUND_COMPLETED','REFUND_FAILED')),
  reason TEXT, raw_response TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at TEXT
);

CREATE TABLE pickup_otps (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id),
  otp_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE delivery_verifications (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id),
  mode TEXT NOT NULL CHECK (mode IN ('fixed','per_order')),
  otp_hash TEXT, attempts INTEGER NOT NULL DEFAULT 0, verified_at TEXT
);
CREATE TABLE rider_assignments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  rider_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('OFFERED','ACCEPTED','DISMISSED','EXPIRED')),
  offered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), responded_at TEXT
);
-- Database-level guarantee: at most one accepted rider per order.
CREATE UNIQUE INDEX uq_assign_one_accepted ON rider_assignments(order_id) WHERE status='ACCEPTED';
CREATE UNIQUE INDEX uq_assign_offer ON rider_assignments(order_id, rider_id);

CREATE TABLE rider_earnings (
  id INTEGER PRIMARY KEY,
  rider_id INTEGER NOT NULL REFERENCES users(id),
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),   -- credited exactly once
  amount_paise INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE restaurant_commissions (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  base_paise INTEGER NOT NULL, commission_bps INTEGER NOT NULL,
  commission_paise INTEGER NOT NULL, payout_paise INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Append-only ledger. balance = SUM(amount) per (account_type, account_id).
CREATE TABLE platform_transactions (
  id INTEGER PRIMARY KEY,
  account_type TEXT NOT NULL CHECK (account_type IN ('platform','restaurant','rider')),
  account_id INTEGER,
  kind TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  order_id INTEGER REFERENCES orders(id), ref_id INTEGER, note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_ptx_acct ON platform_transactions(account_type, account_id);
CREATE UNIQUE INDEX uq_ptx_order_kind ON platform_transactions(order_id, account_type, account_id, kind)
  WHERE order_id IS NOT NULL;

CREATE TABLE surge_charge_rules (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fixed','percent')),
  value INTEGER NOT NULL,                      -- paise, or basis points
  location_id INTEGER REFERENCES delivery_locations(id),
  starts_at TEXT, ends_at TEXT, active INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE surge_charge_requests (
  id INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  reason TEXT NOT NULL, requested_paise INTEGER,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  decided_by INTEGER REFERENCES users(id), decided_at TEXT, decision_note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE cashout_requests (
  id INTEGER PRIMARY KEY,
  account_type TEXT NOT NULL CHECK (account_type IN ('restaurant','rider')),
  account_id INTEGER NOT NULL,
  requested_by INTEGER NOT NULL REFERENCES users(id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  payout_method TEXT NOT NULL, beneficiary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','PAID')),
  reject_reason TEXT, decided_by INTEGER REFERENCES users(id), decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Prevent duplicate open requests per account
CREATE UNIQUE INDEX uq_cashout_open ON cashout_requests(account_type, account_id)
  WHERE status IN ('PENDING','APPROVED');
CREATE TABLE cashout_proofs (
  id INTEGER PRIMARY KEY,
  cashout_id INTEGER NOT NULL UNIQUE REFERENCES cashout_requests(id),
  txn_reference TEXT NOT NULL, proof_path TEXT NOT NULL,
  amount_paise INTEGER NOT NULL, paid_at TEXT NOT NULL, uploaded_by INTEGER NOT NULL REFERENCES users(id)
);
CREATE TABLE restaurant_payouts (
  id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  cashout_id INTEGER NOT NULL UNIQUE REFERENCES cashout_requests(id),
  amount_paise INTEGER NOT NULL, paid_at TEXT NOT NULL
);
CREATE TABLE rider_payouts (
  id INTEGER PRIMARY KEY, rider_id INTEGER NOT NULL REFERENCES users(id),
  cashout_id INTEGER NOT NULL UNIQUE REFERENCES cashout_requests(id),
  amount_paise INTEGER NOT NULL, paid_at TEXT NOT NULL
);

CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY, event_id TEXT NOT NULL UNIQUE,    -- dedupe key
  user_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL CHECK (category IN ('transactional','promotional')),
  title TEXT NOT NULL, body TEXT NOT NULL, deep_link TEXT, order_id INTEGER,
  read_at TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_notif_user ON notifications(user_id, created_at);
CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  channel TEXT NOT NULL DEFAULT 'webpush', endpoint TEXT NOT NULL UNIQUE,
  keys_json TEXT NOT NULL, device_label TEXT, failures INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY, actor_user_id INTEGER, actor_role TEXT,
  action TEXT NOT NULL, target_type TEXT, target_id TEXT, metadata TEXT, ip TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_audit_actor ON audit_logs(actor_user_id, created_at);

CREATE TABLE otp_challenges (                 -- customer LOGIN otp only
  id INTEGER PRIMARY KEY, phone TEXT NOT NULL, otp_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_otp_phone ON otp_challenges(phone, created_at);
CREATE TABLE rider_verification_history (
  id INTEGER PRIMARY KEY, rider_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL, note TEXT, admin_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);`
  },
  {
    id: '002_push_and_campaigns',
    sql: `
ALTER TABLE notifications ADD COLUMN kind TEXT NOT NULL DEFAULT 'order_status';
ALTER TABLE notifications ADD COLUMN push_state TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE notifications ADD COLUMN campaign_id INTEGER;
ALTER TABLE notifications ADD COLUMN clicked_at TEXT;
UPDATE notifications SET push_state = 'done';                 -- never re-push historical rows
CREATE INDEX idx_notif_push ON notifications(push_state, id);
CREATE INDEX idx_notif_campaign ON notifications(campaign_id);
CREATE TABLE push_deliveries (
  id INTEGER PRIMARY KEY,
  notification_id INTEGER NOT NULL REFERENCES notifications(id),
  subscription_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','gone','skipped')),
  attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, next_attempt_at TEXT, sent_at TEXT,
  UNIQUE (notification_id, subscription_id)
);
CREATE INDEX idx_pd_status ON push_deliveries(status, next_attempt_at);
CREATE TABLE campaigns (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, deep_link TEXT, image_path TEXT,
  audience_type TEXT NOT NULL, audience_param TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft','scheduled','sending','completed','cancelled')),
  scheduled_at TEXT, targeted INTEGER NOT NULL DEFAULT 0, capped INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), completed_at TEXT
);
CREATE INDEX idx_campaign_status ON campaigns(status, scheduled_at);`
  },
  {
    id: '003_admin_mfa',
    sql: `
ALTER TABLE users ADD COLUMN mfa_secret TEXT;
ALTER TABLE users ADD COLUMN mfa_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN mfa_last_step INTEGER NOT NULL DEFAULT 0;`
  },
  {
    id: '004_feature_gaps',
    sql: `
ALTER TABLE restaurants ADD COLUMN min_order_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE restaurants ADD COLUMN free_delivery_above_paise INTEGER;
ALTER TABLE restaurants ADD COLUMN operating_info TEXT;
ALTER TABLE restaurants ADD COLUMN rating_count INTEGER NOT NULL DEFAULT 0;
CREATE TABLE operating_expenses (
  id INTEGER PRIMARY KEY, spent_on TEXT NOT NULL, category TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0), note TEXT,
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_exp_date ON operating_expenses(spent_on);
CREATE TABLE order_ratings (
  order_id INTEGER PRIMARY KEY REFERENCES orders(id), restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  customer_id INTEGER NOT NULL REFERENCES users(id), stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5), comment TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);`
  },
  {
    id: 'p2_001_rider_locations',
    sql: `
-- Priority 2: live tracking. ONE row per rider = the latest fix only (no location history is kept).
CREATE TABLE rider_locations (
  rider_id INTEGER PRIMARY KEY REFERENCES users(id),
  order_id INTEGER REFERENCES orders(id),          -- the active delivery the fix was reported for
  lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  accuracy_m REAL, heading REAL, speed_mps REAL,
  recorded_at TEXT NOT NULL,                       -- device time of the fix
  received_at TEXT NOT NULL                        -- server time; freshness (live / stale / offline) is judged on this
);`
  },
  {
    id: 'p2_002_rider_location_cleanup',
    sql: `
-- A rider's last position is deleted the moment they stop having an active delivery (delivered, cancelled, unassigned,
-- reassigned), whichever code path changed the order. Nothing depends on any screen being open.
CREATE TRIGGER trg_rider_location_cleanup AFTER UPDATE OF status, rider_id ON orders
BEGIN
  DELETE FROM rider_locations
   WHERE rider_id IN (OLD.rider_id, NEW.rider_id)
     AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.rider_id = rider_locations.rider_id AND o.status IN ('ACCEPTED','PREPARING','READY','PICKED_UP'));
END;`
  },
  {
    // Delivery-agent application and verification. The riders table is rebuilt only to widen the status CHECK
    // (SQLite cannot alter a CHECK); every existing column and row is copied unchanged.
    //   draft                    application started, not submitted (never eligible)
    //   pending                  = PENDING_VERIFICATION: submitted and complete, waiting for an admin (never eligible)
    //   approved                 admin approved: the only state that can go online and receive orders
    //   corrections_requested    admin asked for changes; the agent edits and resubmits
    //   rejected / suspended     not eligible
    //   reverification_required  previously approved, but the record lacks information now mandatory; may finish
    //                            deliveries already assigned, cannot go online or receive new ones until re-approved
    id: 'p3_001_rider_verification',
    sql: `
CREATE TABLE riders_new (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  verification_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (verification_status IN ('draft','pending','approved','rejected','corrections_requested','suspended','reverification_required')),
  is_online INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  photo_path TEXT, address TEXT, emergency_phone TEXT,
  vehicle_category TEXT, vehicle_make TEXT, vehicle_model TEXT, vehicle_reg_no TEXT,
  vehicle_photo_path TEXT, rc_path TEXT, licence_no TEXT, licence_path TEXT,
  insurance_no TEXT, insurance_path TEXT,
  legal_name TEXT, date_of_birth TEXT, phone_verified_at TEXT,
  id_type TEXT CHECK (id_type IS NULL OR id_type IN ('aadhaar','voter_id','passport','pan')),
  id_last4 TEXT, id_front_path TEXT, id_back_path TEXT,
  licence_expiry TEXT,
  payout_method TEXT CHECK (payout_method IS NULL OR payout_method IN ('upi','bank')),
  payout_upi_enc TEXT, payout_upi_hint TEXT,
  bank_holder TEXT, bank_account_enc TEXT, bank_account_last4 TEXT, bank_ifsc TEXT,
  consent_at TEXT, submitted_at TEXT, decided_at TEXT, decided_by INTEGER REFERENCES users(id), decision_note TEXT,
  correction_fields TEXT, application_updated_at TEXT
);
INSERT INTO riders_new (user_id, verification_status, is_online, last_seen_at, photo_path, address, emergency_phone, vehicle_category, vehicle_make,
  vehicle_model, vehicle_reg_no, vehicle_photo_path, rc_path, licence_no, licence_path, insurance_no, insurance_path)
SELECT user_id, verification_status, is_online, last_seen_at, photo_path, address, emergency_phone, vehicle_category, vehicle_make,
  vehicle_model, vehicle_reg_no, vehicle_photo_path, rc_path, licence_no, licence_path, insurance_no, insurance_path FROM riders;
DROP TABLE riders;
ALTER TABLE riders_new RENAME TO riders;
CREATE INDEX idx_riders_avail ON riders(verification_status, is_online);

-- Existing records lack the identity, phone-verification and payout details that are now mandatory, so:
-- approved -> reverification_required (active deliveries continue; no new ones), pending (never reviewed) -> draft.
-- Rejected, suspended and corrections_requested keep their status. Nothing is deleted.
INSERT INTO rider_verification_history (rider_id, status, note)
  SELECT user_id, 'reverification_required', 'System upgrade: identity, phone and payout details are now required. Please complete your application.' FROM riders WHERE verification_status = 'approved';
INSERT INTO rider_verification_history (rider_id, status, note)
  SELECT user_id, 'draft', 'System upgrade: please complete and submit your application.' FROM riders WHERE verification_status = 'pending';
UPDATE riders SET verification_status = 'reverification_required', is_online = 0 WHERE verification_status = 'approved';
UPDATE riders SET verification_status = 'draft' WHERE verification_status = 'pending';

ALTER TABLE rider_verification_history ADD COLUMN action TEXT;
ALTER TABLE rider_verification_history ADD COLUMN fields TEXT;

-- Verification decisions and the admin audit log are append-only.
CREATE TRIGGER trg_rvh_no_update BEFORE UPDATE ON rider_verification_history BEGIN SELECT RAISE(ABORT, 'verification history is append-only'); END;
CREATE TRIGGER trg_rvh_no_delete BEFORE DELETE ON rider_verification_history BEGIN SELECT RAISE(ABORT, 'verification history is append-only'); END;
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;

-- Phone verification codes for delivery agents (separate from customer login codes so one can never be used as the other).
CREATE TABLE rider_phone_otps (
  id INTEGER PRIMARY KEY, rider_id INTEGER NOT NULL REFERENCES users(id), phone TEXT NOT NULL, otp_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_rpo_rider ON rider_phone_otps(rider_id, created_at);`
  },
  {
    // GPS-first delivery addresses. A customer's saved address always carries GPS coordinates the customer captured on the
    // phone while standing at the delivery point, plus the written details a delivery partner needs (PG/college, building,
    // block, floor, room, gate, landmark). Each order keeps its own copy of the destination (a snapshot), which the database
    // refuses to change once payment has started, so editing or deleting a saved address never moves an existing order.
    // reference_places is an EMPTY, admin-only directory for the official PG/college list the owner will supply later;
    // it is kept separate from customer coordinates and nothing substitutes one for the other.
    id: 'p4_001_gps_delivery_addresses',
    sql: `
CREATE TABLE customer_addresses (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES users(id),
  label TEXT NOT NULL CHECK (label IN ('home','hostel','pg','college','other')),
  place_name TEXT, building TEXT, block TEXT, floor TEXT, room TEXT, entrance TEXT, landmark TEXT, instructions TEXT,
  delivery_location_id INTEGER REFERENCES delivery_locations(id),      -- optional link to an admin delivery area (keeps that area's fee)
  lat REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  accuracy_m REAL CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  captured_at TEXT NOT NULL,                                          -- when the phone produced the fix
  accuracy_acknowledged INTEGER NOT NULL DEFAULT 0,                   -- customer confirmed a reading worse than the configured limit
  is_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_caddr_customer ON customer_addresses(customer_id, active);

-- order destination snapshot (dest_text, dest_lat, dest_lng, dest_maps_link, instructions already exist)
ALTER TABLE orders ADD COLUMN dest_address_id INTEGER;
ALTER TABLE orders ADD COLUMN dest_label TEXT;
ALTER TABLE orders ADD COLUMN dest_place_name TEXT;
ALTER TABLE orders ADD COLUMN dest_building TEXT;
ALTER TABLE orders ADD COLUMN dest_block TEXT;
ALTER TABLE orders ADD COLUMN dest_floor TEXT;
ALTER TABLE orders ADD COLUMN dest_room TEXT;
ALTER TABLE orders ADD COLUMN dest_entrance TEXT;
ALTER TABLE orders ADD COLUMN dest_landmark TEXT;
ALTER TABLE orders ADD COLUMN dest_accuracy_m REAL;
ALTER TABLE orders ADD COLUMN dest_captured_at TEXT;
ALTER TABLE orders ADD COLUMN dest_confirmed_at TEXT;
CREATE TRIGGER trg_order_destination_frozen BEFORE UPDATE OF dest_text, dest_lat, dest_lng, dest_maps_link, instructions, dest_address_id, dest_label,
  dest_place_name, dest_building, dest_block, dest_floor, dest_room, dest_entrance, dest_landmark, dest_accuracy_m, dest_captured_at, dest_confirmed_at, delivery_location_id ON orders
  WHEN OLD.status <> 'PAYMENT_PENDING'
BEGIN SELECT RAISE(ABORT, 'order destination is fixed once payment has started'); END;

CREATE TABLE reference_places (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pg','college','hostel','other')),
  address TEXT,
  lat REAL CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  lng REAL CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  entrance_notes TEXT,
  active INTEGER NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','verified','rejected')),
  verified_by INTEGER REFERENCES users(id), verified_at TEXT, source TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);`
  },
  {
    // Two ways to choose where food goes:
    //   listed  = a PG, hostel or college from the admin-managed list (delivery_locations); its own delivery charge applies.
    //             The customer's own GPS point is optional (if missing, the location's map point is used).
    //   gps     = the existing GPS flow for places not on the list; the configurable fixed GPS charge applies.
    //             A gps address can never carry a list location, so it is never charged as a listed place.
    // customer_addresses is rebuilt only to allow lat/lng to be empty for listed addresses; every row is copied.
    id: 'p5_001_listed_locations_and_charges',
    sql: `
CREATE TABLE customer_addresses_new (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'gps' CHECK (kind IN ('gps','listed')),
  label TEXT NOT NULL CHECK (label IN ('home','hostel','pg','college','other')),
  place_name TEXT, building TEXT, block TEXT, floor TEXT, room TEXT, entrance TEXT, landmark TEXT, instructions TEXT,
  delivery_location_id INTEGER REFERENCES delivery_locations(id),
  lat REAL CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  lng REAL CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  accuracy_m REAL CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  captured_at TEXT,
  accuracy_acknowledged INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (kind <> 'gps' OR (lat IS NOT NULL AND lng IS NOT NULL AND captured_at IS NOT NULL AND delivery_location_id IS NULL)),
  CHECK (kind <> 'listed' OR delivery_location_id IS NOT NULL),
  CHECK ((lat IS NULL) = (lng IS NULL))
);
INSERT INTO customer_addresses_new (id, customer_id, kind, label, place_name, building, block, floor, room, entrance, landmark, instructions, delivery_location_id,
  lat, lng, accuracy_m, captured_at, accuracy_acknowledged, is_default, active, created_at, updated_at)
SELECT id, customer_id, CASE WHEN delivery_location_id IS NULL THEN 'gps' ELSE 'listed' END, label, place_name, building, block, floor, room, entrance, landmark, instructions,
  delivery_location_id, lat, lng, accuracy_m, captured_at, accuracy_acknowledged, is_default, active, created_at, updated_at FROM customer_addresses;
DROP TABLE customer_addresses;
ALTER TABLE customer_addresses_new RENAME TO customer_addresses;
CREATE INDEX idx_caddr_customer ON customer_addresses(customer_id, active);

-- managed list: stable reference from the owner's sheet (e.g. LOC_001) so re-imports update instead of duplicating
ALTER TABLE delivery_locations ADD COLUMN external_ref TEXT;
ALTER TABLE delivery_locations ADD COLUMN updated_at TEXT;
CREATE UNIQUE INDEX uq_delivery_locations_ref ON delivery_locations(external_ref) WHERE external_ref IS NOT NULL;

-- order snapshot additions: how the place was chosen, the list name at the time, and where the map point came from
ALTER TABLE orders ADD COLUMN dest_kind TEXT;
ALTER TABLE orders ADD COLUMN dest_location_name TEXT;
ALTER TABLE orders ADD COLUMN dest_coord_source TEXT;
DROP TRIGGER trg_order_destination_frozen;
-- earlier orders: the type is derived exactly from what they already store (nothing else is rewritten)
UPDATE orders SET dest_kind = CASE WHEN delivery_location_id IS NOT NULL THEN 'listed' WHEN dest_address_id IS NOT NULL THEN 'gps' END WHERE dest_kind IS NULL;
CREATE TRIGGER trg_order_destination_frozen BEFORE UPDATE OF dest_text, dest_lat, dest_lng, dest_maps_link, instructions, dest_address_id, dest_label,
  dest_place_name, dest_building, dest_block, dest_floor, dest_room, dest_entrance, dest_landmark, dest_accuracy_m, dest_captured_at, dest_confirmed_at, delivery_location_id,
  dest_kind, dest_location_name, dest_coord_source, delivery_paise ON orders
  WHEN OLD.status <> 'PAYMENT_PENDING'
BEGIN SELECT RAISE(ABORT, 'order destination is fixed once payment has started'); END;`
  },
  {
    // Distance-based delivery charges (road distance from the restaurant's pickup point to the delivery point).
    //  - restaurants get a pickup point (entered by an admin; nothing is guessed)
    //  - distance_fee_bands: admin-configured ranges [from_km, to_km) with a charge each; the last band may be open-ended
    //  - route_cache: road distances from the routing engine, keyed by the EXACT coordinates of both points and the
    //    provider, so moving either point can never reuse an old distance
    //  - orders keep the distance, the band, how the charge was worked out and which router answered (frozen after payment)
    id: 'p6_001_distance_pricing',
    sql: `
ALTER TABLE restaurants ADD COLUMN pickup_lat REAL CHECK (pickup_lat IS NULL OR pickup_lat BETWEEN -90 AND 90);
ALTER TABLE restaurants ADD COLUMN pickup_lng REAL CHECK (pickup_lng IS NULL OR pickup_lng BETWEEN -180 AND 180);
ALTER TABLE restaurants ADD COLUMN pickup_updated_at TEXT;

CREATE TABLE distance_fee_bands (
  id INTEGER PRIMARY KEY,
  from_km REAL NOT NULL CHECK (from_km >= 0),
  to_km REAL CHECK (to_km IS NULL OR to_km > from_km),
  fee_paise INTEGER NOT NULL CHECK (fee_paise >= 0)
);

CREATE TABLE route_cache (
  cache_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  distance_m REAL NOT NULL CHECK (distance_m >= 0),
  duration_s REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

ALTER TABLE orders ADD COLUMN delivery_pricing TEXT;        -- listed | gps_fixed | distance | distance_fallback
ALTER TABLE orders ADD COLUMN delivery_distance_m REAL;     -- road distance used (NULL for fallback or fixed charges)
ALTER TABLE orders ADD COLUMN delivery_band TEXT;           -- e.g. "2–3 km: ₹20"
ALTER TABLE orders ADD COLUMN delivery_route_source TEXT;   -- osrm | cache | none (+ reason for fallback)
UPDATE orders SET delivery_pricing = CASE dest_kind WHEN 'listed' THEN 'listed' WHEN 'gps' THEN 'gps_fixed' END WHERE delivery_pricing IS NULL AND dest_kind IS NOT NULL;
DROP TRIGGER trg_order_destination_frozen;
CREATE TRIGGER trg_order_destination_frozen BEFORE UPDATE OF dest_text, dest_lat, dest_lng, dest_maps_link, instructions, dest_address_id, dest_label,
  dest_place_name, dest_building, dest_block, dest_floor, dest_room, dest_entrance, dest_landmark, dest_accuracy_m, dest_captured_at, dest_confirmed_at, delivery_location_id,
  dest_kind, dest_location_name, dest_coord_source, delivery_paise, delivery_pricing, delivery_distance_m, delivery_band, delivery_route_source ON orders
  WHEN OLD.status <> 'PAYMENT_PENDING'
BEGIN SELECT RAISE(ABORT, 'order destination is fixed once payment has started'); END;`
  },
  {
    // STAGING ONLY: e-mail login codes for allow-listed testers while WhatsApp OTP is not available. Separate from the
    // WhatsApp/phone login table and from pickup/delivery OTPs. Codes are stored hashed and used once.
    id: 'p7_001_email_otp',
    sql: `
CREATE TABLE email_otp_challenges (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL, otp_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_email_otp ON email_otp_challenges(email, created_at);`
  },
  {
    // Optional diet mark per dish, set by the restaurant (veg / nonveg / egg). NULL = not set, so no mark is shown. Display only.
    id: 'p8_001_food_diet',
    sql: `ALTER TABLE food_items ADD COLUMN diet TEXT CHECK (diet IS NULL OR diet IN ('veg','nonveg','egg'));`
  },
  {
    // Manual UPI refund workflow. The existing status column keeps its meaning (completed only when actually paid).
    id: 'p9_001_refund_workflow',
    sql: `
ALTER TABLE refunds ADD COLUMN stage TEXT NOT NULL DEFAULT 'awaiting_details'
  CHECK (stage IN ('awaiting_details','requested','approved','completed','rejected','failed'));
ALTER TABLE refunds ADD COLUMN upi_id TEXT;
ALTER TABLE refunds ADD COLUMN upi_name TEXT;
ALTER TABLE refunds ADD COLUMN upi_submitted_at TEXT;
ALTER TABLE refunds ADD COLUMN utr TEXT;
ALTER TABLE refunds ADD COLUMN admin_note TEXT;
ALTER TABLE refunds ADD COLUMN reviewed_by INTEGER;
ALTER TABLE refunds ADD COLUMN processed_at TEXT;
UPDATE refunds SET stage = CASE status WHEN 'REFUND_COMPLETED' THEN 'completed' WHEN 'REFUND_FAILED' THEN 'failed' ELSE 'awaiting_details' END;
CREATE UNIQUE INDEX idx_refund_utr ON refunds(utr) WHERE utr IS NOT NULL;
CREATE TABLE refund_events (
  id INTEGER PRIMARY KEY, refund_id INTEGER NOT NULL REFERENCES refunds(id), stage TEXT NOT NULL, actor_user_id INTEGER, note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_refund_events ON refund_events(refund_id, id);`
  },
  {
    // Coupons (discount paid by Pakka Local), rider <-> customer order chat, restaurant opening hours, admin usernames.
    id: 'p9_002_coupons_chat_hours_username',
    sql: `
CREATE TABLE coupons (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL COLLATE NOCASE, description TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent','flat')),
  value INTEGER NOT NULL CHECK (value > 0),                -- percent: basis points (5000 = 50%); flat: paise
  min_order_paise INTEGER NOT NULL DEFAULT 0, max_discount_paise INTEGER, max_uses INTEGER, per_customer_limit INTEGER NOT NULL DEFAULT 1,
  starts_at TEXT, ends_at TEXT, active INTEGER NOT NULL DEFAULT 1, restaurant_id INTEGER REFERENCES restaurants(id),
  created_by INTEGER, deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at TEXT
);
CREATE UNIQUE INDEX idx_coupon_code ON coupons(code) WHERE deleted_at IS NULL;
CREATE TABLE coupon_redemptions (
  id INTEGER PRIMARY KEY, coupon_id INTEGER NOT NULL REFERENCES coupons(id), order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  customer_id INTEGER NOT NULL, discount_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','used','released')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_redeem_coupon ON coupon_redemptions(coupon_id, status);
ALTER TABLE orders ADD COLUMN discount_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN coupon_code TEXT;
CREATE TABLE order_messages (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), sender_id INTEGER NOT NULL,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('customer','rider')), body TEXT NOT NULL, read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_msg_order ON order_messages(order_id, id);
ALTER TABLE restaurants ADD COLUMN opens_at TEXT;
ALTER TABLE restaurants ADD COLUMN closes_at TEXT;
ALTER TABLE users ADD COLUMN username TEXT COLLATE NOCASE;
CREATE UNIQUE INDEX idx_users_username ON users(username) WHERE username IS NOT NULL;`
  },
  {
    // WhatsApp login codes: delivery reports from Meta (sent / delivered / read / failed) and temporary blocks after repeated wrong codes
    id: 'p9_003_whatsapp_otp',
    sql: `
ALTER TABLE otp_challenges ADD COLUMN channel TEXT;
ALTER TABLE otp_challenges ADD COLUMN wa_message_id TEXT;
ALTER TABLE otp_challenges ADD COLUMN delivery TEXT;
ALTER TABLE otp_challenges ADD COLUMN delivery_error TEXT;
ALTER TABLE otp_challenges ADD COLUMN delivery_at TEXT;
CREATE INDEX idx_otp_wamid ON otp_challenges(wa_message_id) WHERE wa_message_id IS NOT NULL;
CREATE TABLE otp_blocks (
  phone TEXT PRIMARY KEY, fails INTEGER NOT NULL DEFAULT 0, window_start TEXT NOT NULL, blocked_until TEXT
);`
  },
  {
    // Restaurant location management (address parts, how/when the location was confirmed) and weekly opening hours.
    // Existing coordinates are kept but marked unconfirmed until the owner or an admin confirms them; nothing is invented.
    // The single opening/closing time added earlier (p9_002) is copied to all seven days so no restaurant loses its hours.
    id: 'p10_001_location_and_hours',
    sql: `
ALTER TABLE restaurants ADD COLUMN addr_building TEXT;
ALTER TABLE restaurants ADD COLUMN addr_area TEXT;
ALTER TABLE restaurants ADD COLUMN addr_city TEXT;
ALTER TABLE restaurants ADD COLUMN addr_state TEXT;
ALTER TABLE restaurants ADD COLUMN addr_pin TEXT;
ALTER TABLE restaurants ADD COLUMN location_source TEXT CHECK (location_source IS NULL OR location_source IN ('gps','map','manual','admin'));
ALTER TABLE restaurants ADD COLUMN location_confirmed_at TEXT;
ALTER TABLE restaurants ADD COLUMN location_confirmed_by INTEGER;
CREATE TABLE restaurant_hours (
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  dow INTEGER NOT NULL CHECK (dow BETWEEN 0 AND 6),              -- 0 = Sunday ... 6 = Saturday (Asia/Kolkata)
  closed INTEGER NOT NULL DEFAULT 0,
  open_min INTEGER CHECK (open_min IS NULL OR open_min BETWEEN 0 AND 1439),
  close_min INTEGER CHECK (close_min IS NULL OR close_min BETWEEN 0 AND 1439),   -- close <= open means it closes after midnight
  PRIMARY KEY (restaurant_id, dow)
);
INSERT INTO restaurant_hours (restaurant_id, dow, closed, open_min, close_min)
  SELECT r.id, d.dow, 0, CAST(substr(r.opens_at,1,2) AS INTEGER)*60 + CAST(substr(r.opens_at,4,2) AS INTEGER),
         CAST(substr(r.closes_at,1,2) AS INTEGER)*60 + CAST(substr(r.closes_at,4,2) AS INTEGER)
  FROM restaurants r, (SELECT 0 AS dow UNION SELECT 1 UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6) d
  WHERE r.opens_at IS NOT NULL AND r.closes_at IS NOT NULL AND r.opens_at <> r.closes_at;
-- before this change only an admin could enter a pickup point (Distance page), so existing points count as confirmed by an admin
UPDATE restaurants SET location_source='admin', location_confirmed_at=COALESCE(pickup_updated_at, datetime('now'))
  WHERE pickup_lat IS NOT NULL AND pickup_lng IS NOT NULL;`
  },
  {
    // Customer support: tickets (shown as PLS-<1000+id>) and their message thread with the Pakka Local team
    id: 'p11_001_support',
    sql: `
CREATE TABLE support_tickets (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES users(id),
  topic TEXT NOT NULL,
  order_code TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_support_customer ON support_tickets(customer_id, updated_at);
CREATE INDEX idx_support_status ON support_tickets(status, updated_at);
CREATE TABLE support_messages (
  id INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id),
  sender_role TEXT NOT NULL CHECK (sender_role IN ('customer','admin')),
  sender_id INTEGER,
  body TEXT NOT NULL,
  read_by_customer INTEGER NOT NULL DEFAULT 0,
  read_by_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_support_msg ON support_messages(ticket_id, id);`
  },
  {
    // One mobile number may have one account of each kind (customer, restaurant login, delivery agent, admin):
    // the number is unique per role instead of across all roles. Rebuilds the users table (SQLite cannot drop a
    // UNIQUE column constraint); every row and id is kept, so all links to users stay as they are.
    id: 'p14_001_phone_per_role',
    noFk: true,
    sql: `
CREATE TABLE users_new (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('customer','restaurant','rider','admin')),
  phone TEXT NOT NULL,
  email TEXT,
  name TEXT NOT NULL,
  password_hash TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  token_version INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  mfa_secret TEXT,
  mfa_enabled INTEGER NOT NULL DEFAULT 0,
  mfa_last_step INTEGER NOT NULL DEFAULT 0,
  username TEXT COLLATE NOCASE,
  UNIQUE (phone, role)
);
INSERT INTO users_new (id, role, phone, email, name, password_hash, active, token_version, failed_logins, locked_until, created_at, mfa_secret, mfa_enabled, mfa_last_step, username)
  SELECT id, role, phone, email, name, password_hash, active, token_version, failed_logins, locked_until, created_at, mfa_secret, mfa_enabled, mfa_last_step, username FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE INDEX idx_users_role ON users(role);
CREATE INDEX idx_users_phone ON users(phone);
CREATE UNIQUE INDEX idx_users_username ON users(username) WHERE username IS NOT NULL;`
  },
  {
    // Admin "Forgot password?": a 6-digit code e-mailed to the admin's address (hashed, 10 minutes, single use, 5 tries)
    id: 'p15_001_admin_reset',
    sql: `
CREATE TABLE admin_reset_codes (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_admin_reset_user ON admin_reset_codes(user_id, id);`
  },
  {
    // Markup per dish (admin-only). NULL = the restaurant's markup applies. Customers and restaurants never see it.
    id: 'p16_001_item_markup',
    sql: `ALTER TABLE food_items ADD COLUMN markup_paise INTEGER CHECK (markup_paise IS NULL OR (markup_paise >= 0 AND markup_paise <= 100000));`
  },
  {
    // Admins must verify their e-mail and mobile number (6-digit codes: e-mail and SMS) before using the admin portal
    id: 'p17_001_admin_verify',
    sql: `
ALTER TABLE users ADD COLUMN email_verified_at TEXT;
ALTER TABLE users ADD COLUMN phone_verified_at TEXT;
CREATE TABLE admin_verify_codes (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('email','phone')),
  target TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_admin_verify ON admin_verify_codes(user_id, kind, id);`
  },
  {
    // Why a rider tapped "Not now" on an offer (shown to admin with accept / turn-down counts), and timed suspensions
    // (e.g. 1 or 2 days) that end on their own.
    id: 'p27_001_offer_reasons',
    sql: `
ALTER TABLE rider_assignments ADD COLUMN reason TEXT;
ALTER TABLE riders ADD COLUMN suspended_until TEXT;`
  },
  {
    // Delivery partners must be inside the service area (e.g. 7 km circle) to receive offers: their last position, kept only
    // as a single point (overwritten each time), never a history.
    id: 'p28_001_rider_area',
    sql: `
ALTER TABLE riders ADD COLUMN area_lat REAL;
ALTER TABLE riders ADD COLUMN area_lng REAL;
ALTER TABLE riders ADD COLUMN area_at TEXT;`
  },
  {
    // Going live: the restaurant that started as test data (now Anupama Family Restaurant) loses the "Staging test data"
    // description, and dishes named "TEST ..." are removed from menus (soft delete: the rows and past orders stay).
    id: 'p29_001_production_menu',
    sql: `
UPDATE restaurants SET description=NULL WHERE description='Staging test data. Safe to delete.';
UPDATE food_items SET deleted=1, available=0 WHERE name GLOB 'TEST *' AND deleted=0;`
  },
  {
    // A dish can be shown without any picture (name, price and veg mark only) instead of a sample photo, e.g. when its
    // photo would look the same as another dish's. Its own uploaded photo, if any, still shows.
    id: 'p34_001_dish_no_photo',
    sql: `ALTER TABLE food_items ADD COLUMN no_photo INTEGER NOT NULL DEFAULT 0 CHECK (no_photo IN (0,1));`
  },
  {
    // "Notify me when Pakka Local launches" sign-ups from the coming-soon page (one row per phone number or e-mail)
    id: 'p35_001_launch_signups',
    sql: `CREATE TABLE launch_signups (id INTEGER PRIMARY KEY, contact TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('phone','email')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));`
  },
  {
    // New-order alerts in a browser (no Restaurant app): the phone notification repeats every minute while the order
    // still waits, so a missed first alert (phone in a pocket, screen locked) rings again. This counts the repeats.
    id: 'p42_001_push_repeat',
    sql: `ALTER TABLE push_deliveries ADD COLUMN repeats INTEGER NOT NULL DEFAULT 0;`
  },
  {
    // A coupon can be limited to chosen customers: a JSON list of mobile numbers (+91...). NULL = every customer.
    // Numbers, not account ids, so a coupon can be given to someone who has not signed up yet.
    id: 'p44_001_coupon_customers',
    sql: `ALTER TABLE coupons ADD COLUMN only_phones TEXT;`
  },
  {
    // A hidden coupon is not listed in the customer app; it works only for someone who was given the code and types it.
    id: 'p45_001_coupon_hidden',
    sql: `ALTER TABLE coupons ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;`
  },
  {
    // Rider position is now kept while the rider is online (on duty), not only during a delivery. It is still deleted when
    // the rider has no active delivery AND is offline, whichever happens last.
    id: 'p46_001_location_while_online',
    sql: `DROP TRIGGER IF EXISTS trg_rider_location_cleanup;
CREATE TRIGGER trg_rider_location_cleanup AFTER UPDATE OF status, rider_id ON orders
BEGIN
  DELETE FROM rider_locations
   WHERE rider_id IN (OLD.rider_id, NEW.rider_id)
     AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.rider_id = rider_locations.rider_id AND o.status IN ('ACCEPTED','PREPARING','READY','PICKED_UP'))
     AND NOT EXISTS (SELECT 1 FROM riders r WHERE r.user_id = rider_locations.rider_id AND r.is_online = 1);
  UPDATE rider_locations SET order_id = NULL
   WHERE rider_id IN (OLD.rider_id, NEW.rider_id)
     AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.rider_id = rider_locations.rider_id AND o.status IN ('ACCEPTED','PREPARING','READY','PICKED_UP'));
END;
CREATE TRIGGER trg_rider_location_offline AFTER UPDATE OF is_online ON riders WHEN NEW.is_online = 0
BEGIN
  DELETE FROM rider_locations
   WHERE rider_id = NEW.user_id
     AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.rider_id = NEW.user_id AND o.status IN ('ACCEPTED','PREPARING','READY','PICKED_UP'));
END;`
  },
  {
    // "Get help" on an order: a customer may add one photo to a problem report (kept private: admins and that customer only)
    id: 'p47_001_support_photo',
    sql: `ALTER TABLE support_messages ADD COLUMN image_path TEXT;`
  },
  {
    // Riders who signed up without a name have it only on their application (legal_name), so screens that show the
    // account name saw a blank ("rider" in the admin timeline, an empty name for restaurants and customers).
    // Fill a blank account name from the full name, now and whenever the application name is saved. Never overwrites a name.
    id: 'p48_001_rider_account_name',
    sql: `UPDATE users SET name = (SELECT TRIM(r.legal_name) FROM riders r WHERE r.user_id = users.id)
  WHERE role = 'rider' AND TRIM(COALESCE(name, '')) = ''
    AND TRIM(COALESCE((SELECT r.legal_name FROM riders r WHERE r.user_id = users.id), '')) <> '';
CREATE TRIGGER IF NOT EXISTS trg_rider_name_fill_ins AFTER INSERT ON riders
  WHEN TRIM(COALESCE(NEW.legal_name, '')) <> ''
BEGIN
  UPDATE users SET name = TRIM(NEW.legal_name) WHERE id = NEW.user_id AND TRIM(COALESCE(name, '')) = '';
END;
CREATE TRIGGER IF NOT EXISTS trg_rider_name_fill_upd AFTER UPDATE OF legal_name ON riders
  WHEN TRIM(COALESCE(NEW.legal_name, '')) <> ''
BEGIN
  UPDATE users SET name = TRIM(NEW.legal_name) WHERE id = NEW.user_id AND TRIM(COALESCE(name, '')) = '';
END;`
  },
  {
    // A customer who deletes their account (Google Play rule): their past orders keep the amounts and the public delivery place,
    // but the room, landmark, instructions and exact location are wiped. The destination stays frozen for every other change.
    id: 'p50_001_order_dest_account_deletion',
    sql: `DROP TRIGGER IF EXISTS trg_order_destination_frozen;
CREATE TRIGGER trg_order_destination_frozen BEFORE UPDATE OF dest_text, dest_lat, dest_lng, dest_maps_link, instructions, dest_address_id, dest_label,
  dest_place_name, dest_building, dest_block, dest_floor, dest_room, dest_entrance, dest_landmark, dest_accuracy_m, dest_captured_at, dest_confirmed_at, delivery_location_id,
  dest_kind, dest_location_name, dest_coord_source, delivery_paise, delivery_pricing, delivery_distance_m, delivery_band, delivery_route_source ON orders
  WHEN OLD.status <> 'PAYMENT_PENDING'
   AND NOT (NEW.customer_name = 'Deleted customer' AND NEW.customer_phone IS NULL
            AND NEW.delivery_paise = OLD.delivery_paise AND NEW.delivery_location_id IS OLD.delivery_location_id AND NEW.dest_location_name IS OLD.dest_location_name)
BEGIN SELECT RAISE(ABORT, 'order destination is fixed once payment has started'); END;`
  },
  {
    // When a phone actually received a notification (reported by the service worker), to measure alert delays.
    id: 'p51_001_notification_seen_at',
    sql: `ALTER TABLE notifications ADD COLUMN seen_at TEXT;`
  },
  {
    // "Admin as delivery partner" (owner, 10 Dec 2026): an admin who also delivers. While it is on, the delivery fee of the
    // orders they take stays with Pakka Local (no rider earning, nothing to pay out). Saved on each order when it is taken.
    id: 'p53_001_rider_admin_mode',
    sql: `ALTER TABLE riders ADD COLUMN admin_mode INTEGER NOT NULL DEFAULT 0;
ALTER TABLE riders ADD COLUMN admin_mode_at TEXT;
ALTER TABLE orders ADD COLUMN rider_admin INTEGER NOT NULL DEFAULT 0;`
  },
  {
    // when each device actually received a push (reported by its service worker), to find the phone that holds alerts back
    id: 'p55_001_delivery_seen_at',
    sql: `ALTER TABLE push_deliveries ADD COLUMN seen_at TEXT;`
  },
  {
    // A coupon can be limited to several chosen restaurants (JSON list of restaurant ids; NULL = the older single
    // restaurant_id, or all restaurants). Each order keeps a copy of the coupon it used (which coupon, its name, its rule,
    // where it applies, who pays), so the order still shows it after the coupon is edited or deleted.
    id: 'p56_001_coupon_restaurants_order_snapshot',
    sql: `ALTER TABLE coupons ADD COLUMN only_restaurants TEXT;
ALTER TABLE orders ADD COLUMN coupon_id INTEGER;
ALTER TABLE orders ADD COLUMN coupon_name TEXT;
ALTER TABLE orders ADD COLUMN coupon_rule TEXT;
ALTER TABLE orders ADD COLUMN coupon_scope TEXT;
UPDATE orders SET coupon_id=(SELECT cr.coupon_id FROM coupon_redemptions cr WHERE cr.order_id=orders.id) WHERE coupon_code IS NOT NULL;
UPDATE orders SET coupon_name=(SELECT c.description FROM coupons c WHERE c.id=orders.coupon_id) WHERE coupon_id IS NOT NULL;
UPDATE orders SET coupon_scope=COALESCE((SELECT r.name FROM coupons c JOIN restaurants r ON r.id=c.restaurant_id WHERE c.id=orders.coupon_id), 'All restaurants') WHERE coupon_id IS NOT NULL;
UPDATE orders SET coupon_rule=(SELECT CASE c.discount_type WHEN 'percent' THEN (c.value/100.0) || '% off' ELSE '₹' || (c.value/100) || ' off' END
  || CASE WHEN c.max_discount_paise IS NOT NULL THEN ' · max ₹' || (c.max_discount_paise/100) ELSE '' END
  || CASE WHEN c.min_order_paise > 0 THEN ' · min bill ₹' || (c.min_order_paise/100) ELSE '' END FROM coupons c WHERE c.id=orders.coupon_id) WHERE coupon_id IS NOT NULL;
UPDATE orders SET coupon_name='Anupama 3rd-order offer', coupon_rule='Chicken Biryani Single for ₹39 on the 3rd Anupama order', coupon_scope='Anupama Family Restaurant' WHERE coupon_code='ANUPAMA39';`
  },
  {
    // A refund can be settled with a coupon instead of money: the coupon given is kept on the refund (the payment kept is booked as platform revenue).
    id: 'p57_001_refund_coupon',
    sql: `ALTER TABLE refunds ADD COLUMN coupon_id INTEGER REFERENCES coupons(id);`
  },
  {
    // Order feedback: delivery stars for the partner (admins only), quick tags, and "handled" by an admin.
    id: 'p58_001_order_feedback',
    sql: `
ALTER TABLE order_ratings ADD COLUMN rider_stars INTEGER CHECK (rider_stars IS NULL OR rider_stars BETWEEN 1 AND 5);
ALTER TABLE order_ratings ADD COLUMN food_tags TEXT;
ALTER TABLE order_ratings ADD COLUMN rider_tags TEXT;
ALTER TABLE order_ratings ADD COLUMN handled_at TEXT;
ALTER TABLE order_ratings ADD COLUMN handled_by INTEGER REFERENCES users(id);
ALTER TABLE order_ratings ADD COLUMN handled_note TEXT;
CREATE INDEX idx_ratings_created ON order_ratings(created_at);`
  },
  {
    // Pickup pay: the delivery partner is also paid for the distance from where they are to the restaurant. It is part of
    // orders.rider_payout_paise; these columns say how much of it is pickup pay. Only the distance is kept, not the position.
    id: 'p62_001_rider_pickup_pay',
    sql: `
ALTER TABLE orders ADD COLUMN rider_pickup_m REAL;
ALTER TABLE orders ADD COLUMN rider_pickup_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rider_assignments ADD COLUMN pickup_m REAL;
ALTER TABLE rider_assignments ADD COLUMN pickup_shown_at TEXT;`
  },
  {
    // Admin reports: what customers search for (words and counts per day, never who), how long each delivery partner is online
    // per hour (India time, no position), and coupons that work only for delivery to chosen places (JSON list of place ids).
    id: 'p64_001_growth_reports',
    sql: `
CREATE TABLE search_log (day TEXT NOT NULL, q TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, misses INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, q)) WITHOUT ROWID;
CREATE TABLE rider_online_log (rider_id INTEGER NOT NULL, hour TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (rider_id, hour)) WITHOUT ROWID;
ALTER TABLE coupons ADD COLUMN only_places TEXT;`
  },
  {
    // Help assistant questions for the admin "Chatbot report": the text (phone numbers and e-mails masked), how it was
    // answered and whether the customer tapped Solved / Not solved. user_id only so a customer can mark their own answer;
    // the report never shows who asked. Kept 90 days.
    id: 'p68_001_assistant_log',
    sql: `
CREATE TABLE assistant_log (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), q TEXT NOT NULL, kind TEXT NOT NULL,
  solved INTEGER CHECK (solved IS NULL OR solved IN (0,1)), created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE INDEX idx_assistant_log_created ON assistant_log(created_at);`
  },
  {
    // One-click section switch (owner, 17 Dec): "All biryanis off" marks the dishes it switched off, so "back on" brings back
    // only those and never a dish the restaurant had already marked sold out by hand. Switching a dish by hand clears the mark.
    id: 'p72_001_group_switch',
    sql: `ALTER TABLE food_items ADD COLUMN bulk_off INTEGER NOT NULL DEFAULT 0 CHECK (bulk_off IN (0,1));`
  },
  {
    // A place from the list counts only when the customer's phone is near it (admin setting place_check_m, 100 m by default).
    // The order keeps how far the phone was from the place when it was placed, and how accurate that reading was, for admin.
    id: 'p73_001_place_check',
    sql: `ALTER TABLE orders ADD COLUMN dest_here_m REAL;
ALTER TABLE orders ADD COLUMN dest_here_acc_m REAL;`
  },
  {
    // Admin "Mark as delivered" (owner, 22 Dec): an order delivered offline may already have been cancelled with a refund
    // started. Marking it delivered closes that refund (kept, never deleted): closed_at is set, and money pages and the
    // customer no longer count or show it as a refund.
    id: 'p79_001_refund_closed',
    sql: `ALTER TABLE refunds ADD COLUMN closed_at TEXT;`
  },
  {
    // Payout proof (owner, 23 Dec): up to 15 files per payout instead of one. Images are made small in the admin's browser
    // before upload; sha1 lets the same file be stored only once. The one proof each paid payout already had is copied in
    // (cashout_proofs.proof_path stays as the first file, nothing removed).
    id: 'p82_001_cashout_proof_files',
    sql: `CREATE TABLE cashout_proof_files (id INTEGER PRIMARY KEY, cashout_id INTEGER NOT NULL REFERENCES cashout_requests(id),
  path TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('image','pdf')), bytes INTEGER NOT NULL DEFAULT 0, sha1 TEXT,
  uploaded_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE INDEX idx_cashout_proof_files ON cashout_proof_files(cashout_id, id);
INSERT INTO cashout_proof_files (cashout_id, path, kind, uploaded_by, created_at)
  SELECT cashout_id, proof_path, CASE WHEN proof_path LIKE '%.pdf' THEN 'pdf' ELSE 'image' END, uploaded_by, paid_at FROM cashout_proofs;`
  },
  {
    // Gender (owner, 29 Dec): chosen by the customer, optional (NULL = not chosen), used only to show a boy or a girl in the
    // order pictures. Never guessed from the name; not shown to restaurants or delivery partners.
    id: 'p85_001_customer_gender',
    sql: `ALTER TABLE customers ADD COLUMN gender TEXT CHECK (gender IN ('male','female'));`
  }
];
