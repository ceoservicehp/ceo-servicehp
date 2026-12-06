DO $$
DECLARE
    constraint_name text;
BEGIN
    FOR constraint_name IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        WHERE rel.oid = 'public.service_order_collaboration_overrides'::regclass
          AND con.contype = 'c'
          AND pg_get_constraintdef(con.oid) ILIKE '%teknisi%'
    LOOP
        EXECUTE format(
            'ALTER TABLE public.service_order_collaboration_overrides DROP CONSTRAINT %I',
            constraint_name
        );
    END LOOP;
END $$;

ALTER TABLE public.service_orders
    ADD COLUMN IF NOT EXISTS sumber_pelanggan text NOT NULL DEFAULT 'CEO'
        CHECK (upper(trim(sumber_pelanggan)) IN ('UJANG', 'CEO'));

ALTER TABLE public.service_order_collaboration_overrides
    ADD CONSTRAINT service_order_collaboration_overrides_teknisi_check
    CHECK (upper(trim(teknisi)) IN ('CEO', 'UJANG'));
