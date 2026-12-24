GRANT UPDATE, DELETE ON public.service_receipts TO authenticated;

DROP POLICY IF EXISTS service_receipts_update_admin
    ON public.service_receipts;
CREATE POLICY service_receipts_update_admin
    ON public.service_receipts
    FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.admin_users
            WHERE admin_users.user_id = auth.uid()
              AND admin_users.is_active = true
              AND admin_users.role IN ('admin', 'superadmin')
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM public.admin_users
            WHERE admin_users.user_id = auth.uid()
              AND admin_users.is_active = true
              AND admin_users.role IN ('admin', 'superadmin')
        )
    );

DROP POLICY IF EXISTS service_receipts_delete_admin
    ON public.service_receipts;
CREATE POLICY service_receipts_delete_admin
    ON public.service_receipts
    FOR DELETE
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
