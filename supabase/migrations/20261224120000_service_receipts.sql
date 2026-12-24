CREATE TABLE IF NOT EXISTS public.service_receipts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    recipient_name text NOT NULL,
    service_description text NOT NULL,
    issuer_name text NOT NULL,
    amount bigint NOT NULL CHECK (amount > 0),
    amount_words text NOT NULL,
    bank_name text NOT NULL,
    bank_account text NOT NULL,
    bank_holder text NOT NULL,
    receipt_date date NOT NULL DEFAULT CURRENT_DATE,
    order_snapshots jsonb NOT NULL CHECK (jsonb_typeof(order_snapshots) = 'array'),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.service_receipts ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON public.service_receipts TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.service_receipts_id_seq TO authenticated;

DROP POLICY IF EXISTS service_receipts_select_admin
    ON public.service_receipts;
CREATE POLICY service_receipts_select_admin
    ON public.service_receipts
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.admin_users
            WHERE admin_users.user_id = auth.uid()
              AND admin_users.is_active = true
              AND admin_users.role IN ('admin', 'superadmin')
        )
    );

DROP POLICY IF EXISTS service_receipts_insert_admin
    ON public.service_receipts;
CREATE POLICY service_receipts_insert_admin
    ON public.service_receipts
    FOR INSERT
    TO authenticated
    WITH CHECK (
        created_by = auth.uid()
        AND EXISTS (
            SELECT 1
            FROM public.admin_users
            WHERE admin_users.user_id = auth.uid()
              AND admin_users.is_active = true
              AND admin_users.role IN ('admin', 'superadmin')
        )
    );
