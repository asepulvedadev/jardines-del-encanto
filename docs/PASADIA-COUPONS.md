# Pasadía registrations and coupons

- The landing links to `/pasadia`. The guest submits one name and Colombian
  contact phone per group, a count for each transport option, and consent
  specific to the event. The server computes the amount in COP and rejects
  client-supplied totals or payment states.
- A public or staff-created registration produces the same coupon. The coupon
  link uses a random code in a URL fragment; public lookup returns only the
  number of attendees per option, the total, and the recorded payment status.
  Keep the link private. The code is not a payment method or a receipt.
- In **CRM → Pasadía Acacías**, admins see all registrations, including web
  self-service. Contract advisors see and update only registrations they
  created. The team records confirmed full payment or corrects an error by
  returning the coupon to pending. Each transition keeps the actor, revision
  and time in the payment event table. A conflict requires refreshing before
  another change. Payment is not collected or reconciled by this feature.
- A registration created before migration 092 starts pending because the old
  printable ticket did not prove payment. Its staff ownership is preserved.
  The new public form closes at the event cutoff; saved coupons remain
  consultable. The registry doesn't create sales, lot payments or CRM leads.

Verify the role/CSRF boundaries, public lookup and payment transitions via
`apps/api/tests/test_pasadia.py` with isolated CRM PostgreSQL. Production
activation requires the normal CI, migration and deployment.
