"""Immutable customer ownership and bounded reads; canonical sales remain authoritative."""

from fastapi import HTTPException
from pydantic import ValidationError

from ..sales import services as sales
from ..sales.contracts import ContractInput, calculate_plan, lot_catalog, resolve_lot


def require_owner(db, contact_id, actor):
    row = db.execute(
        "SELECT o.contact_id,o.created_at AS owned_since,u.username AS created_by "
        "FROM crm.contract_customer_owners o JOIN crm.users u ON u.id=o.owner_id "
        "WHERE o.contact_id=%s AND (%s OR o.owner_id=%s)",
        (contact_id, actor["role"] == "admin", actor["id"]),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "customer_not_found")
    return row


def require_sale_owner(db, sale_id, actor):
    row = db.execute(
        "SELECT s.contact_id FROM crm.sales s JOIN crm.contract_customer_owners o "
        "ON o.contact_id=s.contact_id WHERE s.id=%s AND (%s OR o.owner_id=%s)",
        (sale_id, actor["role"] == "admin", actor["id"]),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "sale_not_found")
    return row


def cancellation(db, kind, target):
    # Call sites supply a fixed kind, never user-controlled SQL identifiers.
    table, column = {
        "customer": ("contract_customer_cancellations", "contact_id"),
        "sale": ("contract_sale_cancellations", "sale_id"),
    }[kind]
    return db.execute(
        f"SELECT c.reason,c.created_at,u.username AS actor_username FROM crm.{table} c "
        f"JOIN crm.users u ON u.id=c.actor_id WHERE c.{column}=%s",
        (target,),
    ).fetchone()


def terms_editable(sale):
    return not (
        sale["terms_pending"]
        or sale["opening_paid"]
        or sale["payments"]
        or any(d["signed_on"] is not None for d in sale["documents"])
    )


def plan_matches_sale(sale, plan):
    """The canonical ledger, not an older PDF snapshot, owns current financial terms."""
    return (
        not sale["terms_pending"]
        and sale["agreed_price"] == plan["agreed_price"]
        and sale["initial_amount"] == plan["initial_amount"]
        and str(sale["initial_due_date"]) == plan["initial_due_date"]
        and [
            {"due_date": str(row["due_date"]), "amount": row["amount"]}
            for row in sale["installments"]
        ]
        == plan["installments"]
    )


def reviewed_contract_input(reviewed):
    if not reviewed or not reviewed.get("contract_input"):
        return None
    try:
        return ContractInput.model_validate(reviewed["contract_input"])
    except ValidationError:
        return None


def reviewed_matches_sale(sale, reviewed):
    data = reviewed_contract_input(reviewed)
    if data is None:
        return False
    try:
        lot = resolve_lot(data)
    except HTTPException:
        return False
    return bool(
        lot
        and (lot["block"], lot["lot"]) == (sale["block"], sale["lot"])
        and plan_matches_sale(sale, calculate_plan(data))
    )


def known_reservation_amount(sale, reviewed):
    # An admin's ledger edit cannot set a new reservation. Preserve the separately
    # reviewed amount only when explicitly recorded and still valid for this initial.
    data = reviewed_contract_input(reviewed)
    if (
        data is None
        or "reservation_amount" not in reviewed["contract_input"]
        or sale["initial_amount"] is None
        or data.reservation_amount > sale["initial_amount"]
    ):
        return None
    return data.reservation_amount


def sale_view(db, sale_id):
    from .crud import metadata

    sale = sales.view(db, sale_id)
    archived = cancellation(db, "sale", sale_id)
    reviewed = metadata(db, sale_id)
    current_input = None
    if reviewed_matches_sale(sale, reviewed):
        current_input = {
            **reviewed["contract_input"],
            "sale_id": str(sale_id),
            "version": sale["version"],
        }
    lot = next(
        (
            r
            for r in lot_catalog()["lots"]
            if (r["block"], r["lot"]) == (sale["block"], sale["lot"])
        ),
        None,
    )
    return {
        **sale,
        "management_status": "cancelled" if archived else "active",
        "cancellation": archived,
        "terms_editable": terms_editable(sale) and not archived,
        "lot_reference": lot["id"] if lot else None,
        "contract_input": current_input,
        "known_reservation_amount": known_reservation_amount(sale, reviewed),
    }


def intake_ownership(actor):
    def authorize(db, contact_id, created, *, replay):
        if created:
            # The contact insertion's unique-phone lock serializes competing captures.
            # This assignment is in the same transaction as the contract and receipt.
            db.execute(
                "INSERT INTO crm.contract_customer_owners(contact_id,owner_id) VALUES (%s,%s)",
                (contact_id, actor["id"]),
            )
        else:
            # Reuse unassigned existing customers as well as leads, preserving their
            # contracts and payments. Never take another advisor's assignment or
            # claim an idempotent replay; contact capture holds the phone row lock.
            if not replay:
                db.execute(
                    "INSERT INTO crm.contract_customer_owners(contact_id,owner_id) "
                    "SELECT %s,%s WHERE NOT EXISTS "
                    "(SELECT 1 FROM crm.contract_customer_owners WHERE contact_id=%s) "
                    "ON CONFLICT (contact_id) DO NOTHING",
                    (contact_id, actor["id"], contact_id),
                )
            row = db.execute(
                "SELECT 1 FROM crm.contract_customer_owners WHERE contact_id=%s AND owner_id=%s",
                (contact_id, actor["id"]),
            ).fetchone()
            if row is None:
                if replay:
                    raise HTTPException(404, "customer_not_found")
                raise HTTPException(409, "customer_not_available")

        if not replay:
            db.execute("SELECT id FROM crm.contacts WHERE id=%s FOR UPDATE", (contact_id,))
            if cancellation(db, "customer", contact_id):
                raise HTTPException(409, "customer_cancelled")

    return authorize


def listing(db, actor, q, offset, limit, status="active"):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
    source = (
        " FROM crm.contract_customer_owners o JOIN crm.contacts c ON c.id=o.contact_id "
        "JOIN crm.users u ON u.id=o.owner_id "
        "LEFT JOIN crm.customer_profiles p ON p.contact_id=c.id "
        "WHERE (%s OR o.owner_id=%s) AND (strpos(lower(c.name),lower(%s))>0 "
        "OR strpos(c.phone,%s)>0 OR strpos(lower(p.display_name),lower(%s))>0)"
    )
    if status != "all":
        source += (
            " AND "
            + ("" if status == "cancelled" else "NOT ")
            + "EXISTS (SELECT 1 FROM crm.contract_customer_cancellations cc WHERE cc.contact_id=c.id)"
        )
    params = (actor["role"] == "admin", actor["id"], q, q, q)
    total = db.execute("SELECT count(*) AS total" + source, params).fetchone()["total"]
    contacts = db.execute(
        "SELECT c.id,c.name,coalesce(c.phone,'') AS phone,c.source,c.version,c.created_at, "
        "u.username AS created_by,o.created_at AS owned_since, "
        "CASE WHEN p.contact_id IS NULL THEN NULL ELSE "
        "json_build_object('display_name',p.display_name,'notes',p.notes) END AS profile"
        + source
        + " ORDER BY coalesce(p.display_name,c.name),c.id LIMIT %s OFFSET %s",
        (*params, limit, offset),
    ).fetchall()
    lots = {}
    if contacts:
        rows = db.execute(
            "SELECT * FROM crm.sales WHERE contact_id=ANY(%s) ORDER BY created_at,id",
            ([c["id"] for c in contacts],),
        ).fetchall()
        for ledger in sales.bulk_ledgers(db, rows):
            lots.setdefault(ledger["contact_id"], []).append(
                {key: ledger[key] for key in ("block", "lot", "status")}
            )
    customers = []
    for row in contacts:
        profile = row.pop("profile")
        created_by, owned_since = row.pop("created_by"), row.pop("owned_since")
        customers.append(
            {
                "contact": row,
                "profile": profile,
                "created_by": created_by,
                "owned_since": owned_since,
                "lots": lots.get(row["id"], []),
                "management_status": "cancelled"
                if cancellation(db, "customer", row["id"])
                else "active",
                "cancellation": cancellation(db, "customer", row["id"]),
            }
        )
    return {"customers": customers, "total": total, "offset": offset, "limit": limit}


def detail(db, contact_id, actor, *, snapshot=True):
    if snapshot:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
    ownership = require_owner(db, contact_id, actor)
    contact = db.execute(
        "SELECT id,name,coalesce(phone,'') AS phone,source,version,created_at "
        "FROM crm.contacts WHERE id=%s",
        (contact_id,),
    ).fetchone()
    profile = db.execute(
        "SELECT display_name,notes FROM crm.customer_profiles WHERE contact_id=%s",
        (contact_id,),
    ).fetchone()
    # Authorization precedes all customer and sale serialization.
    rows = db.execute(
        "SELECT id FROM crm.sales WHERE contact_id=%s ORDER BY created_at,id",
        (contact_id,),
    ).fetchall()
    return {
        "contact": contact,
        "profile": profile,
        "created_by": ownership["created_by"],
        "owned_since": ownership["owned_since"],
        "sales": [sale_view(db, row["id"]) for row in rows],
        "management_status": "cancelled" if cancellation(db, "customer", contact_id) else "active",
        "cancellation": cancellation(db, "customer", contact_id),
        "history": db.execute(
            "SELECT h.id,h.body,h.created_at,u.username AS actor_username "
            "FROM crm.contract_customer_history h JOIN crm.users u ON u.id=h.actor_id "
            "WHERE h.contact_id=%s ORDER BY h.created_at,h.id",
            (contact_id,),
        ).fetchall(),
    }
