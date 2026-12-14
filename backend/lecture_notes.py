def has_study_notes(payload):
    if not isinstance(payload, dict):
        return False
    notes = payload.get("notes")
    return (
        isinstance(notes, str)
        and len(notes.strip()) >= 80
        and "study notes based on lecture transcript." not in notes.lower()
    )
