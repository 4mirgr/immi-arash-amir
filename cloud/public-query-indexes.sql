-- Optional OPPORTUNITY_DB read optimizations. Existing versions also work
-- without these indexes. They contain public page relationships only.
CREATE INDEX IF NOT EXISTS public_page_queue_parent ON public_page_queue(
 CASE WHEN json_valid(data) THEN json_extract(data,'$.parentPageId') END
) WHERE CASE WHEN json_valid(data) THEN json_extract(data,'$.parentPageId') END IS NOT NULL;
CREATE INDEX IF NOT EXISTS public_page_enrichment_parent ON public_page_enrichment(
 CASE WHEN json_valid(data) THEN json_extract(data,'$.parentPageId') END
) WHERE CASE WHEN json_valid(data) THEN json_extract(data,'$.parentPageId') END IS NOT NULL;
CREATE INDEX IF NOT EXISTS public_page_older_extraction ON public_page_enrichment(page_id)
 WHERE coalesce(json_extract(data,'$.extractorVersion'),0)<3;
