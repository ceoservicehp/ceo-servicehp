ALTER TABLE public.service_receipts
    ADD COLUMN IF NOT EXISTS company_name text NOT NULL DEFAULT 'CEO PART & SERVICE',
    ADD COLUMN IF NOT EXISTS company_address text NOT NULL DEFAULT 'ITC Roxy Mas Lt.1 No.123 B, Jl. KH. Hasyim Ashari No.125, RW.8, Cideng, Kecamatan Gambir, Jakarta Pusat 10150',
    ADD COLUMN IF NOT EXISTS company_phone text NOT NULL DEFAULT '0813-889-2098',
    ADD COLUMN IF NOT EXISTS company_email text NOT NULL DEFAULT 'ceoservicehp@gmail.com',
    ADD COLUMN IF NOT EXISTS verification_token uuid NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS service_receipts_verification_token_key
    ON public.service_receipts (verification_token);

CREATE OR REPLACE FUNCTION public.verify_service_receipt(p_token uuid)
RETURNS TABLE(receipt_number text, receipt_date date, amount bigint)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT
        'KWITANSI/CEO/' || EXTRACT(YEAR FROM receipt.receipt_date)::integer::text || '/' || LPAD(receipt.id::text, 6, '0'),
        receipt.receipt_date,
        receipt.amount
    FROM public.service_receipts AS receipt
    WHERE receipt.verification_token = p_token
    LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.verify_service_receipt(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_service_receipt(uuid) TO anon, authenticated;
