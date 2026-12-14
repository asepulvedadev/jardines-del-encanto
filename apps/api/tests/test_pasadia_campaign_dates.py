"""The inbound Pasadía campaign uses only confirmed Acacías event facts."""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from app.social import onboarding, pasadia_knowledge


def test_pasadia_onboarding_closes_after_december_20_in_colombia():
    assert pasadia_knowledge.END == datetime(2026, 12, 21, 5, tzinfo=UTC)
    assert (
        pasadia_knowledge.END.astimezone(ZoneInfo("America/Bogota")).isoformat()
        == "2026-12-21T00:00:00-05:00"
    )
    assert not pasadia_knowledge.campaign_active(pasadia_knowledge.END)


def test_pasadia_welcome_omits_unconfirmed_venue_and_time():
    invitation = pasadia_knowledge.PRIVATE_INVITATION
    assert "domingo 20 de diciembre" in invitation
    assert "Acacías, Meta" in invitation
    assert "$80.000 COP" in invitation and "$40.000 COP" in invitation
    assert "Cámara de Comercio" not in invitation
    assert "Suba" not in invitation
    assert "por confirmar" in invitation


def test_website_is_unchanged():
    assert onboarding.WEBSITE == "https://jardinesdelencanto.site/"
