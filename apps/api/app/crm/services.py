"""CRM operations shared by human routes and atomic approved automation writes."""

from fastapi import HTTPException

TEMPLATE_MATCH = "EXISTS (SELECT 1 FROM crm.template_lead_attribution t WHERE t.contact_id=c.id AND t.state='matched' AND c.phone='+' || ltrim(t.participant_id,'+'))"
COLD_MATCH = "EXISTS (SELECT 1 FROM crm.whatsapp_cold_leads w WHERE w.contact_id=c.id)"
CAMPAIGN_MATCH = (
    "c.source='social_campaign' AND NOT EXISTS (SELECT 1 FROM crm.whatsapp_cold_leads w WHERE w.contact_id=c.id) AND NOT "
    + TEMPLATE_MATCH
)
# Read-time grouping only: keep original sources and legacy import membership intact.
ORIGIN_MATCHES = {
    "template": TEMPLATE_MATCH,
    "imported": f"({COLD_MATCH}) AND NOT ({TEMPLATE_MATCH})",
    "campaign": CAMPAIGN_MATCH,
    "other": f"c.source<>'social_campaign' AND NOT ({COLD_MATCH}) AND NOT ({TEMPLATE_MATCH})",
}
ORIGIN_CASE = (
    f"CASE WHEN {TEMPLATE_MATCH} THEN 'template' WHEN {COLD_MATCH} THEN 'imported' "
    "WHEN c.source='social_campaign' THEN 'campaign' ELSE 'other' END"
)

STAGES = {"new": "Nuevo", "contacted": "Contactado", "won": "Ganado"}
LEAD_MATCH = "NOT EXISTS (SELECT 1 FROM crm.sales owned WHERE owned.contact_id=c.id)"
# November 22 is inclusive in Colombia: UTC boundary is November 23 at 05:00.
LEAD_PERIOD_CUTOFF = "TIMESTAMPTZ '2026-11-23 00:00:00-05:00'"
LEAD_PERIOD_MATCHES = {
    "all": "TRUE",
    "through_nov22": f"c.created_at < {LEAD_PERIOD_CUTOFF}",
    "from_nov23": f"c.created_at >= {LEAD_PERIOD_CUTOFF}",
}
FAIR_MATCHES = {
    "all": "TRUE",
    "soacha_2026": "c.fair_campaign='soacha_2026'",
    "kennedy_2026_12_06": "c.fair_campaign='kennedy_2026_12_06'",
    "suba_2026_12_13": "c.fair_campaign='suba_2026_12_13'",
    "pasadia_2026_12_20": "c.fair_campaign='pasadia_2026_12_20'",
}


def activity(db, deal_id, actor_id, kind, body):
    return db.execute(
        """INSERT INTO crm.activities(deal_id, actor_id, kind, body)
           VALUES (%s,%s,%s,%s) RETURNING *""",
        (deal_id, actor_id, kind, body),
    ).fetchone()


def updated_or_conflict(db, record, table, record_id):
    if record:
        return record
    # Only fixed application-owned identifiers reach this helper.
    from psycopg import sql

    exists = db.execute(
        sql.SQL("SELECT 1 FROM crm.{} WHERE id = %s").format(sql.Identifier(table)), (record_id,)
    ).fetchone()
    raise HTTPException(409 if exists else 404, "record_changed" if exists else "not_found")


def workspace(db, admin, broadcast_filter=None):
    # A consistent snapshot avoids mixing counts and rows from concurrent writes.
    period = getattr(broadcast_filter, "period", "all")
    fair = getattr(broadcast_filter, "fair", "all")
    fair_scope = LEAD_MATCH + " AND " + FAIR_MATCHES[fair]
    scope = fair_scope + " AND " + LEAD_PERIOD_MATCHES[period]
    filters, params = [scope], []
    if broadcast_filter and broadcast_filter.campaign_id:
        filters.append(
            "EXISTS (SELECT 1 FROM crm.whatsapp_broadcast_recipients m WHERE m.contact_id=c.id AND m.campaign_id=%s)"
        )
        params.append(broadcast_filter.campaign_id)
    if broadcast_filter and broadcast_filter.cold_only:
        filters.append("EXISTS (SELECT 1 FROM crm.whatsapp_cold_leads w WHERE w.contact_id=c.id)")
    if broadcast_filter and broadcast_filter.cohort:
        filters.append(ORIGIN_MATCHES[broadcast_filter.cohort])
    clause = " WHERE " + " AND ".join(filters) if filters else ""
    contacts = db.execute(
        f"""SELECT c.*, r.code AS registration_code,
           {ORIGIN_CASE} AS lead_origin,
           {TEMPLATE_MATCH} AS template_lead,
           ARRAY(SELECT DISTINCT t.label FROM crm.template_lead_attribution t WHERE t.contact_id=c.id AND t.state='matched' AND c.phone='+' || ltrim(t.participant_id,'+') ORDER BY t.label LIMIT 20) AS template_tags,
           EXISTS (SELECT 1 FROM crm.whatsapp_cold_leads w WHERE w.contact_id=c.id) AS cold_lead,
           ARRAY(SELECT b.name FROM crm.whatsapp_broadcast_recipients m JOIN crm.whatsapp_broadcasts b ON b.id=m.campaign_id WHERE m.contact_id=c.id ORDER BY b.created_at DESC LIMIT 20) AS broadcast_tags
           FROM crm.contacts c
           LEFT JOIN crm.landing_registrations r ON r.contact_id=c.id
           {clause} ORDER BY c.created_at DESC, c.id LIMIT 501""",
        params,
    ).fetchall()
    if filters:
        deals = db.execute(
            f"SELECT d.* FROM crm.deals d JOIN crm.contacts c ON c.id=d.contact_id {clause} ORDER BY d.created_at DESC,d.id LIMIT 501",
            params,
        ).fetchall()
    else:
        deals = db.execute(
            "SELECT * FROM crm.deals ORDER BY created_at DESC, id LIMIT 501"
        ).fetchall()
    tasks = db.execute(
        "SELECT t.* FROM crm.tasks t JOIN crm.contacts c ON c.id=t.contact_id WHERE "
        + scope
        + " ORDER BY t.completed,t.due_date,t.id LIMIT 501"
    ).fetchall()
    activities = db.execute(
        "SELECT a.* FROM crm.activities a JOIN crm.deals d ON d.id=a.deal_id "
        "JOIN crm.contacts c ON c.id=d.contact_id WHERE "
        + scope
        + " ORDER BY a.created_at DESC,a.id LIMIT 100"
    ).fetchall()
    counts = db.execute(
        f"""SELECT (SELECT count(*) FROM crm.contacts c WHERE {scope}) AS contacts,
           (SELECT count(*) FROM crm.whatsapp_cold_leads w JOIN crm.contacts c ON c.id=w.contact_id WHERE {scope}) AS cold_leads,
           (SELECT count(*) FROM crm.contacts c WHERE {scope} AND {CAMPAIGN_MATCH}) AS campaign_leads,
           (SELECT count(*) FROM crm.contacts c WHERE {scope} AND {TEMPLATE_MATCH}) AS template_leads,
           (SELECT count(*) FROM crm.deals d JOIN crm.contacts c ON c.id=d.contact_id WHERE {scope} AND d.stage IN ('new','contacted')) AS active,
           (SELECT count(*) FROM crm.deals d JOIN crm.contacts c ON c.id=d.contact_id WHERE {scope} AND d.stage='won') AS won,
           (SELECT count(*) FROM crm.tasks t JOIN crm.contacts c ON c.id=t.contact_id WHERE {scope} AND NOT t.completed) AS pending,
           (SELECT count(*) FROM crm.tasks t JOIN crm.contacts c ON c.id=t.contact_id WHERE {scope} AND NOT t.completed
            AND t.due_date < (now() AT TIME ZONE 'America/Bogota')::date) AS overdue"""
    ).fetchone()
    origin_rows = db.execute(
        f"SELECT {ORIGIN_CASE} AS origin, c.source, count(*) AS count "
        f"FROM crm.contacts c WHERE {scope} GROUP BY origin,c.source ORDER BY c.source"
    ).fetchall()
    origins = dict.fromkeys(ORIGIN_MATCHES, 0)
    other_sources = []
    for row in origin_rows:
        origins[row["origin"]] += row["count"]
        if row["origin"] == "other":
            other_sources.append({"source": row["source"], "count": row["count"]})
    periods = db.execute(
        f"SELECT count(*) AS all, "
        f"count(*) FILTER (WHERE {LEAD_PERIOD_MATCHES['through_nov22']}) AS through_nov22, "
        f"count(*) FILTER (WHERE {LEAD_PERIOD_MATCHES['from_nov23']}) AS from_nov23 "
        f"FROM crm.contacts c WHERE {fair_scope}"
    ).fetchone()
    fairs = db.execute(
        f"SELECT count(*) AS all, "
        f"count(*) FILTER (WHERE {FAIR_MATCHES['soacha_2026']}) AS soacha_2026, "
        f"count(*) FILTER (WHERE {FAIR_MATCHES['kennedy_2026_12_06']}) AS kennedy_2026_12_06, "
        f"count(*) FILTER (WHERE {FAIR_MATCHES['suba_2026_12_13']}) AS suba_2026_12_13, "
        f"count(*) FILTER (WHERE {FAIR_MATCHES['pasadia_2026_12_20']}) AS pasadia_2026_12_20 "
        f"FROM crm.contacts c WHERE {LEAD_MATCH}"
    ).fetchone()
    return {
        "fair_campaigns": fairs,
        "lead_periods": periods,
        "lead_origins": {**origins, "other_sources": other_sources},
        "broadcast_labels": db.execute(
            "SELECT id,name FROM crm.whatsapp_broadcasts ORDER BY created_at DESC,id LIMIT 100"
        ).fetchall(),
        # Imported ownership records may have no verified phone. Keep the existing
        # display contract as a string, without manufacturing a contact number.
        "contacts": [{**contact, "phone": contact["phone"] or ""} for contact in contacts[:500]],
        "deals": deals[:500],
        "tasks": tasks[:500],
        "activities": activities,
        "counts": counts,
        "limited": any(len(rows) > 500 for rows in (contacts, deals, tasks)),
    }


def create_contact(db, data, admin, record_activity=activity):
    record = db.execute(
        "INSERT INTO crm.contacts(name, phone, source) VALUES (%s,%s,%s) RETURNING *",
        (data.name, data.phone, data.source),
    ).fetchone()
    deal = db.execute(
        "INSERT INTO crm.deals(contact_id) VALUES (%s) RETURNING id", (record["id"],)
    ).fetchone()
    record_activity(
        db,
        deal["id"],
        admin["id"],
        "created",
        "Cliente registrado. Negociación creada en Nuevo.",
    )
    return record


def capture_contact(db, data, *, include_created=False):
    """Conflict-safe intake shared by public forms and authenticated social events.

    Existing identity, source and pipeline stage remain administrator-owned.
    include_created opts into a third, atomically determined insertion flag.
    """
    record = db.execute(
        "INSERT INTO crm.contacts(name,phone,source) VALUES(%s,%s,%s) "
        "ON CONFLICT(phone) DO NOTHING RETURNING id",
        (data.name, data.phone, data.source),
    ).fetchone()
    created = record is not None
    if not record:
        record = db.execute(
            "SELECT id FROM crm.contacts WHERE phone=%s FOR UPDATE", (data.phone,)
        ).fetchone()
    if not record:
        raise HTTPException(409, "capture_retry")
    db.execute(
        "INSERT INTO crm.deals(contact_id) VALUES(%s) ON CONFLICT(contact_id) DO NOTHING",
        (record["id"],),
    )
    deal = db.execute("SELECT id FROM crm.deals WHERE contact_id=%s", (record["id"],)).fetchone()
    if include_created:
        return record, deal, created
    return record, deal


def edit_contact(db, contact_id, data, admin):
    record = db.execute(
        """UPDATE crm.contacts SET name=%s, phone=%s, source=%s, version=version+1,
           updated_at=now() WHERE id=%s AND version=%s RETURNING *""",
        (data.name, data.phone, data.source, contact_id, data.version),
    ).fetchone()
    updated_or_conflict(db, record, "contacts", contact_id)
    deal = db.execute("SELECT id FROM crm.deals WHERE contact_id=%s", (contact_id,)).fetchone()
    activity(db, deal["id"], admin["id"], "contact_updated", "Datos del cliente actualizados.")
    return record


def deal_activities(db, deal_id, admin):
    exists = db.execute("SELECT id FROM crm.deals WHERE id=%s", (deal_id,)).fetchone()
    if not exists:
        raise HTTPException(404, "not_found")
    return db.execute(
        "SELECT * FROM crm.activities WHERE deal_id=%s ORDER BY created_at DESC, id LIMIT 100",
        (deal_id,),
    ).fetchall()


def move_deal(db, deal_id, data, admin):
    record = db.execute(
        """UPDATE crm.deals SET stage=%s, version=version+1, updated_at=now()
           WHERE id=%s AND version=%s RETURNING *""",
        (data.stage, deal_id, data.version),
    ).fetchone()
    updated_or_conflict(db, record, "deals", deal_id)
    activity(
        db, deal_id, admin["id"], "stage_changed", f"Etapa actualizada a {STAGES[data.stage]}."
    )
    return record


def add_note(db, deal_id, data, admin):
    if not db.execute("SELECT 1 FROM crm.deals WHERE id=%s", (deal_id,)).fetchone():
        raise HTTPException(404, "not_found")
    record = activity(db, deal_id, admin["id"], "note", data.body)
    return record


def create_task(db, data, admin):
    deal = db.execute("SELECT id FROM crm.deals WHERE contact_id=%s", (data.contact_id,)).fetchone()
    if not deal:
        raise HTTPException(404, "not_found")
    record = db.execute(
        "INSERT INTO crm.tasks(contact_id, title, due_date) VALUES (%s,%s,%s) RETURNING *",
        (data.contact_id, data.title, data.due_date),
    ).fetchone()
    activity(
        db,
        deal["id"],
        admin["id"],
        "task_created",
        f"Seguimiento: {data.title} · {data.due_date:%d/%m/%Y}.",
    )
    return record


def complete_task(db, task_id, data, admin):
    record = db.execute(
        """UPDATE crm.tasks SET completed=%s, version=version+1
           WHERE id=%s AND version=%s RETURNING *""",
        (data.completed, task_id, data.version),
    ).fetchone()
    updated_or_conflict(db, record, "tasks", task_id)
    deal = db.execute(
        "SELECT id FROM crm.deals WHERE contact_id=%s", (record["contact_id"],)
    ).fetchone()
    activity(
        db,
        deal["id"],
        admin["id"],
        "task_completed" if data.completed else "task_reopened",
        f"{'Completado' if data.completed else 'Reabierto'}: {record['title']}.",
    )
    return record
