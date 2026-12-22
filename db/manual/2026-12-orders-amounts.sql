-- ACDRI ERPOne, Orders & Billing (Pratham's list, item 7): the amounts on the Orders & Billing board (ticket values, purchase orders,
-- invoices, payments, what is outstanding) get their own right, "orders.amounts", so they can be kept from Store while Store keeps seeing
-- the sale prices it has (Issues #67 and #68).
--
-- It ONLY ADDS rows to role_permissions. Nothing is removed from any role. Every role that holds "money.sale_prices" today gets
-- "orders.amounts", except Store: the app's role named Store and the authority Level 8 role. A role an admin made by hand that holds
-- the sale prices gets it too, so what people see on the Orders board stays the same for everyone except Store. Safe to run twice.
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT rp."role_id", 'orders.amounts'
  FROM "role_permissions" rp
  JOIN "roles" r ON r."id" = rp."role_id"
 WHERE rp."permission" = 'money.sale_prices'
   AND r."name" <> 'Store'
   AND coalesce(r."authority_level", 0) <> 8
ON CONFLICT DO NOTHING;

COMMIT;
