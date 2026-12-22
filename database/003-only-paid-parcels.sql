-- Only the parcel of a paid order can be collected. The shop already checks this. Now the database refuses
-- it too. Every collected parcel that already exists is kept, because each of them belongs to a paid order.

-- backend/delivery

ALTER TABLE collected_parcels DROP CONSTRAINT collected_parcels_order_id_fkey;
ALTER TABLE collected_parcels ADD FOREIGN KEY (order_id) REFERENCES payments (order_id);
