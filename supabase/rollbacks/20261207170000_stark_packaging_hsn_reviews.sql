begin;

-- Do not remove the order-code guard while immutable packages contain codes.
do $$
begin
  if exists(select 1 from public.stark_quote_issuances where source_snapshot ? 'itemCodes')
    or exists(select 1 from public.stark_packaging_hsn_reviews)
  then raise exception 'Keep the HSN lifecycle guard once verified codes or publications exist.'; end if;
end;
$$;
drop trigger if exists stark_order_line_apply_printed_item_codes on public.order_lines;
drop function if exists public.stark_order_line_apply_printed_item_codes();
drop function if exists public.app_s52_stark_quote_issue_pdf_with_item_codes(uuid,uuid,uuid,uuid,uuid,text,text,text,bytea,jsonb);
drop table if exists public.stark_packaging_hsn_reviews;

commit;
