DROP TRIGGER trg_pipeline_orphan_owner ON users;
DROP FUNCTION pipeline_orphan_owner();
ALTER TABLE pipelines DROP COLUMN visibility;
