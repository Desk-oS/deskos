-- Draft only: backfill and capture local email and DNC/domain suppressions.
-- All targets remain suppressed at the gateway even if removed locally.
CREATE TABLE IF NOT EXISTS coordination_suppression_outbox (
 target TEXT PRIMARY KEY, reason TEXT, revision INTEGER NOT NULL DEFAULT 1,
 acknowledged_revision INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER IF NOT EXISTS sync_mail_suppress_insert AFTER INSERT ON mail_suppress BEGIN
 INSERT INTO coordination_suppression_outbox(target,reason,revision,acknowledged_revision)
 VALUES(NEW.email,NEW.reason,1,0)
 ON CONFLICT(target) DO UPDATE SET reason=excluded.reason,revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS sync_mail_suppress_update AFTER UPDATE ON mail_suppress BEGIN
 INSERT INTO coordination_suppression_outbox(target,reason,revision,acknowledged_revision)
 VALUES(NEW.email,NEW.reason,1,0)
 ON CONFLICT(target) DO UPDATE SET reason=excluded.reason,revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS sync_dnc_insert AFTER INSERT ON dnc BEGIN
 INSERT INTO coordination_suppression_outbox(target,reason,revision,acknowledged_revision)
 VALUES(NEW.entry,NEW.reason,1,0)
 ON CONFLICT(target) DO UPDATE SET reason=excluded.reason,revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS sync_dnc_update AFTER UPDATE ON dnc BEGIN
 INSERT INTO coordination_suppression_outbox(target,reason,revision,acknowledged_revision)
 VALUES(NEW.entry,NEW.reason,1,0)
 ON CONFLICT(target) DO UPDATE SET reason=excluded.reason,revision=revision+1;
END;
INSERT OR IGNORE INTO coordination_suppression_outbox(target,reason) SELECT email,reason FROM mail_suppress;
INSERT OR IGNORE INTO coordination_suppression_outbox(target,reason) SELECT entry,reason FROM dnc;
