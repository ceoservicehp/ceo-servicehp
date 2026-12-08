ALTER TABLE public.service_orders
    ADD COLUMN IF NOT EXISTS include_ppn boolean NOT NULL DEFAULT false;
