CREATE TABLE IF NOT EXISTS public.service_order_collaboration_overrides (
    service_order_id bigint PRIMARY KEY
        REFERENCES public.service_orders(id) ON DELETE CASCADE,
    teknisi text NOT NULL CHECK (upper(trim(teknisi)) IN ('CEO', 'UJANG')),
    sumber_pelanggan text NOT NULL CHECK (upper(trim(sumber_pelanggan)) IN ('UJANG', 'CEO')),
    partner_name_snapshot text NOT NULL CHECK (length(trim(partner_name_snapshot)) > 0),
    persen_ujang numeric(5, 2) NOT NULL CHECK (persen_ujang >= 0 AND persen_ujang <= 100),
    persen_ceo numeric(5, 2) NOT NULL CHECK (persen_ceo >= 0 AND persen_ceo <= 100),
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT service_order_collaboration_overrides_percentages_sum_to_100
        CHECK (persen_ujang + persen_ceo = 100)
);

ALTER TABLE public.service_order_collaboration_overrides ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE
    ON public.service_order_collaboration_overrides
    TO authenticated;

DROP POLICY IF EXISTS service_order_collaboration_overrides_read_active
    ON public.service_order_collaboration_overrides;
CREATE POLICY service_order_collaboration_overrides_read_active
    ON public.service_order_collaboration_overrides
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.admin_users
            WHERE admin_users.user_id = auth.uid()
              AND admin_users.is_active = true
        )
    );

DROP POLICY IF EXISTS service_order_collaboration_overrides_insert_staff
    ON public.service_order_collaboration_overrides;
CREATE POLICY service_order_collaboration_overrides_insert_staff
    ON public.service_order_collaboration_overrides
    FOR INSERT
    TO authenticated
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM public.admin_users
            WHERE admin_users.user_id = auth.uid()
              AND admin_users.is_active = true
              AND admin_users.role IN ('staff', 'admin', 'superadmin')
        )
    );

DROP POLICY IF EXISTS service_order_collaboration_overrides_update_staff
    ON public.service_order_collaboration_overrides;
CREATE POLICY service_order_collaboration_overrides_update_staff
    ON public.service_order_collaboration_overrides
    FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.admin_users
            WHERE admin_users.user_id = auth.uid()
              AND admin_users.is_active = true
              AND admin_users.role IN ('staff', 'admin', 'superadmin')
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM public.admin_users
            WHERE admin_users.user_id = auth.uid()
              AND admin_users.is_active = true
              AND admin_users.role IN ('staff', 'admin', 'superadmin')
        )
    );

DROP POLICY IF EXISTS service_order_collaboration_overrides_delete_staff
    ON public.service_order_collaboration_overrides;
CREATE POLICY service_order_collaboration_overrides_delete_staff
    ON public.service_order_collaboration_overrides
    FOR DELETE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.admin_users
            WHERE admin_users.user_id = auth.uid()
              AND admin_users.is_active = true
              AND admin_users.role IN ('staff', 'admin', 'superadmin')
        )
    );
