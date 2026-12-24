CREATE OR REPLACE FUNCTION public.verify_service_receipt(p_token uuid)
RETURNS TABLE(receipt_number text, receipt_date date, amount bigint)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT
        LPAD(receipt.id::text, 3, '0')
            || '/CEO/'
            || CASE EXTRACT(MONTH FROM receipt.receipt_date)::integer
                WHEN 1 THEN 'I'
                WHEN 2 THEN 'II'
                WHEN 3 THEN 'III'
                WHEN 4 THEN 'IV'
                WHEN 5 THEN 'V'
                WHEN 6 THEN 'VI'
                WHEN 7 THEN 'VII'
                WHEN 8 THEN 'VIII'
                WHEN 9 THEN 'IX'
                WHEN 10 THEN 'X'
                WHEN 11 THEN 'XI'
                WHEN 12 THEN 'XII'
              END
            || '/'
            || EXTRACT(YEAR FROM receipt.receipt_date)::integer::text,
        receipt.receipt_date,
        receipt.amount
    FROM public.service_receipts AS receipt
    WHERE receipt.verification_token = p_token
    LIMIT 1;
$$;
