BEGIN;
CREATE TABLE IF NOT EXISTS hr_personnel_records (
  id uuid PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES hr_employees(id),
  kind text NOT NULL CHECK (kind IN ('Accommodation','Write-up')),
  title text NOT NULL,
  details text NOT NULL,
  plan text NOT NULL,
  occurred_on date NOT NULL,
  follow_up date,
  status text NOT NULL CHECK (status IN ('Open','Closed')),
  updates jsonb NOT NULL DEFAULT '[]',
  author text NOT NULL,
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS hr_personnel_employee_idx ON hr_personnel_records(employee_id, occurred_on DESC);
CREATE TABLE IF NOT EXISTS hr_staff_messages (
  id uuid PRIMARY KEY,
  author_id integer NOT NULL REFERENCES vcard_admin_users(id),
  subject text NOT NULL,
  body text NOT NULL,
  audience jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('Pending','Accepted','Rejected','Unconfirmed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
