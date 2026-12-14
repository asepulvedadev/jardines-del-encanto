"""Read-only, global contract creation counts, independent of lead attribution."""
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

ZONE = ZoneInfo("America/Bogota")


def now_utc():
    return datetime.now(UTC)


def summary(db):
    updated = now_utc()
    today = updated.astimezone(ZONE).date()
    # Group before counting: a regenerated PDF or dossier is still the same lot's contract.
    rows = db.execute(
        """
        WITH first_contract AS (
            SELECT sale_id, min(created_at) AS created_at
            FROM crm.sale_documents WHERE kind = 'contract' GROUP BY sale_id
        )
        SELECT (f.created_at AT TIME ZONE 'America/Bogota')::date AS day,
               (sc.sale_id IS NOT NULL OR cc.contact_id IS NOT NULL) AS archived,
               count(*) AS count
        FROM first_contract f
        JOIN crm.sales s ON s.id = f.sale_id
        LEFT JOIN crm.contract_sale_cancellations sc ON sc.sale_id = s.id
        LEFT JOIN crm.contract_customer_cancellations cc ON cc.contact_id = s.contact_id
        WHERE f.created_at <= %s
        GROUP BY day, archived
        """, (updated,),
    ).fetchall()
    days = {today - timedelta(days=i): 0 for i in range(6, -1, -1)}
    total = archived = 0
    for row in rows:
        total += row["count"]
        if row["archived"]:
            archived += row["count"]
        if row["day"] in days:
            days[row["day"]] += row["count"]
    return {
        "total": total, "today": days[today], "last_7_days": sum(days.values()),
        "archived": archived, "timezone": ZONE.key, "updated_at": updated.isoformat(),
        "daily": [{"date": day.isoformat(), "count": count} for day, count in days.items()],
    }
