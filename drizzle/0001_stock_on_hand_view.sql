-- Custom SQL migration file, put your code below! --
CREATE VIEW stock_on_hand AS
SELECT p.id AS product_id,
       p.sku,
       p.name,
       p.reorder_point,
       COALESCE(SUM(m.qty_change), 0)::bigint AS qty_on_hand
FROM products p
LEFT JOIN stock_movements m ON m.product_id = p.id
GROUP BY p.id;