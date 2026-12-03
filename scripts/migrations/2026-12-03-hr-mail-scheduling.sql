BEGIN;
ALTER TABLE hr_staff_messages
  ADD COLUMN IF NOT EXISTS scheduled_at timestamptz,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS selected_employees jsonb,
  ADD COLUMN IF NOT EXISTS skipped jsonb NOT NULL DEFAULT '[]';
ALTER TABLE hr_staff_messages DROP CONSTRAINT IF EXISTS hr_staff_messages_state_check;
ALTER TABLE hr_staff_messages ADD CONSTRAINT hr_staff_messages_state_check CHECK
  (state IN ('Scheduled','Cancelled','Skipped','Pending','Accepted','Rejected','Unconfirmed'));
CREATE INDEX IF NOT EXISTS hr_staff_messages_due ON hr_staff_messages(scheduled_at) WHERE state='Scheduled';
CREATE TABLE IF NOT EXISTS hr_mail_activity (
  provider_id text PRIMARY KEY,
  recipient text NOT NULL,
  subject text NOT NULL,
  status text NOT NULL,
  last_event timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS hr_mail_activity_recent ON hr_mail_activity(last_event DESC,provider_id);
COMMIT;
