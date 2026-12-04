-- Deposits on quotes are a feature the owner turns on. Off by default.
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS deposits_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.tenants ADD COLUMN IF NOT EXISTS deposit_default_percent INT NOT NULL DEFAULT 20
  CHECK (deposit_default_percent BETWEEN 0 AND 100);
