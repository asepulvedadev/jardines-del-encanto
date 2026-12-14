from datetime import timedelta
from uuid import uuid4

import pytest
from pydantic import ValidationError
from test_crm import authenticated  # noqa: F401

from app.crm.pasadia import Registration, calculate_total, visible_owner
from app.social.pasadia_knowledge import END, START, event_knowledge


def test_mixed_packages_and_bounds():
    assert calculate_total(2, 1) == 200_000
    assert calculate_total(0, 3) == 120_000
    assert calculate_total(3, 0) == 240_000
    for counts in ((0, 0), (-1, 2), (30, 30), (True, 2)):
        with pytest.raises(ValueError):
            calculate_total(*counts)


def test_personal_fields_and_untrusted_total():
    valid = {
        "name": " Ana Pérez ",
        "phone": "+57 300 123 4567",
        "with_transport": 1,
        "without_transport": 0,
        "request_id": uuid4(),
    }
    record = Registration(**valid)
    assert record.name == "Ana Pérez"
    assert record.phone == "573001234567"
    with pytest.raises(ValidationError):
        Registration(**valid, total=1)
    with pytest.raises(ValidationError):
        Registration(**{**valid, "phone": "+57 300 123 4567 ext 23"})


def test_admin_and_contract_advisor_visibility():
    owner = uuid4()
    assert visible_owner({"role": "admin", "id": owner}) is None
    assert visible_owner({"role": "contracts_advisor", "id": owner}) == owner
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as error:
        visible_owner({"role": "visitor", "id": owner})
    assert error.value.status_code == 403


def test_public_knowledge_only_during_event_campaign():
    source = "Información existente"
    assert event_knowledge(source, START - timedelta(seconds=1)) == source
    assert event_knowledge(source, END) == source
    active = event_knowledge(source, START)
    assert "$80.000 COP" in active and "$40.000 COP" in active
    assert "no están confirmados" in active and source in active
    assert len(event_knowledge("x" * 4000, START)) == 4000


def test_pasadia_campaign_counts_new_leads_separately(authenticated):  # noqa: F811
    import psycopg
    from test_crm import customer

    admin, owner_url, _ = authenticated
    historical = customer(admin, "3002345678")
    with psycopg.connect(owner_url) as db:
        db.execute(
            "UPDATE crm.contacts SET fair_campaign='suba_2026_12_13' WHERE id=%s",
            (historical["id"],),
        )
    lead = customer(admin)
    assert lead["fair_campaign"] == "pasadia_2026_12_20"
    result = admin.post("/crm/broadcasts/filter", json={"fair": "pasadia_2026_12_20"})
    assert result.status_code == 200
    state = result.json()
    assert [row["id"] for row in state["contacts"]] == [lead["id"]]
    assert state["fair_campaigns"] == {
        "all": 2,
        "soacha_2026": 0,
        "kennedy_2026_12_06": 0,
        "suba_2026_12_13": 1,
        "pasadia_2026_12_20": 1,
    }


def test_real_advisor_can_register_without_global_crm_access(authenticated):  # noqa: F811
    import psycopg
    from fastapi.testclient import TestClient

    from app.crm.security import password_hash
    from app.main import app

    admin, owner_url, password = authenticated
    with psycopg.connect(owner_url) as db:
        for name in ("testadvisor", "otheradvisor"):
            db.execute(
                "INSERT INTO crm.users(username,password_hash,role)"
                " VALUES (%s,%s,'contracts_advisor')",
                (name, password_hash.hash(password)),
            )
    origin = "http://127.0.0.1:4320"
    with TestClient(app, base_url=origin) as advisor, TestClient(app, base_url=origin) as other:
        for browser, username in ((advisor, "testadvisor"), (other, "otheradvisor")):
            login = browser.post(
                "/crm/auth/login",
                headers={"Origin": origin},
                json={"username": username, "password": password},
            )
            assert login.status_code == 200
            assert login.json()["user"]["role"] == "contracts_advisor"
            browser.headers["Origin"] = origin
            assert browser.get("/crm/workspace").status_code == 401
            assert browser.get("/crm/advisor-contracts/contracts/options").status_code == 200
            assert browser.get("/crm/advisor-contracts/receipts").json() == {"receipts": []}
        registration = {
            "name": "Cliente de prueba",
            "phone": "3001234567",
            "with_transport": 2,
            "without_transport": 1,
            "request_id": str(uuid4()),
        }
        assert advisor.post("/crm/pasadia", json=registration).status_code == 403
        csrf = advisor.get("/crm/pasadia").json()["csrf_token"]
        advisor.headers["X-CSRF-Token"] = csrf
        created = advisor.post("/crm/pasadia", json=registration)
        assert created.status_code == 201
        assert created.json()["total"] == 200_000
        assert advisor.post("/crm/pasadia", json=registration).json()["id"] == created.json()["id"]
        assert len(advisor.get("/crm/pasadia").json()["registrations"]) == 1
        assert other.get("/crm/pasadia").json()["registrations"] == []
        assert len(admin.get("/crm/pasadia").json()["registrations"]) == 1
        assert admin.get("/crm/workspace").json()["fair_campaigns"]["all"] == 0
