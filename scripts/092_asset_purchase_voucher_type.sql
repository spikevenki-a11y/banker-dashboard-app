-- Voucher type (CASH / TRANSFER) and, for a Transfer, the open GL batch chosen for a
-- fixed-asset purchase. Entered on the New Purchase form and used as the defaults when
-- the purchase is confirmed (posted). The posted voucher type is also on the purchase's
-- gl_batches row (batch_id). Safe to re-run.
ALTER TABLE asset_purchase_details
  ADD COLUMN IF NOT EXISTS voucher_type VARCHAR(20) DEFAULT 'CASH';

ALTER TABLE asset_purchase_details
  ADD COLUMN IF NOT EXISTS selected_batch INT DEFAULT 0;
