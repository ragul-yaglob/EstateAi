-- Migration-safe fix: evaluate workflow approval expiration using wall-clock clock_timestamp() instead of transaction-start NOW()
CREATE OR REPLACE FUNCTION "enforce_workflow_approval_expiration"()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD."status" = 'EXPIRED' AND (NEW."status" <> 'EXPIRED' OR NEW."decided_at" IS NOT NULL OR NEW."decided_by_user_id" IS NOT NULL) THEN
        RAISE EXCEPTION 'Expired workflow approval (%) cannot be resumed, approved, or modified', OLD."id"
            USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'PENDING' AND NEW."status" = 'APPROVED' AND OLD."expires_at" <= clock_timestamp() THEN
        RAISE EXCEPTION 'Overdue workflow approval (%) cannot be approved past expires_at (%)', OLD."id", OLD."expires_at"
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
