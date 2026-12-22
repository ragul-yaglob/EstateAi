from app.workflows.multi_agent_schemas import AuthorizedPropertySnapshot
from app.workflows.property_extractor import match_available_properties


def test_match_available_properties_blends_hybrid_score_and_filters_unavailable():
    available_props = [
        {
            "id": "prop-sold-high-hybrid",
            "title": "Sold Luxury Villa",
            "status": "SOLD",
            "location": "Adyar, Chennai",
            "property_type": "VILLA",
            "bhk": 3,
            "price": 12000000,
            "hybrid_score": 0.99,
        },
        {
            "id": "prop-low-hybrid",
            "title": "Standard 3BHK Flat",
            "status": "AVAILABLE",
            "location": "Adyar, Chennai",
            "property_type": "APARTMENT",
            "bhk": 3,
            "price": 11500000,
            "hybrid_score": 0.15,
        },
        {
            "id": "prop-high-hybrid",
            "title": "Beachfront Sea-View 3BHK",
            "status": "AVAILABLE",
            "location": "Adyar, Chennai",
            "property_type": "APARTMENT",
            "bhk": 3,
            "price": 11500000,
            "hybrid_score": 0.92,
        },
    ]

    matches = match_available_properties(
        lead={
            "preferred_location": "Adyar",
            "preferred_property_type": "APARTMENT",
            "preferred_bhk": 3,
            "budget_max": 13000000,
        },
        updates={},
        available_properties=available_props,
        limit=3,
    )

    assert len(matches) == 2
    assert all(m["status"] == "AVAILABLE" for m in matches)
    assert all(m["id"] != "prop-sold-high-hybrid" for m in matches)
    assert matches[0]["id"] == "prop-high-hybrid"


def test_authorized_property_snapshot_accepts_hybrid_score():
    snap = AuthorizedPropertySnapshot(
        id="prop-1",
        title="Marina View Condo",
        location="Adyar, Chennai",
        property_type="APARTMENT",
        bhk=3,
        price=14000000,
        status="AVAILABLE",
        hybrid_score=0.87,
    )
    assert snap.hybrid_score == 0.87
    assert snap.status == "AVAILABLE"
