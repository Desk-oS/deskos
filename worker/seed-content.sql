-- Three honest launch drafts, one per desk. Status 'draft': nothing posts them automatically.
-- Idempotent (INSERT OR IGNORE); the owner edits, posts and marks them in the console Posting tab.
INSERT OR IGNORE INTO content (item_id, desk, channels, headline, body, cta_url, status, created_at) VALUES
('launch-tender', 'tender_esg', 'linkedin,bsky,facebook', 'Open public tenders from 13 sources, every morning, free',
 'If your firm bids for donor-funded or public engineering, environmental or social work, the DeskOS tender desk reads 13 public tender sources once a day (the World Bank, UN agencies, the EBRD, the EU''s TED and national portals) and puts the open notices for your region on one page, each linked to the original (contract awards left out). It also has ten calculators: bill of quantities stress test, QCBS score simulation, liquidated damages and more, in the browser and as an Excel workbook. If you add your own free Gemini, Groq or OpenRouter key, it scores notices against what your firm does. DeskOS has no AI of its own. Free, no card.',
 'https://deskos.deskos.workers.dev/start?desk=tender_esg', 'draft', '2026-10-29T00:00:00Z'),
('launch-customs', 'customs_ip', 'linkedin,bsky,facebook', 'Ten calculators for clearing agents and forwarders, free',
 'Landed duty and VAT, demurrage and detention exposure, opposition deadline countdowns: the DeskOS customs, freight and IP desk puts ten working calculators in your browser and in an Excel workbook, with the formula shown next to every result. There is no automatic customs feed yet. You log the notices and gazette items you come across, and your own AI key can score them against your services. Free, no card.',
 'https://deskos.deskos.workers.dev/start?desk=customs_ip', 'draft', '2026-10-29T00:00:00Z'),
('launch-dmc', 'dmc_b2b', 'linkedin,bsky,facebook,instagram', 'Margin, charter and park-fee maths for safari operators, free',
 'For DMCs, safari outfitters and inbound operators: margin after operator commission, charter seat cost and payload, park fee and levy totals, and seven more calculators, in the browser and in Excel. There is no automatic trade feed yet. You log partner enquiries and leads yourself, and your own AI key can score them against your products. Free, no card.',
 'https://deskos.deskos.workers.dev/start?desk=dmc_b2b', 'draft', '2026-10-29T00:00:00Z');
